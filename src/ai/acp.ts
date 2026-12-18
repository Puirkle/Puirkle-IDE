// ACP (Agent Client Protocol, https://agentclientprotocol.com) client: lets the AI chat use an outside
// coding agent such as Google Antigravity (`agy acp`), the same way Zed and JetBrains do. The agent
// runs on the user's own account and does its own thinking; Puirkle shows its messages, asks the user
// before the agent changes things, and gives it the project's files (with undo, through the editor).
// The Rust side (src-tauri/src/acp.rs) only starts the process and passes JSON lines both ways.
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";

export interface AgentSpec {
  id: string;
  name: string;
  command: string;
  args: string[];
  /** Shown when the program isn't installed. */
  install: string;
  /** Shown when the agent needs the user to sign in. */
  signIn: string;
}

const onWindows = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);

export const ANTIGRAVITY: AgentSpec = {
  id: "antigravity",
  name: "Antigravity",
  command: "agy",
  args: ["acp"],
  install: onWindows
    ? "Antigravity's command-line tool (agy) isn't installed. Install it from PowerShell with `irm https://antigravity.google/cli/install.ps1 | iex` (or `winget install Google.AntigravityCLI`), then run `agy` once in a terminal to sign in with your Google account. Details: https://antigravity.google/docs/cli/install"
    : "Antigravity's command-line tool (agy) isn't installed. Install it as shown at https://antigravity.google/docs/cli/install, then run `agy` once in a terminal to sign in with your Google account.",
  signIn: "Antigravity needs you to sign in. Open a terminal, run `agy` and sign in with your Google account, then send your message again.",
};

export const AGENTS: AgentSpec[] = [ANTIGRAVITY];
export const agentById = (id: string | undefined) => AGENTS.find((a) => a.id === id);

// ------------------------------------------------------------------ protocol types (the parts we use)

export interface ContentBlock {
  type: string;
  text?: string;
}
export type ToolContent =
  | { type: "content"; content: ContentBlock }
  | { type: "diff"; path: string; oldText?: string | null; newText: string }
  | { type: "terminal"; terminalId: string };

export interface ToolCallInfo {
  toolCallId: string;
  title?: string;
  kind?: string;
  status?: "pending" | "in_progress" | "completed" | "failed";
  content?: ToolContent[] | null;
  rawInput?: unknown;
  rawOutput?: unknown;
}

export type SessionUpdate =
  | { sessionUpdate: "agent_message_chunk"; content: ContentBlock }
  | { sessionUpdate: "agent_thought_chunk"; content: ContentBlock }
  | { sessionUpdate: "user_message_chunk"; content: ContentBlock }
  | ({ sessionUpdate: "tool_call" } & ToolCallInfo)
  | ({ sessionUpdate: "tool_call_update" } & ToolCallInfo)
  | { sessionUpdate: "plan"; entries: { content: string; status: string }[] }
  | { sessionUpdate: string; [k: string]: unknown };

export interface PermissionOption {
  optionId: string;
  name: string;
  kind: "allow_once" | "allow_always" | "reject_once" | "reject_always";
}

/** What the chat does for one agent session. */
export interface SessionHandler {
  update(u: SessionUpdate): void;
  /** Resolve with the chosen option id, or null to cancel. */
  permission(toolCall: ToolCallInfo, options: PermissionOption[]): Promise<string | null>;
  readFile(path: string, line?: number, limit?: number): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
}

class RpcError extends Error {
  constructor(message: string, public code?: number, public data?: unknown) {
    super(message);
  }
}

// ------------------------------------------------------------------ one running agent

const PROTOCOL_VERSION = 1;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

class AgentConnection {
  private next = 1;
  private pending = new Map<number, Pending>();
  private handlers = new Map<string, SessionHandler>();
  private ready: Promise<void> | null = null;
  caps: { loadSession?: boolean } = {};
  authMethods: { id: string; name?: string }[] = [];
  exited: string | null = null;
  /** Number of this start of the process; events from an older one are ignored. */
  gen = 0;

  constructor(public spec: AgentSpec, private cwd: string | null) {}

  start(): Promise<void> {
    this.ready ??= (async () => {
      const found = await invoke<string | null>("acp_find", { program: this.spec.command });
      if (!found) throw new Error(this.spec.install);
      this.gen = await invoke<number>("acp_start", { id: this.spec.id, command: this.spec.command, args: this.spec.args, cwd: this.cwd });
      const init = (await this.request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: { fs: { readTextFile: true, writeTextFile: true }, terminal: false },
        clientInfo: { name: "puirkle-ide", title: "Puirkle IDE", version: "1" },
      }, 60_000)) as { agentCapabilities?: { loadSession?: boolean }; authMethods?: { id: string; name?: string }[] };
      this.caps = init?.agentCapabilities ?? {};
      this.authMethods = init?.authMethods ?? [];
    })();
    return this.ready;
  }

  request(method: string, params: unknown, timeout = 0): Promise<unknown> {
    if (this.exited) return Promise.reject(new Error(this.exited));
    const id = this.next++;
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (timeout) timer = setTimeout(() => (this.pending.delete(id), reject(new Error(`${this.spec.name} didn't answer (${method}).`))), timeout);
      this.pending.set(id, {
        resolve: (v) => (clearTimeout(timer), resolve(v)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      void invoke("acp_send", { id: this.spec.id, line: JSON.stringify({ jsonrpc: "2.0", id, method, params }) }).catch((e) => {
        this.pending.delete(id);
        reject(new Error(String(e)));
      });
    });
  }

  notify(method: string, params: unknown) {
    void invoke("acp_send", { id: this.spec.id, line: JSON.stringify({ jsonrpc: "2.0", method, params }) }).catch(() => undefined);
  }

  private reply(id: unknown, result: unknown, error?: { code: number; message: string }) {
    const msg = error ? { jsonrpc: "2.0", id, error } : { jsonrpc: "2.0", id, result: result ?? null };
    void invoke("acp_send", { id: this.spec.id, line: JSON.stringify(msg) }).catch(() => undefined);
  }

  setHandler(sessionId: string, h: SessionHandler | null) {
    if (h) this.handlers.set(sessionId, h);
    else this.handlers.delete(sessionId);
  }

  /** A line from the agent's stdout. */
  receive(line: string) {
    let msg: { id?: number | string; method?: string; params?: Record<string, unknown>; result?: unknown; error?: { code: number; message: string; data?: unknown } };
    try {
      msg = JSON.parse(line);
    } catch {
      return; // not JSON (a log line)
    }
    if (msg.method === undefined && msg.id !== undefined) {
      const p = this.pending.get(Number(msg.id));
      if (!p) return;
      this.pending.delete(Number(msg.id));
      if (msg.error) p.reject(new RpcError(msg.error.message || "Error", msg.error.code, msg.error.data));
      else p.resolve(msg.result);
      return;
    }
    if (!msg.method) return;
    const params = msg.params ?? {};
    const h = this.handlers.get(String(params.sessionId ?? ""));
    if (msg.id === undefined) {
      if (msg.method === "session/update" && h) h.update(params.update as SessionUpdate);
      return;
    }
    void this.answer(msg.id, msg.method, params, h);
  }

  private async answer(id: number | string, method: string, params: Record<string, unknown>, h: SessionHandler | undefined) {
    try {
      if (!h) throw new RpcError("Unknown session", -32602);
      switch (method) {
        case "session/request_permission": {
          const choice = await h.permission(params.toolCall as ToolCallInfo, (params.options as PermissionOption[]) ?? []);
          return this.reply(id, { outcome: choice ? { outcome: "selected", optionId: choice } : { outcome: "cancelled" } });
        }
        case "fs/read_text_file": {
          const content = await h.readFile(String(params.path), params.line as number | undefined, params.limit as number | undefined);
          return this.reply(id, { content });
        }
        case "fs/write_text_file":
          await h.writeFile(String(params.path), String(params.content ?? ""));
          return this.reply(id, null);
      }
      this.reply(id, null, { code: -32601, message: `Puirkle IDE doesn't support ${method}` });
    } catch (e) {
      this.reply(id, null, { code: e instanceof RpcError && e.code ? e.code : -32603, message: String((e as Error)?.message ?? e) });
    }
  }

  /** The process ended: fail everything still waiting. */
  ended(code: number | null, stderr: string) {
    const tail = stderr.trim().split("\n").slice(-6).join("\n");
    this.exited = `${this.spec.name} stopped${code != null ? ` (exit code ${code})` : ""}.${tail ? `\n${tail}` : ""}`;
    for (const p of this.pending.values()) p.reject(new Error(this.exited));
    this.pending.clear();
    this.handlers.clear();
  }
}

// ------------------------------------------------------------------ agents in use

const conns = new Map<string, AgentConnection>();
let wired = false;

function wire() {
  if (wired) return;
  wired = true;
  void listen<{ id: string; gen: number; line: string }>("acp://line", (e) => {
    const c = conns.get(e.payload.id);
    if (c && c.gen === e.payload.gen) c.receive(e.payload.line);
  });
  void listen<{ id: string; gen: number; code: number | null; stderr: string }>("acp://exit", (e) => {
    const c = conns.get(e.payload.id);
    if (!c || c.gen !== e.payload.gen) return;
    conns.delete(e.payload.id);
    c.ended(e.payload.code, e.payload.stderr);
  });
}

async function connection(spec: AgentSpec, cwd: string | null): Promise<AgentConnection> {
  wire();
  let c = conns.get(spec.id);
  if (!c) {
    c = new AgentConnection(spec, cwd);
    conns.set(spec.id, c);
  }
  try {
    await c.start();
  } catch (e) {
    if (conns.get(spec.id) === c) conns.delete(spec.id);
    void invoke("acp_stop", { id: spec.id });
    throw e;
  }
  return c;
}

const isAuthError = (e: unknown) =>
  e instanceof RpcError && (e.code === -32000 || /auth|sign.?in|log.?in|credential/i.test(e.message));

/** Agent sessions by chat id (only while the agent process runs). */
const live = new Map<string, { conn: AgentConnection; sessionId: string }>();

export interface OpenResult {
  sessionId: string;
  /** False when the agent doesn't remember the earlier messages (a new session for an old chat). */
  resumed: boolean;
}

/**
 * The agent session for a chat: the one already running, the saved one loaded again (when the agent
 * can), or a new one.
 */
export async function openAgentSession(spec: AgentSpec, chatId: string, cwd: string | null, saved: string | undefined, h: SessionHandler): Promise<OpenResult> {
  const cur = live.get(chatId);
  if (cur && !cur.conn.exited && conns.get(spec.id) === cur.conn) {
    cur.conn.setHandler(cur.sessionId, h);
    return { sessionId: cur.sessionId, resumed: true };
  }
  const conn = await connection(spec, cwd);
  const dir = cwd ?? ".";
  const attempt = async (): Promise<OpenResult> => {
    if (saved && conn.caps.loadSession) {
      // Loading replays the old messages as updates; the chat already shows them, so ignore those.
      conn.setHandler(saved, { ...h, update: () => undefined });
      try {
        await conn.request("session/load", { sessionId: saved, cwd: dir, mcpServers: [] });
        conn.setHandler(saved, h);
        return { sessionId: saved, resumed: true };
      } catch (e) {
        conn.setHandler(saved, null);
        if (isAuthError(e)) throw e;
      }
    }
    const r = (await conn.request("session/new", { cwd: dir, mcpServers: [] }, 120_000)) as { sessionId: string };
    conn.setHandler(r.sessionId, h);
    return { sessionId: r.sessionId, resumed: false };
  };
  let res: OpenResult;
  try {
    res = await attempt();
  } catch (e) {
    if (!isAuthError(e)) throw e;
    // Let the agent sign in its own way (it may open the browser), then try once more.
    const method = conn.authMethods[0];
    if (!method) throw new Error(spec.signIn);
    try {
      await conn.request("authenticate", { methodId: method.id }, 300_000);
      res = await attempt();
    } catch {
      throw new Error(spec.signIn);
    }
  }
  live.set(chatId, { conn, sessionId: res.sessionId });
  return res;
}

/** Send one user message; resolves with the agent's stop reason when its turn is over. */
export async function promptAgent(chatId: string, text: string): Promise<string> {
  const cur = live.get(chatId);
  if (!cur) throw new Error("The agent session isn't open.");
  const r = (await cur.conn.request("session/prompt", { sessionId: cur.sessionId, prompt: [{ type: "text", text }] })) as { stopReason?: string };
  return r?.stopReason ?? "end_turn";
}

export function cancelAgent(chatId: string) {
  const cur = live.get(chatId);
  if (cur) cur.conn.notify("session/cancel", { sessionId: cur.sessionId });
}

/** Stop an agent's process (e.g. "Restart Antigravity"). */
export function stopAgent(spec: AgentSpec) {
  void invoke("acp_stop", { id: spec.id });
}

/** Plain text of a tool call's content, for showing in the chat. */
export function toolContentText(content: ToolContent[] | null | undefined): string {
  return (content ?? [])
    .map((c) =>
      c.type === "content" ? (c.content?.text ?? "") : c.type === "diff" ? `${c.oldText ? "Edited" : "Wrote"} ${c.path}` : "(terminal output)",
    )
    .filter(Boolean)
    .join("\n");
}
