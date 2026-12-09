// Python edition tool windows (PyCharm-style): Interpreter, Packages, Tests, Python Console.
import { useEffect, useMemo, useRef, useState } from "react";
import { registerTool } from "../editions";
import { api, basename, join, samePath } from "../ipc";
import { useStore, getState, toast } from "../store";
import { getEditor, openFile, saveAll } from "../workspace";
import { useTerminals, refitTerminals, closeTerminal, type Term } from "../terminals";
import { runTask, sh, useFsChange, under, terminalWith, psq } from "./toolkit";
import { usePy, python, selectInterpreter, scanInterpreters, ensureScanned, isVenvChange, PY_EVENT } from "./pyenv";
import { t as tr } from "../i18n";

const UTF8 = { PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" };

function NoFolder() {
  return <div className="tw-empty">Open a folder to use the Python tools.</div>;
}

function useRoot() {
  return useStore((s) => s.root);
}

/** Re-render when the selected interpreter changes. */
function useInterpreter() {
  const py = usePy();
  useEffect(() => ensureScanned(), []);
  return { ...py, exe: py.selected ?? py.interps[0]?.path ?? null };
}

// ================= Interpreter =================
function InterpreterTool() {
  const root = useRoot();
  const py = useInterpreter();
  const [files, setFiles] = useState<{ req: boolean; pyproject: boolean }>({ req: false, pyproject: false });
  const [busy, setBusy] = useState<string | null>(null);

  const checkFiles = () => {
    if (!root) return;
    void Promise.all([api.pathExists(join(root, "requirements.txt")), api.pathExists(join(root, "pyproject.toml"))])
      .then(([req, pyproject]) => setFiles({ req, pyproject }))
      .catch(() => {});
  };
  useEffect(checkFiles, [root]);
  useFsChange((p) => /[\\/](requirements\.txt|pyproject\.toml)$/i.test(p), checkFiles, [root]);
  // A venv created or deleted from the terminal shows up by itself.
  useFsChange((p) => !!root && isVenvChange(root, p), () => void scanInterpreters(), [root], 800);

  if (!root) return <NoFolder />;

  const createVenv = async () => {
    const base = py.interps.find((i) => i.source !== "venv")?.path ?? "python";
    setBusy("Creating .venv…");
    const code = await runTask("Create virtual environment", [{ program: base, args: ["-m", "venv", ".venv"], cwd: root, env: UTF8 }]);
    setBusy(null);
    if (code === 0) {
      const exe = join(root, ".venv", "Scripts", "python.exe");
      selectInterpreter(exe);
      await scanInterpreters();
      toast("info", tr("toast.venvCreated"));
    }
  };

  const installReq = async () => {
    const exe = python();
    setBusy("Installing…");
    const args = files.req ? ["-m", "pip", "install", "-r", "requirements.txt"] : ["-m", "pip", "install", "-e", "."];
    await runTask("pip install", [{ program: exe, args, cwd: root, env: UTF8 }]);
    setBusy(null);
    window.dispatchEvent(new CustomEvent("puirkle:pip-changed"));
  };

  const hasVenv = py.interps.some((i) => i.source === "venv");
  return (
    <>
      <div className="tw-toolbar">
        {!hasVenv && (
          <button className="btn small primary" disabled={!!busy} onClick={createVenv} title="python -m venv .venv">
            <i className="codicon codicon-add" /> Create virtual environment
          </button>
        )}
        {(files.req || files.pyproject) && (
          <button className="btn small" disabled={!!busy} onClick={installReq}>
            <i className="codicon codicon-cloud-download" /> Install {files.req ? "requirements" : "project (-e .)"}
          </button>
        )}
        {busy && <span className="tw-tag"><i className="codicon codicon-loading codicon-modifier-spin" /> {busy}</span>}
      </div>
      <div className="tw-section">
        <h4>Interpreters {py.scanning && <i className="codicon codicon-loading codicon-modifier-spin" />}</h4>
      </div>
      {py.interps.length === 0 && !py.scanning && (
        <div className="tw-empty">
          No Python found. Install it from the Languages view (Toolchains) or with
          <code> winget install Python.Python.3.13</code>.
        </div>
      )}
      {py.interps.map((i) => {
        const checked = py.exe != null && samePath(py.exe, i.path);
        return (
          <label key={i.path} className="tw-row" title={i.path} style={{ cursor: "pointer", alignItems: "flex-start", padding: "4px 12px" }}>
            <input type="radio" name="py-interp" checked={checked} onChange={() => selectInterpreter(i.path)} style={{ marginTop: 3 }} />
            <div className="grow">
              <div>
                <b>Python {i.version}</b> <span className={`tw-tag ${i.source === "venv" ? "ok" : ""}`}>{i.source === "venv" ? i.label : i.source}</span>
              </div>
              <div style={{ color: "var(--fg-muted)", fontSize: 11, overflow: "hidden", textOverflow: "ellipsis" }}>{i.path}</div>
            </div>
          </label>
        );
      })}
      <div className="tw-section">
        <h4>Project files</h4>
        <div className="tw-row" style={{ padding: 0 }}>
          <span className={`tw-tag ${files.req ? "ok" : ""}`}><i className={`codicon codicon-${files.req ? "check" : "circle-slash"}`} /> requirements.txt</span>
          <span className={`tw-tag ${files.pyproject ? "ok" : ""}`}><i className={`codicon codicon-${files.pyproject ? "check" : "circle-slash"}`} /> pyproject.toml</span>
        </div>
      </div>
    </>
  );
}

// ================= Packages =================
interface Pkg { name: string; version: string; latest?: string }

function PackagesTool() {
  const root = useRoot();
  const { exe } = useInterpreter();
  const [pkgs, setPkgs] = useState<Pkg[] | null>(null);
  const [checking, setChecking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [install, setInstall] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const seq = useRef(0);

  const load = async () => {
    if (!root || !exe) return;
    const my = ++seq.current;
    const r = await sh(exe, ["-m", "pip", "list", "--format=json", "--disable-pip-version-check"], root, 60, UTF8);
    if (my !== seq.current) return;
    if (r.code !== 0) {
      setErr((r.stderr || r.stdout).trim() || "pip is not available for this interpreter.");
      setPkgs([]);
      return;
    }
    setErr(null);
    let list: Pkg[] = [];
    try {
      list = (JSON.parse(r.stdout) as { name: string; version: string }[]).map((p) => ({ name: p.name, version: p.version }));
    } catch { /* ignore */ }
    list.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
    setPkgs(list);
    // Latest versions need the network — fill them in afterwards.
    setChecking(true);
    const o = await sh(exe, ["-m", "pip", "list", "--outdated", "--format=json", "--disable-pip-version-check"], root, 120, UTF8);
    if (my !== seq.current) return;
    setChecking(false);
    try {
      const out = JSON.parse(o.stdout) as { name: string; latest_version: string }[];
      const latest = new Map(out.map((p) => [p.name.toLowerCase(), p.latest_version]));
      setPkgs((cur) => cur?.map((p) => ({ ...p, latest: latest.get(p.name.toLowerCase()) })) ?? cur);
    } catch { /* offline */ }
  };
  useEffect(() => {
    setPkgs(null);
    void load();
  }, [root, exe]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const h = () => void load();
    window.addEventListener("puirkle:pip-changed", h);
    return () => window.removeEventListener("puirkle:pip-changed", h);
  });
  // pip install from the terminal also shows up live.
  useFsChange((p) => /site-packages[\\/][^\\/]+\.dist-info$/i.test(p) || /site-packages[\\/][^\\/]+\.dist-info[\\/]RECORD$/i.test(p), () => void load(), [root, exe], 1200);

  if (!root) return <NoFolder />;

  const pip = async (title: string, args: string[]) => {
    if (!exe) return;
    setBusy(title);
    await runTask(title, [{ program: exe, args: ["-m", "pip", ...args, "--disable-pip-version-check"], cwd: root, env: UTF8 }]);
    setBusy(null);
    void load();
  };
  const freeze = async () => {
    if (!exe) return;
    const r = await sh(exe, ["-m", "pip", "freeze", "--disable-pip-version-check"], root, 60, UTF8);
    if (r.code !== 0) return toast("error", r.stderr || "pip freeze failed");
    const path = join(root, "requirements.txt");
    await api.writeFile(path, r.stdout.replace(/\r\n/g, "\n"));
    toast("info", `Wrote ${r.stdout.trim().split(/\n/).length} packages to requirements.txt`, [{ label: tr("toast.open"), run: () => void openFile(path) }]);
  };

  const shown = (pkgs ?? []).filter((p) => !filter || p.name.toLowerCase().includes(filter.toLowerCase()));
  const outdated = (pkgs ?? []).filter((p) => p.latest).length;
  return (
    <>
      <div className="tw-toolbar">
        <form
          style={{ display: "flex", gap: 4, flex: 1 }}
          onSubmit={(e) => {
            e.preventDefault();
            const n = install.trim();
            if (n) void pip(`pip install ${n}`, ["install", ...n.split(/\s+/)]).then(() => setInstall(""));
          }}
        >
          <input className="tw-input" placeholder="Install package (e.g. requests==2.32)" value={install} onChange={(e) => setInstall(e.target.value)} disabled={!!busy} />
          <button className="btn small primary" disabled={!install.trim() || !!busy}>Install</button>
        </form>
      </div>
      <div className="tw-toolbar">
        <input className="tw-input" style={{ flex: 1, width: "auto" }} placeholder="Filter installed" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <button className="btn small" onClick={freeze} title="pip freeze > requirements.txt">Freeze</button>
        {outdated > 0 && (
          <button className="btn small" disabled={!!busy} onClick={() => void pip("Upgrade all", ["install", "-U", ...(pkgs ?? []).filter((p) => p.latest).map((p) => p.name)])}>
            Upgrade all ({outdated})
          </button>
        )}
      </div>
      {busy && <div className="tw-section"><span className="tw-tag"><i className="codicon codicon-loading codicon-modifier-spin" /> {busy} — output in the Output panel</span></div>}
      {!exe && <div className="tw-empty">No interpreter selected. Pick one in the Interpreter tool.</div>}
      {err && <div className="tw-empty" style={{ color: "var(--error)" }}>{err}</div>}
      {exe && pkgs == null && <div className="tw-empty"><i className="codicon codicon-loading codicon-modifier-spin" /> Reading packages…</div>}
      {pkgs && (
        <div className="tw-section" style={{ paddingBottom: 0 }}>
          <h4>{pkgs.length} installed {checking && <span style={{ textTransform: "none" }}>· checking for updates…</span>}</h4>
        </div>
      )}
      {shown.map((p) => (
        <div key={p.name} className="tw-row">
          <span className="grow" title={p.name}>{p.name}</span>
          <span className="tw-tag">{p.version}</span>
          {p.latest && <span className="tw-tag ok" title="Newer version available">→ {p.latest}</span>}
          {p.latest && (
            <button className="icon-btn row-action" title={`Upgrade to ${p.latest}`} disabled={!!busy} onClick={() => void pip(`Upgrade ${p.name}`, ["install", "-U", p.name])}>
              <i className="codicon codicon-arrow-up" />
            </button>
          )}
          <button className="icon-btn row-action" title="Uninstall" disabled={!!busy} onClick={() => void pip(`Uninstall ${p.name}`, ["uninstall", "-y", p.name])}>
            <i className="codicon codicon-trash" />
          </button>
        </div>
      ))}
    </>
  );
}

// ================= Tests (pytest) =================
interface TestResult { status: "passed" | "failed" | "skipped" | "error"; message?: string; time?: number }
interface TestNode { id: string; file: string; name: string; cls?: string }

/** pytest's junit classname for a node id: "tests/test_a.py::TestX::test_y" → "tests.test_a.TestX". */
function junitKey(n: TestNode) {
  const mod = n.file.replace(/\.py$/, "").replace(/[\\/]/g, ".");
  return `${n.cls ? `${mod}.${n.cls}` : mod}::${n.name}`;
}

function parseJunit(xml: string): Map<string, TestResult> {
  const out = new Map<string, TestResult>();
  const doc = new DOMParser().parseFromString(xml, "text/xml");
  doc.querySelectorAll("testcase").forEach((tc) => {
    const key = `${tc.getAttribute("classname") ?? ""}::${tc.getAttribute("name") ?? ""}`;
    const fail = tc.querySelector("failure");
    const error = tc.querySelector("error");
    const skip = tc.querySelector("skipped");
    const el = fail ?? error ?? skip;
    out.set(key, {
      status: fail ? "failed" : error ? "error" : skip ? "skipped" : "passed",
      message: el ? [el.getAttribute("message"), el.textContent].filter(Boolean).join("\n\n").trim() : undefined,
      time: Number(tc.getAttribute("time")) || undefined,
    });
  });
  return out;
}

const STATUS_ICON: Record<TestResult["status"], [string, string]> = {
  passed: ["pass-filled", "#3fb950"],
  failed: ["error", "var(--error)"],
  error: ["warning", "var(--warning, #d29922)"],
  skipped: ["debug-step-over", "var(--fg-muted)"],
};

function TestsTool() {
  const root = useRoot();
  const { exe } = useInterpreter();
  const [tests, setTests] = useState<TestNode[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [collectErr, setCollectErr] = useState<string | null>(null);
  const [results, setResults] = useState<Map<string, TestResult>>(new Map());
  const [running, setRunning] = useState<Set<string> | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const seq = useRef(0);

  const collect = async () => {
    if (!root || !exe) return;
    const my = ++seq.current;
    const r = await sh(exe, ["-m", "pytest", "--collect-only", "-q", "-p", "no:cacheprovider"], root, 120, UTF8);
    if (my !== seq.current) return;
    if (/No module named pytest/i.test(r.stderr + r.stdout)) {
      setMissing(true);
      setTests([]);
      return;
    }
    setMissing(false);
    const nodes: TestNode[] = [];
    for (const line of r.stdout.split(/\r?\n/)) {
      const l = line.trim();
      if (!l.includes("::") || /^(=|ERROR|FAILED)/.test(l)) continue;
      const parts = l.split("::");
      nodes.push({ id: l, file: parts[0], name: parts[parts.length - 1], cls: parts.length > 2 ? parts.slice(1, -1).join(".") : undefined });
    }
    setTests(nodes);
    // Exit code 5 = no tests collected; 2 = collection errors.
    setCollectErr(r.code === 2 || r.code === 1 ? (r.stdout.split(/=+ ?ERRORS ?=+/)[1] ?? r.stderr ?? "").trim().slice(0, 4000) || "Collection failed — see output." : null);
  };
  useEffect(() => {
    setTests(null);
    void collect();
  }, [root, exe]); // eslint-disable-line react-hooks/exhaustive-deps
  useFsChange(
    (p) => !!root && under(root, p) && !/[\\/](\.venv|venv|\.git|__pycache__|\.pytest_cache|node_modules)[\\/]/i.test(p) && /(^|[\\/])(test_[^\\/]*|[^\\/]*_test|conftest)\.py$|[\\/](pytest\.ini|pyproject\.toml|setup\.cfg|tox\.ini)$/i.test(p),
    () => void collect(),
    [root, exe],
    600,
  );

  const byFile = useMemo(() => {
    const m = new Map<string, TestNode[]>();
    for (const t of tests ?? []) m.set(t.file, [...(m.get(t.file) ?? []), t]);
    return m;
  }, [tests]);

  if (!root) return <NoFolder />;

  const run = async (ids: string[] | null) => {
    if (!exe) return;
    await saveAll();
    const xml = join(root, ".pytest_cache", "puirkle-junit.xml");
    await api.createDir(join(root, ".pytest_cache")).catch(() => {});
    setRunning(new Set(ids ?? (tests ?? []).map((t) => t.id)));
    const args = ["-m", "pytest", "-q", "-rA", "--tb=short", `--junitxml=${xml}`, "-o", "junit_family=xunit2", ...(ids ?? [])];
    await runTask(ids?.length === 1 ? `pytest ${basename(ids[0])}` : "pytest", [{ program: exe, args, cwd: root, env: UTF8 }], { reveal: false });
    setRunning(null);
    try {
      const res = parseJunit(await api.readFile(xml));
      setResults((prev) => {
        const next = new Map(prev);
        for (const t of tests ?? []) {
          const r = res.get(junitKey(t)) ?? res.get(`${junitKey(t).split("::")[0]}::${t.name}`);
          if (r) next.set(t.id, r);
        }
        return next;
      });
      const failed = [...res.values()].filter((r) => r.status === "failed" || r.status === "error").length;
      toast(failed ? "warning" : "info", failed ? tr("toast.tests.failed", { count: failed }) : tr("toast.tests.passedCount", { count: res.size }));
    } catch {
      toast("warning", tr("toast.tests.noReport"));
    }
  };

  const reveal = async (t: TestNode) => {
    const path = join(root, t.file);
    let line = 1;
    try {
      const text = await api.readFile(path);
      const fn = t.name.replace(/\[.*$/, "");
      const i = text.split(/\r?\n/).findIndex((l) => new RegExp(`^\\s*(async\\s+)?def\\s+${fn}\\s*\\(`).test(l));
      if (i >= 0) line = i + 1;
    } catch { /* ignore */ }
    await openFile(path, { line, col: 1 });
  };

  const counts = { passed: 0, failed: 0 };
  results.forEach((r) => (r.status === "passed" ? counts.passed++ : r.status !== "skipped" && counts.failed++));

  return (
    <>
      <div className="tw-toolbar">
        <button className="btn small primary" disabled={!tests?.length || !!running} onClick={() => void run(null)}>
          <i className="codicon codicon-run-all" /> Run all
        </button>
        {counts.failed > 0 && (
          <button className="btn small" disabled={!!running} onClick={() => void run((tests ?? []).filter((t) => ["failed", "error"].includes(results.get(t.id)?.status ?? "")).map((t) => t.id))}>
            Rerun failed
          </button>
        )}
        <span style={{ flex: 1 }} />
        {results.size > 0 && (
          <>
            <span className="tw-tag ok">{counts.passed} passed</span>
            {counts.failed > 0 && <span className="tw-tag bad">{counts.failed} failed</span>}
          </>
        )}
      </div>
      {!exe && <div className="tw-empty">No interpreter selected. Pick one in the Interpreter tool.</div>}
      {missing && (
        <div className="tw-empty">
          pytest isn't installed for this interpreter.
          <div style={{ marginTop: 8 }}>
            <button
              className="btn small primary"
              onClick={async () => {
                await runTask("pip install pytest", [{ program: exe!, args: ["-m", "pip", "install", "pytest"], cwd: root, env: UTF8 }]);
                window.dispatchEvent(new CustomEvent("puirkle:pip-changed"));
                void collect();
              }}
            >
              Install pytest
            </button>
          </div>
        </div>
      )}
      {exe && tests == null && <div className="tw-empty"><i className="codicon codicon-loading codicon-modifier-spin" /> Discovering tests…</div>}
      {tests && !missing && tests.length === 0 && !collectErr && <div className="tw-empty">No tests found. Name files <code>test_*.py</code> and functions <code>test_*</code>.</div>}
      {collectErr && <div className="tw-output" style={{ color: "var(--error)" }}>{collectErr}</div>}
      {[...byFile.entries()].map(([file, list]) => {
        const isCollapsed = collapsed.has(file);
        const failed = list.some((t) => ["failed", "error"].includes(results.get(t.id)?.status ?? ""));
        const allPassed = list.every((t) => results.get(t.id)?.status === "passed");
        return (
          <div key={file}>
            <div className="tw-row" onClick={() => setCollapsed((c) => { const n = new Set(c); if (n.has(file)) n.delete(file); else n.add(file); return n; })} style={{ cursor: "pointer" }}>
              <i className={`codicon codicon-chevron-${isCollapsed ? "right" : "down"}`} />
              <i className="codicon codicon-file-code" style={{ color: failed ? "var(--error)" : allPassed ? "#3fb950" : undefined }} />
              <span className="grow" title={file}>{file}</span>
              <span className="tw-tag">{list.length}</span>
              <button className="icon-btn row-action" title="Run file" disabled={!!running} onClick={(e) => { e.stopPropagation(); void run([file]); }}>
                <i className="codicon codicon-play" />
              </button>
            </div>
            {!isCollapsed && list.map((t) => {
              const r = results.get(t.id);
              const spinning = running?.has(t.id);
              const [icon, color] = r ? STATUS_ICON[r.status] : ["circle-large-outline", "var(--fg-muted)"];
              return (
                <div key={t.id}>
                  <div className="tw-row" style={{ paddingLeft: 36, cursor: "pointer" }} onClick={() => { void reveal(t); if (r?.message) setOpen(open === t.id ? null : t.id); }} title={t.id}>
                    <i className={`codicon codicon-${spinning ? "loading codicon-modifier-spin" : icon}`} style={{ color: spinning ? undefined : color }} />
                    <span className="grow">{t.cls ? <span style={{ color: "var(--fg-muted)" }}>{t.cls}.</span> : null}{t.name}</span>
                    {r?.time != null && <span style={{ color: "var(--fg-muted)", fontSize: 11 }}>{r.time < 1 ? `${Math.round(r.time * 1000)}ms` : `${r.time.toFixed(1)}s`}</span>}
                    <button className="icon-btn row-action" title="Run test" disabled={!!running} onClick={(e) => { e.stopPropagation(); void run([t.id]); }}>
                      <i className="codicon codicon-play" />
                    </button>
                  </div>
                  {open === t.id && r?.message && <div className="tw-output" style={{ marginLeft: 36, color: r.status === "skipped" ? undefined : "var(--error)" }}>{r.message}</div>}
                </div>
              );
            })}
          </div>
        );
      })}
    </>
  );
}

// ================= Python Console =================
let consoleTerm: Term | null = null;
let consoleExe: string | null = null;

async function startConsole(root: string, exe: string) {
  if (consoleTerm) closeTerminal(consoleTerm.id);
  consoleExe = exe;
  consoleTerm = await terminalWith("Python Console", `& ${psq(exe)} -i -q`, root, { keepActive: false });
  return consoleTerm;
}

function b64(s: string) {
  return btoa(String.fromCharCode(...new TextEncoder().encode(s)));
}

function sendCode(code: string) {
  if (!consoleTerm?.alive) return;
  // Base64 keeps quotes, indentation and blank lines intact in the REPL.
  const line = `exec(compile(__import__('base64').b64decode('${b64(code)}').decode('utf-8'), '<selection>', 'exec'), globals())\r`;
  void api.ptyWrite(consoleTerm.id, line);
  consoleTerm.term.focus();
}

function ConsoleTool() {
  const root = useRoot();
  const { exe } = useInterpreter();
  const { terms } = useTerminals();
  const host = useRef<HTMLDivElement>(null);
  const [, force] = useState(0);
  const alive = !!consoleTerm && terms.includes(consoleTerm) && consoleTerm.alive;

  useEffect(() => {
    if (!root || !exe) return;
    if (!consoleTerm || !terms.includes(consoleTerm)) {
      consoleTerm = null;
      void startConsole(root, exe).then(() => force((n) => n + 1));
    }
  }, [root, exe, terms.length]); // eslint-disable-line react-hooks/exhaustive-deps

  // Keep the console's xterm element mounted here (the Panel may borrow it if its tab is clicked).
  useEffect(() => {
    const h = host.current;
    if (!h || !consoleTerm || !terms.includes(consoleTerm)) return;
    if (consoleTerm.el.parentElement !== h) {
      while (h.firstChild) h.removeChild(h.firstChild);
      h.appendChild(consoleTerm.el);
      requestAnimationFrame(() => {
        refitTerminals();
        consoleTerm?.term.focus();
      });
    }
  });
  useEffect(() => {
    const h = host.current;
    if (!h) return;
    const ro = new ResizeObserver(() => refitTerminals());
    ro.observe(h);
    return () => ro.disconnect();
  }, []);

  // Switching interpreter restarts the console.
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent<{ path: string }>).detail;
      if (root && consoleTerm && consoleExe && d?.path && !samePath(d.path, consoleExe)) void startConsole(root, d.path).then(() => force((n) => n + 1));
    };
    window.addEventListener(PY_EVENT, h);
    return () => window.removeEventListener(PY_EVENT, h);
  }, [root]);

  if (!root) return <NoFolder />;
  if (!exe) return <div className="tw-empty">No interpreter selected. Pick one in the Interpreter tool.</div>;

  const activePath = getState().active;
  const runFile = async () => {
    const p = getState().active;
    if (!p || !/\.py$/i.test(p)) return toast("info", tr("toast.openPyFirst"));
    await saveAll();
    const q = p.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    sendCode(`__file__ = '${q}'\nexec(compile(open(__file__, encoding='utf-8').read(), __file__, 'exec'), globals())`);
  };
  const sendSelection = () => {
    const ed = getEditor();
    const model = ed?.getModel();
    const sel = ed?.getSelection();
    if (!ed || !model || !sel) return;
    let text = sel.isEmpty() ? model.getLineContent(sel.startLineNumber) : model.getValueInRange(sel);
    // Dedent so an indented block still runs.
    const lines = text.split(/\r?\n/);
    const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => /^\s*/.exec(l)![0].length));
    if (Number.isFinite(indent) && indent > 0) text = lines.map((l) => l.slice(Math.min(indent, /^\s*/.exec(l)![0].length))).join("\n");
    sendCode(text);
  };

  return (
    <>
      <div className="tw-toolbar">
        <button className="btn small" onClick={runFile} disabled={!alive} title={activePath ? `Run ${basename(activePath)} in the console` : "Run the current file"}>
          <i className="codicon codicon-play" /> Run file
        </button>
        <button className="btn small" onClick={sendSelection} disabled={!alive} title="Send the selection (or current line) to the console">
          <i className="codicon codicon-debug-line-by-line" /> Send selection
        </button>
        <span style={{ flex: 1 }} />
        <button className="icon-btn" title="Restart console" onClick={() => void startConsole(root, exe).then(() => force((n) => n + 1))}>
          <i className="codicon codicon-debug-restart" />
        </button>
      </div>
      <div ref={host} className="term-container" style={{ flex: 1, minHeight: 120, padding: "4px 0 0 8px" }} />
    </>
  );
}

registerTool({ id: "python.env", title: "Interpreter", label: "Python", icon: "symbol-namespace", component: InterpreterTool });
registerTool({ id: "python.packages", title: "Packages", icon: "package", component: PackagesTool });
registerTool({ id: "python.tests", title: "Tests", icon: "beaker", component: TestsTool });
registerTool({ id: "python.console", title: "Python Console", label: "Console", icon: "terminal", component: ConsoleTool });

