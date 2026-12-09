// Java edition tool windows: Maven / Gradle, Tests (JUnit), Dependencies. Hierarchies live in ./hierarchy.
import "./hierarchy";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { registerTool } from "../editions";
import { useStore, getState, setState, toast, javaHome, type RunSession } from "../store";
import { api, on, basename, join, type MainClass } from "../ipc";
import { lsp } from "../lsp/manager";
import { pathToUri } from "../lsp/convert";
import { editFile, modelForPath, openFile, saveAll, saveDoc } from "../workspace";
import { monaco } from "../monacoSetup";
import { t as tr } from "../i18n";

// ───────────────────────────── shared: project + build tools ─────────────────────────────

export interface BuildTool {
  id: string;
  name: string;
  path: string | null;
  bundled: boolean;
  system: string | null;
  bundled_path: string | null;
  bundle_version: string;
}

export interface JavaBuildInfo {
  root: string;
  pom: string | null;
  gradleFile: string | null;
  mvnw: string | null;
  gradlew: string | null;
  tools: BuildTool[];
}

type Exe = { exe: string; source: "wrapper" | "system" | "bundled" };

async function detectBuild(root: string): Promise<JavaBuildInfo> {
  const ex = async (n: string) => ((await api.pathExists(join(root, n)).catch(() => false)) ? join(root, n) : null);
  const [pom, kts, groovy, mvnw, gradlew, tools] = await Promise.all([
    ex("pom.xml"),
    ex("build.gradle.kts"),
    ex("build.gradle"),
    ex("mvnw.cmd"),
    ex("gradlew.bat"),
    invoke<BuildTool[]>("buildtool_status").catch(() => [] as BuildTool[]),
  ]);
  return { root, pom, gradleFile: kts ?? groovy, mvnw, gradlew, tools };
}

function mavenExe(i: JavaBuildInfo): Exe | null {
  if (i.mvnw) return { exe: i.mvnw, source: "wrapper" };
  const t = i.tools.find((t) => t.id === "maven");
  return t?.path ? { exe: t.path, source: t.bundled ? "bundled" : "system" } : null;
}
function gradleExe(i: JavaBuildInfo): Exe | null {
  if (i.gradlew) return { exe: i.gradlew, source: "wrapper" };
  const t = i.tools.find((t) => t.id === "gradle");
  return t?.path ? { exe: t.path, source: t.bundled ? "bundled" : "system" } : null;
}

/** Live project/build-tool info: re-detected when files change, tools get installed or the window regains focus. */
function useJavaBuild(): JavaBuildInfo | null {
  const root = useStore((s) => s.root);
  const version = useStore((s) => s.explorerVersion);
  const [info, setInfo] = useState<JavaBuildInfo | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const f = () => setTick((n) => n + 1);
    window.addEventListener("puirkle:tools-changed", f);
    window.addEventListener("puirkle:buildtools-changed", f);
    return () => {
      window.removeEventListener("puirkle:tools-changed", f);
      window.removeEventListener("puirkle:buildtools-changed", f);
    };
  }, []);
  useEffect(() => {
    if (!root) {
      setInfo(null);
      return;
    }
    let live = true;
    detectBuild(root).then((i) => live && setInfo(i));
    return () => {
      live = false;
    };
  }, [root, version, tick]);
  return info;
}

function envForJava(): Record<string, string> {
  const env: Record<string, string> = {};
  const jh = javaHome();
  if (jh) env.JAVA_HOME = jh;
  return env;
}

/** Tell jdtls the build file changed so it re-imports the classpath. */
export function refreshJavaProject(buildFile: string | null) {
  const c = lsp.clientById("jdtls");
  if (!c || c.disposed || !buildFile) return;
  c.notify("java/projectConfigurationUpdate", { uri: pathToUri(buildFile) });
}

// Build sessions show in the Output panel, like Run does. Process ids start with "jb-".
let wired: Promise<void> | null = null;
const exitHandlers = new Map<string, (code: number | null) => void>();
function wire() {
  if (!wired)
    wired = (async () => {
      await on<{ id: string; data: string; err: boolean }>("proc-out", ({ id, data, err }) => {
        if (!id.startsWith("jb-")) return;
        setState((s) => ({
          runs: s.runs.map((r) => (r.id === id ? { ...r, chunks: [...r.chunks.slice(-4000), { text: data, err, meta: data.startsWith("> ") }] } : r)),
        }));
      });
      await on<{ id: string; code: number | null }>("proc-exit", ({ id, code }) => {
        if (!id.startsWith("jb-")) return;
        setState((s) => ({
          runs: s.runs.map((r) =>
            r.id === id
              ? { ...r, running: false, exitCode: code, chunks: [...r.chunks, { text: `\n[${code === 0 ? "BUILD SUCCESS" : code == null ? "Stopped" : "BUILD FAILED (exit " + code + ")"}]\n`, err: code !== 0, meta: true }] }
              : r,
          ),
        }));
        const h = exitHandlers.get(id);
        exitHandlers.delete(id);
        h?.(code);
      });
    })();
  return wired;
}

/** Run a build command in the Output panel. Resolves with the exit code. */
export async function startBuild(opts: { title: string; program: string; args: string[]; cwd: string; buildFile?: string | null }): Promise<number | null> {
  await wire();
  await saveAll();
  const prev = getState().runs.find((r) => r.title === opts.title && r.running);
  if (prev) await api.procKill(prev.id).catch(() => {});
  const id = `jb-${Date.now()}`;
  const session: RunSession = {
    id,
    title: opts.title,
    running: true,
    exitCode: undefined,
    chunks: [{ text: `> ${basename(opts.program)} ${opts.args.join(" ")}\n`, err: false, meta: true }],
  };
  setState((s) => ({ runs: [...s.runs.filter((r) => r.running || r.title !== opts.title).slice(-8), session], activeRun: id, panelOpen: true, panel: "output" }));
  const done = new Promise<number | null>((res) => exitHandlers.set(id, res));
  try {
    await api.runSteps(id, [{ program: opts.program, args: opts.args, cwd: opts.cwd, env: envForJava() }]);
  } catch (e) {
    exitHandlers.delete(id);
    toast("error", String(e));
    setState((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, running: false, exitCode: -1 } : r)) }));
    return -1;
  }
  const code = await done;
  refreshJavaProject(opts.buildFile ?? null);
  return code;
}

// Bundled tool install (shared by the build/tests/deps windows).
const installing = new Set<string>();
export async function installBuildTool(id: "maven" | "gradle", onLine?: (l: string) => void) {
  if (installing.has(id)) return;
  installing.add(id);
  const tid = toast("info", tr("toast.tool.installing", { name: id === "maven" ? "Maven" : "Gradle" }), undefined, { sticky: true, progress: true });
  const un = await on<{ id: string; line: string; done: boolean; ok: boolean }>("buildtool-install", (e) => {
    if (e.id === id) onLine?.(e.line);
  });
  try {
    await invoke("buildtool_install", { id });
    toast("info", tr("toast.tool.ready", { name: id === "maven" ? "Maven" : "Gradle" }));
  } catch (e) {
    toast("error", tr("toast.tool.installFailed", { name: id, error: String(e) }));
  } finally {
    un();
    installing.delete(id);
    import("../store").then((m) => m.dismissToast(tid));
    window.dispatchEvent(new Event("puirkle:buildtools-changed"));
  }
}

function SourceTag({ exe }: { exe: Exe | null }) {
  if (!exe) return <span className="tw-tag bad">not installed</span>;
  return (
    <span className={`tw-tag ${exe.source === "wrapper" ? "ok" : ""}`} title={exe.exe}>
      {exe.source}
    </span>
  );
}

function InstallButton({ id }: { id: "maven" | "gradle" }) {
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="tw-section">
      <button
        className="btn primary"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          await installBuildTool(id, setLine);
          setBusy(false);
        }}
      >
        <i className={`codicon codicon-${busy ? "loading codicon-modifier-spin" : "cloud-download"}`} /> Install bundled {id === "maven" ? "Maven 3.9.9" : "Gradle 8.14.3"}
      </button>
      {line && <div style={{ color: "var(--fg-muted)", marginTop: 6, fontSize: 12 }}>{line}</div>}
    </div>
  );
}

const STYLE = `
.jt-group { display:flex; align-items:center; gap:6px; padding: 4px 8px; cursor:pointer; font-weight:600; font-size:12px; color: var(--fg-muted); }
.jt-group:hover { color: var(--fg); }
.jt-run { color: #3fb950; }
.jt-check { display:flex; align-items:center; gap:4px; font-size:12px; color: var(--fg-muted); cursor:pointer; }
.jt-pass { color:#3fb950; } .jt-fail { color: var(--error); } .jt-skip { color: var(--warning); }
.jt-bar { display:flex; height:4px; margin: 0 12px 6px; border-radius:2px; overflow:hidden; background: var(--bg-hover); }
.jt-stack { font-family: var(--mono, Consolas, monospace); font-size: 11px; white-space: pre-wrap; color: var(--fg-muted); padding: 4px 12px 8px 46px; max-height: 240px; overflow:auto; user-select:text; }
.jt-row-sub { padding-left: 28px; }
.jt-desc { color: var(--fg-muted); margin-left: 6px; }
.jt-chooser { display:flex; gap:6px; padding: 6px 12px; }
`;
function Style() {
  return <style>{STYLE}</style>;
}

function Group({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <div className="jt-group" onClick={() => setOpen(!open)}>
        <i className={`codicon codicon-chevron-${open ? "down" : "right"}`} />
        {title}
      </div>
      {open && children}
    </div>
  );
}

function TaskRow({ name, desc, icon = "symbol-event", onRun }: { name: string; desc?: string; icon?: string; onRun: () => void }) {
  return (
    <div className="tw-row jt-row-sub" onDoubleClick={onRun} title={desc ? `${name} — ${desc}` : name}>
      <i className={`codicon codicon-${icon}`} style={{ color: "var(--accent)" }} />
      <span className="grow">
        {name}
        {desc && <span className="jt-desc">{desc}</span>}
      </span>
      <button className="icon-btn row-action jt-run" title={`Run ${name}`} onClick={onRun}>
        <i className="codicon codicon-play" />
      </button>
    </div>
  );
}

function NoBuildFile() {
  return (
    <div className="tw-empty">
      This folder has no <b>pom.xml</b> or <b>build.gradle</b>, so it's built with plain <code>javac</code> (Run still works).
      <br />
      <br />
      Want Maven or Gradle? Create a new project from the <b>Maven</b> or <b>Gradle</b> template and copy your sources into
      <code> src/main/java</code>.
      <div style={{ marginTop: 10 }}>
        <button className="btn" onClick={() => import("../project").then((m) => m.newProject())}>
          <i className="codicon codicon-new-folder" /> New project…
        </button>
      </div>
    </div>
  );
}

// ───────────────────────────── Maven / Gradle tool window ─────────────────────────────

const MAVEN_LIFECYCLE: [string, string][] = [
  ["clean", "Delete target/"],
  ["validate", "Check the project is correct"],
  ["compile", "Compile main sources"],
  ["test", "Run unit tests"],
  ["package", "Build the JAR/WAR"],
  ["verify", "Run integration checks"],
  ["install", "Install into ~/.m2"],
];

function useMains(root: string | undefined) {
  const version = useStore((s) => s.explorerVersion);
  const project = useStore((s) => s.project);
  const [mains, setMains] = useState<MainClass[]>([]);
  useEffect(() => {
    if (!root) return;
    let live = true;
    const h = setTimeout(() => {
      api
        .findJavaMains(root, project?.java_src_dirs ?? [])
        .then((m) => live && setMains(m))
        .catch(() => {});
    }, 400);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [root, version, project]);
  return mains;
}

function MavenPanel({ info }: { info: JavaBuildInfo }) {
  const exe = mavenExe(info);
  const [skipTests, setSkipTests] = useState(false);
  const [offline, setOffline] = useState(false);
  const [custom, setCustom] = useState("");
  const mains = useMains(info.root);
  const [main, setMain] = useState("");
  const mainClass = main || mains[0]?.class_name || "";

  const run = (goals: string[], title?: string) => {
    if (!exe) return toast("warning", tr("toast.tool.missing", { name: "Maven" }));
    const args = ["-B", ...(offline ? ["-o"] : []), ...(skipTests ? ["-DskipTests"] : []), ...goals];
    void startBuild({ title: title ?? `mvn ${goals.join(" ")}`, program: exe.exe, args, cwd: info.root, buildFile: info.pom });
  };

  return (
    <>
      <div className="tw-toolbar">
        <i className="codicon codicon-package" style={{ color: "var(--accent)" }} />
        <b>Maven</b>
        <SourceTag exe={exe} />
        <span style={{ flex: 1 }} />
        <button className="icon-btn" title="Reload project (jdtls)" onClick={() => refreshJavaProject(info.pom)}>
          <i className="codicon codicon-sync" />
        </button>
        <button className="icon-btn" title="Open pom.xml" onClick={() => info.pom && openFile(info.pom)}>
          <i className="codicon codicon-go-to-file" />
        </button>
      </div>
      {!exe && <InstallButton id="maven" />}
      <div className="tw-toolbar" style={{ gap: 12 }}>
        <label className="jt-check">
          <input type="checkbox" checked={skipTests} onChange={(e) => setSkipTests(e.target.checked)} /> Skip tests
        </label>
        <label className="jt-check">
          <input type="checkbox" checked={offline} onChange={(e) => setOffline(e.target.checked)} /> Offline
        </label>
      </div>
      <Group title="Lifecycle">
        {MAVEN_LIFECYCLE.map(([g, d]) => (
          <TaskRow key={g} name={g} desc={d} icon="symbol-event" onRun={() => run([g])} />
        ))}
        <TaskRow name="clean install" desc="Full rebuild" icon="symbol-event" onRun={() => run(["clean", "install"])} />
      </Group>
      <Group title="Plugins">
        <TaskRow name="dependency:tree" desc="Show resolved dependencies" icon="symbol-method" onRun={() => run(["dependency:tree"])} />
        <TaskRow name="dependency:resolve" desc="Download dependencies" icon="symbol-method" onRun={() => run(["dependency:resolve"])} />
        <TaskRow name="versions:display-dependency-updates" desc="Newer versions" icon="symbol-method" onRun={() => run(["org.codehaus.mojo:versions-maven-plugin:2.18.0:display-dependency-updates"], "mvn versions")} />
        <div className="tw-row jt-row-sub">
          <i className="codicon codicon-symbol-method" style={{ color: "var(--accent)" }} />
          <span>exec:java</span>
          <select className="tw-select grow" value={mainClass} onChange={(e) => setMain(e.target.value)} title="Main class">
            {mains.length === 0 && <option value="">(no main class)</option>}
            {mains.map((m) => (
              <option key={m.class_name} value={m.class_name}>
                {m.class_name}
              </option>
            ))}
          </select>
          <button
            className="icon-btn jt-run"
            title="Compile and run the main class"
            disabled={!mainClass}
            onClick={() => run(["compile", "org.codehaus.mojo:exec-maven-plugin:3.5.0:java", `-Dexec.mainClass=${mainClass}`], mainClass)}
          >
            <i className="codicon codicon-play" />
          </button>
        </div>
      </Group>
      <div className="tw-section">
        <h4>Run goal</h4>
        <form
          style={{ display: "flex", gap: 6 }}
          onSubmit={(e) => {
            e.preventDefault();
            const goals = custom.trim().split(/\s+/).filter(Boolean);
            if (goals.length) run(goals);
          }}
        >
          <input className="tw-input" placeholder="e.g. clean package -Pprod" value={custom} onChange={(e) => setCustom(e.target.value)} />
          <button className="btn" type="submit">
            Run
          </button>
        </form>
      </div>
    </>
  );
}

interface GradleGroup {
  name: string;
  tasks: { name: string; desc?: string }[];
}
const gradleTaskCache = new Map<string, { build: string; groups: GradleGroup[] }>();

function parseGradleTasks(out: string): GradleGroup[] {
  const lines = out.split(/\r?\n/);
  const groups: GradleGroup[] = [];
  let cur: GradleGroup | null = null;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^-{3,}$/.test(lines[i + 1] ?? "") && l.trim() && !/^-+$/.test(l)) {
      cur = { name: l.trim().replace(/ tasks$/i, ""), tasks: [] };
      groups.push(cur);
      i++;
      continue;
    }
    if (!cur || !l.trim()) continue;
    if (/^(Pattern|To see|BUILD|Rules)/.test(l)) continue;
    const m = /^([\w:.-]+)(?: - (.*))?$/.exec(l.trim());
    if (m) cur.tasks.push({ name: m[1], desc: m[2] });
  }
  return groups.filter((g) => g.tasks.length && !/^rules$/i.test(g.name));
}

const GRADLE_FALLBACK: GradleGroup[] = [
  { name: "Build", tasks: [{ name: "build" }, { name: "clean" }, { name: "assemble" }, { name: "jar" }] },
  { name: "Application", tasks: [{ name: "run" }] },
  { name: "Verification", tasks: [{ name: "test" }, { name: "check" }] },
  { name: "Help", tasks: [{ name: "dependencies" }, { name: "projects" }, { name: "tasks" }] },
];

function GradlePanel({ info }: { info: JavaBuildInfo }) {
  const exe = gradleExe(info);
  const [groups, setGroups] = useState<GradleGroup[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [custom, setCustom] = useState("");
  const [offline, setOffline] = useState(false);
  const [skipTests, setSkipTests] = useState(false);
  const version = useStore((s) => s.explorerVersion);

  // Load the task list once per build-file content (re-run when the build script changes).
  useEffect(() => {
    if (!exe || !info.gradleFile) return;
    let live = true;
    const h = setTimeout(async () => {
      const build = await api.readFile(info.gradleFile!).catch(() => "");
      const key = info.root;
      const cached = gradleTaskCache.get(key);
      if (cached && cached.build === build) {
        setGroups(cached.groups);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const r = await api.exec(exe.exe, ["tasks", "--all", "-q", "--console=plain"], info.root, envForJava(), 300);
        if (!live) return;
        if (r.code === 0) {
          const g = parseGradleTasks(r.stdout);
          gradleTaskCache.set(key, { build, groups: g });
          setGroups(g);
        } else {
          setError((r.stderr || r.stdout).trim().split(/\r?\n/).slice(-6).join("\n"));
        }
      } catch (e) {
        if (live) setError(String(e));
      } finally {
        if (live) setLoading(false);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [exe?.exe, info.gradleFile, info.root, version]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (tasks: string[]) => {
    if (!exe) return toast("warning", tr("toast.tool.missing", { name: "Gradle" }));
    const args = ["--console=plain", ...(offline ? ["--offline"] : []), ...(skipTests ? ["-x", "test"] : []), ...tasks];
    void startBuild({ title: `gradle ${tasks.join(" ")}`, program: exe.exe, args, cwd: info.root, buildFile: info.gradleFile });
  };
  const shown = groups ?? GRADLE_FALLBACK;

  return (
    <>
      <div className="tw-toolbar">
        <i className="codicon codicon-symbol-structure" style={{ color: "var(--accent)" }} />
        <b>Gradle</b>
        <SourceTag exe={exe} />
        {loading && <i className="codicon codicon-loading codicon-modifier-spin" title="Loading tasks…" />}
        <span style={{ flex: 1 }} />
        {!info.gradlew && exe && (
          <button className="icon-btn" title="Generate Gradle wrapper (gradlew)" onClick={() => run(["wrapper"])}>
            <i className="codicon codicon-wand" />
          </button>
        )}
        <button className="icon-btn" title="Reload project (jdtls)" onClick={() => refreshJavaProject(info.gradleFile)}>
          <i className="codicon codicon-sync" />
        </button>
        <button className="icon-btn" title="Open build script" onClick={() => info.gradleFile && openFile(info.gradleFile)}>
          <i className="codicon codicon-go-to-file" />
        </button>
      </div>
      {!exe && <InstallButton id="gradle" />}
      <div className="tw-toolbar" style={{ gap: 12 }}>
        <label className="jt-check">
          <input type="checkbox" checked={skipTests} onChange={(e) => setSkipTests(e.target.checked)} /> Skip tests
        </label>
        <label className="jt-check">
          <input type="checkbox" checked={offline} onChange={(e) => setOffline(e.target.checked)} /> Offline
        </label>
      </div>
      {error && (
        <div className="tw-empty" style={{ whiteSpace: "pre-wrap", color: "var(--error)" }}>
          Couldn't list tasks:
          {"\n" + error}
        </div>
      )}
      {!groups && !loading && exe && !error && <div className="tw-empty">Loading tasks…</div>}
      {shown.map((g) => (
        <Group key={g.name} title={g.name} defaultOpen={/build|application|verification/i.test(g.name)}>
          {g.tasks.map((t) => (
            <TaskRow key={t.name} name={t.name} desc={t.desc} onRun={() => run([t.name])} />
          ))}
        </Group>
      ))}
      <div className="tw-section">
        <h4>Run task</h4>
        <form
          style={{ display: "flex", gap: 6 }}
          onSubmit={(e) => {
            e.preventDefault();
            const t = custom.trim().split(/\s+/).filter(Boolean);
            if (t.length) run(t);
          }}
        >
          <input className="tw-input" placeholder="e.g. clean build --info" value={custom} onChange={(e) => setCustom(e.target.value)} />
          <button className="btn" type="submit">
            Run
          </button>
        </form>
      </div>
    </>
  );
}

function BuildToolWindow() {
  const info = useJavaBuild();
  const [pref, setPref] = useState<"maven" | "gradle" | null>(null);
  if (!info) return <div className="tw-empty">Open a folder to use Maven or Gradle.</div>;
  const both = !!info.pom && !!info.gradleFile;
  const kind = info.pom && info.gradleFile ? (pref ?? "maven") : info.pom ? "maven" : info.gradleFile ? "gradle" : null;
  return (
    <>
      <Style />
      {both && (
        <div className="jt-chooser">
          <button className={`btn small ${kind === "maven" ? "primary" : ""}`} onClick={() => setPref("maven")}>
            Maven
          </button>
          <button className={`btn small ${kind === "gradle" ? "primary" : ""}`} onClick={() => setPref("gradle")}>
            Gradle
          </button>
        </div>
      )}
      {kind === "maven" && <MavenPanel info={info} />}
      {kind === "gradle" && <GradlePanel info={info} />}
      {!kind && <NoBuildFile />}
    </>
  );
}

// ───────────────────────────── Tests (JUnit 4/5) ─────────────────────────────

interface TestMethod {
  name: string;
  line: number;
}
interface TestClass {
  fqn: string;
  path: string;
  line: number;
  methods: TestMethod[];
}
interface TestResult {
  status: "pass" | "fail" | "skip";
  time: number;
  message?: string;
  detail?: string;
}

const TEST_ANN = /@(?:org\.junit\.(?:jupiter\.api\.|jupiter\.params\.)?)?(Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)\b/g;

function lineAt(text: string, offset: number) {
  let n = 1;
  for (let i = 0; i < offset && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

function parseTestClass(path: string, text: string): TestClass | null {
  TEST_ANN.lastIndex = 0;
  if (!TEST_ANN.test(text)) return null;
  const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(text)?.[1];
  const stem = basename(path).replace(/\.java$/, "");
  const methods: TestMethod[] = [];
  // Find each test annotation, then the next method declaration (`<type> name(`) after it,
  // skipping other annotations such as @ValueSource(...) or @DisplayName("...").
  const ann = /@(?:[\w.]+\.)?(?:Test|ParameterizedTest|RepeatedTest|TestFactory|TestTemplate)\b/g;
  const decl = /[\w>\]?]\s+([A-Za-z_]\w*)\s*\(/g;
  // Blank out strings and comments (same length, so offsets stay valid).
  text = text.replace(/"(?:\\.|[^"\\\n])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (s) => s.replace(/[^\n]/g, " "));
  let m: RegExpExecArray | null;
  while ((m = ann.exec(text))) {
    decl.lastIndex = m.index + m[0].length;
    const d = decl.exec(text);
    if (!d) break;
    const name = d[1];
    const nameAt = d.index + d[0].indexOf(name, 1);
    if (!methods.some((x) => x.name === name)) methods.push({ name, line: lineAt(text, nameAt) });
    ann.lastIndex = Math.max(ann.lastIndex, nameAt);
  }
  if (!methods.length) return null;
  const clsIdx = new RegExp(`\\bclass\\s+${stem}\\b`).exec(text)?.index ?? 0;
  return { fqn: pkg ? `${pkg}.${stem}` : stem, path, line: lineAt(text, clsIdx), methods };
}

async function discoverTests(root: string): Promise<TestClass[]> {
  const files = await api.listFiles(root);
  const cands = files.filter((f) => f.endsWith(".java") && (/[\\/]src[\\/]test[\\/]/i.test(f) || /(Test|Tests|IT|TestCase)\.java$/.test(basename(f)))).slice(0, 600);
  const out: TestClass[] = [];
  await Promise.all(
    cands.map(async (f) => {
      const text = await api.readFile(f).catch(() => "");
      const c = parseTestClass(f, text);
      if (c) out.push(c);
    }),
  );
  return out.sort((a, b) => a.fqn.localeCompare(b.fqn));
}

const cleanName = (n: string) => n.replace(/[([].*$/, "").trim();

async function loadReports(root: string): Promise<Map<string, TestResult>> {
  const res = new Map<string, TestResult>();
  const dirs = [join(root, "target", "surefire-reports"), join(root, "target", "failsafe-reports"), join(root, "build", "test-results", "test")];
  for (const d of dirs) {
    const entries = await api.listDir(d).catch(() => []);
    for (const e of entries) {
      if (e.is_dir || !/^TEST-.*\.xml$/i.test(e.name)) continue;
      const xml = await api.readFile(e.path).catch(() => "");
      const doc = new DOMParser().parseFromString(xml, "application/xml");
      doc.querySelectorAll("testcase").forEach((tc) => {
        const cls = tc.getAttribute("classname") ?? "";
        const name = cleanName(tc.getAttribute("name") ?? "");
        const fail = tc.querySelector("failure, error");
        const skip = tc.querySelector("skipped");
        const r: TestResult = {
          status: fail ? "fail" : skip ? "skip" : "pass",
          time: Number(tc.getAttribute("time")) || 0,
          message: fail?.getAttribute("message") ?? skip?.getAttribute("message") ?? undefined,
          detail: fail?.textContent?.trim() || undefined,
        };
        const key = `${cls}#${name}`;
        const prev = res.get(key);
        // Parameterized tests report one case per invocation: any failure wins.
        if (!prev || r.status === "fail" || (prev.status === "skip" && r.status === "pass")) res.set(key, prev && prev.status === "fail" ? prev : r);
      });
    }
  }
  return res;
}

function statusIcon(s?: TestResult["status"]) {
  if (s === "pass") return <i className="codicon codicon-pass-filled jt-pass" />;
  if (s === "fail") return <i className="codicon codicon-error jt-fail" />;
  if (s === "skip") return <i className="codicon codicon-circle-slash jt-skip" />;
  return <i className="codicon codicon-circle-large-outline" style={{ color: "var(--fg-muted)" }} />;
}

function TestsToolWindow() {
  const info = useJavaBuild();
  const version = useStore((s) => s.explorerVersion);
  const [classes, setClasses] = useState<TestClass[] | null>(null);
  const [results, setResults] = useState<Map<string, TestResult>>(new Map());
  const [running, setRunning] = useState(false);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [onlyFailed, setOnlyFailed] = useState(false);
  const root = info?.root;

  useEffect(() => {
    if (!root) return;
    let live = true;
    const h = setTimeout(() => {
      discoverTests(root).then((c) => live && setClasses(c));
      loadReports(root).then((r) => live && !running && setResults(r));
    }, 400);
    return () => {
      live = false;
      clearTimeout(h);
    };
  }, [root, version]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!info) return <div className="tw-empty">Open a folder to see its tests.</div>;
  const maven = info.pom ? mavenExe(info) : null;
  const gradle = !info.pom && info.gradleFile ? gradleExe(info) : null;
  const canRun = !!(maven || gradle);

  const runTests = async (cls?: string, method?: string) => {
    if (!canRun) {
      setState({ rightTool: "java.build" });
      return toast("info", tr("toast.tests.needTool"));
    }
    setRunning(true);
    let code: number | null;
    if (maven) {
      const sel = cls ? [`-Dtest=${cls.split(".").pop()}${method ? "#" + method : ""}`, "-Dsurefire.failIfNoSpecifiedTests=false", "-DfailIfNoTests=false"] : [];
      code = await startBuild({ title: `Tests${cls ? ": " + (cls.split(".").pop() + (method ? "." + method : "")) : ""}`, program: maven.exe, args: ["-B", "test", ...sel], cwd: info.root, buildFile: info.pom });
    } else {
      const sel = cls ? ["--tests", `${cls}${method ? "." + method : ""}`] : [];
      code = await startBuild({ title: `Tests${cls ? ": " + (cls.split(".").pop() + (method ? "." + method : "")) : ""}`, program: gradle!.exe, args: ["--console=plain", "test", ...sel], cwd: info.root, buildFile: info.gradleFile });
    }
    const r = await loadReports(info.root);
    setResults(r);
    setRunning(false);
    const failed = [...r.values()].filter((x) => x.status === "fail").length;
    if (code === 0 && !failed) toast("info", tr("toast.tests.passed"));
    else if (failed) {
      toast("warning", tr("toast.tests.failed", { count: failed }));
      setOnlyFailed(false);
    }
  };

  const all = classes ?? [];
  const resFor = (c: TestClass, m: TestMethod) => results.get(`${c.fqn}#${m.name}`);
  const classStatus = (c: TestClass): TestResult["status"] | undefined => {
    const st = c.methods.map((m) => resFor(c, m)?.status);
    if (st.includes("fail")) return "fail";
    if (st.every((s) => s === "pass" || s === "skip") && st.some((s) => s === "pass")) return "pass";
    if (st.every((s) => s === "skip")) return "skip";
    return undefined;
  };
  let pass = 0,
    fail = 0,
    skip = 0;
  for (const c of all)
    for (const m of c.methods) {
      const s = resFor(c, m)?.status;
      if (s === "pass") pass++;
      else if (s === "fail") fail++;
      else if (s === "skip") skip++;
    }
  const total = pass + fail + skip;
  const q = filter.toLowerCase();
  const shown = all
    .map((c) => ({
      c,
      methods: c.methods.filter((m) => (!q || c.fqn.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)) && (!onlyFailed || resFor(c, m)?.status === "fail")),
    }))
    .filter((x) => x.methods.length);
  const toggle = (k: string) => {
    const n = new Set(open);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    setOpen(n);
  };

  return (
    <>
      <Style />
      <div className="tw-toolbar">
        <button className="btn small primary" disabled={running || !all.length} onClick={() => runTests()}>
          <i className={`codicon codicon-${running ? "loading codicon-modifier-spin" : "run-all"}`} /> Run all
        </button>
        <button className={`icon-btn ${onlyFailed ? "active" : ""}`} title="Show only failed" onClick={() => setOnlyFailed(!onlyFailed)}>
          <i className="codicon codicon-filter" />
        </button>
        <span style={{ flex: 1 }} />
        {maven && <span className="tw-tag">Maven</span>}
        {gradle && <span className="tw-tag">Gradle</span>}
        {!canRun && <span className="tw-tag bad">needs Maven/Gradle</span>}
      </div>
      {total > 0 && (
        <>
          <div style={{ padding: "6px 12px 4px", fontSize: 12, display: "flex", gap: 10 }}>
            <span className="jt-pass"><i className="codicon codicon-pass" /> {pass} passed</span>
            <span className="jt-fail"><i className="codicon codicon-error" /> {fail} failed</span>
            {skip > 0 && <span className="jt-skip">⊘ {skip} skipped</span>}
          </div>
          <div className="jt-bar">
            <div style={{ width: `${(pass / total) * 100}%`, background: "#3fb950" }} />
            <div style={{ width: `${(fail / total) * 100}%`, background: "var(--error)" }} />
            <div style={{ width: `${(skip / total) * 100}%`, background: "var(--warning)" }} />
          </div>
        </>
      )}
      <div style={{ padding: "4px 12px" }}>
        <input className="tw-input" placeholder="Filter tests" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {classes === null && <div className="tw-empty">Looking for tests…</div>}
      {classes && !classes.length && (
        <div className="tw-empty">
          No JUnit tests found. Put test classes in <code>src/test/java</code> and mark methods with <code>@Test</code>.
          {!canRun && (
            <>
              <br />
              <br />
              Running tests needs Maven or Gradle (they download JUnit for you).
            </>
          )}
        </div>
      )}
      {shown.map(({ c, methods }) => {
        const expanded = !open.has(c.fqn); // expanded by default
        return (
          <div key={c.fqn}>
            <div className="tw-row" onClick={() => toggle(c.fqn)} title={c.path}>
              <i className={`codicon codicon-chevron-${expanded ? "down" : "right"}`} />
              {statusIcon(classStatus(c))}
              <span className="grow" onDoubleClick={() => openFile(c.path, { line: c.line })}>
                {c.fqn.split(".").pop()}
                <span className="jt-desc">{c.fqn.includes(".") ? c.fqn.slice(0, c.fqn.lastIndexOf(".")) : ""}</span>
              </span>
              <button
                className="icon-btn row-action jt-run"
                title="Run class"
                disabled={running}
                onClick={(e) => {
                  e.stopPropagation();
                  void runTests(c.fqn);
                }}
              >
                <i className="codicon codicon-play" />
              </button>
            </div>
            {expanded &&
              methods.map((m) => {
                const r = resFor(c, m);
                const k = `${c.fqn}#${m.name}`;
                const showDetail = r?.status === "fail" && open.has(k);
                return (
                  <div key={k}>
                    <div
                      className="tw-row jt-row-sub"
                      title={r?.message ?? m.name}
                      onClick={() => {
                        void openFile(c.path, { line: m.line });
                        if (r?.status === "fail") toggle(k);
                      }}
                    >
                      {statusIcon(r?.status)}
                      <span className="grow">
                        {m.name}
                        {r && <span className="jt-desc">{r.time ? `${Math.round(r.time * 1000)} ms` : ""}</span>}
                      </span>
                      <button
                        className="icon-btn row-action jt-run"
                        title="Run test"
                        disabled={running}
                        onClick={(e) => {
                          e.stopPropagation();
                          void runTests(c.fqn, m.name);
                        }}
                      >
                        <i className="codicon codicon-play" />
                      </button>
                    </div>
                    {r?.status === "fail" && (
                      <div className="tw-row jt-row-sub" style={{ paddingLeft: 46, color: "var(--error)", fontSize: 12 }} onClick={() => toggle(k)}>
                        <span className="grow">{r.message || "Failed"}</span>
                        <i className={`codicon codicon-chevron-${showDetail ? "up" : "down"}`} />
                      </div>
                    )}
                    {showDetail && r?.detail && <div className="jt-stack">{r.detail}</div>}
                  </div>
                );
              })}
          </div>
        );
      })}
    </>
  );
}

// ───────────────────────────── Dependencies ─────────────────────────────

interface Dep {
  group: string;
  artifact: string;
  version?: string;
  scope?: string;
  /** offsets of the whole declaration in the build file (for removal) */
  start: number;
  end: number;
}

/** Replace XML comments with spaces so offsets stay valid. */
const blankComments = (t: string) => t.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));

function regions(text: string, tag: string): [number, number][] {
  const out: [number, number][] = [];
  const re = new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push([m.index, m.index + m[0].length]);
  return out;
}
const inAny = (i: number, rs: [number, number][]) => rs.some(([a, b]) => i >= a && i < b);

function parsePomDeps(raw: string): Dep[] {
  const text = blankComments(raw);
  const skip = [...regions(text, "dependencyManagement"), ...regions(text, "build"), ...regions(text, "profiles"), ...regions(text, "reporting")];
  const out: Dep[] = [];
  const re = /<dependency>([\s\S]*?)<\/dependency>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (inAny(m.index, skip)) continue;
    const tag = (n: string) => new RegExp(`<${n}>\\s*([^<]*?)\\s*</${n}>`).exec(m![1])?.[1];
    // Include leading whitespace and the trailing newline so removal leaves no blank line.
    let start = m.index;
    while (start > 0 && (text[start - 1] === " " || text[start - 1] === "\t")) start--;
    let end = m.index + m[0].length;
    if (text[end] === "\r") end++;
    if (text[end] === "\n") end++;
    out.push({ group: tag("groupId") ?? "?", artifact: tag("artifactId") ?? "?", version: tag("version"), scope: tag("scope"), start, end });
  }
  return out;
}

const GRADLE_CONFS = "implementation|api|compileOnly|runtimeOnly|testImplementation|testRuntimeOnly|testCompileOnly|annotationProcessor|testAnnotationProcessor|kapt|developmentOnly|compile|testCompile";
function parseGradleDeps(text: string): Dep[] {
  const out: Dep[] = [];
  const re = new RegExp(`^[ \\t]*(${GRADLE_CONFS})[ \\t]*\\(?[ \\t]*["']([^"':]+):([^"':]+)(?::([^"']+))?["'][^\\n]*\\n?`, "gm");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ scope: m[1], group: m[2], artifact: m[3], version: m[4], start: m.index, end: m.index + m[0].length });
  return out;
}

interface SearchDoc {
  g: string;
  a: string;
  latestVersion?: string;
  v?: string;
}

async function searchCentral(q: string): Promise<SearchDoc[]> {
  const url = "https://search.maven.org/solrsearch/select?q=" + encodeURIComponent(q) + "&rows=20&wt=json";
  let json: any;
  try {
    const r = await fetch(url);
    json = await r.json();
  } catch {
    // CORS or offline in the webview: fall back to curl.
    const r = await api.exec("curl", ["-sS", "-L", "--fail", url], getState().root ?? ".", undefined, 30);
    if (r.code !== 0) throw new Error(r.stderr || "search failed");
    json = JSON.parse(r.stdout);
  }
  return (json?.response?.docs ?? []) as SearchDoc[];
}

async function applyEdit(path: string, start: number, end: number, text: string) {
  await editFile(path, (model) => {
    const a = model.getPositionAt(start);
    const b = model.getPositionAt(end);
    model.pushStackElement();
    model.pushEditOperations([], [{ range: new monaco.Range(a.lineNumber, a.column, b.lineNumber, b.column), text }], () => null);
    model.pushStackElement();
  });
  if (modelForPath(path)) await saveDoc(path);
  refreshJavaProject(path);
}

async function currentText(path: string) {
  return modelForPath(path)?.getValue() ?? (await api.readFile(path));
}

async function addToPom(pom: string, g: string, a: string, v: string, test: boolean) {
  const raw = await currentText(pom);
  const text = blankComments(raw);
  const nl = raw.includes("\r\n") ? "\r\n" : "\n";
  const skip = [...regions(text, "dependencyManagement"), ...regions(text, "build"), ...regions(text, "profiles")];
  const re = /<\/dependencies>/g;
  let m: RegExpExecArray | null;
  let at = -1;
  while ((m = re.exec(text))) if (!inAny(m.index, skip)) at = m.index;
  const block = (ind: string) =>
    [`${ind}<dependency>`, `${ind}  <groupId>${g}</groupId>`, `${ind}  <artifactId>${a}</artifactId>`, `${ind}  <version>${v}</version>`, ...(test ? [`${ind}  <scope>test</scope>`] : []), `${ind}</dependency>`].join(nl) + nl;
  if (at >= 0) {
    const lineStart = text.lastIndexOf("\n", at) + 1;
    const closeInd = text.slice(lineStart, at).match(/^[ \t]*/)?.[0] ?? "    ";
    const ind = closeInd + (closeInd.includes("\t") ? "\t" : "  ");
    // Insert before the indentation of </dependencies>.
    await applyEdit(pom, lineStart, lineStart, block(ind));
  } else {
    const end = text.lastIndexOf("</project>");
    if (end < 0) throw new Error("pom.xml has no </project>");
    const lineStart = text.lastIndexOf("\n", end) + 1;
    await applyEdit(pom, lineStart, lineStart, `    <dependencies>${nl}${block("        ")}    </dependencies>${nl}`);
  }
}

async function addToGradle(file: string, g: string, a: string, v: string, test: boolean) {
  const text = await currentText(file);
  const kts = file.endsWith(".kts");
  const conf = test ? "testImplementation" : "implementation";
  const line = kts ? `${conf}("${g}:${a}:${v}")` : `${conf} '${g}:${a}:${v}'`;
  const nl = text.includes("\r\n") ? "\r\n" : "\n";
  // Top-level dependencies { } (not the one inside buildscript { }).
  const re = /^dependencies\s*\{/gm;
  const m = re.exec(text);
  if (m) {
    let depth = 0;
    for (let i = m.index + m[0].length - 1; i < text.length; i++) {
      if (text[i] === "{") depth++;
      else if (text[i] === "}" && --depth === 0) {
        const lineStart = text.lastIndexOf("\n", i) + 1;
        await applyEdit(file, lineStart, lineStart, `    ${line}${nl}`);
        return;
      }
    }
  }
  const sep = text.endsWith("\n") ? "" : nl;
  await applyEdit(file, text.length, text.length, `${sep}${nl}dependencies {${nl}    ${line}${nl}}${nl}`);
}

async function downloadJar(root: string, g: string, a: string, v: string) {
  const lib = join(root, "lib");
  await api.createDir(lib).catch(() => {});
  const url = `https://repo1.maven.org/maven2/${g.replace(/\./g, "/")}/${a}/${v}/${a}-${v}.jar`;
  const dest = join(lib, `${a}-${v}.jar`);
  const r = await api.exec("curl", ["-sS", "-L", "--fail", "-o", dest, url], root, undefined, 300);
  if (r.code !== 0) throw new Error(r.stderr || "download failed");
  const c = lsp.clientById("jdtls");
  c?.notify("workspace/didChangeWatchedFiles", { changes: [{ uri: pathToUri(dest), type: 1 }] });
}

function AddDependency({ info, kind }: { info: JavaBuildInfo; kind: "maven" | "gradle" | "plain" }) {
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchDoc[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [test, setTest] = useState(false);
  const [err, setErr] = useState("");
  const seq = useRef(0);
  useEffect(() => {
    if (q.trim().length < 2) {
      setResults(null);
      return;
    }
    const my = ++seq.current;
    const h = setTimeout(async () => {
      setBusy(true);
      setErr("");
      try {
        const r = await searchCentral(q.trim());
        if (my === seq.current) setResults(r);
      } catch (e) {
        if (my === seq.current) setErr(String(e));
      } finally {
        if (my === seq.current) setBusy(false);
      }
    }, 350);
    return () => clearTimeout(h);
  }, [q]);

  const add = async (d: SearchDoc) => {
    const v = d.latestVersion ?? d.v ?? "";
    try {
      if (kind === "maven") await addToPom(info.pom!, d.g, d.a, v, test);
      else if (kind === "gradle") await addToGradle(info.gradleFile!, d.g, d.a, v, test);
      else await downloadJar(info.root, d.g, d.a, v);
      toast("info", tr("toast.dep.added", { name: `${d.g}:${d.a}:${v}` }));
    } catch (e) {
      toast("error", tr("toast.dep.addFailed", { error: String(e) }));
    }
  };

  return (
    <div className="tw-section">
      <h4>Add dependency</h4>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input className="tw-input" placeholder="Search Maven Central (e.g. gson, junit-jupiter)" value={q} onChange={(e) => setQ(e.target.value)} />
        {busy && <i className="codicon codicon-loading codicon-modifier-spin" />}
      </div>
      {kind !== "plain" && (
        <label className="jt-check" style={{ marginTop: 6 }}>
          <input type="checkbox" checked={test} onChange={(e) => setTest(e.target.checked)} /> For tests only
        </label>
      )}
      {kind === "plain" && <div style={{ color: "var(--fg-muted)", fontSize: 12, marginTop: 6 }}>No Maven/Gradle: the JAR is downloaded into lib/.</div>}
      {err && <div style={{ color: "var(--error)", fontSize: 12, marginTop: 6 }}>{err}</div>}
      {results && !results.length && !busy && <div style={{ color: "var(--fg-muted)", fontSize: 12, marginTop: 6 }}>Nothing found.</div>}
      {results && results.length > 0 && (
        <div style={{ marginTop: 6, marginLeft: -12, marginRight: -12 }}>
          {results.map((d) => (
            <div className="tw-row" key={`${d.g}:${d.a}`} title={`${d.g}:${d.a}:${d.latestVersion ?? d.v}`}>
              <i className="codicon codicon-package" style={{ color: "var(--accent)" }} />
              <span className="grow">
                {d.a}
                <span className="jt-desc">
                  {d.g} · {d.latestVersion ?? d.v}
                </span>
              </span>
              <button className="btn small" onClick={() => add(d)}>
                Add
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function DepsToolWindow() {
  const info = useJavaBuild();
  const version = useStore((s) => s.explorerVersion);
  const [deps, setDeps] = useState<Dep[]>([]);
  const [jars, setJars] = useState<string[]>([]);
  const [tree, setTree] = useState<string | null>(null);
  const [treeBusy, setTreeBusy] = useState(false);
  const kind: "maven" | "gradle" | "plain" | null = !info ? null : info.pom ? "maven" : info.gradleFile ? "gradle" : "plain";
  const file = info?.pom ?? info?.gradleFile ?? null;

  // Live: re-parse when files change on disk and when the open build file is edited.
  const [edits, setEdits] = useState(0);
  useEffect(() => {
    if (!file) return;
    const model = modelForPath(file);
    if (!model) return;
    let h = 0;
    const d = model.onDidChangeContent(() => {
      clearTimeout(h);
      h = window.setTimeout(() => setEdits((n) => n + 1), 300);
    });
    return () => {
      clearTimeout(h);
      d.dispose();
    };
  }, [file, version]);

  useEffect(() => {
    if (!info) return;
    let live = true;
    (async () => {
      if (kind === "plain") {
        const e = await api.listDir(join(info.root, "lib")).catch(() => []);
        if (live) setJars(e.filter((x) => !x.is_dir && x.name.toLowerCase().endsWith(".jar")).map((x) => x.path));
        return;
      }
      const text = await currentText(file!).catch(() => "");
      if (live) setDeps(kind === "maven" ? parsePomDeps(text) : parseGradleDeps(text));
    })();
    return () => {
      live = false;
    };
  }, [info, kind, file, version, edits]);

  if (!info) return <div className="tw-empty">Open a folder to see its dependencies.</div>;

  const remove = async (d: Dep) => {
    await applyEdit(file!, d.start, d.end, "");
    toast("info", tr("toast.dep.removed", { name: `${d.group}:${d.artifact}` }));
  };

  const showTree = async () => {
    const exe = kind === "maven" ? mavenExe(info) : gradleExe(info);
    if (!exe) {
      setState({ rightTool: "java.build" });
      return toast("info", tr("toast.tool.installFirst", { name: kind === "maven" ? "Maven" : "Gradle" }));
    }
    setTreeBusy(true);
    setTree("");
    const args = kind === "maven" ? ["-B", "dependency:tree", "-DoutputType=text"] : ["--console=plain", "-q", "dependencies", "--configuration", "runtimeClasspath"];
    const r = await api.exec(exe.exe, args, info.root, envForJava(), 600).catch((e) => ({ code: -1, stdout: "", stderr: String(e) }));
    let out = r.stdout;
    if (kind === "maven") {
      const lines = out.split(/\r?\n/).map((l) => l.replace(/^\[INFO\] ?/, ""));
      const s = lines.findIndex((l) => /maven-dependency-plugin.*:tree/.test(l));
      const body = lines.slice(s >= 0 ? s + 1 : 0).filter((l) => !/^-{10,}|^BUILD |^Total time|^Finished at|^$/.test(l));
      out = body.join("\n");
    }
    setTree(r.code === 0 ? out.trim() : (r.stderr || r.stdout).trim());
    setTreeBusy(false);
  };

  const byScope = new Map<string, Dep[]>();
  for (const d of deps) {
    const s = d.scope ?? (kind === "maven" ? "compile" : "implementation");
    byScope.set(s, [...(byScope.get(s) ?? []), d]);
  }

  return (
    <>
      <Style />
      <div className="tw-toolbar">
        <i className="codicon codicon-library" style={{ color: "var(--accent)" }} />
        <b>{kind === "maven" ? "pom.xml" : kind === "gradle" ? basename(file!) : "lib/"}</b>
        <span style={{ flex: 1 }} />
        {kind !== "plain" && (
          <button className="btn small" disabled={treeBusy} onClick={showTree} title="Show the full resolved dependency tree">
            <i className={`codicon codicon-${treeBusy ? "loading codicon-modifier-spin" : "list-tree"}`} /> Full tree
          </button>
        )}
        {file && (
          <button className="icon-btn" title="Open build file" onClick={() => openFile(file)}>
            <i className="codicon codicon-go-to-file" />
          </button>
        )}
      </div>
      {kind !== "plain" && !deps.length && <div className="tw-empty">No dependencies declared yet.</div>}
      {[...byScope.entries()].map(([scope, list]) => (
        <Group key={scope} title={`${scope} (${list.length})`}>
          {list.map((d) => (
            <div className="tw-row jt-row-sub" key={`${d.group}:${d.artifact}:${d.start}`} title={`${d.group}:${d.artifact}:${d.version ?? ""}`}>
              <i className="codicon codicon-package" style={{ color: "var(--accent)" }} />
              <span className="grow">
                {d.artifact}
                <span className="jt-desc">
                  {d.group}
                  {d.version ? ` · ${d.version}` : ""}
                </span>
              </span>
              <button className="icon-btn row-action" title="Remove dependency" onClick={() => remove(d)}>
                <i className="codicon codicon-trash" />
              </button>
            </div>
          ))}
        </Group>
      ))}
      {kind === "plain" && (
        <Group title={`lib/*.jar (${jars.length})`}>
          {!jars.length && <div className="tw-empty">No JARs in lib/. Add one below or drop JAR files into lib/.</div>}
          {jars.map((j) => (
            <div className="tw-row jt-row-sub" key={j} title={j}>
              <i className="codicon codicon-file-zip" style={{ color: "var(--accent)" }} />
              <span className="grow">{basename(j)}</span>
              <button className="icon-btn row-action" title="Move to trash" onClick={() => api.deletePath(j).catch((e) => toast("error", String(e)))}>
                <i className="codicon codicon-trash" />
              </button>
            </div>
          ))}
        </Group>
      )}
      <AddDependency info={info} kind={kind!} />
      {tree !== null && (
        <div className="tw-section">
          <h4>
            Resolved tree
            <button className="icon-btn" style={{ float: "right" }} title="Hide" onClick={() => setTree(null)}>
              <i className="codicon codicon-close" />
            </button>
          </h4>
          <div className="tw-output" style={{ padding: 0 }}>{treeBusy ? "Resolving…" : tree || "(empty)"}</div>
        </div>
      )}
    </>
  );
}


registerTool({ id: "java.build", title: "Maven / Gradle", label: "Build tool", icon: "tools", component: BuildToolWindow });
registerTool({ id: "java.tests", title: "Tests", icon: "beaker", component: TestsToolWindow });
registerTool({ id: "java.deps", title: "Dependencies", label: "Libraries", icon: "library", component: DepsToolWindow });
