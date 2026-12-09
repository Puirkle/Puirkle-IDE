import { useStore, updateSettings } from "../store";
import { basename } from "../ipc";
import { openFolder, openFileDialog, newProject, importProject } from "../project";
import { lsp } from "../lsp/manager";
import { commands, keysFor, prettyKey, runCommand } from "../commands";

const SHORTCUTS: [string, string][] = [
  ["Show all commands", "nav.palette"],
  ["Go to file", "nav.quickOpen"],
  ["Open type / symbol", "nav.symbol"],
  ["Quick fix", "code.quickFix"],
  ["Auto fix all problems", "code.fixAll"],
  ["Organize imports", "code.organizeImports"],
  ["Format document", "code.format"],
  ["Rename symbol", "code.rename"],
  ["Go to definition", "nav.definition"],
  ["Run", "run.run"],
  ["Toggle terminal", "view.terminal"],
  ["Focus mode", "view.zen"],
];

export function WelcomePage() {
  const recent = useStore((s) => s.recent);
  const servers = useStore((s) => s.servers);
  const states = useStore((s) => s.serverState);
  const keymap = useStore((s) => s.settings.keymap);

  return (
    <div className="page welcome">
      <div className="welcome-inner">
        <header className="welcome-header">
          <img src="/logo.png" alt="" width={64} height={64} />
          <div>
            <h1>Puirkle IDE</h1>
            <p className="tagline">Eclipse's Java power, VS Code's simplicity.</p>
          </div>
        </header>

        <div className="welcome-grid">
          <section>
            <h2>Start</h2>
            <button className="start-btn" onClick={newProject}>
              <i className="codicon codicon-new-folder" />
              <span><b>New Project…</b><small>Java, Maven, Gradle, Kotlin, Python, Node, Rust, Go, C/C++, Web</small></span>
            </button>
            <button className="start-btn" onClick={() => openFolder()}>
              <i className="codicon codicon-folder-opened" />
              <span><b>Open Folder…</b><small>Any project: Maven/Gradle are imported automatically</small></span>
            </button>
            <button className="start-btn" onClick={importProject}>
              <i className="codicon codicon-cloud-download" />
              <span><b>Import from Eclipse, IntelliJ, VS Code…</b><small>Also NetBeans, Visual Studio, Dev-C++, Code::Blocks, BlueJ</small></span>
            </button>
            <button className="start-btn" onClick={openFileDialog}>
              <i className="codicon codicon-go-to-file" />
              <span><b>Open File…</b><small>Edit and run a single file</small></span>
            </button>

            <h2>Recent</h2>
            {recent.length === 0 && <p className="muted">No recent folders yet.</p>}
            <ul className="recent-list">
              {recent.slice(0, 8).map((r) => (
                <li key={r}>
                  <a onClick={() => openFolder(r)} title={r}>{basename(r)}</a>
                  <span className="muted">{r}</span>
                </li>
              ))}
            </ul>
          </section>

          <section>
            <h2>Languages</h2>
            <div className="card">
              {servers.length === 0 && <p className="muted">Detecting language servers…</p>}
              {servers.map((s) => {
                const st = states[s.id]?.state;
                const dot = st === "ready" ? "ok" : st === "error" ? "bad" : st === "starting" || st === "installing" ? "busy" : s.installed ? "idle" : "off";
                return (
                  <div key={s.id} className="lang-row">
                    <span className={`dot ${dot}`} />
                    <span className="lang-name">{s.name}</span>
                    {!s.installed && s.auto_install && st !== "installing" && (
                      <button className="btn small" onClick={() => lsp.install(s.id)}>Install</button>
                    )}
                    {st === "installing" && <span className="muted small">Installing…</span>}
                    {s.installed && st !== "installing" && <span className="muted small">{st === "ready" ? "Running" : "Ready"}</span>}
                    {!s.installed && !s.auto_install && <span className="muted small" title={s.install_hint}>Manual install</span>}
                  </div>
                );
              })}
            </div>

            <h2>Learn the shortcuts</h2>
            <div className="card">
              {SHORTCUTS.map(([label, id]) => {
                const c = commands.find((x) => x.id === id);
                const k = c ? prettyKey(keysFor(c)[0]) : "";
                return (
                  <div key={id} className="shortcut-row" onClick={() => runCommand(id)}>
                    <span>{label}</span>
                    <span>{k ? k.split(" ").map((ch, i) => <kbd key={i}>{ch}</kbd>) : <span className="muted">—</span>}</span>
                  </div>
                );
              })}
              <label className="check-row keymap-toggle">
                <input type="checkbox" checked={keymap === "eclipse"} onChange={(e) => updateSettings({ keymap: e.target.checked ? "eclipse" : "vscode" })} />
                Use Eclipse keyboard shortcuts (Ctrl+1, Ctrl+Shift+O, F3, Ctrl+F11…)
              </label>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
