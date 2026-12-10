// AI Chat: a tool tile on the right belt (shown once an AI is connected). The AI can look at the
// open file, read and change project files, see problems and run code (IDE tools), and use tools
// from MCP servers the user added. Changes and MCP tools ask first.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { registerTool } from "../editions";
import { getEditor, openFile } from "../workspace";
import { languageForPath } from "../monacoSetup";
import { basename } from "../ipc";
import { addAttachment, attachmentPrompt, takePendingAsk, chipLabel, matchFiles, pasteAsReference, projectFiles, removeAttachment, takeAttachments, useAttachments, type Attachment } from "./chatContext";
import { getState, setState } from "../store";
import { chatOnce, listModels, type ChatMsg, type ChatTool, type ToolCall } from "./providers";
import { ANTHROPIC_MODELS, currentConnection, guessConnectionName, sameConnection, saveConnection, setAiConfig, switchConnection, useAiConfig } from "./config";
import { callIdeTool, describeCall, IDE_TOOLS, projectRules, restoreFile, setChangeRecorder, type ToolResult } from "./ideTools";
import { callMcpTool, getMcp, setMcpConfig, useMcp } from "./mcp";
import "./chat.css";

const SYSTEM = `You are the coding assistant inside Puirkle IDE, a code editor. The user is often learning to code: be clear, friendly and short.
Use the tools to look at the user's code instead of guessing: get_open_file for what they are working on, get_problems for errors, read_file / list_files for the rest of the project.
When the user asks you to change code, change it with edit_file (small changes) or write_file (new files), then say in one or two sentences what you changed. Use run_file to check that the code works when that helps.
When you only show code, put it in a fenced code block with the language.`;

type Entry =
  | { kind: "user"; text: string; refs?: Attachment[] }
  | { kind: "ai"; text: string }
  | { kind: "tool"; label: string; result?: ToolResult; state: "asking" | "running" | "done" | "denied"; call: ToolCall; server?: string }
  | { kind: "error"; text: string }
  | { kind: "changes"; id: string; files: { path: string; before: string | null }[]; state: "kept" | "reverting" | "reverted" };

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

/** What an AI action will do, shown before the user allows it: a red/green diff for edits. */
function ChangePreview({ call }: { call: ToolCall }) {
  const a = call.args as Record<string, unknown>;
  const lines = (s: unknown, cap = 60) => {
    const l = String(s ?? "").replace(/\r\n/g, "\n").split("\n");
    return l.length > cap ? [...l.slice(0, cap), `… ${l.length - cap} more lines`] : l;
  };
  if (call.name === "edit_file")
    return (
      <pre className="chat-diff">
        {lines(a.old_text, 30).map((l, k) => <div key={`o${k}`} className="del">- {l}</div>)}
        {lines(a.new_text).map((l, k) => <div key={`n${k}`} className="add">+ {l}</div>)}
      </pre>
    );
  if (call.name === "write_file")
    return <pre className="chat-diff">{lines(a.content).map((l, k) => <div key={k} className="add">+ {l}</div>)}</pre>;
  if (call.name === "run_file") return <div className="chat-approve-note">Compiles and runs {typeof a.path === "string" ? basename(a.path) : "the open file"}, like the Run button.</div>;
  return <pre className="chat-diff">{JSON.stringify(a, null, 2).slice(0, 3000)}</pre>;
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
  const box = useRef<HTMLTextAreaElement>(null);
  const attachments = useAttachments();
  const [mention, setMention] = useState<{ query: string; files: string[]; pick: number } | null>(null);

  const [models, setModels] = useState<string[]>([]);
  useEffect(() => {
    if (ai.provider === "anthropic") return setModels(ANTHROPIC_MODELS.map((m) => m.id));
    listModels(ai).then(setModels, () => setModels([]));
  }, [ai.provider, ai.baseUrl.openai, ai.baseUrl.ollama]); // eslint-disable-line react-hooks/exhaustive-deps
  const model = ai.model[ai.provider];

  // "Fix in Chat" and other places send a message through here.
  const sendRef = useRef<(t: string) => void>(() => undefined);
  useEffect(() => {
    const go = () => {
      const p = takePendingAsk();
      if (p) sendRef.current(p);
    };
    go();
    window.addEventListener("puirkle:chat-ask", go);
    return () => window.removeEventListener("puirkle:chat-ask", go);
  }, []);

  useEffect(() => {
    const focus = () => box.current?.focus();
    window.addEventListener("puirkle:chat-focus", focus);
    return () => window.removeEventListener("puirkle:chat-focus", focus);
  }, []);

  /** Keep the @ file list in step with what is typed before the cursor. */
  const updateMention = async (value: string, caret: number) => {
    const m = /(^|\s)@([^\s@]*)$/.exec(value.slice(0, caret));
    if (!m) return setMention(null);
    const files = matchFiles(await projectFiles(), m[2]);
    setMention(files.length ? { query: m[2], files, pick: 0 } : null);
  };
  const pickMention = (file: string) => {
    const ta = box.current;
    const caret = ta?.selectionStart ?? input.length;
    const before = input.slice(0, caret).replace(/@[^\s@]*$/, "");
    setInput(before + input.slice(caret));
    addAttachment({ path: file, lang: languageForPath(file) });
    setMention(null);
    setTimeout(() => ta?.focus(), 0);
  };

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
    if ((!text.trim() && !attachments.length) || busy) return;
    setInput("");
    setMention(null);
    setBusy(true);
    stop.current = false;
    const refs = takeAttachments();
    if (!text.trim()) text = "Explain this code.";
    setEntries((es) => [...es, { kind: "user", text, refs }]);
    const file = getState().active;
    const context = refs.length ? (await attachmentPrompt(refs)) + "\n\n" : "";
    history.current.push({ role: "user", text: context + text + (file ? `\n\n(Open file: ${file})` : "") });
    const rules = await projectRules().catch(() => "");
    const system = rules ? `${SYSTEM}

The project has rules for AI. Follow them:
${rules}` : SYSTEM;
    const changed = new Map<string, string | null>();
    setChangeRecorder((p, before) => {
      if (!changed.has(p)) changed.set(p, before);
    });
    try {
      for (let step = 0; step < 25 && !stop.current; step++) {
        const { tools, route } = allTools();
        const reply = await chatOnce(system, history.current, tools);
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
      setChangeRecorder(null);
      if (changed.size)
        setEntries((es) => [...es, { kind: "changes", id: String(Date.now()), files: [...changed].map(([path, before]) => ({ path, before })), state: "kept" }]);
      setBusy(false);
    }
  }

  sendRef.current = (t: string) => void send(t);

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
            <div key={i} className="chat-msg user">
              {e.refs && e.refs.length > 0 && (
                <div className="chat-refs">
                  {e.refs.map((r) => (
                    <button key={r.id} className="chat-ref" title={r.path} onClick={() => void openFile(r.path, r.start ? { line: r.start, col: 1 } : {})}>
                      <i className={`codicon codicon-${r.start ? "code" : "file"}`} />{chipLabel(r)}
                    </button>
                  ))}
                </div>
              )}
              {e.text}
            </div>
          ) : e.kind === "ai" ? (
            <div key={i} className="chat-msg ai"><Markdown text={e.text} /></div>
          ) : e.kind === "changes" ? (
            <div key={i} className={`chat-changes ${e.state}`}>
              <div className="chat-changes-head">
                <i className={`codicon codicon-${e.state === "reverted" ? "discard" : "edit"}`} />
                <span>{e.state === "reverted" ? "Changes reverted" : `Changed ${e.files.length} file${e.files.length > 1 ? "s" : ""}`}</span>
                {e.state !== "reverted" && (
                  <button className="btn secondary" disabled={e.state === "reverting" || busy} title="Put these files back the way they were before this message"
                    onClick={async () => {
                      setEntries((es) => es.map((x) => (x.kind === "changes" && x.id === e.id ? { ...x, state: "reverting" } : x)));
                      for (const f of e.files) await restoreFile(f.path, f.before).catch(() => undefined);
                      setEntries((es) => es.map((x) => (x.kind === "changes" && x.id === e.id ? { ...x, state: "reverted" } : x)));
                      history.current.push({ role: "user", text: `(I reverted your changes to: ${e.files.map((f) => f.path).join(", ")}. Those files are back to how they were before.)` });
                      history.current.push({ role: "assistant", text: "OK, noted that the changes were reverted.", calls: [] });
                    }}>
                    <i className="codicon codicon-discard" /> Revert
                  </button>
                )}
              </div>
              <div className="chat-refs">
                {e.files.map((f) => (
                  <button key={f.path} className="chat-ref" title={f.path} onClick={() => void openFile(f.path)}>
                    <i className={`codicon codicon-${f.before === null ? "new-file" : "file"}`} />{basename(f.path)}
                  </button>
                ))}
              </div>
            </div>
          ) : e.kind === "error" ? (
            <div key={i} className="chat-msg error"><i className="codicon codicon-error" /> {e.text}</div>
          ) : (
            e.state === "asking" ? (
              <div key={i} className="chat-approve" role="group" aria-label="Approve AI action">
                <div className="chat-approve-head">
                  <i className={`codicon codicon-${e.call.name === "run_file" ? "play" : e.server ? "plug" : e.call.name === "write_file" ? "new-file" : "edit"}`} />
                  <b>{e.server ? `Use ${e.label}` : e.call.name === "run_file" ? "Run code" : e.call.name === "write_file" ? "Write file" : "Edit file"}</b>
                  {typeof e.call.args.path === "string" && <span title={e.call.args.path}>{basename(e.call.args.path)}</span>}
                </div>
                <ChangePreview call={e.call} />
                <div className="chat-approve-actions">
                  <button className="btn" autoFocus onClick={() => asks.current.get(e.call.id)?.("once")}><i className="codicon codicon-check" /> Allow</button>
                  <button className="btn secondary" onClick={() => asks.current.get(e.call.id)?.("deny")}><i className="codicon codicon-close" /> Deny</button>
                  <button className="btn secondary" title="Don't ask again for this kind of action" onClick={() => asks.current.get(e.call.id)?.("always")}>Always allow</button>
                </div>
              </div>
            ) :
            <details key={i} className={`chat-tool ${e.state} ${e.result?.isError ? "bad" : ""}`}>
              <summary>
                <i className={`codicon codicon-${e.state === "running" ? "loading codicon-modifier-spin" : e.state === "denied" ? "circle-slash" : e.result?.isError ? "warning" : "check"}`} />
                <span>{e.label}{e.state === "denied" ? " (denied)" : ""}</span>
              </summary>
              {Object.keys(e.call.args).length > 0 && <pre className="chat-args">{JSON.stringify(e.call.args, null, 2).slice(0, 4000)}</pre>}
              {e.result && <pre className="chat-result">{e.result.text.slice(0, 6000)}</pre>}
            </details>
          ),
        )}
        {busy && <div className="chat-thinking"><i className="codicon codicon-loading codicon-modifier-spin" /> Thinking…</div>}
      </div>
      <div className="chat-input">
        {mention && (
          <div className="chat-mention" role="listbox" aria-label="Files">
            {mention.files.map((f, i) => (
              <button key={f} role="option" aria-selected={i === mention.pick} className={i === mention.pick ? "on" : ""}
                onMouseDown={(ev) => (ev.preventDefault(), pickMention(f))}>
                <i className="codicon codicon-file" /><b>{basename(f)}</b><span>{f.slice((getState().root ?? "").length + 1)}</span>
              </button>
            ))}
          </div>
        )}
        {attachments.length > 0 && (
          <div className="chat-refs">
            {attachments.map((a) => (
              <span key={a.id} className="chat-ref" title={a.path}>
                <i className={`codicon codicon-${a.start ? "code" : "file"}`} />{chipLabel(a)}
                <button aria-label={`Remove ${chipLabel(a)}`} onClick={() => removeAttachment(a.id)}><i className="codicon codicon-close" /></button>
              </span>
            ))}
          </div>
        )}
        <textarea
          ref={box}
          value={input}
          rows={3}
          placeholder="Ask the AI… @ adds a file, Ctrl+L adds selected code"
          onChange={(e) => (setInput(e.target.value), void updateMention(e.target.value, e.target.selectionStart))}
          onPaste={(e) => {
            if (pasteAsReference(e.clipboardData.getData("text/plain"))) e.preventDefault();
          }}
          onBlur={() => setTimeout(() => setMention(null), 150)}
          onKeyDown={(e) => {
            if (mention) {
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                const n = mention.files.length;
                setMention({ ...mention, pick: (mention.pick + (e.key === "ArrowDown" ? 1 : n - 1)) % n });
                return;
              }
              if (e.key === "Enter" || e.key === "Tab") {
                e.preventDefault();
                pickMention(mention.files[mention.pick]);
                return;
              }
              if (e.key === "Escape") {
                e.preventDefault();
                setMention(null);
                return;
              }
            }
            if (e.key === "Backspace" && !input && attachments.length) {
              removeAttachment(attachments[attachments.length - 1].id);
              return;
            }
            if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              void send(input);
            }
          }}
        />
        <div className="chat-input-bar">
          <select className="chat-model" value={`m:${model}`} title="Model and connection" aria-label="Model"
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith("m:")) return setAiConfig((c) => ({ model: { ...c.model, [c.provider]: v.slice(2) } }));
              const conn = ai.connections.find((c) => `c:${c.name}` === v);
              if (!conn) return;
              // Keep the connection being left so it can be picked again.
              const cur = currentConnection(ai);
              if (!ai.connections.some((c) => sameConnection(c, cur))) saveConnection(guessConnectionName(ai));
              switchConnection(conn);
            }}>
            <optgroup label={ai.connections.find((c) => sameConnection(c, currentConnection(ai)))?.name ?? guessConnectionName(ai)}>
              {!models.includes(model) && <option value={`m:${model}`}>{model || "Choose a model"}</option>}
              {models.map((m) => <option key={m} value={`m:${m}`}>{m}</option>)}
            </optgroup>
            {ai.connections.filter((c) => !sameConnection(c, currentConnection(ai))).length > 0 && (
              <optgroup label="Switch to">
                {ai.connections.filter((c) => !sameConnection(c, currentConnection(ai))).map((c) => (
                  <option key={c.name} value={`c:${c.name}`}>{c.name}{c.model ? ` · ${c.model}` : ""}</option>
                ))}
              </optgroup>
            )}
          </select>
          <span className="chat-meta" title={mcpReady.map((s) => `${s.name}: ${s.tools.length} tools`).join("\n")}>
            {mcpReady.length ? `MCP: ${mcpReady.length} server${mcpReady.length > 1 ? "s" : ""}` : ""}
          </span>
          <button className="icon-btn" title="New chat" aria-label="New chat" onClick={clear} disabled={busy}><i className="codicon codicon-clear-all" /></button>
          {busy ? (
            <button className="btn secondary" onClick={() => ((stop.current = true), asks.current.forEach((r) => r("deny")))}>Stop</button>
          ) : (
            <button className="btn" disabled={!input.trim() && !attachments.length} onClick={() => void send(input)}>Send</button>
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
