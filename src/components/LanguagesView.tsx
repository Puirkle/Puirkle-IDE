import { useEffect, useState } from "react";
import { useStore, updateSettings } from "../store";
import { api, type ToolStatus } from "../ipc";
import { lsp } from "../lsp/manager";
import { TOOLCHAINS, installTool } from "../setup";
import { SectionHeader } from "./SideBar";
import { installRuntime, runtimeStatus, type RuntimeStatus } from "../runtimes";
import { openLanguageSetup } from "./LanguageSetup";
import { chooseJava } from "./JavaVersionPicker";

/** Toolchains the per-user installer doesn't cover (build tools, and Swift which needs Visual Studio). */
const EXTRA = ["maven", "gradle", "swift"];

export function LanguagesView() {
  const servers = useStore((s) => s.servers);
  const states = useStore((s) => s.serverState);
  const jdks = useStore((s) => s.jdks);
  const javaHome = useStore((s) => s.settings.javaHome);
  const autoInstall = useStore((s) => s.settings.autoInstallServers);
  const [tools, setTools] = useState<ToolStatus[]>([]);
  const [open, setOpen] = useState({ servers: true, tools: true, jdk: true });
  const [runtimes, setRuntimes] = useState<RuntimeStatus[]>([]);
  const [installing, setInstalling] = useState<Set<string>>(new Set());
  const loadRuntimes = () => runtimeStatus().then(setRuntimes).catch(() => {});
  const installOne = async (id: string) => {
    setInstalling((s) => new Set(s).add(id));
    await installRuntime(id);
    setInstalling((s) => { const n = new Set(s); n.delete(id); return n; });
    await loadRuntimes();
    setTools(await api.detectTools());
  };

  const refresh = async () => {
    setTools(await api.detectTools());
    void loadRuntimes();
    await lsp.refreshServers();
  };
  useEffect(() => {
    void refresh();
    // Live: re-detect when the window regains focus (e.g. after installing a tool) and while installs finish.
    const onTools = () => { void api.detectTools().then(setTools); void loadRuntimes(); };
    window.addEventListener("puirkle:tools-changed", onTools);
    return () => window.removeEventListener("puirkle:tools-changed", onTools);
  }, []);
  const serverStates = useStore((s) => s.serverState);
  useEffect(() => { void api.detectTools().then(setTools); }, [serverStates]);

  const has = (names: string[]) => names.some((n) => tools.some((t) => t.name === n && t.path));

  return (
    <div className="view">
      <h2 className="view-title">Languages &amp; tools</h2>
      <label className="check-row">
        <input type="checkbox" checked={autoInstall} onChange={(e) => updateSettings({ autoInstallServers: e.target.checked })} />
        Auto-install language servers when I open a file
      </label>
      <div className="scroll grow">
        <SectionHeader title="Language servers" open={open.servers} onToggle={() => setOpen({ ...open, servers: !open.servers })} />
        {open.servers &&
          servers.map((s) => {
            const st = states[s.id]?.state;
            const label = st === "ready" ? "Running" : st === "starting" ? "Starting…" : st === "installing" ? "Installing…" : st === "error" ? "Error" : s.installed ? "Installed" : "Not installed";
            return (
              <div key={s.id} className="ext-card">
                <div className="ext-head">
                  <span className="ext-name">{s.name}</span>
                  <span className={`pill ${st === "ready" ? "ok" : st === "error" ? "bad" : s.installed ? "" : "dim"}`}>{label}</span>
                </div>
                <div className="ext-desc">{s.languages.join(", ")}{s.needs ? ` · needs ${s.needs}` : ""}</div>
                {states[s.id]?.message && <div className="ext-desc muted">{states[s.id]?.message}</div>}
                <div className="ext-actions">
                  {!s.installed && s.auto_install && st !== "installing" && (
                    <button className="btn primary small" onClick={() => lsp.install(s.id)}>Install</button>
                  )}
                  {!s.installed && !s.auto_install && <span className="muted small">{s.install_hint}</span>}
                  {s.installed && (st === "ready" || st === "error" || st === "starting") && (
                    <button className="btn small" onClick={() => lsp.restart(s.id)}>Restart</button>
                  )}
                  {s.installed && st === "ready" && <button className="btn small" onClick={() => lsp.stop(s.id)}>Stop</button>}
                </div>
              </div>
            );
          })}
        <SectionHeader title="Toolchains" open={open.tools} onToggle={() => setOpen({ ...open, tools: !open.tools })} />
        {open.tools && (
          <>
            <div className="tool-row">
              <span className="grow muted small">Installed for your user only, no admin rights. Missing tools also install by themselves when you run code.</span>
            </div>
            {runtimes.map((r) => {
              const busy = installing.has(r.id);
              return (
                <div key={r.id} className="tool-row" title={r.path ?? ""}>
                  <i className={`codicon codicon-${busy ? "loading codicon-modifier-spin" : r.path ? "pass-filled ok" : "circle-large-outline dim"}`} />
                  <span className="grow">
                    {r.name}
                    {r.path && <span className="muted small"> · {r.ours ? "installed by Puirkle" : "found on this PC"}</span>}
                  </span>
                  {!r.path && (
                    <button className="btn small" disabled={busy} onClick={() => installOne(r.id)}>
                      {busy ? "Installing…" : "Install"}
                    </button>
                  )}
                </div>
              );
            })}
            {TOOLCHAINS.filter((t) => EXTRA.includes(t.id)).map((t) => {
              const ok = has(t.detect);
              return (
                <div key={t.id} className="tool-row">
                  <i className={`codicon codicon-${ok ? "pass-filled ok" : "circle-large-outline dim"}`} />
                  <span className="grow">{t.name}{t.note && <span className="muted small"> · {t.note}</span>}</span>
                  {!ok && <button className="btn small" onClick={() => installTool(t.id)}>Install</button>}
                </div>
              );
            })}
            <div className="tool-row">
              <button className="btn small" onClick={openLanguageSetup}>
                <i className="codicon codicon-add" /> Choose languages…
              </button>
            </div>
          </>
        )}
        <SectionHeader title="JAVA JDK" open={open.jdk} onToggle={() => setOpen({ ...open, jdk: !open.jdk })} />
        {open.jdk && (
          <div className="jdk-list">
            {jdks.length === 0 && <div className="empty-hint">No JDK found yet.</div>}
            {jdks.map((j, i) => (
              <label key={j.home} className="check-row" title={j.home}>
                <input type="radio" name="jdk" checked={javaHome ? javaHome === j.home : i === 0} onChange={() => updateSettings({ javaHome: j.home })} />
                <span>JDK {j.version} <span className="muted small">{j.vendor}</span></span>
              </label>
            ))}
            <div className="tool-row">
              <button className="btn small" onClick={() => void chooseJava()}>
                <i className="codicon codicon-cloud-download" /> Download a Java version…
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
