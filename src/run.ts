import { ensureTool } from "./runtimes";
import { chooseJava } from "./components/JavaVersionPicker";
// One-click Run for many languages. Picks a sensible build/run command for the current file/project,
// and runs run configurations imported from other IDEs (Eclipse, IntelliJ, VS Code, NetBeans, Visual Studio,
// Dev-C++, Code::Blocks).
import { api, on, basename, dirname, extname, join, samePath, type Step, type MainClass, type ProjectInfo, type RunConfig } from "./ipc";
import { getState, setState, toast, javaHome, type RunSession } from "./store";
import { saveAll } from "./workspace";
import { quickPick } from "./dialogs";
import { languageForPath } from "./monacoSetup";
import { t as tr, type MessageKey } from "./i18n";
import { javaCodeOnly, javaMainInText } from "./javaMain";


/** `file` is the single file being run, if any (the "What went wrong" box points tool errors at it). */
type Plan = { title: string; steps: Step[]; file?: string };

let wired = false;
let lastJavaMain: string | null = null;

async function wire() {
  if (wired) return;
  wired = true;
  await on<{ id: string; data: string; err: boolean }>("proc-out", ({ id, data, err }) => {
    if (id.startsWith("jb-") || id.startsWith("tool-")) return; // tool windows stream their own output
    setState((s) => ({
      runs: s.runs.map((r) => (r.id === id ? { ...r, chunks: [...r.chunks.slice(-4000), { text: data, err, meta: data.startsWith("> ") }] } : r)),
    }));
  });
  await on<{ id: string; code: number | null }>("proc-exit", ({ id, code }) => {
    if (id.startsWith("jb-") || id.startsWith("tool-")) return;
    setState((s) => ({
      runs: s.runs.map((r) =>
        r.id === id
          ? { ...r, running: false, exitCode: code, chunks: [...r.chunks, { text: `\n[${code === 0 ? "Done" : code == null ? "Stopped" : "Exited with code " + code}]\n`, err: code !== 0, meta: true }] }
          : r,
      ),
    }));
  });
}

function exe(name: string) {
  return name.replace(/[^\w.-]+/g, "_") + ".exe";
}

async function findUp(startDir: string, marker: string, stopAt?: string | null): Promise<string | null> {
  let dir = startDir;
  for (let i = 0; i < 30; i++) {
    if (await api.pathExists(join(dir, marker))) return dir;
    if (stopAt && dir.toLowerCase() === stopAt.toLowerCase()) break;
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  return null;
}

function baseEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  const jh = javaHome();
  if (jh) env.JAVA_HOME = jh;
  return env;
}

function readJson<T>(key: string): T | null {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

/** Interpreter chosen in the Python tool window (per folder), the imported one, the project .venv, or `python`. */
export async function resolvePython(root: string): Promise<string> {
  const chosen = readJson<{ root?: string; path?: string }>("puirkle.pythonInterpreter");
  if (chosen?.path && chosen.root && samePath(chosen.root, root)) return chosen.path;
  const imported = getState().project?.imported?.python_interpreter;
  if (imported && (await api.pathExists(imported))) return imported;
  for (const v of [".venv", "venv", "env"]) {
    const p = join(root, v, "Scripts", "python.exe");
    if (await api.pathExists(p)) return p;
  }
  return "python";
}

/** C/C++ compiler + flags, honouring the overrides saved by the C/C++ tool window. */
async function cppToolchain(lang: "c" | "cpp", hint?: string | null) {
  const o = readJson<{ compiler?: string; std?: string; flags?: string }>("puirkle.cpp") ?? {};
  let compiler = o.compiler?.trim() || null;
  if (!compiler) {
    const tools = await api.detectTools();
    const has = (n: string) => tools.some((t) => t.name === n && t.path);
    const prefs = lang === "c" ? ["gcc", "clang", "cl"] : ["g++", "clang++", "cl"];
    if (hint && has(hint)) compiler = hint;
    else compiler = prefs.find(has) ?? null;
  }
  const std = o.std?.trim() ? (o.std.startsWith("-std") ? o.std : `-std=${o.std}`) : null;
  const flags = o.flags?.trim() ? o.flags.trim().split(/\s+/) : [];
  return { compiler, std, flags };
}

function noCompiler() {
  toast("warning", tr("toast.noCompiler"), [{ label: tr("toast.installLlvm"), run: () => import("./setup").then((m) => m.installTool("cpp")) }]);
}

/** Is this program on the (augmented) PATH? Only names listed in detect_tools can be asked about. */
async function hasTool(name: string): Promise<boolean> {
  const tools = await api.detectTools();
  return tools.some((t) => t.name === name && !!t.path);
}

/** Say which program is missing, with a button that installs it (setup.ts TOOLCHAINS id). */
function missingTool(message: MessageKey, button: MessageKey, toolchain: string): null {
  toast("warning", tr(message), [{ label: tr(button), run: () => import("./setup").then((m) => m.installTool(toolchain)) }]);
  return null;
}

/**
 * A Node project around the file (Vue, React, Angular, Vite, Express…): the nearest package.json up to the
 * workspace root, if its scripts have "dev" or "start". Runs `npm run dev` (or start), with `npm install`
 * first when node_modules is missing. undefined means "not a project like that, run the file itself".
 */
async function planNpmProject(fdir: string, root: string, env: Record<string, string>): Promise<Plan | null | undefined> {
  const dir = await findUp(fdir, "package.json", root);
  if (!dir) return undefined;
  let scripts: Record<string, string> = {};
  try {
    scripts = JSON.parse(await api.readFile(join(dir, "package.json"))).scripts ?? {};
  } catch {
    return undefined;
  }
  const script = scripts.dev ? "dev" : scripts.start ? "start" : null;
  if (!script) return undefined;
  if (!(await ensureTool("npm"))) return null;
  const steps: Step[] = [];
  if (!(await api.pathExists(join(dir, "node_modules")))) {
    toast("info", tr("lang.npmInstall"));
    steps.push({ program: "npm", cwd: dir, env, args: ["install"] });
  }
  steps.push({ program: "npm", cwd: dir, env, args: ["run", script] });
  return { title: `${basename(dir)} · npm run ${script}`, steps };
}

/** A MongoDB shell script: *.mongodb(.js), or plain JS using the shell's db object without Node imports. */
async function isMongoScript(file: string): Promise<boolean> {
  if (/\.mongodb(?:\.js)?$/i.test(file)) return true;
  try {
    const src = await api.readFile(file);
    if (/\brequire\s*\(|^\s*import\s/m.test(src)) return false;
    return /\bdb\.getSiblingDB\s*\(|\bdb\.\w+\.(?:find|findOne|insertOne|insertMany|updateOne|updateMany|deleteOne|deleteMany|aggregate|drop|countDocuments)\s*\(/.test(src);
  } catch {
    return false;
  }
}

async function currentProject(root: string): Promise<ProjectInfo> {
  const proj = await api.detectProject(root);
  setState({ project: proj });
  return proj;
}

/** Java run configurations of the project (imported from other IDEs). */
function javaConfigs(p: ProjectInfo | null): RunConfig[] {
  return (p?.imported?.run_configs ?? []).filter((c) => c.kind === "java");
}

/** The source root of a Java file: its folder minus the package folders (src/com/x/A.java with package com.x -> src). */
async function javaSourceRoot(file: string): Promise<string> {
  let dir = dirname(file);
  try {
    const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(javaCodeOnly(await api.readFile(file)))?.[1];
    if (pkg) {
      for (const part of pkg.split(".").reverse()) {
        if (basename(dir).toLowerCase() !== part.toLowerCase()) return dirname(file);
        dir = dirname(dir);
      }
    }
  } catch {
    /* unreadable: use the file's folder */
  }
  return dir;
}

async function pickJavaMain(file: string | null, proj: ProjectInfo): Promise<MainClass | RunConfig | null> {
  const root = getState().root ?? (file ? dirname(file) : null);
  if (!root) return null;
  // Run always runs the open file when it has a main method, wherever it lives. Never fall back to the
  // class that ran before (that made Run start an old file when this one was outside the source folders).
  if (file && /\.java$/i.test(file)) {
    const own = await api
      .readFile(file)
      .then((text) => javaMainInText(text, file))
      .catch(() => null);
    if (own) return own;
  }
  const mains = await api.findJavaMains(root, proj.java_src_dirs);
  const configs = javaConfigs(proj);
  const inFile = file ? mains.find((m) => samePath(m.path, file)) : undefined;
  if (inFile) return inFile;
  if (!mains.length && !configs.length) {
    toast("warning", tr("toast.noMain"));
    return null;
  }
  if (mains.length === 1 && !configs.length) return mains[0];
  // With no file open, Run repeats the last class. With a Java file open that has no main, ask instead
  // of silently starting another file.
  const remembered = file && /\.java$/i.test(file) ? undefined : mains.find((m) => m.class_name === lastJavaMain);
  if (remembered && !configs.length) return remembered;
  const imported = proj.imported?.main_class;
  if (imported && !configs.length) {
    const m = mains.find((x) => x.class_name === imported);
    if (m) return m;
  }
  const items = [
    ...configs.map((c) => ({ label: c.name, description: `${c.main_class ?? c.program ?? ""} · ${c.from}`, icon: "debug-alt", value: c as MainClass | RunConfig })),
    ...mains.map((m) => ({ label: m.class_name, description: basename(m.path), icon: "coffee", value: m as MainClass | RunConfig })),
  ];
  const pick = await quickPick("Run which configuration or main class?", items);
  return (pick?.value as MainClass | RunConfig) ?? null;
}

function isConfig(x: MainClass | RunConfig): x is RunConfig {
  return (x as RunConfig).kind !== undefined;
}

/** Quote an argument for Maven/Gradle `--args` strings. */
function quoteArgs(args: string[]) {
  return args.map((a) => (/[\s"]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(" ");
}

/** Build (if needed) and run a Java main class with Maven, Gradle or plain javac. */
async function planJava(
  root: string,
  proj: ProjectInfo,
  mainClass: string,
  extra: { args?: string[]; vmArgs?: string[]; cwd?: string | null; env?: Record<string, string>; title?: string; mainFile?: string } = {},
): Promise<Plan | null> {
  const env = { ...baseEnv(), ...(extra.env ?? {}) };
  const args = extra.args ?? [];
  const vmArgs = extra.vmArgs ?? [];
  const cwd = extra.cwd || root;
  const title = extra.title ?? mainClass;
  lastJavaMain = mainClass;
  const enc = ["-Dstdout.encoding=UTF-8", "-Dstderr.encoding=UTF-8"];
  if (proj.kinds.includes("maven") && proj.maven) {
    const a = ["-q", "compile", "org.codehaus.mojo:exec-maven-plugin:3.5.0:java", `-Dexec.mainClass=${mainClass}`];
    if (args.length) a.push(`-Dexec.args=${quoteArgs(args)}`);
    return { title, steps: [{ program: proj.maven, cwd: root, env: vmArgs.length ? { ...env, MAVEN_OPTS: vmArgs.join(" ") } : env, args: a }] };
  }
  if (proj.kinds.includes("gradle") && proj.gradle) {
    const a = ["-q", "--console=plain", "run"];
    if (args.length) a.push(`--args=${quoteArgs(args)}`);
    return { title, steps: [{ program: proj.gradle, cwd: root, env, args: a }] };
  }
  if (!proj.gradle && proj.kinds.includes("gradle")) {
    toast("warning", tr("toast.noGradle"));
  }
  if (!proj.maven && proj.kinds.includes("maven")) {
    toast("warning", tr("toast.noMaven"));
  }
  const srcDirs = proj.java_src_dirs.filter((d) => !/(^|[\\/])test([\\/]|$)/i.test(d) && !(proj.imported?.test_dirs ?? []).includes(d));
  const out = join(root, "out");
  const argfile = join(out, ".sources");
  const n = await api.writeJavaSources(root, srcDirs.length ? srcDirs : proj.java_src_dirs, argfile);
  if (!n) {
    toast("warning", tr("toast.noJavaSources"));
    return null;
  }
  const classes = join(out, "classes");
  const libs = [...new Set([...(proj.libraries ?? []), join(root, "lib", "*")])];
  // Resources (IntelliJ/Eclipse resource folders) go on the runtime classpath as-is.
  const resources = (proj.imported?.resource_dirs ?? []).map((d) => (/^[a-z]:|^[\\/]/i.test(d) ? d : join(root, d)));
  const enc2 = proj.imported?.encoding || "UTF-8";
  // Honour the imported language level, but only when the selected JDK can compile for it.
  const jdk = getState().jdks.find((j) => j.home === javaHome()) ?? getState().jdks[0];
  let release = proj.imported?.java_version ? javaRelease(proj.imported.java_version) : null;
  if (release && (!jdk || Number(release) > jdk.major)) release = null;
  const javac = ["-d", classes, "-g", "-encoding", enc2, "-cp", libs.join(";")];
  if (release) javac.push("--release", release);
  // Running one file: compile only it, and let javac pull in the classes it uses from the source
  // folders. A broken file this program never uses no longer stops it, and errors are about this file.
  // The file itself is always compiled fresh, so a class file left from an earlier run is never used.
  const sources = extra.mainFile
    ? ["-sourcepath", (srcDirs.length ? srcDirs : proj.java_src_dirs).concat(await javaSourceRoot(extra.mainFile)).join(";"), "-implicit:class", extra.mainFile]
    : ["@" + argfile];
  return {
    title,
    steps: [
      { program: "javac", cwd: root, env, args: [...javac, ...sources] },
      { program: "java", cwd, env, args: [...enc, ...vmArgs, "-cp", [classes, ...resources, ...libs].join(";"), mainClass, ...args] },
    ],
  };
}

/** "1.8" -> "8", "17" -> "17"; only used when the running JDK supports --release. */
function javaRelease(v: string): string | null {
  const m = /^1\.(\d+)$/.exec(v) ?? /^(\d+)/.exec(v);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 8 ? String(n) : null;
}

/** Steps for an imported run configuration. */
export async function planConfig(cfg: RunConfig): Promise<Plan | null> {
  const root = getState().root;
  if (!root) return null;
  const env = { ...baseEnv(), ...cfg.env };
  const cwd = cfg.cwd || root;
  const title = cfg.name;
  switch (cfg.kind) {
    case "java": {
      if (cfg.program && /\.jar$/i.test(cfg.program)) {
        return { title, steps: [{ program: "java", cwd, env, args: [...cfg.vm_args, "-jar", cfg.program, ...cfg.args] }] };
      }
      if (!cfg.main_class) return null;
      const proj = await currentProject(root);
      return planJava(root, proj, cfg.main_class, { args: cfg.args, vmArgs: cfg.vm_args, cwd: cfg.cwd, env: cfg.env, title });
    }
    case "python": {
      const py = await resolvePython(root);
      const args = ["-u", ...(cfg.program ? [cfg.program] : []), ...cfg.args];
      return { title, steps: [{ program: py, cwd, env: { ...env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" }, args }] };
    }
    case "node":
      if (!cfg.program) return null;
      return { title, steps: [{ program: "node", cwd, env, args: [...cfg.vm_args, cfg.program, ...cfg.args] }] };
    case "cpp": {
      if (!cfg.sources.length) {
        toast("warning", `${cfg.name}: no C/C++ source files listed in the project.`);
        return null;
      }
      const lang = cfg.sources.every((s) => extname(s) === "c") ? "c" : "cpp";
      const tc = await cppToolchain(lang, cfg.program);
      if (!tc.compiler) {
    // No compiler on this computer: install clang (llvm-mingw on Windows) and use it.
    const cc = lang === "c" ? "clang" : "clang++";
    if (!(await ensureTool(cc))) return noCompiler(), null;
    tc.compiler = cc;
  }
      const out = join(root, "out");
      await api.createDir(out);
      const bin = join(out, exe(cfg.name));
      const compile = [...(tc.std ? [tc.std] : []), "-g", ...cfg.sources, ...cfg.flags, ...tc.flags, "-o", bin];
      return { title, steps: [{ program: tc.compiler, cwd, env, args: compile }, { program: bin, cwd, env, args: cfg.args }] };
    }
    case "dotnet": {
      if (!cfg.program) return null;
      if (/\.dll$/i.test(cfg.program)) return { title, steps: [{ program: "dotnet", cwd, env, args: [cfg.program, ...cfg.args] }] };
      const args = ["run", "--project", cfg.program];
      if (cfg.args.length) args.push("--", ...cfg.args);
      return { title, steps: [{ program: "dotnet", cwd, env, args }] };
    }
    case "command": {
      if (!cfg.program) return null;
      if (cfg.shell) {
        const line = [cfg.program, ...cfg.args].map((a) => (/\s/.test(a) && !/^".*"$/.test(a) ? `"${a}"` : a)).join(" ");
        return { title, steps: [{ program: "cmd", cwd, env, args: ["/d", "/s", "/c", line] }] };
      }
      return { title, steps: [{ program: cfg.program, cwd, env, args: cfg.args }] };
    }
  }
  toast("info", tr("toast.cantRun", { name: cfg.name, kind: cfg.kind }));
  return null;
}

/** Build the steps to run the given file (or project). */
export async function planRun(file: string | null, opts: { mainClass?: MainClass } = {}): Promise<Plan | null> {
  const root = getState().root ?? (file ? dirname(file) : null);
  if (!root) {
    toast("info", tr("toast.openFolderOrFile"));
    return null;
  }
  const env = baseEnv();
  const lang = file ? languageForPath(file) : "java";
  const ext = file ? extname(file) : "";
  const fdir = file ? dirname(file) : root;
  const out = join(root, "out");

  const p0 = getState().project;
  const javaProject = p0?.kinds.some((k) => k === "maven" || k === "gradle") || (p0?.java_src_dirs.length && javaConfigs(p0).length > 0);
  // Minecraft mods and plugins: Run Client / Run Server / Build instead of a main class.
  if (p0?.kinds.includes("gradle") && (lang === "java" || !file || lang === "json")) {
    const { detectMc, planMc } = await import("./minecraft");
    const mc = await detectMc(root);
    if (mc) return planMc(root, (await currentProject(root)).gradle, mc);
  }
  if (lang === "java" || (!file && javaProject)) {
    const proj = await currentProject(root);
    const main = opts.mainClass ?? (await pickJavaMain(file, proj));
    if (!main) return null;
    if (isConfig(main)) return planConfig(main);
    return planJava(root, proj, main.class_name, { mainFile: main.path || file || undefined });
  }
  if (!file) {
    // No file open: offer the imported run configurations.
    const cfgs = p0?.imported?.run_configs ?? [];
    if (cfgs.length) {
      const pick = cfgs.length === 1 ? { value: cfgs[0] } : await quickPick("Run which configuration?", cfgs.map((c) => ({ label: c.name, description: `${c.kind} · ${c.from}`, icon: "debug-alt", value: c })));
      return pick ? planConfig(pick.value as RunConfig) : null;
    }
    toast("info", tr("toast.openFileToRun"));
    return null;
  }
  const name = basename(file);
  const stem = name.replace(/\.[^.]+$/, "");
  switch (lang) {
    case "python": {
      const pyEnv = { ...env, PYTHONUNBUFFERED: "1", PYTHONIOENCODING: "utf-8" };
      let py = await resolvePython(root);
      const steps: Step[] = [];
      // A project with requirements.txt gets its own .venv, and the packages are (re)installed
      // whenever requirements.txt changes, so "Run" just works for things like discord.py bots.
      const reqDir = await findUp(fdir, "requirements.txt", root);
      if (reqDir) {
        const venvPy = join(reqDir, ".venv", "Scripts", "python.exe");
        if (py === "python") {
          if (!(await api.pathExists(venvPy))) steps.push({ program: "python", cwd: reqDir, env: pyEnv, args: ["-m", "venv", ".venv"] });
          py = venvPy;
        }
        if (samePath(py, venvPy)) {
          const req = await api.readFile(join(reqDir, "requirements.txt")).catch(() => "");
          const stamp = await api.readFile(join(reqDir, ".venv", "puirkle-requirements.txt")).catch(() => null);
          if (req.trim() && stamp !== req) {
            steps.push({ program: venvPy, cwd: reqDir, env: pyEnv, args: ["-m", "pip", "install", "--disable-pip-version-check", "-r", "requirements.txt"] });
            steps.push({ program: venvPy, cwd: reqDir, env: pyEnv, args: ["-c", "import shutil; shutil.copyfile('requirements.txt', '.venv/puirkle-requirements.txt')"] });
          }
        }
      }
      if (reqDir) {
        const stampFile = join(reqDir, ".venv", "puirkle-requirements.txt");
        void import("./liveConfig").then((m) => m.usePythonForLsp(py, samePath(py, join(reqDir, ".venv", "Scripts", "python.exe")) ? stampFile : undefined));
      }
      steps.push({ program: py, cwd: fdir, env: pyEnv, args: ["-u", file] });
      return { title: name, steps };
    }
    case "javascript":
    case "typescript": {
      if (lang === "javascript" && (await isMongoScript(file))) {
        if (!(await ensureTool("mongosh"))) return null;
        return { title: name, file, steps: [{ program: "mongosh", cwd: fdir, env, args: ["--quiet", "--file", file] }] };
      }
      // React / Vue / Angular / Node projects (JSX and TSX included) run through their package.json.
      const project = await planNpmProject(fdir, root, env);
      if (project !== undefined) return project;
      if (!(await ensureTool("node"))) return null;
      // Node itself can't read JSX; tsx can.
      if (lang === "javascript" && ext !== "jsx") return { title: name, file, steps: [{ program: "node", cwd: fdir, env, args: [file] }] };
      return { title: name, file, steps: [{ program: "npx", cwd: fdir, env, args: ["-y", "tsx", file] }] };
    }
    case "vue": {
      const project = await planNpmProject(fdir, root, env);
      if (project !== undefined) return project;
      toast("info", tr("lang.vueNeedsProject"));
      return null;
    }
    case "scss":
    case "sass": {
      // Compile next to the source: style.scss -> style.css.
      if (!(await ensureTool("npm"))) return null;
      const css = join(fdir, stem + ".css");
      return { title: name, file, steps: [{ program: "npx", cwd: fdir, env, args: ["-y", "sass", "--no-source-map", file, css] }] };
    }
    case "sql":
    case "mysql":
    case "pgsql": {
      // SQLite with a database file next to the script (shop.sql -> shop.db), so tables stay between runs.
      if (!(await ensureTool("sqlite3"))) return null;
      return { title: name, file, steps: [{ program: "sqlite3", cwd: fdir, env, args: ["-header", "-box", `${stem}.db`, `.read '${name}'`] }] };
    }
    case "r":
      if (!(await ensureTool("Rscript"))) return null;
      return { title: name, file, steps: [{ program: "Rscript", cwd: fdir, env, args: [file] }] };
    case "swift":
      if (!(await hasTool("swift"))) return missingTool("lang.noSwift", "lang.installSwift", "swift");
      return { title: name, file, steps: [{ program: "swift", cwd: fdir, env, args: [file] }] };
    case "xml":
      return { title: name, steps: [{ program: "cmd", cwd: fdir, env, args: ["/c", "start", "", file] }] };
    case "rust": {
      const crate = await findUp(fdir, "Cargo.toml", root);
      if (crate) return { title: basename(crate), steps: [{ program: "cargo", cwd: crate, env, args: ["run"] }] };
      const bin = join(out, exe(stem));
      await api.createDir(out);
      return { title: name, steps: [{ program: "rustc", cwd: fdir, env, args: [file, "-o", bin] }, { program: bin, cwd: fdir, env, args: [] }] };
    }
    case "go": {
      const mod = await findUp(fdir, "go.mod", root);
      return { title: name, steps: [{ program: "go", cwd: mod ?? fdir, env, args: mod ? ["run", "."] : ["run", file] }] };
    }
    case "c":
    case "cpp": {
      // A Dev-C++ / Code::Blocks / Visual Studio project containing this file builds all its sources.
      const cfg = (p0?.imported?.run_configs ?? []).find((c) => c.kind === "cpp" && c.sources.some((s) => samePath(s, file)));
      if (cfg) return planConfig(cfg);
      const tc = await cppToolchain(lang, null);
      if (!tc.compiler) {
    // No compiler on this computer: install clang (llvm-mingw on Windows) and use it.
    const cc = lang === "c" ? "clang" : "clang++";
    if (!(await ensureTool(cc))) return noCompiler(), null;
    tc.compiler = cc;
  }
      const bin = join(out, exe(stem));
      const std = tc.std ?? (lang === "c" ? "-std=c17" : "-std=c++20");
      await api.createDir(out);
      const compile = tc.compiler === "cl" ? ["/nologo", "/EHsc", "/Zi", ...tc.flags, file, `/Fe${bin}`, `/Fo${out}\\`] : [std, "-g", "-Wall", file, ...tc.flags, "-o", bin];
      return { title: name, steps: [{ program: tc.compiler, cwd: fdir, env, args: compile }, { program: bin, cwd: fdir, env, args: [] }] };
    }
    case "csharp": {
      const cfg = (p0?.imported?.run_configs ?? []).find((c) => c.kind === "dotnet" && c.program && samePath(dirname(c.program), fdir));
      if (cfg) return planConfig(cfg);
      return { title: name, steps: [{ program: "dotnet", cwd: fdir, env, args: ["run"] }] };
    }
    case "kotlin": {
      const jar = join(out, stem + ".jar");
      await api.createDir(out);
      return { title: name, steps: [{ program: "kotlinc", cwd: fdir, env, args: [file, "-include-runtime", "-d", jar] }, { program: "java", cwd: fdir, env, args: ["-jar", jar] }] };
    }
    case "php":
      return { title: name, steps: [{ program: "php", cwd: fdir, env, args: [file] }] };
    case "ruby":
      if (!(await ensureTool("ruby"))) return null;
      return { title: name, file, steps: [{ program: "ruby", cwd: fdir, env, args: [file] }] };
    case "lua":
      return { title: name, steps: [{ program: "lua", cwd: fdir, env, args: [file] }] };
    case "powershell":
      return { title: name, steps: [{ program: "powershell", cwd: fdir, env, args: ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", file] }] };
    case "bat":
      return { title: name, steps: [{ program: "cmd", cwd: fdir, env, args: ["/c", file] }] };
    case "shell":
      return { title: name, steps: [{ program: "bash", cwd: fdir, env, args: [file] }] };
    case "html":
      return { title: name, steps: [{ program: "cmd", cwd: fdir, env, args: ["/c", "start", "", file] }] };
  }
  if (ext === "jar") return { title: name, steps: [{ program: "java", cwd: fdir, env, args: ["-jar", file] }] };
  toast("info", tr("toast.unknownExt", { ext }));
  return null;
}

async function execute(plan: Plan | null) {
  if (!plan) return;
  // Stop a previous run of the same thing.
  const prev = getState().runs.find((r) => r.title === plan.title && r.running);
  if (prev) await api.procKill(prev.id);
  // Find or install every program the run needs (javac, lua, node, ...) before starting.
  let programs = [...new Set(plan.steps.map((s) => s.program))].filter((p) => !/[\\/]/.test(p) && !["cmd", "powershell", "start"].includes(p));
  // Java: with no JDK on this computer, ask which version to download instead of picking one.
  const JAVA_TOOLS = ["javac", "java", "jar", "javap", "jshell"];
  if (programs.some((p) => JAVA_TOOLS.includes(p))) {
    let home = javaHome();
    if (!home) {
      home = (await chooseJava("This program needs Java, and there's no Java on this computer yet. Puirkle downloads it for you (Eclipse Temurin, free), just for you, with no admin rights.")) ?? undefined;
      if (!home) return;
    }
    // Runs find javac and java through JAVA_HOME, so nothing else needs installing.
    for (const s of plan.steps) if (JAVA_TOOLS.includes(s.program) && !s.env?.JAVA_HOME) s.env = { ...(s.env ?? {}), JAVA_HOME: home };
    programs = programs.filter((p) => !JAVA_TOOLS.includes(p));
  }
  for (const p of programs) {
    if (!(await ensureTool(p))) return;
  }
  const id = `run-${Date.now()}`;
  const session: RunSession = { id, title: plan.title, file: plan.file, running: true, exitCode: undefined, chunks: [] };
  setState((s) => ({ runs: [...s.runs.filter((r) => r.running || r.title !== plan.title).slice(-8), session], activeRun: id, panelOpen: true, panel: "output" }));
  try {
    await api.runSteps(id, plan.steps);
  } catch (e) {
    toast("error", String(e));
  }
}

/** Run a list of steps (Ctrl+Shift+B build, tasks) in the Output panel. */
export async function runSteps(title: string, steps: Step[]) {
  await wire();
  await saveAll();
  await execute({ title, steps });
}

export async function runFile(file: string | null, opts: { mainClass?: MainClass } = {}) {
  await wire();
  await saveAll();
  await execute(await planRun(file, opts));
}

/** Run an imported run configuration (Eclipse .launch, IntelliJ run config, VS Code launch/task, …). */
export async function runConfig(cfg: RunConfig) {
  await wire();
  await saveAll();
  await execute(await planConfig(cfg));
}

export async function stopRun(id?: string) {
  const s = getState();
  const target = id ?? s.runs.find((r) => r.id === s.activeRun && r.running)?.id ?? s.runs.find((r) => r.running)?.id;
  if (target) await api.procKill(target);
}

export async function sendInput(id: string, line: string) {
  setState((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, chunks: [...r.chunks, { text: line + "\n", err: false }] } : r)) }));
  await api.procWrite(id, line + "\r\n").catch((e) => toast("warning", String(e)));
}

/** Start prepared steps as a run session without opening the Output panel (Learning mode). Returns the session id. */
export async function startSession(title: string, steps: Step[]): Promise<string> {
  await wire();
  const prev = getState().runs.find((r) => r.title === title && r.running);
  if (prev) await api.procKill(prev.id);
  const id = `run-${Date.now()}`;
  const session: RunSession = { id, title, running: true, exitCode: undefined, chunks: [] };
  setState((s) => ({ runs: [...s.runs.filter((r) => r.running || r.title !== title).slice(-8), session], activeRun: id }));
  api.runSteps(id, steps).catch((e) =>
    setState((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, running: false, exitCode: -1, chunks: [...r.chunks, { text: `${e}\n`, err: true }] } : r)) })),
  );
  return id;
}
