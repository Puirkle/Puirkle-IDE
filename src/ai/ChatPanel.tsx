// AI Chat: a tool tile on the right belt (shown once an AI is connected). The AI can look at the
// open file, read and change project files, see problems and run code (IDE tools), and use tools
// from MCP servers the user added. Changes and MCP tools ask first.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { registerTool } from "../editions";
import { getEditor, openFile } from "../workspace";
import { languageForPath } from "../monacoSetup";
import { basename } from "../ipc";
import { addAttachment, attachmentPrompt, takePendingAsk, chipLabel, matchFiles, pasteAsReference, projectFiles, removeAttachment, takeAttachments, useAttachments, type Attachment } from "./chatContext";
import { getState, setState, useStore } from "../store";
import { chatOnce, listModels, type ChatMsg, type ChatTool, type ToolCall } from "./providers";
import { ANTHROPIC_MODELS, currentConnection, guessConnectionName, sameConnection, saveConnection, setAiConfig, switchConnection, useAiConfig } from "./config";
import { callIdeTool, describeCall, IDE_TOOLS, projectRules, restoreFile, setChangeRecorder, type ToolResult } from "./ideTools";
import { callMcpTool, getMcp, setMcpConfig, useMcp } from "./mcp";
import { currentSessionId, deleteSession, getSession, newSession, openSession, pushHistory, setBusy, setEntries, updateSession, useChats, whenAgo, type Entry } from "./chatSessions";
import { AGENTS, agentById, cancelAgent, openAgentSession, promptAgent, toolContentText, type AgentSpec, type PermissionOption, type ToolCallInfo } from "./acp";
import "./chat.css";

const SYSTEM = `You are the coding assistant inside Puirkle IDE, a code editor. The user is often learning to code: be clear, friendly and short.
Use the tools to look at the user's code instead of guessing: get_open_file for what they are working on, get_problems for errors, read_file / list_files for the rest of the project.
When the user asks you to change code, change it with edit_file (small changes) or write_file (new files), then say in one or two sentences what you changed. Use run_file to check that the code works when that helps.
When you only show code, put it in a fenced code block with the language.`;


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
  if (typeof a.command === "string" || Array.isArray(a.command))
    return <pre className="chat-diff"><div>$ {Array.isArray(a.command) ? a.command.join(" ") : a.command}</div></pre>;
  if (call.name === "run_file") return <div className="chat-approve-note">Compiles and runs {typeof a.path === "string" ? basename(a.path) : "the open file"}, like the Run button.</div>;
  return <pre className="chat-diff">{JSON.stringify(a, null, 2).slice(0, 3000)}</pre>;
}

// ------------------------------------------------------------------ chat loop
// Runs outside the panel, so closing the panel or switching chats doesn't stop or lose a turn.

/** Waiting Allow / Deny answers, by tool call id. */
const asks = new Map<string, (r: "once" | "always" | "deny") => void>();
const stopped = new Set<string>();

export function answerAsk(callId: string, r: "once" | "always" | "deny") {
  asks.get(callId)?.(r);
}

function stopChat(sid: string) {
  stopped.add(sid);
  if (getSession(sid)?.agent) cancelAgent(sid);
  const s = getSession(sid);
  for (const e of s?.entries ?? []) if (e.kind === "tool" && e.state === "asking") answerAsk(e.call.id, "deny");
}

const updateTool = (sid: string, id: string, p: Partial<Extract<Entry, { kind: "tool" }>>) =>
  setEntries(sid, (es) => es.map((e) => (e.kind === "tool" && e.call.id === id ? { ...e, ...p } : e)));

async function runTool(sid: string, call: ToolCall, route: ReturnType<typeof allTools>["route"]): Promise<ToolResult> {
  const r = route.get(call.name);
  const label = r?.server ? `${r.server}: ${r.tool}` : describeCall(call.name, call.args);
  setEntries(sid, (es) => [...es, { kind: "tool", label, call, server: r?.server, state: "running" }]);
  if (!r) {
    const res = { text: `There is no tool called ${call.name}.`, isError: true };
    updateTool(sid, call.id, { state: "done", result: res });
    return res;
  }
  const key = r.server ? `${r.server}/${r.tool}` : r.tool;
  if (r.changes && !getMcp().config.allowed.includes(key)) {
    updateTool(sid, call.id, { state: "asking" });
    const answer = await new Promise<"once" | "always" | "deny">((res) => asks.set(call.id, res));
    asks.delete(call.id);
    if (answer === "deny") {
      updateTool(sid, call.id, { state: "denied" });
      return { text: "The user did not allow this.", isError: true };
    }
    if (answer === "always") setMcpConfig({ allowed: [...getMcp().config.allowed, key] });
    updateTool(sid, call.id, { state: "running" });
  }
  const res = r.server ? await callMcpTool(r.server, r.tool, call.args) : await callIdeTool(r.tool, call.args);
  updateTool(sid, call.id, { state: "done", result: res });
  return res;
}

const running = new Set<string>();

async function sendIn(sid: string, text: string, refs: Attachment[]) {
  if (running.has(sid)) return;
  running.add(sid);
  setBusy(sid, true);
  stopped.delete(sid);
  if (!text.trim()) text = "Explain this code.";
  setEntries(sid, (es) => [...es, { kind: "user", text, refs }]);
  const file = getState().active;
  const context = refs.length ? (await attachmentPrompt(refs)) + "\n\n" : "";
  pushHistory(sid, { role: "user", text: context + text + (file ? `\n\n(Open file: ${file})` : "") });
  const rules = await projectRules().catch(() => "");
  const system = rules ? `${SYSTEM}\n\nThe project has rules for AI. Follow them:\n${rules}` : SYSTEM;
  const changed = new Map<string, string | null>();
  setChangeRecorder((p, before) => {
    if (!changed.has(p)) changed.set(p, before);
  });
  try {
    for (let step = 0; step < 25 && !stopped.has(sid); step++) {
      const { tools, route } = allTools();
      const reply = await chatOnce(system, getSession(sid)?.history ?? [], tools);
      pushHistory(sid, { role: "assistant", text: reply.text, calls: reply.calls, raw: reply.raw, provider: reply.provider });
      if (reply.text.trim()) setEntries(sid, (es) => [...es, { kind: "ai", text: reply.text }]);
      if (!reply.calls.length) break;
      const results = [];
      for (const c of reply.calls) {
        const r = stopped.has(sid) ? { text: "Stopped by the user.", isError: true } : await runTool(sid, c, route);
        results.push({ id: c.id, name: c.name, text: r.text, isError: r.isError });
      }
      pushHistory(sid, { role: "tool", results });
    }
  } catch (e) {
    setEntries(sid, (es) => [...es, { kind: "error", text: String((e as Error)?.message ?? e) }]);
    // Drop a dangling user turn so the next message still works.
    updateSession(sid, (s) => (s.history[s.history.length - 1]?.role === "user" ? { history: s.history.slice(0, -1) } : {}));
  } finally {
    setChangeRecorder(null);
    if (changed.size)
      setEntries(sid, (es) => [...es, { kind: "changes", id: String(Date.now()), files: [...changed].map(([path, before]) => ({ path, before })), state: "kept" }]);
    running.delete(sid);
    setBusy(sid, false);
  }
}

// ------------------------------------------------------------------ outside agents (ACP)

/** What the agent's step would do, in the form the approval card can preview. */
function previewCall(t: ToolCallInfo): { name: string; args: Record<string, unknown> } {
  const diff = (t.content ?? []).find((c) => c.type === "diff");
  if (diff && diff.type === "diff")
    return diff.oldText
      ? { name: "edit_file", args: { path: diff.path, old_text: diff.oldText, new_text: diff.newText } }
      : { name: "write_file", args: { path: diff.path, content: diff.newText } };
  const raw = t.rawInput && typeof t.rawInput === "object" ? (t.rawInput as Record<string, unknown>) : {};
  return { name: t.kind ?? "tool", args: raw };
}

/** Earlier messages of a chat, for an agent that starts without them. */
function recap(sid: string): string {
  const lines = (getSession(sid)?.entries ?? [])
    .filter((e): e is Extract<Entry, { kind: "user" | "ai" }> => e.kind === "user" || e.kind === "ai")
    .map((e) => `${e.kind === "user" ? "User" : "You"}: ${e.text}`);
  const text = lines.join("\n\n");
  return text.length > 8000 ? "…" + text.slice(-8000) : text;
}

async function sendToAgent(sid: string, spec: AgentSpec, text: string, refs: Attachment[]) {
  if (running.has(sid)) return;
  running.add(sid);
  setBusy(sid, true);
  stopped.delete(sid);
  if (!text.trim()) text = "Explain this code.";
  const earlier = recap(sid);
  setEntries(sid, (es) => [...es, { kind: "user", text, refs }]);
  const changed = new Map<string, string | null>();
  setChangeRecorder((p, before) => {
    if (!changed.has(p)) changed.set(p, before);
  });
  // Agent messages arrive in pieces: keep adding to the same bubble until something else comes in.
  let streaming = false;
  const say = (chunk: string) => {
    if (!chunk) return;
    const more = streaming;
    streaming = true;
    setEntries(sid, (es) => {
      const last = es[es.length - 1];
      return more && last?.kind === "ai" ? [...es.slice(0, -1), { kind: "ai", text: last.text + chunk }] : [...es, { kind: "ai", text: chunk }];
    });
  };
  // Agents may reuse step ids in later turns: keep each turn's steps apart.
  const turn = Date.now().toString(36);
  const key = (toolCallId: string) => `${turn}:${toolCallId}`;
  const hasTool = (id: string) => getSession(sid)?.entries.some((e) => e.kind === "tool" && e.call.id === id);
  const showTool = (t: ToolCallInfo) => {
    const id = key(t.toolCallId);
    streaming = false;
    const state = t.status === "completed" || t.status === "failed" ? "done" : "running";
    const out = toolContentText(t.content);
    const result = state === "done" || out ? { text: out || (t.status === "failed" ? "Failed." : "Done."), isError: t.status === "failed" } : undefined;
    if (!hasTool(id)) {
      const p = previewCall(t);
      setEntries(sid, (es) => [...es, { kind: "tool", label: t.title || p.name, server: spec.name, state, result, call: { id, name: p.name, args: p.args } }]);
    } else {
      updateTool(sid, id, { ...(t.title ? { label: t.title } : {}), ...(t.status ? { state } : {}), ...(result ? { result } : {}) });
    }
  };
  const root = getState().root;
  try {
    const opened = await openAgentSession(spec, sid, root, getSession(sid)?.agentSession, {
      update: (u) => {
        if (stopped.has(sid) && u.sessionUpdate !== "tool_call_update") return;
        if (u.sessionUpdate === "agent_message_chunk") say((u.content as { text?: string })?.text ?? "");
        else if (u.sessionUpdate === "tool_call" || u.sessionUpdate === "tool_call_update") showTool(u as unknown as ToolCallInfo);
      },
      permission: async (t: ToolCallInfo, options: PermissionOption[]) => {
        streaming = false;
        if (stopped.has(sid)) return null;
        const p = previewCall(t);
        const id = key(t.toolCallId);
        const call = { id, name: p.name, args: p.args };
        if (hasTool(id)) updateTool(sid, id, { state: "asking", call, ...(t.title ? { label: t.title } : {}) });
        else setEntries(sid, (es) => [...es, { kind: "tool", label: t.title || p.name, server: spec.name, state: "asking", call }]);
        const answer = await new Promise<"once" | "always" | "deny">((res) => asks.set(id, res));
        asks.delete(id);
        const pick = (...kinds: PermissionOption["kind"][]) => kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean)?.optionId ?? null;
        const choice = answer === "deny" ? pick("reject_once", "reject_always") : answer === "always" ? pick("allow_always", "allow_once") : pick("allow_once", "allow_always");
        updateTool(sid, id, { state: answer === "deny" ? "denied" : "running" });
        return choice;
      },
      readFile: async (path, line, limit) => {
        const r = await callIdeTool("read_file", { path });
        if (r.isError) throw new Error(r.text);
        if (!line && !limit) return r.text;
        const all = r.text.split("\n");
        const from = Math.max(0, (line ?? 1) - 1);
        return all.slice(from, limit ? from + limit : undefined).join("\n");
      },
      writeFile: async (path, content) => {
        const r = await callIdeTool("write_file", { path, content });
        if (r.isError) throw new Error(r.text);
      },
    });
    updateSession(sid, () => ({ agentSession: opened.sessionId }));
    const context = refs.length ? (await attachmentPrompt(refs)) + "\n\n" : "";
    // Only a real file (not a tab like Settings or Welcome).
    const active = getState().active;
    const file = active && /^([a-z]:[\\/]|\\\\|\/)/i.test(active) ? active : null;
    const before = !opened.resumed && earlier ? `(Earlier in this chat, before you joined:\n${earlier}\n)\n\n` : "";
    const reason = await promptAgent(sid, before + context + text + (file ? `\n\n(Open file in Puirkle IDE: ${file})` : ""));
    if (reason === "refusal") setEntries(sid, (es) => [...es, { kind: "error", text: `${spec.name} declined to answer this.` }]);
    else if (reason === "max_tokens" || reason === "max_turn_requests") setEntries(sid, (es) => [...es, { kind: "error", text: `${spec.name} stopped early (${reason.replace(/_/g, " ")}). Say "continue" to go on.` }]);
  } catch (e) {
    setEntries(sid, (es) => [...es, { kind: "error", text: String((e as Error)?.message ?? e) }]);
  } finally {
    setChangeRecorder(null);
    for (const e of getSession(sid)?.entries ?? []) if (e.kind === "tool" && e.state === "asking") answerAsk(e.call.id, "deny");
    setEntries(sid, (es) => es.map((x) => (x.kind === "tool" && x.state === "running" ? { ...x, state: "done" } : x)));
    if (changed.size)
      setEntries(sid, (es) => [...es, { kind: "changes", id: String(Date.now()), files: [...changed].map(([path, before]) => ({ path, before })), state: "kept" }]);
    running.delete(sid);
    setBusy(sid, false);
  }
}

/** Use an outside agent (or, with null, the AI from Settings) in the open chat; a chat with messages starts fresh. */
function setChatAgent(root: string | null, sid: string, agent: string | null) {
  const s = getSession(sid);
  if ((s?.agent ?? null) === agent) return;
  const target = s?.entries.length ? newSession(root) : sid;
  updateSession(target, () => ({ agent: agent ?? undefined, agentSession: undefined }));
}

async function revertChanges(sid: string, changeId: string) {
  const e = getSession(sid)?.entries.find((x) => x.kind === "changes" && x.id === changeId);
  if (!e || e.kind !== "changes") return;
  const mark = (state: "reverting" | "reverted") =>
    setEntries(sid, (es) => es.map((x) => (x.kind === "changes" && x.id === changeId ? { ...x, state } : x)));
  mark("reverting");
  for (const f of e.files) await restoreFile(f.path, f.before).catch(() => undefined);
  mark("reverted");
  pushHistory(
    sid,
    { role: "user", text: `(I reverted your changes to: ${e.files.map((f) => f.path).join(", ")}. Those files are back to how they were before.)` },
    { role: "assistant", text: "OK, noted that the changes were reverted.", calls: [] },
  );
}

// ------------------------------------------------------------------ panel

function ChatHistory({ root, current, onClose }: { root: string | null; current: string; onClose: () => void }) {
  const chats = useChats();
  const mine = chats.sessions.filter((s) => s.root === root && (s.entries.length || s.id === current)).sort((a, b) => b.updated - a.updated);
  return (
    <div className="chat-history" role="dialog" aria-label="Chat history">
      <div className="chat-history-head">
        <b>Chats in this project</b>
        <button className="icon-btn" aria-label="Close" onClick={onClose}><i className="codicon codicon-close" /></button>
      </div>
      {!mine.length && <p className="chat-history-empty">No saved chats yet.</p>}
      {mine.map((s) => (
        <div key={s.id} className={`chat-history-row${s.id === current ? " on" : ""}`}>
          <button className="chat-history-open" onClick={() => (openSession(s.id), onClose())} title={s.title}>
            {chats.busy.includes(s.id) ? <i className="codicon codicon-loading codicon-modifier-spin" /> : <i className="codicon codicon-comment-discussion" />}
            <span className="chat-history-title">{s.title}</span>
            <span className="chat-history-when">{whenAgo(s.updated)}</span>
          </button>
          <button className="icon-btn" aria-label={`Delete ${s.title}`} title="Delete chat" disabled={chats.busy.includes(s.id)}
            onClick={() => {
              if (s.id === current) newSession(root);
              deleteSession(s.id);
            }}>
            <i className="codicon codicon-trash" />
          </button>
        </div>
      ))}
    </div>
  );
}

function ChatPanel() {
  const ai = useAiConfig();
  const mcp = useMcp();
  const chats = useChats();
  const root = useStore((s) => s.root);
  const sid = currentSessionId(root);
  const session = chats.sessions.find((s) => s.id === sid);
  const entries = session?.entries ?? [];
  const busy = chats.busy.includes(sid);
  const [input, setInput] = useState("");
  const [showHistory, setShowHistory] = useState(false);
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
  }, [entries, sid]);

  function send(text: string) {
    if ((!text.trim() && !attachments.length) || busy) return;
    setInput("");
    setMention(null);
    const agent = agentById(session?.agent);
    void (agent ? sendToAgent(sid, agent, text, takeAttachments()) : sendIn(sid, text, takeAttachments()));
  }

  sendRef.current = (t: string) => send(t);

  const agent = agentById(session?.agent);
  if (!ai.enabled && !agent)
    return (
      <div className="chat-empty">
        <p>Connect an AI to chat about your code.</p>
        <button className="btn" onClick={() => window.dispatchEvent(new Event("puirkle:open-ai-settings"))}>Set up AI</button>
        {AGENTS.map((a) => (
          <button key={a.id} className="btn secondary" onClick={() => setChatAgent(root, sid, a.id)}
            title={`Chat with ${a.name}'s own agent, on your ${a.name} account`}>
            Use {a.name}
          </button>
        ))}
      </div>
    );

  const mcpReady = mcp.servers.filter((s) => s.status === "ready");
  return (
    <div className="chat">
      <div className="chat-top">
        <button className="chat-top-title" onClick={() => setShowHistory((v) => !v)} title="Chat history" aria-expanded={showHistory}>
          <i className="codicon codicon-history" />
          <span>{session?.entries.length ? session.title : "New chat"}</span>
          <i className="codicon codicon-chevron-down" />
        </button>
        <button className="icon-btn" title="New chat" aria-label="New chat" onClick={() => (newSession(root), setShowHistory(false), box.current?.focus())}>
          <i className="codicon codicon-add" />
        </button>
      </div>
      {showHistory && <ChatHistory root={root} current={sid} onClose={() => setShowHistory(false)} />}
      <div className="chat-list" ref={list}>
        {!entries.length && (
          <div className="chat-hello">
            <p>{agent
              ? `${agent.name} answers in this chat, on your own ${agent.name} account. It can read and change your project's files; Puirkle asks you before it changes anything.`
              : "Ask about your code. I can read the open file, see errors, change files and run your program."}</p>
            {["Explain this file", "Why doesn't this run?", "Fix the errors in this file", "Add comments to this code"].map((s) => (
              <button key={s} className="chat-chip" onClick={() => send(s)}>{s}</button>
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
                    onClick={() => void revertChanges(sid, e.id)}>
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
            <div key={i} className="chat-msg error"><i className="codicon codicon-error" /> {inline(e.text, `err${i}`)}</div>
          ) : (
            e.state === "asking" ? (
              <div key={i} className="chat-approve" role="group" aria-label="Approve AI action">
                <div className="chat-approve-head">
                  <i className={`codicon codicon-${e.call.name === "run_file" ? "play" : e.server ? "plug" : e.call.name === "write_file" ? "new-file" : "edit"}`} />
                  <b>{agentById(session?.agent)?.name === e.server ? `${e.server}: ${e.label}` : e.server ? `Use ${e.label}` : e.call.name === "run_file" ? "Run code" : e.call.name === "write_file" ? "Write file" : "Edit file"}</b>
                  {typeof e.call.args.path === "string" && <span title={e.call.args.path}>{basename(e.call.args.path)}</span>}
                </div>
                <ChangePreview call={e.call} />
                <div className="chat-approve-actions">
                  <button className="btn" autoFocus onClick={() => answerAsk(e.call.id, "once")}><i className="codicon codicon-check" /> Allow</button>
                  <button className="btn secondary" onClick={() => answerAsk(e.call.id, "deny")}><i className="codicon codicon-close" /> Deny</button>
                  <button className="btn secondary" title="Don't ask again for this kind of action" onClick={() => answerAsk(e.call.id, "always")}>Always allow</button>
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
        {busy && <div className="chat-thinking"><i className="codicon codicon-loading codicon-modifier-spin" /> {agent ? `${agent.name} is working…` : "Thinking…"}</div>}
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
              send(input);
            }
          }}
        />
        <div className="chat-input-bar">
          <select className="chat-model" value={agent ? `a:${agent.id}` : `m:${model}`} title="Model, connection or agent" aria-label="Model"
            onChange={(e) => {
              const v = e.target.value;
              if (v.startsWith("a:")) return setChatAgent(root, sid, v.slice(2));
              if (agent) setChatAgent(root, sid, null);
              if (v.startsWith("m:")) return setAiConfig((c) => ({ model: { ...c.model, [c.provider]: v.slice(2) } }));
              const conn = ai.connections.find((c) => `c:${c.name}` === v);
              if (!conn) return;
              // Keep the connection being left so it can be picked again.
              const cur = currentConnection(ai);
              if (!ai.connections.some((c) => sameConnection(c, cur))) saveConnection(guessConnectionName(ai));
              switchConnection(conn);
            }}>
            {ai.enabled && (
              <optgroup label={ai.connections.find((c) => sameConnection(c, currentConnection(ai)))?.name ?? guessConnectionName(ai)}>
                {!models.includes(model) && <option value={`m:${model}`}>{model || "Choose a model"}</option>}
                {models.map((m) => <option key={m} value={`m:${m}`}>{m}</option>)}
              </optgroup>
            )}
            {ai.connections.filter((c) => !sameConnection(c, currentConnection(ai))).length > 0 && (
              <optgroup label="Switch to">
                {ai.connections.filter((c) => !sameConnection(c, currentConnection(ai))).map((c) => (
                  <option key={c.name} value={`c:${c.name}`}>{c.name}{c.model ? ` · ${c.model}` : ""}</option>
                ))}
              </optgroup>
            )}
            <optgroup label="Agents (their own account)">
              {AGENTS.map((a) => <option key={a.id} value={`a:${a.id}`}>{a.name}</option>)}
            </optgroup>
          </select>
          <span className="chat-meta" title={mcpReady.map((s) => `${s.name}: ${s.tools.length} tools`).join("\n")}>
            {mcpReady.length ? `MCP: ${mcpReady.length} server${mcpReady.length > 1 ? "s" : ""}` : ""}
          </span>
          {busy ? (
            <button className="btn secondary" onClick={() => stopChat(sid)}>Stop</button>
          ) : (
            <button className="btn" disabled={!input.trim() && !attachments.length} onClick={() => send(input)}>Send</button>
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
