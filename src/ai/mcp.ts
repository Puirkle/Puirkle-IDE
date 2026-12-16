// MCP in the IDE, both ways.
//  - Client: MCP servers the user adds (same "mcpServers" JSON as Claude Desktop / Cursor / VS Code)
//    give the AI chat more tools. Local servers run as programs; remote ones are URLs.
//  - Server: other AI apps (Claude Code, Cursor, ...) can use Puirkle's own tools through
//    http://127.0.0.1:<port>/mcp, protected by a token. Off until the user turns it on.
import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { toast } from "../store";
import { callIdeTool, IDE_TOOLS, type ToolResult } from "./ideTools";

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: { type: "object"; properties?: Record<string, unknown>; required?: string[] };
}

export interface McpServerState {
  name: string;
  status: "connecting" | "ready" | "error" | "off";
  tools: McpTool[];
  error?: string;
}

export interface McpConfig {
  /** The user's JSON: {"mcpServers": {"name": {"command": ..., "args": [...]} | {"url": ...}}} */
  servers: string;
  serve: { enabled: boolean; port: number; token: string };
  /** "server/tool" pairs the user allowed for good in the chat. */
  allowed: string[];
}

const KEY = "puirkle.mcp";
const EXAMPLE = `{
  "mcpServers": {
  }
}`;

function randomToken() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
}

function load(): McpConfig {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return {
      servers: typeof raw.servers === "string" ? raw.servers : EXAMPLE,
      serve: { enabled: false, port: 7457, token: "", ...raw.serve },
      allowed: Array.isArray(raw.allowed) ? raw.allowed : [],
    };
  } catch {
    return { servers: EXAMPLE, serve: { enabled: false, port: 7457, token: "" }, allowed: [] };
  }
}

let config = load();
let servers: McpServerState[] = [];
let serving: { port: number } | null = null;
let serveError: string | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  snapshot = { config, servers, serving, serveError };
  listeners.forEach((l) => l());
};
let snapshot: { config: McpConfig; servers: McpServerState[]; serving: { port: number } | null; serveError: string | null } = { config, servers, serving, serveError };

export function getMcp() {
  return snapshot;
}
export function useMcp() {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), getMcp);
}
export function setMcpConfig(p: Partial<McpConfig>) {
  config = { ...config, ...p };
  localStorage.setItem(KEY, JSON.stringify(config));
  emit();
}

// ------------------------------------------------------------------------------------- client

interface ServerSpec {
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
  url?: string;
  headers?: Record<string, string>;
  disabled?: boolean;
}

/** Parse the user's JSON. Accepts {"mcpServers": {...}}, {"servers": {...}} (VS Code) or a bare map. */
export function parseServers(text: string): Record<string, ServerSpec> {
  const j = JSON.parse(text || "{}");
  const map = j.mcpServers ?? j.servers ?? j;
  if (!map || typeof map !== "object" || Array.isArray(map)) throw new Error("Expected {\"mcpServers\": { \"name\": { ... } }}");
  const out: Record<string, ServerSpec> = {};
  for (const [name, v] of Object.entries(map as Record<string, Record<string, unknown>>)) {
    if (!v || typeof v !== "object") continue;
    out[name] = {
      command: typeof v.command === "string" ? v.command : undefined,
      args: Array.isArray(v.args) ? v.args.map(String) : [],
      env: (v.env as Record<string, string>) ?? {},
      cwd: typeof v.cwd === "string" ? v.cwd : undefined,
      url: typeof v.url === "string" ? v.url : typeof v.serverUrl === "string" ? v.serverUrl : typeof v.httpUrl === "string" ? v.httpUrl : undefined,
      headers: (v.headers as Record<string, string>) ?? {},
      disabled: v.disabled === true,
    };
  }
  return out;
}

function setServer(s: McpServerState) {
  servers = [...servers.filter((x) => x.name !== s.name), s].sort((a, b) => a.name.localeCompare(b.name));
  emit();
}

/** (Re)connect every server in the config; servers removed from it are stopped. */
export async function connectMcpServers(): Promise<void> {
  let specs: Record<string, ServerSpec>;
  try {
    specs = parseServers(config.servers);
  } catch (e) {
    toast("error", `MCP servers: the JSON is not valid (${(e as Error).message})`);
    return;
  }
  for (const s of servers) if (!specs[s.name] || specs[s.name].disabled) void invoke("mcp_disconnect", { name: s.name });
  servers = servers.filter((s) => specs[s.name] && !specs[s.name].disabled);
  emit();
  await Promise.all(
    Object.entries(specs)
      .filter(([, sp]) => !sp.disabled)
      .map(async ([name, sp]) => {
        setServer({ name, status: "connecting", tools: [] });
        try {
          const r = await invoke<{ tools: McpTool[] }>("mcp_connect", {
            name,
            command: sp.command ?? null,
            args: sp.args ?? [],
            env: sp.env ?? {},
            cwd: sp.cwd ?? null,
            url: sp.url ?? null,
            headers: sp.headers ?? {},
          });
          setServer({ name, status: "ready", tools: r.tools ?? [] });
        } catch (e) {
          setServer({ name, status: "error", tools: [], error: String(e) });
        }
      }),
  );
}

/** Call a tool on a connected MCP server and flatten its result to text. */
export async function callMcpTool(server: string, tool: string, args: Record<string, unknown>): Promise<ToolResult> {
  try {
    const r = await invoke<{ content?: { type: string; text?: string; resource?: { text?: string; uri?: string } }[]; structuredContent?: unknown; isError?: boolean }>("mcp_call", {
      name: server,
      tool,
      arguments: args,
    });
    const parts = (r.content ?? []).map((c) =>
      c.type === "text" ? c.text ?? "" : c.type === "resource" ? c.resource?.text ?? c.resource?.uri ?? "" : `[${c.type}]`,
    );
    let text = parts.join("\n").trim();
    if (!text && r.structuredContent) text = JSON.stringify(r.structuredContent, null, 2);
    if (text.length > 60_000) text = text.slice(0, 60_000) + "\n…(cut)";
    return { text: text || "(no output)", isError: !!r.isError };
  } catch (e) {
    return { text: String(e), isError: true };
  }
}

// ------------------------------------------------------------------------------------- server

let unlisten: (() => void) | null = null;

async function answerCalls() {
  if (unlisten) return;
  unlisten = await listen<{ callId: string; name: string; arguments?: Record<string, unknown> }>("mcp-server-call", async (ev) => {
    const { callId, name, arguments: args } = ev.payload;
    const r = await callIdeTool(name, args ?? {});
    const def = IDE_TOOLS.find((t) => t.name === name);
    if (def?.changes && !r.isError) toast("info", `An AI app used ${name}${typeof args?.path === "string" ? ` on ${args.path}` : ""}. Ctrl+Z undoes edits in open files.`);
    await invoke("mcp_server_reply", { callId, result: { content: [{ type: "text", text: r.text }], isError: !!r.isError } });
  });
}

/** Start or stop Puirkle's MCP server to match the settings. */
export async function applyServe(): Promise<void> {
  const s = config.serve;
  if (!s.enabled) {
    await invoke("mcp_server_stop");
    serving = null;
    serveError = null;
    emit();
    return;
  }
  if (!s.token) setMcpConfig({ serve: { ...s, token: randomToken() } });
  try {
    await answerCalls();
    const port = await invoke<number>("mcp_server_start", { port: config.serve.port, token: config.serve.token });
    serving = { port };
    serveError = null;
    void syncAntigravity();
  } catch (e) {
    serving = null;
    serveError = String(e);
  }
  emit();
}

export function newServeToken() {
  setMcpConfig({ serve: { ...config.serve, token: randomToken() } });
  void applyServe();
}

// ------------------------------------------------------------------ Google Antigravity

export interface AntigravityStatus {
  installed: boolean;
  connected: boolean;
  up_to_date: boolean;
  config: string;
}

export const serveUrl = () => `http://127.0.0.1:${serving?.port ?? config.serve.port}/mcp`;

export function antigravityStatus(): Promise<AntigravityStatus> {
  return invoke<AntigravityStatus>("antigravity_status", { url: serveUrl(), token: config.serve.token });
}

/** Turn on Puirkle's MCP server and add it to Antigravity's MCP config. */
export async function connectAntigravity(): Promise<void> {
  if (!config.serve.enabled) setMcpConfig({ serve: { ...config.serve, enabled: true } });
  await applyServe();
  if (!serving) throw new Error(serveError ?? "Puirkle's MCP server didn't start.");
  await invoke("antigravity_connect", { url: serveUrl(), token: config.serve.token });
}

export function disconnectAntigravity(): Promise<void> {
  return invoke("antigravity_disconnect");
}

/** Keep Antigravity's entry right after the port or token changes. */
async function syncAntigravity() {
  try {
    const st = await antigravityStatus();
    if (st.connected && !st.up_to_date) await invoke("antigravity_connect", { url: serveUrl(), token: config.serve.token });
  } catch {
    /* Antigravity's config can't be read: leave it */
  }
}

/** Add Antigravity's MCP servers to the AI chat's list (ones already there are kept). Returns how many were added. */
export async function importAntigravityServers(): Promise<number> {
  const theirs = await invoke<Record<string, Record<string, unknown>>>("antigravity_servers");
  let mine: Record<string, unknown> = {};
  try {
    const raw = JSON.parse(config.servers || "{}");
    mine = (raw.mcpServers ?? raw.servers ?? raw) as Record<string, unknown>;
  } catch {
    throw new Error("Fix the JSON in \"Servers for AI Chat\" first.");
  }
  let added = 0;
  for (const [name, s] of Object.entries(theirs)) {
    if (name in mine) continue;
    mine[name] = s;
    added++;
  }
  if (added) {
    setMcpConfig({ servers: JSON.stringify({ mcpServers: mine }, null, 2) });
    await connectMcpServers();
  }
  return added;
}

/** Start things the user turned on earlier. Called once at start-up. */
export function startMcp() {
  if (config.serve.enabled) void applyServe();
  try {
    if (Object.keys(parseServers(config.servers)).length) void connectMcpServers();
  } catch {
    /* invalid JSON: shown when the user opens the settings */
  }
}
