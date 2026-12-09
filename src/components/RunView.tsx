import { useEffect, useState } from "react";
import { useStore, setState } from "../store";
import { api, basename, type MainClass, type RunConfig } from "../ipc";
import { runFile, stopRun, runConfig } from "../run";
import { runCurrent } from "../commands";
import { SectionHeader } from "./SideBar";
import { openFile } from "../workspace";

export function RunView() {
  const root = useStore((s) => s.root);
  const runs = useStore((s) => s.runs);
  const active = useStore((s) => s.active);
  const version = useStore((s) => s.explorerVersion);
  const [mains, setMains] = useState<MainClass[]>([]);
  const [open, setOpen] = useState(true);
  const [cfgOpen, setCfgOpen] = useState(true);
  const project = useStore((s) => s.project);
  const configs = project?.imported?.run_configs ?? [];

  const refresh = async () => {
    if (!root) return setMains([]);
    const proj = await api.detectProject(root);
    setMains(await api.findJavaMains(root, proj.java_src_dirs));
  };
  useEffect(() => { void refresh(); }, [root, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const file = active && !active.startsWith("puirkle:") && !active.includes("://") ? active : null;

  return (
    <div className="view">
      <h2 className="view-title">Run</h2>
      <div className="run-hero">
        <button className="btn primary wide" onClick={runCurrent} disabled={!root && !file}>
          <i className="codicon codicon-play" /> Run {file ? basename(file) : ""}
        </button>
        <p className="muted small">F5 runs the current file. Java, Python, JS/TS, Rust, Go, C/C++, C#, Kotlin, PHP, Ruby, Lua and scripts are supported.</p>
      </div>
      {configs.length > 0 && (
        <>
          <SectionHeader title="Run configurations" open={cfgOpen} onToggle={() => setCfgOpen(!cfgOpen)} />
          {cfgOpen && (
            <div className="tree">
              {configs.map((c) => (
                <div key={`${c.from}|${c.kind}|${c.name}`} className="tree-row run-row" title={describe(c)} onDoubleClick={() => runConfig(c)}>
                  <i className={`codicon codicon-${KIND_ICON[c.kind] ?? "debug-alt"} ficon`} style={{ color: KIND_COLOR[c.kind] }} />
                  <span className="tree-label">{c.name}</span>
                  <span className="tree-detail">{c.from}</span>
                  <button className="icon-btn row-action" title={`Run ${c.name}`} onClick={(e) => { e.stopPropagation(); void runConfig(c); }}>
                    <i className="codicon codicon-play" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {mains.length > 0 && (
        <>
          <SectionHeader title="Java main classes" open={open} onToggle={() => setOpen(!open)} />
          {open && (
            <div className="tree">
              {mains.map((m) => (
                <div key={m.path} className="tree-row run-row" onClick={() => openFile(m.path, { line: m.line, col: 1 })}>
                  <i className="codicon codicon-coffee ficon" style={{ color: "#E76F00" }} />
                  <span className="tree-label">{m.class_name.split(".").pop()}</span>
                  <span className="tree-detail">{m.class_name.split(".").slice(0, -1).join(".")}</span>
                  <button className="icon-btn row-action" title="Run" onClick={(e) => { e.stopPropagation(); runFile(m.path, { mainClass: m }); }}>
                    <i className="codicon codicon-play" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {runs.length > 0 && (
        <>
          <SectionHeader title="Sessions" open onToggle={() => {}} />
          <div className="tree">
            {[...runs].reverse().map((r) => (
              <div key={r.id} className="tree-row" onClick={() => setState({ activeRun: r.id, panelOpen: true, panel: "output" })}>
                <i className={`codicon codicon-${r.running ? "loading codicon-modifier-spin" : r.exitCode === 0 ? "pass" : "error"} ficon`} />
                <span className="tree-label">{r.title}</span>
                <span className="tree-detail">{r.running ? "running" : r.exitCode === 0 ? "done" : `exit ${r.exitCode ?? "stopped"}`}</span>
                {r.running && (
                  <button className="icon-btn row-action" title="Stop" onClick={(e) => { e.stopPropagation(); stopRun(r.id); }}>
                    <i className="codicon codicon-debug-stop" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

const KIND_ICON: Record<string, string> = { java: "coffee", python: "symbol-namespace", node: "symbol-event", cpp: "symbol-structure", dotnet: "symbol-class", command: "terminal" };
const KIND_COLOR: Record<string, string | undefined> = { java: "#E76F00", python: "#4B8BBE", node: "#8CC84B", cpp: "#659AD2", dotnet: "#A86BD1" };

function describe(c: RunConfig): string {
  const what = c.kind === "cpp" ? `${c.program ?? "cc"} ${c.sources.map(basename).join(" ")} ${c.flags.join(" ")}` : [c.main_class ?? c.program ?? "", ...c.args].join(" ");
  return `${c.name} — ${c.kind} (${c.from})
${what.trim()}${c.vm_args.length ? `
VM: ${c.vm_args.join(" ")}` : ""}${c.cwd ? `
in ${c.cwd}` : ""}
Double-click or press the play button to run`;
}
