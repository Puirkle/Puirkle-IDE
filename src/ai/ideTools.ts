// The IDE's own tools for AI: what is open, files, problems, running code. The in-IDE chat uses
// them, and so do outside AI apps through Puirkle's MCP server (src-tauri/src/mcp.rs lists the same
// tools for them). Paths may be absolute or relative to the project folder; changes are only made
// inside the open workspace folders.
import { monaco, languageForPath } from "../monacoSetup";
import { api, basename } from "../ipc";
import { getState } from "../store";
import { getDoc, getEditor, openFile, saveDoc } from "../workspace";

export interface ToolResult {
  text: string;
  isError?: boolean;
}

export interface ToolDef {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, unknown>; required?: string[] };
  /** Changes files: the in-IDE chat asks before running it. */
  changes?: boolean;
}

const pathProp = { type: "string", description: "File path, absolute or relative to the project folder" };

export const IDE_TOOLS: ToolDef[] = [
  { name: "get_project", description: "The open project: its folder, detected languages and build tools.", inputSchema: { type: "object", properties: {} } },
  { name: "get_open_file", description: "The file open in the editor: path, language, cursor, selected text and full content.", inputSchema: { type: "object", properties: {} } },
  { name: "list_open_files", description: "Paths of all files open in editor tabs.", inputSchema: { type: "object", properties: {} } },
  { name: "list_files", description: "List files in a folder of the project (recursive, skips build output).", inputSchema: { type: "object", properties: { path: { type: "string", description: "Folder; default: the project folder" } } } },
  { name: "read_file", description: "Read a text file.", inputSchema: { type: "object", properties: { path: pathProp }, required: ["path"] } },
  { name: "open_file", description: "Open a file in the editor, optionally at a line.", inputSchema: { type: "object", properties: { path: pathProp, line: { type: "integer" } }, required: ["path"] } },
  { name: "write_file", description: "Create or overwrite a whole file. When the file is open, the change is one undo step in the editor.", inputSchema: { type: "object", properties: { path: pathProp, content: { type: "string" } }, required: ["path", "content"] }, changes: true },
  { name: "edit_file", description: "Replace one exact piece of text in a file (old_text must appear exactly once).", inputSchema: { type: "object", properties: { path: pathProp, old_text: { type: "string" }, new_text: { type: "string" } }, required: ["path", "old_text", "new_text"] }, changes: true },
  { name: "search_code", description: "Search all project files for text (or a regular expression). Returns path:line: text for each match.", inputSchema: { type: "object", properties: { query: { type: "string" }, regex: { type: "boolean", description: "Treat query as a regular expression" } }, required: ["query"] } },
  { name: "get_problems", description: "Errors and warnings the editor shows (from the language servers), for one file or all open files.", inputSchema: { type: "object", properties: { path: { type: "string", description: "Optional file" } } } },
  { name: "run_file", description: "Run a file the way the Run button does (compiling if needed) and return its output and exit code. Waits up to 120 s.", inputSchema: { type: "object", properties: { path: { type: "string", description: "Optional; default: the open file" } } }, changes: true },
];

const norm = (p: string) => p.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();

function resolveExact(p: string | undefined): string {
  const root = getState().root;
  if (!p) throw new Error("path is required");
  if (/^[a-z]:[\\/]|^[\\/]{2}/i.test(p)) return p.replace(/\//g, "\\");
  if (!root) throw new Error("No project folder is open; give an absolute path.");
  return `${root}\\${p.replace(/^\.?[\\/]+/, "").replace(/\//g, "\\")}`;
}

/** The file the AI means: the exact path if it exists, else an open tab or a project file whose
 *  path ends the same way ("Main.java", "src/Main.java"). New files keep the exact path. */
async function resolve(p: string | undefined, mustExist = true): Promise<string> {
  const exact = resolveExact(p);
  if (modelFor(exact) || (await api.pathExists(exact).catch(() => false))) return exact;
  const want = norm(p!.replace(/^\.?[\\/]+/, ""));
  const tail = (f: string) => norm(f) === want || norm(f).endsWith("\\" + want);
  const tab = getState().tabs.map((t) => t.id).find(tail);
  if (tab) return tab;
  const root = getState().root;
  if (root) {
    const hits = (await api.listFiles(root).catch(() => [] as string[])).filter((f) => !SKIP.test(f) && tail(f));
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) throw new Error(`"${p}" matches several files; use one of:\n${hits.slice(0, 10).join("\n")}`);
  }
  if (mustExist) throw new Error(`File not found: ${p}. Use list_files or search_code to find the right path.`);
  return exact;
}

function insideWorkspace(path: string): boolean {
  const folders = getState().folders.length ? getState().folders : getState().root ? [getState().root!] : [];
  const n = norm(path);
  return folders.some((f) => n === norm(f) || n.startsWith(norm(f) + "\\"));
}

function mustBeInside(path: string) {
  if (!insideWorkspace(path)) throw new Error(`${path} is outside the open project, so it can't be changed.`);
}

function modelFor(path: string) {
  return getDoc(path)?.model ?? monaco.editor.getModels().find((m) => m.uri.scheme === "file" && norm(m.uri.fsPath) === norm(path)) ?? null;
}

// ---- checkpoints: the chat records each file before the AI first changes it, so it can revert

type Recorder = (path: string, before: string | null) => void;
let recorder: Recorder | null = null;
/** While set, every file is reported once before a tool changes it (null = it did not exist). */
export function setChangeRecorder(r: Recorder | null) {
  recorder = r;
}
async function remember(path: string) {
  if (!recorder) return;
  const before = modelFor(path) ? modelFor(path)!.getValue() : (await api.pathExists(path)) ? await api.readFile(path) : null;
  recorder(path, before);
}

/** Put a file back to how it was (null: it did not exist, so remove it). Undoable when open. */
export async function restoreFile(path: string, before: string | null) {
  if (before === null) {
    await api.deletePath(path);
    return;
  }
  await writeText(path, before);
}

async function readText(path: string): Promise<string> {
  const m = modelFor(path);
  return m ? m.getValue() : api.readFile(path);
}

/** Write through the editor when the file is open (one undo step), else to disk. */
async function writeText(path: string, content: string) {
  mustBeInside(path);
  await remember(path);
  const m = modelFor(path);
  if (m) {
    m.pushStackElement();
    m.pushEditOperations([], [{ range: m.getFullModelRange(), text: content }], () => null);
    m.pushStackElement();
    const doc = getDoc(path);
    if (doc) await saveDoc(doc.id);
    else await api.writeFile(path, content);
  } else {
    await api.writeFile(path, content);
  }
}

const SKIP = /[\\/](node_modules|\.git|target|build|out|bin|obj|\.gradle|\.idea|dist|__pycache__|\.venv)([\\/]|$)/i;

function problemsText(path?: string): string {
  const sev = (s: number) => (s >= monaco.MarkerSeverity.Error ? "error" : s >= monaco.MarkerSeverity.Warning ? "warning" : "info");
  const markers = monaco.editor
    .getModelMarkers(path ? { resource: monaco.Uri.file(path) } : {})
    .filter((m) => m.severity >= monaco.MarkerSeverity.Warning && m.resource.scheme === "file");
  if (!markers.length) return path ? `No errors or warnings in ${basename(path)}.` : "No errors or warnings in the open files.";
  return markers
    .slice(0, 200)
    .map((m) => `${m.resource.fsPath}:${m.startLineNumber}:${m.startColumn}: ${sev(m.severity)}: ${m.message}`)
    .join("\n");
}

async function runAndWait(path: string | undefined): Promise<ToolResult> {
  const file = path ? await resolve(path) : getState().active;
  if (!file) return { text: "No file is open to run.", isError: true };
  mustBeInside(file);
  const before = new Set(getState().runs.map((r) => r.id));
  const { runFile } = await import("../run");
  await runFile(file);
  const deadline = Date.now() + 120_000;
  let session = getState().runs.find((r) => !before.has(r.id));
  while (Date.now() < deadline && (!session || session.running)) {
    await new Promise((r) => setTimeout(r, 300));
    session = getState().runs.find((r) => !before.has(r.id));
  }
  if (!session) return { text: "The file could not be run (no run started). Check the Output panel.", isError: true };
  let out = session.chunks.map((c) => c.text).join("");
  if (out.length > 20_000) out = "…(cut)…\n" + out.slice(-20_000);
  if (session.running) return { text: `Still running after 120 s; output so far:\n${out}` };
  return { text: `Exit code: ${session.exitCode ?? "?"}\n${out}`, isError: session.exitCode !== 0 };
}

/** Run one IDE tool. Errors come back as an error result, never as a thrown exception. */
export async function callIdeTool(name: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
  try {
    const s = getState();
    const str = (k: string) => (typeof args[k] === "string" ? (args[k] as string) : undefined);
    switch (name) {
      case "get_project": {
        const p = s.project;
        return { text: JSON.stringify({ folder: s.root, folders: s.folders, kinds: p?.kinds ?? [], javaSourceFolders: p?.java_src_dirs ?? [] }, null, 2) };
      }
      case "get_open_file": {
        const ed = getEditor();
        const model = ed?.getModel();
        if (!ed || !model || model.uri.scheme !== "file") return { text: "No file is open in the editor." };
        const sel = ed.getSelection();
        const selected = sel && !sel.isEmpty() ? model.getValueInRange(sel) : "";
        return {
          text:
            `Path: ${model.uri.fsPath}\nLanguage: ${model.getLanguageId()}\n` +
            `Cursor: line ${sel?.positionLineNumber ?? 1}, column ${sel?.positionColumn ?? 1}\n` +
            (selected ? `Selected text (lines ${sel!.startLineNumber}-${sel!.endLineNumber}):\n${selected}\n` : "") +
            `--- content ---\n${model.getValue()}`,
        };
      }
      case "list_open_files":
        return { text: s.tabs.filter((t) => /^[a-z]:\\|^\\\\/i.test(t.id)).map((t) => t.id).join("\n") || "No files are open." };
      case "list_files": {
        const dir = str("path") ? resolveExact(str("path")) : s.root;
        if (!dir) return { text: "No project folder is open.", isError: true };
        const files = (await api.listFiles(dir)).filter((f) => !SKIP.test(f));
        return { text: (files.length > 1000 ? files.slice(0, 1000).concat(`…and ${files.length - 1000} more`) : files).join("\n") || "(empty)" };
      }
      case "read_file": {
        const p = await resolve(str("path"));
        const t = await readText(p);
        return { text: t.length > 200_000 ? t.slice(0, 200_000) + "\n…(file cut at 200 000 characters)" : t };
      }
      case "open_file": {
        const p = await resolve(str("path"));
        const line = typeof args.line === "number" ? args.line : undefined;
        await openFile(p, line ? { line, col: 1 } : {});
        return { text: `Opened ${p}${line ? ` at line ${line}` : ""}.` };
      }
      case "write_file": {
        const p = await resolve(str("path"), false);
        await writeText(p, str("content") ?? "");
        return { text: `Wrote ${p} (${(str("content") ?? "").split("\n").length} lines).` };
      }
      case "edit_file": {
        const p = await resolve(str("path"));
        const oldText = str("old_text") ?? "";
        const text = await readText(p);
        const first = text.indexOf(oldText);
        if (!oldText || first < 0) return { text: "old_text was not found in the file. Read the file again and copy the text exactly.", isError: true };
        if (text.indexOf(oldText, first + 1) >= 0) return { text: "old_text appears more than once; include more surrounding lines so it is unique.", isError: true };
        mustBeInside(p);
        await remember(p);
        const m = modelFor(p);
        if (m) {
          const start = m.getPositionAt(first);
          const end = m.getPositionAt(first + oldText.length);
          m.pushStackElement();
          m.pushEditOperations([], [{ range: monaco.Range.fromPositions(start, end), text: str("new_text") ?? "" }], () => null);
          m.pushStackElement();
          const doc = getDoc(p);
          if (doc) await saveDoc(doc.id);
        } else {
          await api.writeFile(p, text.slice(0, first) + (str("new_text") ?? "") + text.slice(first + oldText.length));
        }
        return { text: `Edited ${p}.` };
      }
      case "search_code": {
        if (!s.root) return { text: "No project folder is open.", isError: true };
        const hits = (await api.search(s.root, str("query") ?? "", args.regex === true, false, false)).filter((h) => !SKIP.test(h.path));
        if (!hits.length) return { text: "No matches." };
        const lines = hits.slice(0, 150).map((h) => `${h.path}:${h.line}: ${h.text.trim().slice(0, 200)}`);
        return { text: lines.join("\n") + (hits.length > 150 ? `\n…and ${hits.length - 150} more` : "") };
      }
      case "get_problems":
        return { text: problemsText(str("path") ? await resolve(str("path")) : undefined) };
      case "run_file":
        return await runAndWait(str("path"));
    }
    return { text: `Unknown tool ${name}`, isError: true };
  } catch (e) {
    return { text: String((e as Error)?.message ?? e), isError: true };
  }
}

/** A short label for showing a tool call in the chat ("read_file Main.java"). */
export function describeCall(name: string, args: Record<string, unknown>): string {
  const p = typeof args.path === "string" ? basename(args.path) : "";
  return p ? `${name} ${p}` : name;
}

/** Project rules for the AI, like Cursor: AGENTS.md, CLAUDE.md, .cursorrules, .cursor/rules, .puirkle/rules.md. */
export async function projectRules(): Promise<string> {
  const root = getState().root;
  if (!root) return "";
  const names = [".puirkle/rules.md", "AGENTS.md", ".cursorrules", "CLAUDE.md", ".github/copilot-instructions.md"];
  const parts: string[] = [];
  for (const n of names) {
    const p = `${root}\\${n.replace(/\//g, "\\")}`;
    if (await api.pathExists(p).catch(() => false)) parts.push(`From ${n}:\n${(await api.readFile(p).catch(() => "")).slice(0, 12_000)}`);
  }
  try {
    for (const e of await api.listDir(`${root}\\.cursor\\rules`))
      if (/\.(md|mdc)$/i.test(e.name)) parts.push(`From .cursor/rules/${e.name}:\n${(await api.readFile(e.path)).slice(0, 8000)}`);
  } catch {
    /* no folder */
  }
  return parts.join("\n\n").slice(0, 30_000);
}

export { languageForPath };
