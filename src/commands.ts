// Command registry + keybindings. Supports a VS Code keymap (default) and an Eclipse keymap.
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getState, setState, updateSettings, toast, type SidebarView, type PanelView } from "./store";
import { activate, closeAll, closeTab, getEditor, openFile, saveActive, saveAll, SETTINGS_TAB, getDoc } from "./workspace";
import { addFolder, removeFolder, saveWorkspace, importProject, importSummary, newFile, newFolder, newJavaClass, newProject, openFileDialog, openFolder, showWelcome } from "./project";
import { runFile, stopRun, runConfig } from "./run";
import { lsp } from "./lsp/manager";
import { quickPick, type QuickItem } from "./dialogs";
import { api, basename, relativeTo, dirname } from "./ipc";
import { newTerminal } from "./terminals";
import { monaco } from "./monacoSetup";
import { t as tr } from "./i18n";

export interface Command {
  id: string;
  title: string;
  category?: string;
  keys?: string[]; // VS Code keymap
  eclipse?: string[]; // Eclipse keymap (falls back to `keys`)
  run: () => unknown;
}

const editorAction = (id: string, payload?: unknown) => () => {
  const ed = getEditor();
  if (!ed || !ed.getModel()) return;
  ed.focus();
  ed.trigger("keyboard", id, payload ?? null);
};

function activeModel() {
  const { active } = getState();
  return active ? getDoc(active)?.model ?? null : null;
}

function showSidebar(view: SidebarView) {
  const s = getState();
  if (s.sidebarOpen && s.sidebar === view) setState({ sidebarOpen: false });
  else setState({ sidebarOpen: true, sidebar: view });
}
function showPanel(view: PanelView) {
  setState({ panelOpen: true, panel: view });
}

function cycleTab(dir: 1 | -1) {
  const { tabs, active } = getState();
  if (!tabs.length) return;
  const i = tabs.findIndex((t) => t.id === active);
  activate(tabs[(i + dir + tabs.length) % tabs.length].id);
}

/** Path of dir inside root ("" when dir is root itself). */
function relIn(root: string, dir: string): string {
  const n = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();
  return n(root) === n(dir) ? "" : relativeTo(root, dir);
}

export async function quickOpen(initial = "") {
  const root = getState().root;
  const openTabs: QuickItem[] = getState().tabs.map((t) => ({ label: t.title, description: "open editor", icon: "file", value: t.id }));
  const folders = getState().folders.length ? getState().folders : root ? [root] : [];
  const multi = folders.length > 1;
  const lists = await Promise.all(folders.map((d) => api.listFiles(d).then((fs) => fs.map((f) => [d, f] as const)).catch(() => [])));
  const items: QuickItem[] = lists.flat().map(([d, f]) => ({
    label: basename(f),
    description: [multi ? basename(d) : "", relIn(d, dirname(f))].filter(Boolean).join(" · "),
    icon: "file",
    value: f,
  }));
  const pick = await quickPick("Search files by name (append :line to go to a line)", (q) => {
    const [name, line] = q.split(":");
    const query = name.trim().toLowerCase();
    const list = query ? items : [...openTabs, ...items.slice(0, 0)];
    if (!query) return list.length ? list : items.slice(0, 50);
    return fuzzyFilter(items, query, (i) => i.label + " " + (i.description ?? "")).slice(0, 80).map((i) => ({ ...i, value: { path: i.value, line: line ? Number(line) : undefined } }));
  }, initial);
  if (!pick) return;
  const v = pick.value as string | { path: string; line?: number };
  if (typeof v === "string") await openFile(v);
  else await openFile(v.path, v.line ? { line: v.line, col: 1 } : {});
}

export function fuzzyFilter<T>(items: T[], q: string, text: (t: T) => string): T[] {
  const scored: [number, T][] = [];
  for (const it of items) {
    const s = text(it).toLowerCase();
    let score = 0;
    let pos = -1;
    let ok = true;
    for (const ch of q) {
      const i = s.indexOf(ch, pos + 1);
      if (i < 0) { ok = false; break; }
      score += i - pos === 1 ? 3 : 1;
      if (i === 0 || /[\\/._\-\s]/.test(s[i - 1])) score += 2;
      pos = i;
    }
    if (!ok) continue;
    const name = s.split(" ")[0];
    if (name.startsWith(q)) score += 10;
    if (name === q) score += 20;
    scored.push([score - s.length * 0.01, it]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map((x) => x[1]);
}

/** Workspace symbol search ("Open Type" in Eclipse, Ctrl+T in VS Code). */
export async function openSymbol() {
  const clients = lsp.runningServers().filter((c) => c.caps?.workspaceSymbolProvider);
  if (!clients.length) return toast("info", tr("toast.noSymbolServer"));
  const pick = await quickPick("Type a class, method or symbol name", async (q) => {
    if (!q.trim()) return [];
    const results = await Promise.all(clients.map((c) => c.request<any[]>("workspace/symbol", { query: q }, undefined, 10000).catch(() => [])));
    return results.flat().filter(Boolean).slice(0, 200).map((s: any) => ({
      label: s.name,
      description: s.containerName ?? "",
      detail: s.location?.uri ? decodeURIComponent(s.location.uri.replace(/^file:\/\/\//, "")).split(/[\\/]/).slice(-2).join("/") : "",
      icon: symbolIcon(s.kind),
      value: s.location,
    }));
  });
  const loc = pick?.value as any;
  if (!loc?.uri) return;
  const { uriToPathOrId } = await import("./lsp/convert");
  const r = loc.range ?? { start: { line: 0, character: 0 } };
  await openFile(uriToPathOrId(loc.uri), { line: r.start.line + 1, col: r.start.character + 1 });
}

export function symbolIcon(kind: number): string {
  const names = ["file", "file", "symbol-module", "symbol-namespace", "package", "symbol-class", "symbol-method", "symbol-property", "symbol-field", "symbol-method", "symbol-enum", "symbol-interface", "symbol-method", "symbol-variable", "symbol-constant", "symbol-string", "symbol-numeric", "symbol-boolean", "symbol-array", "symbol-object", "symbol-key", "symbol-null", "symbol-enum-member", "symbol-structure", "symbol-event", "symbol-operator", "symbol-parameter"];
  return names[kind] ?? "symbol-misc";
}

export async function runCurrent() {
  const { active } = getState();
  const file = active && !active.startsWith("puirkle:") && !active.includes("://") ? active : null;
  await runFile(file);
}

async function fixAll() {
  const m = activeModel();
  if (!m) return;
  // Never apply fixes blindly: show the list of proposed fixes (with previews) to tick first.
  const { reviewFixes } = await import("./components/FixList");
  await reviewFixes(m);
}
async function organizeImports() {
  const m = activeModel();
  if (m) await lsp.organizeImports(m);
}

export const commands: Command[] = [
  // File
  { id: "file.newProject", title: "New Project…", category: "File", run: newProject, eclipse: ["ctrl+n"] },
  { id: "file.newFile", title: "New File…", category: "File", keys: ["ctrl+n"], eclipse: ["ctrl+alt+n"], run: () => newFile() },
  { id: "file.newFolder", title: "New Folder…", category: "File", run: () => newFolder() },
  { id: "java.newClass", title: "New Java Class…", category: "Java", keys: ["ctrl+alt+j"], run: () => newJavaClass() },
  { id: "file.openFolder", title: "Open Folder…", category: "File", keys: ["ctrl+k ctrl+o", "ctrl+shift+alt+o"], run: () => openFolder() },
  { id: "file.importProject", title: "Import Project from Another IDE…", category: "File", run: importProject },
  { id: "file.openFile", title: "Open File…", category: "File", keys: ["ctrl+o"], eclipse: [], run: openFileDialog },
  { id: "file.save", title: "Save", category: "File", keys: ["ctrl+s"], run: saveActive },
  { id: "file.saveAll", title: "Save All", category: "File", keys: ["ctrl+shift+s", "ctrl+k s"], run: saveAll },
  { id: "file.close", title: "Close Editor", category: "File", keys: ["ctrl+w", "ctrl+f4"], run: () => { const a = getState().active; if (a) closeTab(a); } },
  { id: "file.closeAll", title: "Close All Editors", category: "File", keys: ["ctrl+shift+w", "ctrl+k ctrl+w"], run: () => closeAll() },
  { id: "file.addFolder", title: "Add Folder to Workspace…", category: "File", run: () => addFolder() },
  { id: "file.removeFolder", title: "Remove Folder from Workspace…", category: "File", run: async () => {
    const folders = getState().folders;
    if (folders.length < 2) return;
    const pick = await quickPick("Remove which folder from the workspace?", folders.map((f) => ({ label: basename(f), description: f, icon: "root-folder", value: f })));
    if (pick) await removeFolder(pick.value as string);
  } },
  { id: "file.closeFolder", title: "Close Folder", category: "File", run: async () => { await closeAll(); await lsp.stopAll(); setState({ root: null, folders: [], project: null }); saveWorkspace([]); } },
  // Navigation
  { id: "nav.quickOpen", title: "Go to File…", category: "Go", keys: ["ctrl+p", "ctrl+e"], eclipse: ["ctrl+shift+r", "ctrl+p"], run: () => quickOpen() },
  { id: "nav.palette", title: "Show All Commands", category: "View", keys: ["ctrl+shift+p", "f1"], eclipse: ["ctrl+3", "ctrl+shift+p", "f1", "ctrl+shift+l"], run: () => showPalette() },
  { id: "nav.symbol", title: "Go to Symbol in Workspace (Open Type)…", category: "Go", keys: ["ctrl+t"], eclipse: ["ctrl+shift+t", "ctrl+t"], run: openSymbol },
  { id: "nav.outline", title: "Go to Symbol in Editor…", category: "Go", keys: ["ctrl+shift+o"], eclipse: ["ctrl+o"], run: editorAction("editor.action.quickOutline") },
  { id: "nav.line", title: "Go to Line…", category: "Go", keys: ["ctrl+g"], eclipse: ["ctrl+l"], run: editorAction("editor.action.gotoLine") },
  { id: "nav.definition", title: "Go to Definition", category: "Go", keys: ["f12"], eclipse: ["f3", "f12"], run: editorAction("editor.action.revealDefinition") },
  { id: "nav.peekDefinition", title: "Peek Definition", category: "Go", keys: ["alt+f12"], run: editorAction("editor.action.peekDefinition") },
  { id: "nav.implementation", title: "Go to Implementations", category: "Go", keys: ["ctrl+f12"], run: editorAction("editor.action.goToImplementation") },
  { id: "nav.references", title: "Find All References", category: "Go", keys: ["shift+f12", "shift+alt+f12"], eclipse: ["ctrl+shift+g", "shift+f12"], run: editorAction("editor.action.referenceSearch.trigger") },
  { id: "nav.nextProblem", title: "Go to Next Problem", category: "Go", keys: ["f8"], eclipse: ["ctrl+."], run: editorAction("editor.action.marker.nextInFiles") },
  { id: "nav.prevProblem", title: "Go to Previous Problem", category: "Go", keys: ["shift+f8"], eclipse: ["ctrl+,"], run: editorAction("editor.action.marker.prevInFiles") },
  { id: "nav.nextTab", title: "Next Editor", category: "View", keys: ["ctrl+tab", "ctrl+pagedown"], eclipse: ["ctrl+f6", "ctrl+pagedown", "ctrl+tab"], run: () => cycleTab(1) },
  { id: "nav.prevTab", title: "Previous Editor", category: "View", keys: ["ctrl+shift+tab", "ctrl+pageup"], eclipse: ["ctrl+shift+f6", "ctrl+pageup", "ctrl+shift+tab"], run: () => cycleTab(-1) },
  // Code (Eclipse power, VS Code feel)
  { id: "code.quickFix", title: "Quick Fix…", category: "Code", keys: ["ctrl+.", "ctrl+1"], eclipse: ["ctrl+1"], run: editorAction("editor.action.quickFix") },
  { id: "code.fixAll", title: "Auto Fix All Problems in File", category: "Code", keys: ["shift+alt+."], eclipse: ["ctrl+shift+1", "shift+alt+."], run: fixAll },
  { id: "code.organizeImports", title: "Organize Imports", category: "Code", keys: ["shift+alt+o"], eclipse: ["ctrl+shift+o"], run: organizeImports },
  { id: "code.format", title: "Format Document", category: "Code", keys: ["shift+alt+f"], eclipse: ["ctrl+shift+f"], run: editorAction("editor.action.formatDocument") },
  { id: "code.rename", title: "Rename Symbol", category: "Refactor", keys: ["f2"], eclipse: ["alt+shift+r", "f2"], run: editorAction("editor.action.rename") },
  { id: "code.refactor", title: "Refactor…", category: "Refactor", keys: ["ctrl+shift+r"], eclipse: ["alt+shift+t"], run: editorAction("editor.action.refactor") },
  { id: "code.source", title: "Source Action… (generate getters/setters, constructors, toString…)", category: "Code", keys: ["alt+shift+s"], run: editorAction("editor.action.sourceAction") },
  { id: "code.extractMethod", title: "Extract Method", category: "Refactor", keys: [], eclipse: ["alt+shift+m"], run: editorAction("editor.action.codeAction", { kind: "refactor.extract.function", apply: "first" }) },
  { id: "code.extractVar", title: "Extract Local Variable", category: "Refactor", keys: [], eclipse: ["alt+shift+l"], run: editorAction("editor.action.codeAction", { kind: "refactor.extract.variable", apply: "first" }) },
  { id: "code.comment", title: "Toggle Line Comment", category: "Edit", keys: ["ctrl+/"], run: editorAction("editor.action.commentLine") },
  { id: "code.blockComment", title: "Toggle Block Comment", category: "Edit", keys: ["shift+alt+a"], eclipse: ["ctrl+shift+/"], run: editorAction("editor.action.blockComment") },
  { id: "code.deleteLine", title: "Delete Line", category: "Edit", keys: ["ctrl+shift+k"], eclipse: ["ctrl+d"], run: editorAction("editor.action.deleteLines") },
  { id: "code.duplicateLine", title: "Duplicate Line", category: "Edit", keys: ["shift+alt+down"], eclipse: ["ctrl+alt+down"], run: editorAction("editor.action.copyLinesDownAction") },
  { id: "code.moveLineUp", title: "Move Line Up", category: "Edit", keys: ["alt+up"], run: editorAction("editor.action.moveLinesUpAction") },
  { id: "code.moveLineDown", title: "Move Line Down", category: "Edit", keys: ["alt+down"], run: editorAction("editor.action.moveLinesDownAction") },
  { id: "edit.find", title: "Find", category: "Edit", keys: [], run: editorAction("actions.find") },
  { id: "edit.replace", title: "Replace", category: "Edit", keys: [], run: editorAction("editor.action.startFindReplaceAction") },
  { id: "code.upper", title: "Transform to Uppercase", category: "Edit", keys: [], eclipse: ["ctrl+shift+x"], run: editorAction("editor.action.transformToUppercase") },
  { id: "code.lower", title: "Transform to Lowercase", category: "Edit", keys: [], eclipse: ["ctrl+shift+y"], run: editorAction("editor.action.transformToLowercase") },
  { id: "code.suggest", title: "Trigger Suggest", category: "Code", keys: ["ctrl+space"], run: editorAction("editor.action.triggerSuggest") },
  { id: "code.hover", title: "Show Hover", category: "Code", keys: ["ctrl+k ctrl+i"], eclipse: ["f2"], run: editorAction("editor.action.showHover") },
  // Run
  { id: "run.run", title: "Run", category: "Run", keys: ["f5", "ctrl+f5"], eclipse: ["ctrl+f11", "f11", "f5"], run: runCurrent },
  {
    id: "run.configuration",
    title: "Run Configuration…",
    category: "Run",
    keys: ["alt+shift+f10"],
    run: async () => {
      const cfgs = getState().project?.imported?.run_configs ?? [];
      if (!cfgs.length) return toast("info", tr("toast.noRunConfigs"));
      const pick = await quickPick("Run configuration", cfgs.map((c) => ({ label: c.name, description: `${c.main_class ?? c.program ?? c.kind} · ${c.from}`, icon: "debug-alt", value: c })));
      if (pick) await runConfig(pick.value as (typeof cfgs)[number]);
    },
  },
  { id: "file.reimportProject", title: "Re-import Project Files", category: "File", run: async () => {
    const root = getState().root;
    if (!root) return;
    const project = await api.detectProject(root);
    setState({ project });
    toast("info", importSummary(project.imported) ?? tr("toast.noIdeFiles"));
  } },
  { id: "run.stop", title: "Stop", category: "Run", keys: ["shift+f5"], eclipse: ["ctrl+f2", "shift+f5"], run: () => stopRun() },
  // View
  { id: "view.explorer", title: "Show Explorer", category: "View", keys: ["ctrl+shift+e"], run: () => setState({ sidebarOpen: true, sidebar: "explorer" }) },
  { id: "view.search", title: "Search in Files", category: "View", keys: ["ctrl+shift+f"], eclipse: ["ctrl+h"], run: () => { setState({ sidebarOpen: true, sidebar: "search" }); setTimeout(() => document.getElementById("search-input")?.focus(), 50); } },
  { id: "view.run", title: "Show Run View", category: "View", keys: ["ctrl+shift+d"], run: () => setState({ sidebarOpen: true, sidebar: "run" }) },
  { id: "view.languages", title: "Show Languages & Tools", category: "View", keys: ["ctrl+shift+x"], eclipse: [], run: () => setState({ sidebarOpen: true, sidebar: "languages" }) },
  { id: "view.extensions", title: "Show Extensions", category: "View", run: () => setState({ sidebarOpen: true, sidebar: "extensions" }) },
  { id: "view.colorTheme", title: "Color Theme...", category: "Preferences", run: () => import("./extensions/manager").then((m) => m.pickColorTheme()) },
  { id: "ext.import", title: "Import Theme, Keymap or Snippets from Another IDE...", category: "Extensions", run: () => import("./extensions/importer").then((m) => m.importFromIde()) },
  { id: "view.sidebar", title: "Toggle Side Bar", category: "View", keys: ["ctrl+b"], run: () => setState((s) => ({ sidebarOpen: !s.sidebarOpen })) },
  { id: "view.panel", title: "Toggle Panel", category: "View", keys: ["ctrl+j"], eclipse: ["ctrl+j", "ctrl+m"], run: () => setState((s) => ({ panelOpen: !s.panelOpen })) },
  { id: "view.problems", title: "Show Problems", category: "View", keys: ["ctrl+shift+m"], eclipse: ["alt+shift+q x"], run: () => showPanel("problems") },
  { id: "view.output", title: "Show Output / Console", category: "View", keys: ["ctrl+shift+u"], run: () => showPanel("output") },
  { id: "view.terminal", title: "Toggle Terminal", category: "View", keys: ["ctrl+`"], run: () => { const s = getState(); if (s.panelOpen && s.panel === "terminal") setState({ panelOpen: false }); else showPanel("terminal"); } },
  { id: "view.newTerminal", title: "New Terminal", category: "Terminal", keys: ["ctrl+shift+`"], run: () => newTerminal() },
  { id: "view.servers", title: "Show Language Server Log", category: "View", run: () => showPanel("servers") },
  { id: "view.settings", title: "Open Settings", category: "Preferences", keys: ["ctrl+,"], run: () => openFile(SETTINGS_TAB) },
  { id: "view.welcome", title: "Welcome", category: "Help", run: showWelcome },
  { id: "help.languages", title: "Choose Languages to Install", category: "Help", run: () => import("./components/LanguageSetup").then((m) => m.openLanguageSetup()) },
  { id: "view.zen", title: "Toggle Focus Mode (hide everything but code)", category: "View", keys: ["ctrl+k z"], run: () => setState((s) => ({ zen: !s.zen })) },
  { id: "view.theme", title: "Toggle Light/Dark Theme", category: "Preferences", keys: ["ctrl+k ctrl+t"], run: () => updateSettings({ theme: getState().settings.theme === "dark" ? "light" : "dark" }) },
  { id: "view.keymapEclipse", title: "Use Eclipse Keyboard Shortcuts", category: "Preferences", run: () => { updateSettings({ keymap: "eclipse" }); toast("info", tr("toast.keymap.eclipse")); } },
  { id: "view.keymapVscode", title: "Use VS Code Keyboard Shortcuts", category: "Preferences", run: () => { updateSettings({ keymap: "vscode" }); toast("info", tr("toast.keymap.vscode")); } },
  { id: "view.zoomIn", title: "Increase Editor Font Size", category: "View", keys: ["ctrl+="], run: () => updateSettings({ fontSize: Math.min(32, getState().settings.fontSize + 1) }) },
  { id: "view.zoomOut", title: "Decrease Editor Font Size", category: "View", keys: ["ctrl+-"], run: () => updateSettings({ fontSize: Math.max(9, getState().settings.fontSize - 1) }) },
  // Language servers
  { id: "lsp.restartActive", title: "Restart Language Server for Current File", category: "Language", run: () => { const m = activeModel(); const s = m && lsp.serverForLanguage(m.getLanguageId()); if (s) lsp.restart(s.id); } },
  { id: "java.cleanWorkspace", title: "Java: Clean Language Server Workspace", category: "Java", run: () => { lsp.restart("jdtls"); } },
  { id: "window.reload", title: "Reload Window", category: "Developer", keys: ["ctrl+shift+f5"], eclipse: [], run: () => location.reload() },
  { id: "file.openRecent", title: "Open Recent Folder", category: "File", keys: ["ctrl+r"], eclipse: [], run: openRecent },
  { id: "file.reopenClosed", title: "Reopen Closed Editor", category: "File", keys: ["ctrl+shift+t"], run: reopenClosed },
  { id: "edit.changeLanguage", title: "Change Language Mode", category: "Edit", keys: ["ctrl+k m"], run: changeLanguage },
  { id: "ai.edit", title: "Generate or Edit Code with AI", category: "AI", keys: ["ctrl+i"], run: () => import("./ai/inline").then((m) => m.runAiAction("puirkle.ai.edit", getEditor())) },
  { id: "ai.fix", title: "Fix Code with AI", category: "AI", keys: ["ctrl+shift+i"], run: () => import("./ai/inline").then((m) => m.runAiAction("puirkle.ai.fixFile", getEditor())) },
  { id: "ai.suggest", title: "AI: Suggest Code Here", category: "AI", keys: ["alt+\\"], run: () => import("./ai/inline").then((m) => m.runAiAction("puirkle.ai.suggest", getEditor())) },
  { id: "ai.addToChat", title: "AI: Add Selected Code to Chat", category: "AI", keys: ["ctrl+l"], eclipse: ["ctrl+alt+l"], run: () => import("./ai/config").then((m) => { if (!m.getAiConfig().enabled) window.dispatchEvent(new Event("puirkle:open-ai-settings")); else void import("./ai/chatContext").then((c) => c.addSelectionToChat()); }) },
  { id: "ai.chat", title: "AI: Open Chat", category: "AI", keys: ["ctrl+alt+i"], run: () => import("./ai/config").then((m) => { if (!m.getAiConfig().enabled) window.dispatchEvent(new Event("puirkle:open-ai-settings")); else setState({ rightTool: "ai.chat" }); }) },
  { id: "ai.toggleInline", title: "AI: Turn Autocomplete On/Off", category: "AI", run: () => import("./ai/config").then((m) => { const on = !m.getAiConfig().inline; m.setAiConfig({ inline: on }); toast("info", on ? "AI autocomplete is on." : "AI autocomplete is off."); }) },
  { id: "ai.settings", title: "Connect AI (API Key / Model)…", category: "AI", run: () => window.dispatchEvent(new CustomEvent("puirkle:open-ai-settings")) },
  { id: "help.checkUpdates", title: "Check for Updates", category: "Help", run: () => import("./updater").then((m) => m.checkForUpdates(true)) },
  { id: "help.shortcuts", title: "Keyboard Shortcuts", category: "Help", keys: ["ctrl+k ctrl+s"], run: () => runCommand("nav.palette") },
  { id: "run.build", title: "Build Project", category: "Run", keys: ["ctrl+shift+b"], run: buildProject },
  { id: "window.devtools", title: "Toggle Developer Tools", category: "Developer", keys: [], run: () => toast("info", tr("toast.devtools")) },
  { id: "window.close", title: "Exit", category: "File", keys: ["alt+f4"], run: () => getCurrentWindow().close() },
];

// Key bindings imported from another IDE (JetBrains, Sublime, VS Code); set by src/extensions/manager.ts.
// Used when settings.keymap is "imported": imported keys win, other commands keep their VS Code keys
// unless an imported binding took that key.
let importedKeys: Record<string, string[]> | null = null;
let importedTaken = new Set<string>();
export function setImportedKeymap(bindings: Record<string, string[]> | null) {
  importedKeys = bindings;
  importedTaken = new Set(Object.values(bindings ?? {}).flat());
}

export function keysFor(c: Command): string[] {
  const km = getState().settings.keymap;
  if (km === "imported" && importedKeys) {
    return importedKeys[c.id] ?? (c.keys ?? []).filter((k) => !importedTaken.has(k));
  }
  return (km === "eclipse" ? c.eclipse ?? c.keys : c.keys) ?? [];
}

export function prettyKey(k?: string): string {
  if (!k) return "";
  return k
    .split(" ")
    .map((chord) => chord.split("+").map((p) => (p.length === 1 ? p.toUpperCase() : p[0].toUpperCase() + p.slice(1))).join("+"))
    .join(" ");
}

export async function showPalette() {
  const items: QuickItem[] = commands.map((c) => ({
    label: (c.category ? c.category + ": " : "") + c.title,
    keybinding: prettyKey(keysFor(c)[0]),
    value: c.id,
  }));
  const pick = await quickPick("Type the name of a command to run", (q) => (q.trim() ? fuzzyFilter(items, q.trim().toLowerCase(), (i) => i.label) : items), "");
  if (pick) runCommand(pick.value as string);
}

export function runCommand(id: string) {
  const c = commands.find((x) => x.id === id);
  if (c) Promise.resolve(c.run()).catch((e) => toast("error", String(e)));
}

// ---- keyboard dispatch ----
function eventKey(e: KeyboardEvent): string {
  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push("ctrl");
  if (e.shiftKey) parts.push("shift");
  if (e.altKey) parts.push("alt");
  let k = e.key.toLowerCase();
  if (e.code === "Backquote") k = "`";
  else if (e.code === "Period") k = ".";
  else if (e.code === "Comma") k = ",";
  else if (e.code === "Slash") k = "/";
  else if (e.code === "Equal") k = "=";
  else if (e.code === "Minus") k = "-";
  else if (e.code === "Space") k = "space";
  else if (/^Digit\d$/.test(e.code)) k = e.code.slice(5);
  else if (/^Key[A-Z]$/.test(e.code)) k = e.code.slice(3).toLowerCase();
  else if (e.code === "BracketLeft") k = "[";
  else if (e.code === "BracketRight") k = "]";
  else if (e.code === "Semicolon") k = ";";
  else if (e.code === "Quote") k = "'";
  else if (e.code === "Backslash") k = "\\";
  else if (k === "arrowdown") k = "down";
  else if (k === "arrowup") k = "up";
  else if (k === "arrowleft") k = "left";
  else if (k === "arrowright") k = "right";
  if (["control", "shift", "alt", "meta"].includes(k)) return "";
  parts.push(k);
  return parts.join("+");
}

let chordPrefix: string | null = null;
let chordTimer = 0;

// Keys Monaco handles natively in the editor; only steal them when our keymap differs.
const EDITOR_NATIVE = new Set(["ctrl+i", "alt+\\", "alt+up", "alt+down", "ctrl+space", "ctrl+/", "shift+alt+a", "ctrl+shift+k", "shift+alt+down", "f12", "alt+f12", "shift+f12", "ctrl+f12", "f2", "f8", "shift+f8", "ctrl+g", "shift+alt+f", "ctrl+."]);

export function installKeybindings() {
  window.addEventListener(
    "keydown",
    (e) => {
      const k = eventKey(e);
      if (!k) return;
      const inInput = (e.target as HTMLElement)?.closest?.("input, textarea:not(.inputarea), .xterm") && !(e.target as HTMLElement)?.closest?.(".monaco-editor");
      const combo = chordPrefix ? `${chordPrefix} ${k}` : k;
      const matches = commands.filter((c) => keysFor(c).includes(combo));
      const isPrefix = !chordPrefix && commands.some((c) => keysFor(c).some((x) => x.startsWith(k + " ")));
      if (!matches.length && isPrefix) {
        chordPrefix = k;
        clearTimeout(chordTimer);
        chordTimer = window.setTimeout(() => (chordPrefix = null), 1500);
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      chordPrefix = null;
      if (!matches.length) return;
      // In the file tree F2 renames the file, Delete deletes it, Enter opens it (Explorer handles them).
      if ((e.target as HTMLElement)?.closest?.(".tree-row") && (combo === "f2" || combo === "delete" || combo === "enter")) return;
      const inEditor = !!(e.target as HTMLElement)?.closest?.(".monaco-editor");
      if (inEditor && getState().settings.keymap === "vscode" && EDITOR_NATIVE.has(combo)) return;
      if (inInput && !combo.startsWith("ctrl+") && !/^f\d/.test(combo)) return; // plain typing in inputs
      if (inInput && (combo === "ctrl+." || combo === "ctrl+/" || combo === "ctrl+space")) return;
      e.preventDefault();
      e.stopPropagation();
      runCommand(matches[0].id);
    },
    true,
  );
  // Make Ctrl+Click on a Java stack trace / link in Monaco etc. still work; nothing else needed.
  void monaco;
}

// ---- VS Code extras ----
async function openRecent() {
  const { quickPick } = await import("./dialogs");
  const { openFolder } = await import("./project");
  const recent = getState().recent;
  if (!recent.length) return toast("info", "No recent folders yet.");
  const pick = await quickPick("Open recent folder", recent.map((p) => ({ label: p.split(/[\\/]/).pop() || p, description: p, icon: "folder", value: p })));
  if (pick) await openFolder(pick.value as string);
}

async function reopenClosed() {
  const { closedTabs, openFile } = await import("./workspace");
  const open = new Set(getState().tabs.map((t) => t.id));
  while (closedTabs.length) {
    const id = closedTabs.pop()!;
    if (!open.has(id)) return void openFile(id);
  }
}

async function changeLanguage() {
  const { quickPick } = await import("./dialogs");
  const ed = monaco.editor.getEditors().find((e) => e.hasTextFocus() || e.hasWidgetFocus()) ?? monaco.editor.getEditors()[0];
  const model = ed?.getModel();
  if (!model) return;
  const langs = monaco.languages.getLanguages().map((l) => ({ label: l.aliases?.[0] ?? l.id, description: l.id, icon: "symbol-namespace", value: l.id }));
  langs.sort((a, b) => a.label.localeCompare(b.label));
  const pick = await quickPick(`Language for this file (now ${model.getLanguageId()})`, langs);
  if (pick) monaco.editor.setModelLanguage(model, pick.value as string);
}

/** Ctrl+Shift+B: the project's build — Gradle/Maven build, cargo build, dotnet build, npm run build. */
async function buildProject() {
  const root = getState().root;
  if (!root) return toast("info", "Open a folder first.");
  const { api, join } = await import("./ipc");
  const has = (f: string) => api.pathExists(join(root, f));
  const proj = await api.detectProject(root);
  let step: { program: string; args: string[] } | null = null;
  if (proj.kinds.includes("gradle") && proj.gradle) step = { program: proj.gradle, args: ["--console=plain", "build"] };
  else if (proj.kinds.includes("maven") && proj.maven) step = { program: proj.maven, args: ["-q", "package"] };
  else if (await has("Cargo.toml")) step = { program: "cargo", args: ["build"] };
  else if (await has("go.mod")) step = { program: "go", args: ["build", "./..."] };
  else if (await has("package.json")) step = { program: "npm", args: ["run", "build"] };
  else if ((await api.listDir(root)).some((e) => /\.(csproj|sln)$/i.test(e.name))) step = { program: "dotnet", args: ["build"] };
  if (!step) return toast("info", "No build tool found in this project. Use Run (F5) instead.");
  const { runSteps } = await import("./run");
  await runSteps("Build", [{ ...step, cwd: root, env: {} }]);
}