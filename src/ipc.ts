import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";

export interface Entry { name: string; path: string; is_dir: boolean }
export interface Jdk { home: string; version: string; major: number; vendor: string }
export interface SearchHit { path: string; line: number; col: number; len: number; text: string }
export interface ServerInfo {
  id: string; name: string; languages: string[]; installed: boolean; path: string | null;
  auto_install: boolean; install_hint: string; needs: string | null;
}
export interface RunConfig {
  name: string;
  /** "java" | "python" | "node" | "cpp" | "dotnet" | "command" */
  kind: string;
  main_class: string | null;
  /** Script / exe / jar / .csproj / .dll. For "cpp": compiler hint ("gcc" | "g++"). */
  program: string | null;
  args: string[];
  vm_args: string[];
  cwd: string | null;
  env: Record<string, string>;
  sources: string[];
  flags: string[];
  shell: boolean;
  /** IDE the configuration came from. */
  from: string;
}
export interface SubProject { name: string; path: string; kind: string }
/** What was read from another IDE's project files (Eclipse, IntelliJ, VS Code, NetBeans, Visual Studio, ...). */
export interface ImportedProject {
  ides: string[];
  name: string | null;
  source_dirs: string[];
  test_dirs: string[];
  resource_dirs: string[];
  output_dir: string | null;
  libraries: string[];
  main_class: string | null;
  java_version: string | null;
  encoding: string | null;
  python_interpreter: string | null;
  run_configs: RunConfig[];
  sub_projects: SubProject[];
  warnings: string[];
}
export interface ProjectInfo {
  kinds: string[];
  java_src_dirs: string[];
  maven: string | null;
  gradle: string | null;
  /** Extra jars (absolute): imported from another IDE + lib/*.jar for plain projects. */
  libraries?: string[];
  /** Other IDEs whose project files were found. */
  imported_from?: string[];
  imported?: ImportedProject | null;
}
export interface MainClass { class_name: string; path: string; line: number }
export interface ToolStatus { name: string; path: string | null }
export interface ExecResult { code: number | null; stdout: string; stderr: string }
export interface Step { program: string; args: string[]; cwd: string; env?: Record<string, string> }

export const api = {
  startupPath: () => invoke<string | null>("startup_path"),
  startupPaths: () => invoke<string[]>("startup_paths"),
  /** Run a program and capture its output (resolved on the augmented PATH; JAVA_HOME in env adds its bin). */
  exec: (program: string, args: string[], cwd: string, env?: Record<string, string>, timeoutSecs?: number) =>
    invoke<ExecResult>("exec_capture", { program, args, cwd, env, timeoutSecs }),
  listDir: (path: string) => invoke<Entry[]>("list_dir", { path }),
  readFile: (path: string) => invoke<string>("read_file", { path }),
  fileInfo: (path: string) => invoke<{ size: number; binary: boolean }>("file_info", { path }),
  readFileBytes: (path: string, max?: number) => invoke<ArrayBuffer>("read_file_bytes", { path, max }),
  javap: (path: string, javaHome?: string) => invoke<string>("javap", { path, javaHome }),
  runtimeStatus: () => invoke<{ id: string; name: string; path: string | null; ours: boolean }[]>("runtime_status"),
  runtimeEnsure: (program: string) => invoke<string>("runtime_ensure", { program }),
  runtimeInstall: (id: string) => invoke<void>("runtime_install", { id }),
  javaVersions: () => invoke<{ available: number[]; lts: number[]; newest_lts: number }>("java_versions"),
  javaInstall: (major: number) => invoke<string>("java_install", { major }),
  writeFile: (path: string, content: string) => invoke<void>("write_file", { path, content }),
  pathExists: (path: string) => invoke<boolean>("path_exists", { path }),
  createFile: (path: string, content?: string) => invoke<void>("create_file", { path, content }),
  createDir: (path: string) => invoke<void>("create_dir", { path }),
  renamePath: (from: string, to: string) => invoke<void>("rename_path", { from, to }),
  deletePath: (path: string) => invoke<void>("delete_path", { path }),
  revealInOs: (path: string) => invoke<void>("reveal_in_os", { path }),
  listFiles: (root: string) => invoke<string[]>("list_files", { root }),
  search: (root: string, query: string, isRegex: boolean, caseSensitive: boolean, wholeWord: boolean) =>
    invoke<SearchHit[]>("search_in_files", { root, query, isRegex, caseSensitive, wholeWord }),
  watchFolder: (root: string) => invoke<void>("watch_folder", { root }),
  watchFolders: (roots: string[]) => invoke<void>("watch_folders", { roots }),
  detectJdks: () => invoke<Jdk[]>("detect_jdks"),
  runSteps: (id: string, steps: Step[]) => invoke<void>("run_steps", { id, steps }),
  procWrite: (id: string, data: string) => invoke<void>("proc_write", { id, data }),
  procKill: (id: string) => invoke<void>("proc_kill", { id }),
  ptyOpen: (id: string, cwd: string, cols: number, rows: number, javaHome?: string) =>
    invoke<void>("pty_open", { id, cwd, cols, rows, javaHome }),
  ptyWrite: (id: string, data: string) => invoke<void>("pty_write", { id, data }),
  ptyResize: (id: string, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  ptyClose: (id: string) => invoke<void>("pty_close", { id }),
  lspServers: () => invoke<ServerInfo[]>("lsp_servers"),
  lspInstall: (id: string) => invoke<void>("lsp_install", { id }),
  lspStart: (id: string, root: string, javaHome?: string) => invoke<string>("lsp_start", { id, root, javaHome }),
  lspSend: (key: string, msg: string) => invoke<void>("lsp_send", { key, msg }),
  lspStop: (key: string) => invoke<void>("lsp_stop", { key }),
  detectProject: (root: string) => invoke<ProjectInfo>("detect_project", { root }),
  writeJavaSources: (root: string, srcDirs: string[], outFile: string) =>
    invoke<number>("write_java_sources", { root, srcDirs, outFile }),
  findJavaMains: (root: string, srcDirs: string[]) => invoke<MainClass[]>("find_java_mains", { root, srcDirs }),
  newProject: (parent: string, name: string, template: string, pkg?: string, javaVersion?: number) =>
    invoke<string>("new_project", { parent, name, template, package: pkg, javaVersion: javaVersion ?? null }),
  detectTools: () => invoke<ToolStatus[]>("detect_tools"),
  /** Read Eclipse / IntelliJ / VS Code / NetBeans / Visual Studio / Dev-C++ / Code::Blocks / BlueJ project files. */
  importProject: (root: string) => invoke<ImportedProject>("import_project", { root }),
  // ---- extensions (Open VSX + imports from other IDEs); see src-tauri/src/extensions.rs ----
  /** Folder that holds installed and imported extensions. */
  extRoot: () => invoke<string>("ext_root"),
  extList: () => invoke<InstalledExtRaw[]>("ext_list"),
  /** GET an https://open-vsx.org/api/ URL; returns the JSON text. */
  extApiGet: (url: string) => invoke<string>("ext_api_get", { url }),
  /** Download + verify + unpack a .vsix from Open VSX into extensions/<id>/ (data files only). */
  extInstall: (id: string, url: string, sha256Url: string | null, replaces: string[], meta: string) =>
    invoke<string>("ext_install", { id, url, sha256Url, replaces, meta }),
  extUninstall: (id: string) => invoke<void>("ext_uninstall", { id }),
  /** Read a JSON / plist / grammar / snippet file inside an extension folder. */
  extReadFile: (id: string, rel: string) => invoke<string>("ext_read_file", { id, rel }),
  extWriteFile: (id: string, rel: string, content: string) => invoke<void>("ext_write_file", { id, rel, content }),
  /** Colour-scheme / keymap / snippet files inside an exported settings .zip or .jar. */
  extReadArchive: (path: string) => invoke<{ name: string; text: string }[]>("ext_read_archive", { path }),
};

export interface InstalledExtRaw { id: string; path: string; manifest: string | null; meta: string | null }

export function on<T>(event: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  return listen<T>(event, (e) => cb(e.payload));
}

// ---- path helpers (Windows-friendly) ----
export const sep = "\\";
export function basename(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || p;
}
export function dirname(p: string): string {
  const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
  return i <= 0 ? p : p.slice(0, i);
}
export function join(...parts: string[]): string {
  return parts
    .filter(Boolean)
    .map((p, i) => (i === 0 ? p.replace(/[\\/]+$/, "") : p.replace(/^[\\/]+|[\\/]+$/g, "")))
    .join(sep)
    .replace(/\//g, sep);
}
export function normPath(p: string): string {
  return p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();
}
export function samePath(a: string, b: string): boolean {
  return normPath(a) === normPath(b);
}
export function relativeTo(root: string, p: string): string {
  const r = normPath(root);
  if (normPath(p) === r) return ""; // the root itself
  return normPath(p).startsWith(r + "\\") ? p.slice(root.replace(/[\\/]+$/, "").length + 1) : p;
}
export function extname(p: string): string {
  const b = basename(p);
  const i = b.lastIndexOf(".");
  return i > 0 ? b.slice(i + 1).toLowerCase() : "";
}
