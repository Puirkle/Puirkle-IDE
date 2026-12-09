import { useEffect, useMemo, useRef, useState } from "react";
import { useStore, setState, getState, type PanelView, type Diag } from "../store";
import { api, basename, relativeTo, dirname, join } from "../ipc";
import { openFile } from "../workspace";
import { stopRun, sendInput } from "../run";
import { runCurrent } from "../commands";
import { useTerminals, newTerminal, closeTerminal, setActiveTerminal, refitTerminals } from "../terminals";
import { t } from "../i18n";
import { fileIcon } from "./fileIcons";
import { parseRunErrors } from "../explain";

const TABS: { id: PanelView; label: string }[] = [
  { id: "problems", label: t("panel.problems") },
  { id: "output", label: t("panel.output") },
  { id: "terminal", label: t("panel.terminal") },
  { id: "servers", label: t("panel.servers") },
];

function Btn(props: { icon: string; title: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button className="icon-btn" title={props.title} onClick={props.onClick} disabled={props.disabled}>
      <i className={`codicon codicon-${props.icon}`} />
    </button>
  );
}

export function Panel() {
  const panel = useStore((s) => s.panel);
  const explorerVersion = useStore((s) => s.explorerVersion);
  const root = useStore((s) => s.root);
  useEffect(() => scheduleRelist(), [explorerVersion, root]);
  const diagnostics = useStore((s) => s.diagnostics);
  const [maximized, setMaximized] = useState(false);

  const problemCount = useMemo(() => Object.values(diagnostics).reduce((n, d) => n + d.diags.length, 0), [diagnostics]);

  useEffect(() => {
    document.body.classList.toggle("panel-max", maximized);
    setTimeout(refitTerminals, 50);
    return () => document.body.classList.remove("panel-max");
  }, [maximized]);

  return (
    <div className="panel-inner">
      <div className="panel-header">
        <div className="panel-tabs">
          {TABS.map((t) => (
            <button key={t.id} className={`panel-tab ${panel === t.id ? "active" : ""}`} onClick={() => setState({ panel: t.id })}>
              {t.label}
              {t.id === "problems" && problemCount > 0 && <span className="count">{problemCount}</span>}
            </button>
          ))}
        </div>
        <div className="panel-actions">
          {panel === "output" && <OutputActions />}
          {panel === "terminal" && <TerminalActions />}
          {panel === "servers" && <Btn icon="clear-all" title="Clear Log" onClick={() => setState({ serverLog: [] })} />}
          <Btn icon={maximized ? "chevron-down" : "chevron-up"} title={maximized ? "Restore Panel Size" : "Maximize Panel Size"} onClick={() => setMaximized(!maximized)} />
          <Btn icon="close" title="Close Panel (Ctrl+J)" onClick={() => setState({ panelOpen: false })} />
        </div>
      </div>
      <div className="panel-body">
        {panel === "problems" && <ProblemsView />}
        {panel === "output" && <OutputView />}
        {panel === "terminal" && <TerminalView />}
        {panel === "servers" && <ServerLogView />}
      </div>
    </div>
  );
}

// ---------------- Problems ----------------
function sevIcon(s: Diag["severity"]) {
  return s === 1 ? "error" : s === 2 ? "warning" : "info";
}

function ProblemsView() {
  const diagnostics = useStore((s) => s.diagnostics);
  const root = useStore((s) => s.root);
  const [filter, setFilter] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const groups = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return Object.values(diagnostics)
      .map((g) => ({
        path: g.path,
        diags: g.diags
          .filter((d) => (!errorsOnly || d.severity === 1) && (!f || d.message.toLowerCase().includes(f) || (d.explain ?? "").toLowerCase().includes(f) || g.path.toLowerCase().includes(f)))
          .sort((a, b) => a.severity - b.severity || a.line - b.line || a.col - b.col),
      }))
      .filter((g) => g.diags.length)
      .sort((a, b) => Math.min(...a.diags.map((d) => d.severity)) - Math.min(...b.diags.map((d) => d.severity)) || a.path.localeCompare(b.path));
  }, [diagnostics, filter, errorsOnly]);

  return (
    <div className="problems">
      <div className="problems-toolbar">
        <input className="filter-input" placeholder="Filter (e.g. text, file name)" value={filter} onChange={(e) => setFilter(e.target.value)} spellCheck={false} />
        <label className="check-row inline">
          <input type="checkbox" checked={errorsOnly} onChange={(e) => setErrorsOnly(e.target.checked)} /> Errors only
        </label>
      </div>
      <div className="scroll grow">
        {groups.length === 0 && <div className="empty-hint">No problems have been detected in the workspace.</div>}
        {groups.map((g) => {
          const fi = fileIcon(g.path);
          const isCol = collapsed.has(g.path);
          return (
            <div key={g.path}>
              <div
                className="tree-row prob-file"
                onClick={() => setCollapsed((c) => { const n = new Set(c); n.has(g.path) ? n.delete(g.path) : n.add(g.path); return n; })}
              >
                <i className={`codicon codicon-chevron-${isCol ? "right" : "down"} twisty`} />
                <i className={`codicon codicon-${fi.icon} ficon`} style={{ color: fi.color }} />
                <span className="tree-label">{basename(g.path)}</span>
                <span className="tree-detail">{root && !g.path.includes("://") ? relativeTo(root, dirname(g.path)) : ""}</span>
                <span className="count-badge">{g.diags.length}</span>
              </div>
              {!isCol &&
                g.diags.map((d, i) => (
                  <div
                    key={i}
                    className={`tree-row prob-row${d.explain ? " explained" : ""}`}
                    style={{ paddingLeft: 36 }}
                    onClick={() => openFile(g.path, { line: d.line, col: d.col, endLine: d.endLine, endCol: d.endCol })}
                    title={d.explain ? `${d.explain}

${d.message}` : d.message}
                  >
                    <i className={`codicon codicon-${sevIcon(d.severity)} sev-${sevIcon(d.severity)}`} />
                    {d.explain ? (
                      <span className="prob-msg">
                        <span className="prob-plain">{d.explain}</span>
                        <span className="prob-orig">{d.message}</span>
                      </span>
                    ) : (
                      <span className="prob-msg">{d.message}</span>
                    )}
                    {(d.source || d.code) && <span className="prob-src">{[d.source, d.code && `(${d.code})`].filter(Boolean).join(" ")}</span>}
                    <span className="prob-loc">[Ln {d.line}, Col {d.col}]</span>
                  </div>
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------- Output / Console ----------------
// Project file list used to resolve bare file names in console links. Kept live: it is
// re-listed (debounced) whenever the explorer reports a disk change or the folder changes.
let fileCache: { root: string; files: string[] } | null = null;
let relistTimer = 0;
function scheduleRelist() {
  clearTimeout(relistTimer);
  relistTimer = window.setTimeout(async () => {
    const root = getState().root;
    if (!root) {
      fileCache = null;
      return;
    }
    const files = await api.listFiles(root).catch(() => null);
    if (files && getState().root === root) fileCache = { root, files };
  }, 400);
}
async function projectFiles(): Promise<string[]> {
  const root = getState().root;
  if (!root) return [];
  if (!fileCache || fileCache.root !== root) fileCache = { root, files: await api.listFiles(root).catch(() => []) };
  return fileCache.files;
}

async function resolveLocation(name: string, hint?: string): Promise<string | null> {
  const norm = name.replace(/\//g, "\\");
  if (/^[A-Za-z]:\\/.test(norm)) return norm;
  const root = getState().root;
  if (root && /[\\]/.test(norm) && (await api.pathExists(root + "\\" + norm))) return root + "\\" + norm;
  const files = await projectFiles();
  const lower = "\\" + norm.toLowerCase();
  const cands = files.filter((f) => f.toLowerCase().endsWith(lower));
  if (!cands.length) return null;
  if (hint) {
    const h = "\\" + hint.toLowerCase().replace(/\//g, "\\");
    const best = cands.find((f) => f.toLowerCase().endsWith(h));
    if (best) return best;
  }
  return cands[0];
}

const LINK =
  /\(([\w$]+\.java):(\d+)\)|File "([^"]+)", line (\d+)|--> ([^\s:]+):(\d+):(\d+)|([A-Za-z]:[\\/][^:*?"<>|\r\n]+?\.\w+):(\d+)(?::(\d+))?|([\w./\\-]+\.(?:c|cc|cpp|cxx|h|hpp|go|rs|py|js|mjs|ts|tsx|kt|cs|java|php|rb|lua|swift|dart)):(\d+)(?::(\d+))?/g;

function openLocation(name: string, line: number, col: number, hint?: string) {
  void resolveLocation(name, hint).then((p) => {
    if (p) void openFile(p, { line, col: col || 1 });
  });
}

function linkify(text: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  LINK.lastIndex = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = LINK.exec(text))) {
    let name = "";
    let line = 0;
    let col = 0;
    let hint: string | undefined;
    let start = m.index;
    let len = m[0].length;
    if (m[1]) {
      name = m[1];
      line = +m[2];
      // `at com.example.Foo.bar(Foo.java:12)` → prefer com/example/Foo.java
      const before = text.slice(0, m.index);
      const fq = /([\w$.]+)\.[\w$<>]+$/.exec(before.split(/\s/).pop() ?? "");
      if (fq) hint = fq[1].replace(/\$.*$/, "").replace(/\./g, "/") + ".java";
      start += 1;
      len -= 2;
    } else if (m[3]) {
      name = m[3];
      line = +m[4];
    } else if (m[5]) {
      name = m[5];
      line = +m[6];
      col = +m[7];
      start += 4;
      len -= 4;
    } else if (m[8]) {
      name = m[8];
      line = +m[9];
      col = m[10] ? +m[10] : 0;
    } else if (m[11]) {
      name = m[11];
      line = +m[12];
      col = m[13] ? +m[13] : 0;
    }
    if (start > last) out.push(text.slice(last, start));
    const label = text.slice(start, start + len);
    out.push(
      <a key={k++} className="out-link" title="Open in editor" onClick={() => openLocation(name, line, col, hint)}>
        {label}
      </a>,
    );
    last = start + len;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

function OutputActions() {
  const runs = useStore((s) => s.runs);
  const activeRun = useStore((s) => s.activeRun);
  const run = runs.find((r) => r.id === activeRun) ?? runs[runs.length - 1];
  return (
    <>
      {runs.length > 0 && (
        <select className="panel-select" value={run?.id ?? ""} onChange={(e) => setState({ activeRun: e.target.value })}>
          {[...runs].reverse().map((r) => (
            <option key={r.id} value={r.id}>
              {r.running && <i className="codicon codicon-play" aria-label="running" />}{r.title}
            </option>
          ))}
        </select>
      )}
      <Btn icon="debug-stop" title="Stop (Shift+F5)" disabled={!run?.running} onClick={() => run && stopRun(run.id)} />
      <Btn icon="debug-restart" title="Run Again (F5)" onClick={() => runCurrent()} />
      <Btn
        icon="clear-all"
        title="Clear Output"
        onClick={() => run && setState((s) => ({ runs: s.runs.map((r) => (r.id === run.id ? { ...r, chunks: [] } : r)) }))}
      />
    </>
  );
}

function OutputView() {
  const runs = useStore((s) => s.runs);
  const activeRun = useStore((s) => s.activeRun);
  const run = runs.find((r) => r.id === activeRun) ?? runs[runs.length - 1];
  const bodyRef = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [input, setInput] = useState("");
  const root = useStore((s) => s.root);
  // Compiler and runtime errors from a finished run (any language), each with a plain-language
  // explanation. Only stderr is read, so a program's own printed text can't trigger it — except
  // dotnet, which prints its compiler errors to stdout.
  const runErrors = useMemo(() => {
    if (!run || run.running) return [];
    const err = run.chunks.filter((c) => c.err).map((c) => c.text).join("");
    const dotnet = run.chunks
      .filter((c) => !c.err && !c.meta)
      .map((c) => c.text)
      .join("")
      .split(/\r?\n/)
      .filter((l) => /\.cs\(\d+,\d+\): error /.test(l));
    return parseRunErrors([err, ...dotnet].join("\n"), run.file);
  }, [run, run?.running, run?.chunks.length]);

  useEffect(() => {
    const el = bodyRef.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [run?.chunks.length, run?.id, runErrors.length]);


  if (!run) {
    return (
      <div className="empty-hint console-empty">
        Nothing has run yet. Open a file and press <kbd>F5</kbd> (or the <i className="codicon codicon-play" /> button) to run it. Program output
        appears here, and file locations in errors and stack traces can be clicked.
      </div>
    );
  }

  return (
    <div className="console-wrap">
      <div
        className="console scroll"
        ref={bodyRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
        }}
      >
        {run.chunks.map((c, i) => (
          <span key={i} className={c.meta ? "out-meta" : c.err ? "out-err" : undefined}>
            {linkify(c.text)}
          </span>
        ))}
        {runErrors.length > 0 && (
          <section className="explain-box" aria-label={t("jx.output.title")}>
            <h3>
              <i className="codicon codicon-lightbulb" /> {t("jx.output.title")}
            </h3>
            <ol>
              {runErrors.map((e, i) => {
                const file = e.file;
                const path = !file ? "" : /^[a-z]:|^[\\/]/i.test(file) || !root ? file : join(root, file);
                return (
                  <li key={i}>
                    {file ? (
                      <button type="button" className="explain-loc" onClick={() => openFile(path, { line: e.line ?? 1, col: 1 })}>
                        {basename(file)}
                        {e.line ? `:${e.line}` : ""}
                      </button>
                    ) : (
                      <span className="explain-loc" aria-hidden="true">—</span>
                    )}
                    <span>{e.explain}</span>
                  </li>
                );
              })}
            </ol>
            <p>{t("jx.output.more")}</p>
          </section>
        )}
      </div>
      <div className="console-input">
        <i className="codicon codicon-chevron-right" />
        <input
          placeholder={run.running ? "Type input for the program and press Enter" : "Program is not running"}
          disabled={!run.running}
          value={input}
          spellCheck={false}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              void sendInput(run.id, input);
              setInput("");
              atBottom.current = true;
            }
          }}
        />
      </div>
    </div>
  );
}

// ---------------- Terminal ----------------
let creatingTerminal = false;

function TerminalActions() {
  const { terms, active } = useTerminals();
  return (
    <>
      {terms.length > 0 && (
        <select className="panel-select" value={active ?? ""} onChange={(e) => setActiveTerminal(e.target.value)}>
          {terms.map((t, i) => (
            <option key={t.id} value={t.id}>
              {i + 1}: {t.title}
            </option>
          ))}
        </select>
      )}
      <Btn icon="add" title="New Terminal (Ctrl+Shift+`)" onClick={() => newTerminal()} />
      <Btn icon="trash" title="Kill Terminal" disabled={!active} onClick={() => active && closeTerminal(active)} />
    </>
  );
}

function TerminalView() {
  const { terms, active } = useTerminals();
  const hostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (terms.length === 0 && !creatingTerminal) {
      creatingTerminal = true;
      newTerminal().finally(() => (creatingTerminal = false));
    }
  }, [terms.length]);

  useEffect(() => {
    const host = hostRef.current;
    const t = terms.find((x) => x.id === active);
    if (!host) return;
    while (host.firstChild) host.removeChild(host.firstChild);
    if (t) {
      host.appendChild(t.el);
      requestAnimationFrame(() => {
        refitTerminals();
        t.term.focus();
      });
    }
  }, [active, terms]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const ro = new ResizeObserver(() => refitTerminals());
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  return <div className="term-container" ref={hostRef} />;
}

// ---------------- Language server log ----------------
function ServerLogView() {
  const log = useStore((s) => s.serverLog);
  const ref = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  useEffect(() => {
    const el = ref.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [log.length]);
  if (!log.length) return <div className="empty-hint">Language server messages and install progress appear here.</div>;
  return (
    <div
      className="console log scroll"
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
    >
      {log.map((l, i) => (
        <div key={i} className={/error|exception|failed/i.test(l) ? "out-err" : undefined}>
          {l}
        </div>
      ))}
    </div>
  );
}
