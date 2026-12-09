// AI Chat: a tool tile on the right belt (shown once an AI is connected). The AI can look at the
// open file, read and change project files, see problems and run code (IDE tools), and use tools
// from MCP servers the user added. Changes and MCP tools ask first.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { registerTool } from "../editions";
import { getEditor } from "../workspace";
import { getState, setState } from "../store";
import { chatOnce, type ChatMsg, type ChatTool, type ToolCall } from "./providers";
import { useAiConfig } from "./config";
import { callIdeTool, describeCall, IDE_TOOLS, type ToolResult } from "./ideTools";
import { callMcpTool, getMcp, setMcpConfig, useMcp } from "./mcp";
import "./chat.css";

const SYSTEM = `You are the coding assistant inside Puirkle IDE, a code editor. The user is often learning to code: be clear, friendly and short.
Use the tools to look at the user's code instead of guessing: get_open_file for what they are working on, get_problems for errors, read_file / list_files for the rest of the project.
When the user asks you to change code, change it with edit_file (small changes) or write_file (new files), then say in one or two sentences what you changed. Use run_file to check that the code works when that helps.
When you only show code, put it in a fenced code block with the language.`;

type Entry =
  | { kind: "user"; text: string }
  | { kind: "ai"; text: string }
  | { kind: "tool"; label: string; result?: ToolResult; state: "asking" | "running" | "done" | "denied"; call: ToolCall; server?: string }
  | { kind: "error"; text: string };

/** Tool name the model sees for an MCP tool: server__tool (letters, digits, _ and - only). */
const mcpName = (server: string, tool: string) => `${server}__${tool}`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64);

function allTools(): { tools: ChatTool[]; route: Map<string, { server?: string; tool: string; changes: boolean }> } {
  const route = new Map<string, { server?: string; tool: string; changes: boolean }>();
  const tools: ChatTool[] = [];
  for (const t of IDE_TOOLS) {
    tools.push({ name: t.name, description: t.description, inputSchema: t.inputSchema });
    route.set(t.name, { tool: t.name, changes: !!t.changes });
  }
  for (const s of getMcp().servers) {
    if (s.status !== "ready") continue;
    for (const t of s.tools) {
      const name = mcpName(s.name, t.name);
      tools.push({ name, description: `[${s.name}] ${t.description ?? t.name}`.slice(0, 1000), inputSchema: { type: "object", ...(t.inputSchema ?? {}) } });
      route.set(name, { server: s.name, tool: t.name, changes: true });
    }
  }
  return { tools, route };
}

// ------------------------------------------------------------------ tiny, safe markdown

function inline(text: string, key: string): ReactNode[] {
  return text.split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g).map((p, i) =>
    p.startsWith("`") && p.endsWith("`") && p.length > 1 ? (
      <code key={`${key}-${i}`}>{p.slice(1, -1)}</code>
    ) : p.startsWith("**") && p.endsWith("**") && p.length > 3 ? (
      <b key={`${key}-${i}`}>{p.slice(2, -2)}</b>
    ) : (
      p
    ),
  );
}

function insertIntoEditor(code: string) {
  const ed = getEditor();
  const sel = ed?.getSelection();
  if (!ed || !sel || !ed.getModel()) return;
  ed.pushUndoStop();
  ed.executeEdits("ai-chat", [{ range: sel, text: code, forceMoveMarkers: true }]);
  ed.pushUndoStop();
  ed.focus();
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="chat-code">
      <div className="chat-code-bar">
        <span>{lang || "code"}</span>
        <button onClick={() => (void navigator.clipboard.writeText(code), setCopied(true), setTimeout(() => setCopied(false), 1200))}>
          <i className={`codicon codicon-${copied ? "check" : "copy"}`} /> {copied ? "Copied" : "Copy"}
        </button>
        <button onClick={() => insertIntoEditor(code)} title="Put this code at the cursor (replaces the selection)">
          <i className="codicon codicon-insert" /> Insert
        </button>
      </div>
      <pre>{code}</pre>
    </div>
  );
}

function Markdown({ text }: { text: string }) {
  const out: ReactNode[] = [];
  const parts = text.split(/```([\w+#.-]*)[^\n]*\n([\s\S]*?)(?:```|$)/g);
  for (let i = 0; i < parts.length; i += 3) {
    const prose = parts[i];
    prose
      .split(/\n{2,}/)
      .filter((p) => p.trim())
      .forEach((para, j) => {
        const lines = para.split("\n");
        if (lines.every((l) => /^\s*([-*]|\d+\.)\s/.test(l)))
          out.push(<ul key={`${i}-${j}`}>{lines.map((l, k) => <li key={k}>{inline(l.replace(/^\s*([-*]|\d+\.)\s/, ""), `${i}-${j}-${k}`)}</li>)}</ul>);
        else if (/^#{1,4}\s/.test(para)) out.push(<h4 key={`${i}-${j}`}>{inline(para.replace(/^#+\s/, ""), `${i}-${j}`)}</h4>);
        else out.push(<p key={`${i}-${j}`}>{lines.flatMap((l, k) => (k ? [<br key={`br${k}`} />, ...inline(l, `${i}-${j}-${k}`)] : inline(l, `${i}-${j}-${k}`)))}</p>);
      });
    if (i + 2 < parts.length) out.push(<CodeBlock key={`c${i}`} lang={parts[i + 1]} code={parts[i + 2].replace(/\n$/, "")} />);
  }
  return <>{out}</>;
}

// ------------------------------------------------------------------ panel

function ChatPanel() {
  const ai = useAiConfig();
  const mcp = useMcp();
  const [entries, setEntries] = useState<Entry[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const history = useRef<ChatMsg[]>([]);
  const stop = useRef(false);
  const asks = useRef(new Map<string, (r: "once" | "always" | "deny") => void>());
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [entries]);

  const update = (id: string, p: Partial<Extract<Entry, { kind: "tool" }>>) =>
    setEntries((es) => es.map((e) => (e.kind === "tool" && e.call.id === id ? { ...e, ...p } : e)));

  const ask = (call: ToolCall) => new Promise<"once" | "always" | "deny">((res) => asks.current.set(call.id, res));

  async function runTool(call: ToolCall, route: ReturnType<typeof allTools>["route"]): Promise<ToolResult> {
    const r = route.get(call.name);
    const label = r?.server ? `${r.server}: ${r.tool}` : describeCall(call.name, call.args);
    setEntries((es) => [...es, { kind: "tool", label, call, server: r?.server, state: "running" }]);
    if (!r) {
      const res = { text: `There is no tool called ${call.name}.`, isError: true };
      update(call.id, { state: "done", result: res });
      return res;
    }
    const key = r.server ? `${r.server}/${r.tool}` : r.tool;
    if (r.changes && !getMcp().config.allowed.includes(key)) {
      update(call.id, { state: "asking" });
      const answer = await ask(call);
      asks.current.delete(call.id);
      if (answer === "deny") {
        update(call.id, { state: "denied" });
        return { text: "The user did not allow this.", isError: true };
      }
      if (answer === "always") setMcpConfig({ allowed: [...getMcp().config.allowed, key] });
      update(call.id, { state: "running" });
    }
    const res = r.server ? await callMcpTool(r.server, r.tool, call.args) : await callIdeTool(r.tool, call.args);
    update(call.id, { state: "done", result: res });
    return res;
  }

  async function send(text: string) {
    if (!text.trim() || busy) return;
    setInput("");
    setBusy(true);
    stop.current = false;
    setEntries((es) => [...es, { kind: "user", text }]);
    const file = getState().active;
    history.current.push({ role: "user", text: file ? `${text}\n\n(Open file: ${file})` : text });
    try {
      for (let step = 0; step < 25 && !stop.current; step++) {
        const { tools, route } = allTools();
        const reply = await chatOnce(SYSTEM, history.current, tools);
        history.current.push({ role: "assistant", text: reply.text, calls: reply.calls, raw: reply.raw, provider: reply.provider });
        if (reply.text.trim()) setEntries((es) => [...es, { kind: "ai", text: reply.text }]);
        if (!reply.calls.length) break;
        const results = [];
        for (const c of reply.calls) {
          const r = stop.current ? { text: "Stopped by the user.", isError: true } : await runTool(c, route);
          results.push({ id: c.id, name: c.name, text: r.text, isError: r.isError });
        }
        history.current.push({ role: "tool", results });
      }
    } catch (e) {
      setEntries((es) => [...es, { kind: "error", text: String((e as Error)?.message ?? e) }]);
      // Drop a dangling user turn so the next message still works.
      const last = history.current[history.current.length - 1];
      if (last?.role === "user") history.current.pop();
    } finally {
      setBusy(false);
    }
  }

  const clear = () => {
    history.current = [];
    setEntries([]);
    asks.current.forEach((r) => r("deny"));
  };

  if (!ai.enabled)
    return (
      <div className="chat-empty">
        <p>Connect an AI to chat about your code.</p>
        <button className="btn" onClick={() => window.dispatchEvent(new Event("puirkle:open-ai-settings"))}>Set up AI</button>
      </div>
    );

  const mcpReady = mcp.servers.filter((s) => s.status === "ready");
  return (
    <div className="chat">
      <div className="chat-list" ref={list}>
        {!entries.length && (
          <div className="chat-hello">
            <p>Ask about your code. I can read the open file, see errors, change files and run your program.</p>
            {["Explain this file", "Why doesn't this run?", "Fix the errors in this file", "Add comments to this code"].map((s) => (
              <button key={s} className="chat-chip" onClick={() => void send(s)}>{s}</button>
            ))}
          </div>
        )}
        {entries.map((e, i) =>
          e.kind === "user" ? (
            <div key={i} className="chat-msg user">{e.text}</div>
          ) : e.kind === "ai" ? (
            <div key={i} className="chat-msg ai"><Markdown text={e.text} /></div>
          ) : e.kind === "error" ? (
            <div key={i} className="chat-msg error"><i className="codicon codicon-error" /> {e.text}</div>
          ) : (
            <details key={i} className={`chat-tool ${e.state} ${e.result?.isError ? "bad" : ""}`}>
              <summary>
                <i className={`codicon codicon-${e.state === "running" ? "loading codicon-modifier-spin" : e.state === "asking" ? "question" : e.state === "denied" ? "circle-slash" : e.result?.isError ? "warning" : "check"}`} />
                <span>{e.label}</span>
              </summary>
              {e.state === "asking" && (
                <div className="chat-ask">
                  <span>{e.server ? `Let the AI use ${e.label}?` : `Let the AI ${e.call.name === "run_file" ? "run code" : "change this file"}?`}</span>
                  <button className="btn" onClick={() => asks.current.get(e.call.id)?.("once")}>Allow</button>
                  <button className="btn secondary" onClick={() => asks.current.get(e.call.id)?.("always")}>Always</button>
                  <button className="btn secondary" onClick={() => asks.current.get(e.call.id)?.("deny")}>Deny</button>
                </div>
              )}
              {Object.keys(e.call.args).length > 0 && <pre className="chat-args">{JSON.stringify(e.call.args, null, 2).slice(0, 4000)}</pre>}
              {e.result && <pre className="chat-result">{e.result.text.slice(0, 6000)}</pre>}
            </details>
          ),
        )}
        {busy && <div className="chat-thinking"><i className="codicon codicon-loading codicon-modifier-spin" /> Thinking…</div>}
      </div>
      <div className="chat-input">
        <textarea
          value={input}
          rows={3}
          placeholder="Ask the AI… (Enter sends, Shift+Enter new line)"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
        />
        <div className="chat-input-bar">
          <span className="chat-meta" title={mcpReady.map((s) => `${s.name}: ${s.tools.length} tools`).join("\n")}>
            {mcpReady.length ? `MCP: ${mcpReady.length} server${mcpReady.length > 1 ? "s" : ""}` : ""}
          </span>
          <button className="icon-btn" title="New chat" aria-label="New chat" onClick={clear} disabled={busy}><i className="codicon codicon-clear-all" /></button>
          {busy ? (
            <button className="btn secondary" onClick={() => ((stop.current = true), asks.current.forEach((r) => r("deny")))}>Stop</button>
          ) : (
            <button className="btn" disabled={!input.trim()} onClick={() => void send(input)}>Send</button>
          )}
        </div>
      </div>
    </div>
  );
}

registerTool({ id: "ai.chat", title: "AI Chat", label: "AI Chat", icon: "sparkle", component: ChatPanel });

export function openChat() {
  setState({ rightTool: "ai.chat" });
}
