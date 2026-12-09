// Settings → AI Assistant → MCP: servers the AI chat can use, and letting other AI apps use Puirkle.
import { useState } from "react";
import { applyServe, connectMcpServers, newServeToken, parseServers, setMcpConfig, useMcp } from "./mcp";

export function McpSettings() {
  const m = useMcp();
  const [draft, setDraft] = useState(m.config.servers);
  const [shown, setShown] = useState(false);
  const [copied, setCopied] = useState("");
  let jsonError = "";
  try {
    parseServers(draft);
  } catch (e) {
    jsonError = (e as Error).message;
  }
  const url = `http://127.0.0.1:${m.serving?.port ?? m.config.serve.port}/mcp`;
  const token = m.config.serve.token;
  const claudeCmd = `claude mcp add --transport http puirkle ${url} --header "Authorization: Bearer ${token}"`;
  const cursorJson = JSON.stringify({ mcpServers: { puirkle: { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2);
  const copy = (what: string, text: string) => {
    void navigator.clipboard.writeText(text);
    setCopied(what);
    setTimeout(() => setCopied(""), 1400);
  };
  const mask = (s: string) => (shown ? s : s.split(token).join("••••••••"));

  return (
    <>
      <h3 style={{ marginTop: 24 }}>MCP</h3>
      <div className="setting-row">
        <span className="setting-title">MCP: <b>Servers for AI Chat</b></span>
        <span className="setting-desc">
          Give the AI chat more tools (databases, GitHub, docs, browsers…). Paste the same "mcpServers" JSON that Claude Desktop, Cursor or VS Code use.
          A local server is <code>{`{"command": "npx", "args": ["-y", "package"]}`}</code>, a remote one is <code>{`{"url": "https://…"}`}</code>.
          The chat asks before it uses an MCP tool.
        </span>
        <textarea
          className="setting-input"
          spellCheck={false}
          rows={8}
          style={{ fontFamily: "var(--font-mono, monospace)", fontSize: 12, resize: "vertical" }}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
        <div style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
          <button className="btn" disabled={!!jsonError} onClick={() => (setMcpConfig({ servers: draft }), void connectMcpServers())}>
            Save and connect
          </button>
          {jsonError && <span style={{ color: "var(--error)" }}>{jsonError}</span>}
        </div>
        {m.servers.length > 0 && (
          <ul style={{ margin: "8px 0 0", padding: 0, listStyle: "none", fontSize: 12 }}>
            {m.servers.map((s) => (
              <li key={s.name} style={{ display: "flex", gap: 6, alignItems: "baseline", padding: "2px 0" }}>
                <i className={`codicon codicon-${s.status === "ready" ? "pass-filled" : s.status === "error" ? "error" : "loading codicon-modifier-spin"}`}
                  style={{ color: s.status === "ready" ? "var(--ok, #3fb950)" : s.status === "error" ? "var(--error)" : undefined }} />
                <b>{s.name}</b>
                <span className="setting-desc" style={{ whiteSpace: "pre-wrap" }}>
                  {s.status === "ready" ? `${s.tools.length} tools: ${s.tools.map((x) => x.name).slice(0, 12).join(", ")}${s.tools.length > 12 ? "…" : ""}` : s.status === "error" ? s.error : "connecting…"}
                </span>
              </li>
            ))}
          </ul>
        )}
        {m.config.allowed.length > 0 && (
          <div className="setting-desc" style={{ marginTop: 6 }}>
            Always allowed: {m.config.allowed.join(", ")}{" "}
            <button className="btn secondary" style={{ marginLeft: 6 }} onClick={() => setMcpConfig({ allowed: [] })}>Ask again</button>
          </div>
        )}
      </div>

      <div className="setting-row bool">
        <label className="setting-bool">
          <input type="checkbox" checked={m.config.serve.enabled} onChange={(e) => (setMcpConfig({ serve: { ...m.config.serve, enabled: e.target.checked } }), void applyServe())} />
          <span>
            <span className="setting-title">MCP: <b>Let other AI apps use Puirkle</b></span>
            <span className="setting-desc">
              Claude Code, Cursor and other MCP apps on this computer can see your open file and problems, read and edit project files and run code.
              Only this computer can connect, and it needs the token below. Edits to open files can be undone with Ctrl+Z.
            </span>
          </span>
        </label>
      </div>
      {m.config.serve.enabled && (
        <div className="setting-row">
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span className="setting-title">Port</span>
            <input type="number" className="setting-input narrow" min={1024} max={65535} value={m.config.serve.port}
              onChange={(e) => setMcpConfig({ serve: { ...m.config.serve, port: Math.max(1024, Math.min(65535, Number(e.target.value) || 7457)) } })}
              onBlur={() => void applyServe()} />
            <span style={{ color: m.serving ? "var(--ok, #3fb950)" : "var(--error)" }}>
              {m.serving ? `Running at ${url}` : m.serveError ?? "Starting…"}
            </span>
          </div>
          <span className="setting-desc" style={{ marginTop: 8 }}>Claude Code — run this in a terminal:</span>
          <pre className="setting-input" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all", fontSize: 12, margin: "4px 0" }}>{mask(claudeCmd)}</pre>
          <span className="setting-desc">Cursor, Claude Desktop, VS Code and others — add to their MCP JSON:</span>
          <pre className="setting-input" style={{ fontSize: 12, margin: "4px 0" }}>{mask(cursorJson)}</pre>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn" onClick={() => copy("claude", claudeCmd)}>{copied === "claude" ? "Copied" : "Copy Claude Code command"}</button>
            <button className="btn secondary" onClick={() => copy("json", cursorJson)}>{copied === "json" ? "Copied" : "Copy JSON"}</button>
            <button className="btn secondary" onClick={() => setShown((v) => !v)}>{shown ? "Hide token" : "Show token"}</button>
            <button className="btn secondary" onClick={newServeToken} title="Apps using the old token stop working">New token</button>
          </div>
        </div>
      )}
    </>
  );
}
