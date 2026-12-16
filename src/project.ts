import { open } from "@tauri-apps/plugin-dialog";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { api, on, basename, dirname, join, relativeTo, extname, type ImportedProject, type ProjectInfo } from "./ipc";
import { getState, setState, subscribe, toast } from "./store";
import { lsp } from "./lsp/manager";
import { closeAll, openFile, onDiskChange, WELCOME_TAB } from "./workspace";
import { inputBox, quickPick } from "./dialogs";
import { detectEdition, currentEdition } from "./editions";
import { t as tr } from "./i18n";
import { MC_TEMPLATES, newMcProject } from "./minecraft";
import { applyProjectJava, pickJavaVersion, rememberProjectJava, useJava } from "./components/JavaVersionPicker";

let fsWired = false;
/** Folders whose "imported from …" summary was already shown this session. */
const announced = new Set<string>();

/** Files that change how a folder is built, imported or run — any change re-detects the project live. */
const PROJECT_MARKERS = new RegExp(
  "[\\\\/](" +
    [
      "pom\\.xml", "build\\.gradle(\\.kts)?", "settings\\.gradle(\\.kts)?", "Cargo\\.toml", "package\\.json", "go\\.mod",
      "pyproject\\.toml", "requirements\\.txt", "CMakeLists\\.txt", "mvnw(\\.cmd)?", "gradlew(\\.bat)?",
      // other IDEs
      "\\.project", "\\.classpath", "[^\\\\/]+\\.launch", "org\\.eclipse\\.jdt\\.core\\.prefs", "org\\.eclipse\\.core\\.resources\\.prefs",
      "[^\\\\/]+\\.iml", "[^\\\\/]+\\.ipr", "misc\\.xml", "modules\\.xml", "workspace\\.xml", "runConfigurations[\\\\/][^\\\\/]+\\.xml",
      "libraries[\\\\/][^\\\\/]+\\.xml", "launch\\.json", "tasks\\.json", "settings\\.json", "[^\\\\/]+\\.code-workspace",
      "project\\.properties", "private\\.properties", "project\\.xml", "[^\\\\/]+\\.slnx?", "[^\\\\/]+\\.(cs|vb|fs|vcx)proj",
      "[^\\\\/]+\\.dev", "[^\\\\/]+\\.cbp", "package\\.bluej", "lib[\\\\/][^\\\\/]+\\.jar",
    ].join("|") +
    ")$",
  "i",
);

/** One-line summary of what was imported from another IDE. */
export function importSummary(imp: ImportedProject | null | undefined): string | null {
  if (!imp || !imp.ides.length) return null;
  const parts: string[] = [];
  const n = (count: number, one: string, many: string) => count && parts.push(`${count} ${count === 1 ? one : many}`);
  n(imp.source_dirs.length + imp.test_dirs.length, "source folder", "source folders");
  n(imp.libraries.length, "library", "libraries");
  n(imp.run_configs.length, "run configuration", "run configurations");
  n(imp.sub_projects.length, "project", "projects");
  const from = imp.ides.join(", ");
  return parts.length ? `Imported from ${from}: ${parts.join(", ")}` : `Opened ${from} project`;
}

function announceImport(dir: string, project: ProjectInfo, force = false) {
  const imp = project.imported;
  const msg = importSummary(imp);
  if (!imp || !msg) return;
  const key = dir.toLowerCase();
  if (announced.has(key) && !force) return;
  announced.add(key);
  const actions: { label: string; run: () => void }[] = [];
  if (imp.run_configs.length) actions.push({ label: tr("toast.runConfigurations"), run: () => setState({ sidebar: "run", sidebarOpen: true }) });
  if (imp.sub_projects.length) actions.push({ label: tr("toast.openSubProject"), run: () => void pickSubProject(imp) });
  toast("info", msg, actions);
  if (imp.warnings.length) {
    toast("warning", `${imp.warnings.length} import ${imp.warnings.length === 1 ? "note" : "notes"}: ${imp.warnings.slice(0, 3).join(" · ")}${imp.warnings.length > 3 ? " …" : ""}`);
  }
}

async function pickSubProject(imp: ImportedProject) {
  const pick = await quickPick(
    "Open which project?",
    imp.sub_projects.map((p) => ({ label: p.name, description: p.path, icon: p.kind === "eclipse" ? "coffee" : p.kind.endsWith("proj") ? "symbol-namespace" : "folder", value: p.path })),
  );
  if (!pick) return;
  const path = pick.value as string;
  // .csproj/.vcxproj -> its folder
  await openFolder(/\.[a-z]+proj$/i.test(path) ? dirname(path) : path);
}

/** Tell running Java tooling about a changed source path / classpath (no restart needed). */
function pushJavaConfig() {
  void import("./lsp/serverConfig").then(({ serverSettings }) => {
    for (const c of lsp.runningServers()) {
      if (c.serverId === "jdtls") c.notify("workspace/didChangeConfiguration", { settings: serverSettings("jdtls") });
    }
  });
}

function classpathKey(p: ProjectInfo | null) {
  return p ? JSON.stringify([p.java_src_dirs, p.libraries ?? [], p.imported?.output_dir ?? null]) : "";
}

/**
 * File ▸ Import Project: pick another IDE's project folder or project file
 * (.project, .classpath, .iml, .ipr, .sln, .csproj, .code-workspace, .dev, .cbp, package.bluej).
 */
export async function importProject() {
  const how = await quickPick("Import a project from another IDE", [
    { label: "Choose a project folder…", description: "Eclipse, IntelliJ, VS Code, NetBeans, Visual Studio, BlueJ…", icon: "folder-opened", value: "folder" },
    { label: "Choose a project file…", description: ".project  .iml  .ipr  .sln  .csproj  .code-workspace  .dev  .cbp  package.bluej", icon: "file", value: "file" },
  ]);
  if (!how) return;
  let dir: string | null = null;
  if (how.value === "folder") {
    dir = (await open({ directory: true, multiple: false, title: "Import Project — choose the project folder" })) as string | null;
  } else {
    const f = (await open({
      directory: false,
      multiple: false,
      title: "Import Project — choose a project file",
      filters: [
        { name: "Project files", extensions: ["project", "classpath", "iml", "ipr", "sln", "slnx", "csproj", "vbproj", "fsproj", "vcxproj", "code-workspace", "dev", "cbp", "bluej", "launch", "properties"] },
        { name: "All files", extensions: ["*"] },
      ],
    })) as string | null;
    if (f) dir = dirname(f);
    // nbproject/project.properties and .idea/*.xml live one level below the project root
    if (dir && /[\\/](nbproject|\.idea|\.vscode|\.settings)$/i.test(dir)) dir = dirname(dir);
  }
  if (!dir) return;
  const imp = await api.importProject(dir).catch(() => null);
  if (!imp || !imp.ides.length) {
    toast("info", tr("toast.noProjectFiles"));
    await openFolder(dir);
    return;
  }
  // An Eclipse workspace / solution / multi-root workspace with nothing of its own: choose a project.
  const ownCode = imp.source_dirs.length + imp.run_configs.length > 0;
  if (imp.sub_projects.length && !ownCode) {
    const pick = await quickPick(`${importSummary(imp)} — open which one?`, [
      ...imp.sub_projects.map((p) => ({ label: p.name, description: p.path, icon: "folder", value: p.path })),
      { label: "Open the whole folder", description: dir, icon: "folder-opened", value: dir },
    ]);
    if (!pick) return;
    const path = pick.value as string;
    dir = /\.[a-z]+proj$/i.test(path) ? dirname(path) : path;
  }
  announced.delete(dir.toLowerCase());
  await openFolder(dir);
}

export async function openFolder(path?: string) {
  const dir = path ?? ((await open({ directory: true, multiple: false, title: "Open Folder" })) as string | null);
  if (!dir) return;
  if (getState().root) {
    await closeAll();
    if (getState().tabs.some((t) => t.dirty)) return;
    await lsp.stopAll();
  }
  const project = await api.detectProject(dir);
  setState((s) => ({
    root: dir,
    folders: [dir],
    project,
    tabs: [],
    active: null,
    diagnostics: {},
    sidebar: "explorer",
    sidebarOpen: true,
    recent: [dir, ...s.recent.filter((r) => r.toLowerCase() !== dir.toLowerCase())].slice(0, 12),
    explorerVersion: s.explorerVersion + 1,
  }));
  // The Java version this project was created with (before the Java language server starts).
  applyProjectJava(dir);
  updateWindowTitle();
  // Pyright should use the project's .venv (if any), so installed packages aren't flagged as missing.
  void Promise.all([import("./run"), import("./liveConfig")]).then(([r, l]) => r.resolvePython(dir).then((p) => l.usePythonForLsp(p)));
  await api.watchFolders([dir]).catch(() => {});
  wireActiveFolder();
  if (!fsWired) {
    fsWired = true;
    await on<{ kind: string; paths: string[] }>("fs-changed", ({ kind, paths }) => {
      setState((s) => ({ explorerVersion: s.explorerVersion + 1 }));
      void onDiskChange(paths, kind);
      const relevant = paths.filter((p) => !/[\\/](out|target|bin|build|node_modules)[\\/]/i.test(p));
      if (relevant.length) lsp.filesChanged(relevant, kind);
      // Live project re-detection when build files appear/disappear (pom.xml, Cargo.toml, package.json…)
      const root = getState().root;
      if (root && paths.some((p) => PROJECT_MARKERS.test(p))) {
        void api.detectProject(root).then((project) => {
          const prev = getState().project;
          const before = prev?.kinds.join() ?? "";
          const hadImport = (prev?.imported_from ?? []).join();
          setState({ project });
          void api.listFiles(root).then((files) => setState({ edition: detectEdition(project, files) }));
          if (project.kinds.join() !== before) void lsp.warmUp(project.kinds);
          if (classpathKey(prev) !== classpathKey(project)) pushJavaConfig();
          if ((project.imported_from ?? []).join() !== hadImport) announceImport(root, project, true);
        });
      }
    });
  }
  void lsp.warmUp(project.kinds.length ? project.kinds : []);
  announceImport(dir, project);
  void api.listFiles(dir).then((files) => setState({ edition: detectEdition(project, files) }));
  // Open a likely entry point so the user lands somewhere useful.
  const candidates = ["README.md", "src/main/java", "src/main.rs", "main.py", "index.js", "main.go", "index.html"];
  for (const c of candidates) {
    const p = join(dir, c);
    if (c.includes(".") && (await api.pathExists(p))) {
      await openFile(p, { preview: true });
      break;
    }
  }
}

// ---------- multi-root workspace ----------

const norm = (p: string) => p.replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();

/** The workspace folder that contains a path (the deepest one, so nested folders win). */
export function folderOf(path: string): string | null {
  const p = norm(path);
  let best: string | null = null;
  for (const f of getState().folders) {
    const n = norm(f);
    if ((p === n || p.startsWith(n + "\\")) && (!best || n.length > norm(best).length)) best = f;
  }
  return best;
}

const WORKSPACE_KEY = "puirkle.workspace";

/** Folders open when the IDE last ran, so they can be reopened at start. */
export function savedWorkspace(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(WORKSPACE_KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Remember (or, with no folders, forget) the open folders. */
export function saveWorkspace(folders = getState().folders) {
  try {
    if (folders.length) localStorage.setItem(WORKSPACE_KEY, JSON.stringify(folders));
    else localStorage.removeItem(WORKSPACE_KEY);
  } catch {
    /* storage unavailable */
  }
}

/** Reopen the last workspace's folders that still exist; returns false when there was nothing to restore. */
export async function restoreWorkspace(): Promise<boolean> {
  const exists = await Promise.all(savedWorkspace().map((f) => api.listDir(f).then(() => f).catch(() => null)));
  const folders = exists.filter((f): f is string => !!f);
  if (!folders.length) return false;
  await openFolder(folders[0]);
  for (const f of folders.slice(1)) await addFolder(f);
  return true;
}

function updateWindowTitle() {
  const folders = getState().folders;
  saveWorkspace(folders);
  const name = folders.length > 1 ? folders.map(basename).join(" + ") : folders[0] ? basename(folders[0]) : "";
  getCurrentWindow().setTitle(name ? `${name} — Puirkle IDE` : "Puirkle IDE").catch(() => {});
}

/** Add another main folder to the open workspace (opens it normally when nothing is open). */
export async function addFolder(path?: string) {
  const dir = path ?? ((await open({ directory: true, multiple: false, title: tr("dialog.addFolder") })) as string | null);
  if (!dir) return;
  if (!getState().root) return openFolder(dir);
  if (getState().folders.some((f) => norm(f) === norm(dir))) {
    toast("info", tr("toast.folderAlreadyOpen", { name: basename(dir) }));
    return;
  }
  setState((s) => ({
    folders: [...s.folders, dir],
    sidebar: "explorer",
    sidebarOpen: true,
    recent: [dir, ...s.recent.filter((r) => r.toLowerCase() !== dir.toLowerCase())].slice(0, 12),
    explorerVersion: s.explorerVersion + 1,
  }));
  updateWindowTitle();
  await api.watchFolders(getState().folders).catch(() => {});
  lsp.foldersChanged([dir], []);
  const project = await api.detectProject(dir).catch(() => null);
  if (project?.kinds.length) void lsp.warmUp(project.kinds);
}

/** Take a folder out of the workspace (its files stay on disk; open tabs from it are closed). */
export async function removeFolder(dir: string) {
  const folders = getState().folders;
  if (folders.length <= 1) return;
  const n = norm(dir);
  const inside = (p: string) => norm(p) === n || norm(p).startsWith(n + "\\");
  const { closeTab } = await import("./workspace");
  for (const t of getState().tabs.filter((t) => inside(t.id))) {
    await closeTab(t.id);
    if (getState().tabs.some((x) => x.id === t.id)) return; // user kept a dirty tab
  }
  const rest = folders.filter((f) => norm(f) !== n);
  setState((s) => ({ folders: rest, explorerVersion: s.explorerVersion + 1 }));
  if (getState().root && norm(getState().root!) === n) await setActiveFolder(rest[0]);
  updateWindowTitle();
  await api.watchFolders(rest).catch(() => {});
  lsp.foldersChanged([], [dir]);
}

/** Make a workspace folder the active one: its project drives the edition, tools, run and build. */
export async function setActiveFolder(dir: string) {
  if (getState().root && norm(getState().root!) === norm(dir)) return;
  const project = await api.detectProject(dir);
  setState({ root: dir, project });
  void api.listFiles(dir).then((files) => setState({ edition: detectEdition(project, files) }));
  if (project.kinds.length) void lsp.warmUp(project.kinds);
}

let activeWired = false;
/** Follow the editor: when the active file lives in another workspace folder, that folder becomes active. */
function wireActiveFolder() {
  if (activeWired) return;
  activeWired = true;
  let last: string | null = null;
  subscribe(() => {
    const { active, folders } = getState();
    if (active === last) return;
    last = active;
    if (!active || folders.length < 2 || active.startsWith("puirkle:")) return;
    const f = folderOf(active);
    if (f) void setActiveFolder(f);
  });
}

export async function openFileDialog() {
  const f = (await open({ multiple: false, directory: false, title: "Open File" })) as string | null;
  if (f) await openFile(f);
}

const TEMPLATES = [
  { label: "Java", description: "Plain Java project (src/, no build tool)", icon: "coffee", value: "java" },
  { label: "Java (Maven)", description: "pom.xml with JUnit 5, src/main/java", icon: "package", value: "maven" },
  { label: "Java (Gradle)", description: "build.gradle with the application plugin, JUnit 5, your Java version", icon: "package", value: "gradle" },
  { label: "Kotlin", description: "src/Main.kt (kotlinc)", icon: "symbol-method", value: "kotlin" },
  { label: "Python", description: "main.py", icon: "symbol-namespace", value: "python" },
  { label: "Node.js", description: "package.json + index.js", icon: "symbol-event", value: "node" },
  { label: "Rust", description: "Cargo project", icon: "gear", value: "rust" },
  { label: "Go", description: "go.mod + main.go", icon: "symbol-interface", value: "go" },
  { label: "C", description: "main.c", icon: "symbol-structure", value: "c" },
  { label: "C++", description: "main.cpp", icon: "symbol-structure", value: "cpp" },
  { label: "Web page", description: "index.html + style.css + script.js", icon: "globe", value: "web" },
  { label: "TypeScript", description: "main.ts + tsconfig.json (runs with tsx)", icon: "symbol-namespace", value: "typescript" },
  { label: "React", description: "Vite + React app (npm run dev)", icon: "symbol-event", value: "react" },
  { label: "Vue", description: "Vite + Vue app (npm run dev)", icon: "symbol-event", value: "vue" },
  { label: "C#", description: ".csproj + Program.cs (dotnet run)", icon: "symbol-class", value: "csharp" },
  { label: "PHP", description: "index.php", icon: "symbol-method", value: "php" },
  { label: "Ruby", description: "main.rb", icon: "ruby", value: "ruby" },
  { label: "Lua", description: "main.lua", icon: "symbol-misc", value: "lua" },
  { label: "Bash script", description: "main.sh", icon: "terminal-bash", value: "shell" },
  { label: "PowerShell script", description: "main.ps1", icon: "terminal-powershell", value: "powershell" },
  { label: "SQL (SQLite)", description: "main.sql with a sample table", icon: "database", value: "sql" },
  { label: "R", description: "main.R", icon: "graph", value: "r" },
  { label: "Swift", description: "main.swift", icon: "symbol-function", value: "swift" },
  { label: "Discord bot (Python)", description: "discord.py with slash commands /ping /hello /roll; token in .env", icon: "comment-discussion", value: "discord-py" },
  { label: "Discord bot (JavaScript)", description: "discord.js with slash commands /ping /hello /roll; token in .env", icon: "comment-discussion", value: "discord-js" },
  { label: "Discord bot (Java)", description: "JDA + Gradle with slash commands /ping /hello /roll; token in .env", icon: "comment-discussion", value: "discord-java" },
  ...MC_TEMPLATES,
];

export async function newProject() {
  const pref = currentEdition().templates;
  const ordered = [...TEMPLATES.filter((x) => pref.includes(x.value)), ...TEMPLATES.filter((x) => !pref.includes(x.value))];
  const t = await quickPick("Choose a project template", ordered);
  if (!t) return;
  const name = await inputBox({
    placeholder: "Project name",
    prompt: "Name of the new project folder",
    value: "MyProject",
    validate: (v) => (!v.trim() ? "Enter a name" : /[\\/:*?"<>|]/.test(v) ? "Name contains invalid characters" : null),
  });
  if (!name) return;
  let pkg: string | undefined;
  if (t.value === "java" || t.value === "maven" || t.value === "gradle" || t.value === "discord-java") {
    pkg = (await inputBox({ placeholder: "Package", prompt: "Base package", value: "com.example", validate: (v) => (/^[a-z_][\w]*(\.[a-z_][\w]*)*$/i.test(v) ? null : "Not a valid package name") })) ?? undefined;
    if (pkg === undefined) return;
  }
  // Every new Java project asks which Java version it uses; it is downloaded if needed.
  let javaVersion: number | undefined;
  if (t.value === "java" || t.value === "maven" || t.value === "gradle" || t.value === "discord-java") {
    const v = await pickJavaVersion({
      title: "Which Java version for this project?",
      reason: t.value === "discord-java"
        ? "Discord bots (JDA) need Java 17 or newer. Puirkle downloads the version you pick if it isn't on this computer yet."
        : "Puirkle downloads the version you pick if it isn't on this computer yet (Eclipse Temurin, free, no admin rights).",
      min: t.value === "discord-java" ? 17 : undefined,
      confirm: (v, have) => (have ? `Use Java ${v}` : `Use Java ${v} (download)`),
    });
    if (v == null) return;
    javaVersion = v;
  }
  const parent = (await open({ directory: true, multiple: false, title: "Choose where to create the project" })) as string | null;
  if (!parent) return;
  if (String(t.value).startsWith("mc-")) {
    try {
      const r = await newMcProject(t.value as string, name.trim(), parent);
      if (!r) return;
      await openFolder(r.dir);
      await openFile(join(r.dir, r.mainFile));
    } catch (e) {
      toast("error", String(e));
    }
    return;
  }
  try {
    const dir = await api.newProject(parent, name.trim(), t.value as string, pkg, javaVersion);
    if (javaVersion) rememberProjectJava(dir, javaVersion);
    await openFolder(dir);
    // Selected already if it's on this computer; otherwise download it now (progress in a toast).
    if (javaVersion) void useJava(javaVersion);
    const mainFile: Record<string, string> = {
      java: `src/${(pkg ?? "com.example").replace(/\./g, "/")}/Main.java`,
      maven: `src/main/java/${(pkg ?? "com.example").replace(/\./g, "/")}/Main.java`,
      gradle: `src/main/java/${(pkg ?? "com.example").replace(/\./g, "/")}/Main.java`,
      kotlin: "src/Main.kt",
      python: "main.py", node: "index.js", rust: "src/main.rs", go: "main.go", c: "main.c", cpp: "main.cpp", web: "index.html",
      typescript: "main.ts", react: "src/App.jsx", vue: "src/App.vue", csharp: "Program.cs", php: "index.php", ruby: "main.rb",
      lua: "main.lua", shell: "main.sh", powershell: "main.ps1", sql: "main.sql", r: "main.R", swift: "main.swift",
      "discord-py": "bot.py", "discord-js": "index.js",
      "discord-java": `src/main/java/${(pkg ?? "com.example").replace(/\./g, "/")}/Main.java`,
    };
    await openFile(join(dir, mainFile[t.value as string]));
    toast("info", tr("toast.created", { name }));
  } catch (e) {
    toast("error", String(e));
  }
}

/** New file in a folder; picks a template body for common languages. */
export async function newFile(folder?: string) {
  const root = getState().root;
  const base = folder ?? root;
  if (!base) return toast("info", tr("toast.openFolderFirst"));
  const name = await inputBox({ placeholder: "File name (use / for subfolders)", prompt: `New file in ${relativeTo(root ?? base, base) || basename(base)}` });
  if (!name) return;
  // A Java file gets the New Java Class wizard, so it starts as a real class instead of an empty file.
  const javaName = /^([A-Za-z_$][\w$]*)\.java$/.exec(name.trim());
  if (javaName) return newJavaClass(base, javaName[1]);
  const path = join(base, name);
  // Starter code for the language (C/C++ includes + main, HTML5 page, Python main guard, …).
  const { templateFor } = await import("./fileTemplates");
  const tpl = getState().settings.fileTemplates ? templateFor(basename(path), relativeTo(root ?? base, dirname(path)), basename(root ?? base)) : null;
  try {
    await api.createFile(path, tpl?.text ?? "");
    await openFile(path, tpl ? { line: tpl.line, col: tpl.col } : {});
  } catch (e) {
    toast("error", String(e));
  }
}

export async function newFolder(folder?: string) {
  const base = folder ?? getState().root;
  if (!base) return;
  const name = await inputBox({ placeholder: "Folder name" });
  if (!name) return;
  await api.createDir(join(base, name)).catch((e) => toast("error", String(e)));
}

/** Work out the Java package for a folder (src/main/java/com/x -> com.x). */
function packageFor(folder: string): string {
  const root = getState().root ?? folder;
  const rel = relativeTo(root, folder).replace(/\\/g, "/");
  const roots = getState().project?.java_src_dirs ?? ["src"];
  for (const r of [...roots].sort((a, b) => b.length - a.length)) {
    if (r === ".") continue;
    if (rel === r) return "";
    if (rel.startsWith(r + "/")) return rel.slice(r.length + 1).replace(/\//g, ".");
  }
  return rel.includes("/") ? rel.split("/").slice(1).join(".") : "";
}

/** Eclipse-style New Java Class wizard (source folder, package, name, kind, modifiers, stubs). */
export async function newJavaClass(folder?: string, presetName?: string) {
  const root = getState().root;
  if (!root) return toast("info", tr("toast.openFolderFirst"));
  const proj = getState().project ?? (await api.detectProject(root));
  const dirs = proj.java_src_dirs.length ? proj.java_src_dirs : ["src"];
  const srcFolders = dirs.map((d) => ({ label: d === "." ? basename(root) : d.replace(/\\/g, "/"), path: d === "." ? root : join(root, d) }));
  // The source folder that holds the clicked folder, else the first one.
  const inFolder = folder ? srcFolders.find((f) => folder.toLowerCase().startsWith(f.path.toLowerCase())) : undefined;
  const srcFolder = (inFolder ?? srcFolders[0]).path;
  const mains = await api.findJavaMains(root, dirs).catch(() => []);
  const { customDialog } = await import("./dialogs");
  const { NewJavaClassDialog, javaSource } = await import("./components/NewJavaClass");
  const { createElement } = await import("react");
  const res = await customDialog<import("./components/NewJavaClass").NewJavaClassResult>((done) =>
    createElement(NewJavaClassDialog, {
      init: {
        srcFolders,
        srcFolder,
        pkg: inFolder && folder ? folder.slice(inFolder.path.length).split(/[\\/]+/).filter(Boolean).join(".") : "",
        name: presetName,
        mainDefault: mains.length === 0,
        exists: (src, pkg, name) => api.pathExists(join(src, ...(pkg ? pkg.split(".") : []), `${name}.java`)),
      },
      done,
    }),
  );
  if (!res) return;
  const dir = res.pkg ? join(res.srcFolder, ...res.pkg.split(".")) : res.srcFolder;
  const path = join(dir, `${res.name}.java`);
  const { text, cursorLine } = javaSource(res);
  try {
    await api.createFile(path, text);
    await openFile(path, { line: cursorLine, col: 9 });
  } catch (e) {
    toast("error", String(e));
  }
}

export async function renamePath(path: string) {
  const name = basename(path);
  const dot = name.lastIndexOf(".");
  const next = await inputBox({ placeholder: "New name", value: name, selection: [0, dot > 0 ? dot : name.length] });
  if (!next || next === name) return;
  const to = join(dirname(path), next);
  try {
    // Java files: let the language server rename the class and update references.
    if (extname(path) === "java" && extname(to) === "java") {
      const c = lsp.clientById("jdtls");
      if (c?.caps?.workspace?.fileOperations?.willRename) {
        const { pathToUri } = await import("./lsp/convert");
        const { applyWorkspaceEdit } = await import("./lsp/edits");
        const edit = await c.request("workspace/willRenameFiles", { files: [{ oldUri: pathToUri(path), newUri: pathToUri(to) }] }, undefined, 15000).catch(() => null);
        if (edit) await applyWorkspaceEdit(edit);
      }
    }
    await api.renamePath(path, to);
    const { onRenamed } = await import("./workspace");
    await onRenamed(path, to);
  } catch (e) {
    toast("error", String(e));
  }
}

export async function deletePath(path: string) {
  const { confirmDialog } = await import("./dialogs");
  const ok = await confirmDialog(`Move '${basename(path)}' to the Recycle Bin?`, "You can restore it from the Recycle Bin.", ["Move to Recycle Bin", "Cancel"]);
  if (ok !== "Move to Recycle Bin") return;
  const { closeTab } = await import("./workspace");
  for (const t of getState().tabs.filter((t) => t.id.toLowerCase().startsWith(path.toLowerCase()))) await closeTab(t.id, true);
  await api.deletePath(path).catch((e) => toast("error", String(e)));
}

export function showWelcome() {
  void openFile(WELCOME_TAB);
}
