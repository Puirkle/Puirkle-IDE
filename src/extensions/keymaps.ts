// Keymap converters: JetBrains keymap .xml, Sublime .sublime-keymap and VS Code keybindings.json
// are read and the common actions are mapped to Puirkle's own command ids (see src/commands.ts).
// Keys are written the way commands.ts writes them: "ctrl+shift+k", chords separated by a space.
import { findAll, parseJsonc, parseXml } from "./xml";

export type KeymapSource = "JetBrains" | "Sublime Text" | "VS Code";

export interface ImportedKeymap {
  name: string;
  source: KeymapSource;
  /** Puirkle command id -> keys (in priority order). */
  bindings: Record<string, string[]>;
  /** What was imported, for the report. */
  imported: { command: string; keys: string; action: string }[];
  /** What was not, and why ("unknown" action, or a key Puirkle can't read). */
  skipped: { action: string; keys: string; reason: "unsupported" | "badKey" | "removed" }[];
}

/** Puirkle commands a keymap can set. */
export const KEYMAP_COMMANDS = [
  "file.save", "edit.find", "edit.replace", "nav.definition", "code.comment", "code.blockComment", "code.duplicateLine",
  "code.deleteLine", "code.moveLineUp", "code.moveLineDown", "code.format", "code.rename", "run.run", "code.quickFix",
  "nav.quickOpen", "nav.palette", "nav.line", "view.search", "code.organizeImports", "nav.references", "nav.symbol",
] as const;

// ---- key normalisation -------------------------------------------------------------------------

const KEY_NAMES: Record<string, string> = {
  // JetBrains (java.awt KeyEvent names)
  enter: "enter", escape: "escape", back_space: "backspace", backspace: "backspace", delete: "delete", tab: "tab", space: "space",
  up: "up", down: "down", left: "left", right: "right", page_up: "pageup", page_down: "pagedown", pageup: "pageup", pagedown: "pagedown",
  home: "home", end: "end", insert: "insert", slash: "/", divide: "/", forward_slash: "/", period: ".", comma: ",", minus: "-",
  subtract: "-", equals: "=", add: "=", plus: "=", open_bracket: "[", close_bracket: "]", semicolon: ";", quote: "'",
  back_quote: "`", backquote: "`", back_slash: "\\", backslash: "\\", multiply: "*", esc: "escape", return: "enter",
  // Sublime / VS Code names
  keypad_enter: "enter", keypad_divide: "/", keypad_minus: "-", keypad_plus: "=", oem_2: "/", "numpad_divide": "/",
};

const MODS: Record<string, "ctrl" | "shift" | "alt"> = {
  ctrl: "ctrl", control: "ctrl", cmd: "ctrl", meta: "ctrl", super: "ctrl", win: "ctrl", primary: "ctrl",
  shift: "shift", alt: "alt", option: "alt", altgraph: "alt", alt_graph: "alt",
};

function normKeyName(k: string): string | null {
  const l = k.toLowerCase();
  if (/^[a-z0-9]$/.test(l)) return l;
  if (/^f([1-9]|1[0-9]|2[0-4])$/.test(l)) return l;
  if (/^numpad[0-9]$/.test(l)) return l.slice(-1);
  if ("/.,-=[];'`\\".includes(l) && l.length === 1) return l;
  return KEY_NAMES[l] ?? null;
}

/** One chord, e.g. ["control", "shift", "F"] -> "ctrl+shift+f". Null if a key isn't understood. */
function chord(parts: string[]): string | null {
  const mods = new Set<string>();
  let key: string | null = null;
  for (const raw of parts) {
    const p = raw.trim();
    if (!p) continue;
    const m = MODS[p.toLowerCase()];
    if (m) {
      mods.add(m);
      continue;
    }
    if (key) return null; // two keys in one chord
    key = normKeyName(p);
    if (!key) return null;
  }
  if (!key) return null;
  return [...["ctrl", "shift", "alt"].filter((m) => mods.has(m)), key].join("+");
}

/** "ctrl+shift+k ctrl+c" style (VS Code, Sublime). */
function plusKeys(s: string): string | null {
  const chords = s.trim().split(/\s+/).map((c) => chord(c === "+" ? ["="] : c.replace(/\+\+$/, "+=").split("+")));
  return chords.every(Boolean) && chords.length <= 2 ? chords.join(" ") : null;
}

function add(km: ImportedKeymap, command: string, keys: string, action: string) {
  const list = (km.bindings[command] ??= []);
  if (!list.includes(keys)) list.push(keys);
  km.imported.push({ command, keys, action });
}

// ---- JetBrains -----------------------------------------------------------------------------

const JB_ACTIONS: Record<string, string> = {
  SaveAll: "file.save",
  Find: "edit.find",
  Replace: "edit.replace",
  GotoDeclaration: "nav.definition",
  GotoDeclarationOnly: "nav.definition",
  CommentByLineComment: "code.comment",
  CommentByBlockComment: "code.blockComment",
  EditorDuplicate: "code.duplicateLine",
  EditorDuplicateLines: "code.duplicateLine",
  EditorDeleteLine: "code.deleteLine",
  MoveLineUp: "code.moveLineUp",
  MoveLineDown: "code.moveLineDown",
  MoveStatementUp: "code.moveLineUp",
  MoveStatementDown: "code.moveLineDown",
  ReformatCode: "code.format",
  RenameElement: "code.rename",
  Run: "run.run",
  RunClass: "run.run",
  ShowIntentionActions: "code.quickFix",
  GotoFile: "nav.quickOpen",
  GotoAction: "nav.palette",
  GotoLine: "nav.line",
  FindInPath: "view.search",
  OptimizeImports: "code.organizeImports",
  FindUsages: "nav.references",
  GotoClass: "nav.symbol",
  GotoSymbol: "nav.symbol",
};

/** IntelliJ's default (Windows/Linux) shortcuts for the actions above; custom keymaps only store changes. */
const JB_DEFAULTS: Record<string, string[]> = {
  SaveAll: ["control S"], Find: ["control F"], Replace: ["control R"], GotoDeclaration: ["control B"],
  CommentByLineComment: ["control SLASH", "control DIVIDE"], CommentByBlockComment: ["control shift SLASH"],
  EditorDuplicate: ["control D"], EditorDeleteLine: ["control Y"], MoveLineUp: ["alt shift UP"], MoveLineDown: ["alt shift DOWN"],
  ReformatCode: ["control alt L"], RenameElement: ["shift F6"], Run: ["shift F10"], RunClass: ["control shift F10"],
  ShowIntentionActions: ["alt ENTER"], GotoFile: ["control shift N"], GotoAction: ["control shift A"], GotoLine: ["control G"],
  FindInPath: ["control shift F"], OptimizeImports: ["control alt O"], FindUsages: ["alt F7"], GotoClass: ["control N"],
};

function jbKeystroke(s: string | undefined): string | null {
  if (!s) return null;
  return chord(s.trim().split(/\s+/));
}

export function isJetBrainsKeymap(text: string): boolean {
  return /<keymap[\s>]/.test(text);
}

export function jetbrainsKeymap(text: string, fallbackName = "JetBrains keymap"): ImportedKeymap {
  const doc = parseXml(text);
  const keymap = findAll(doc, "keymap")[0];
  if (!keymap) throw new Error("No <keymap> element: this is not a JetBrains keymap.");
  const km: ImportedKeymap = { name: keymap.attrs.name || fallbackName, source: "JetBrains", bindings: {}, imported: [], skipped: [] };
  const seen = new Set<string>();
  for (const action of keymap.children.filter((c) => c.name === "action")) {
    const id = action.attrs.id ?? "";
    seen.add(id);
    const shortcuts = action.children.filter((c) => c.name === "keyboard-shortcut");
    const cmd = JB_ACTIONS[id];
    for (const sc of shortcuts) {
      const first = jbKeystroke(sc.attrs["first-keystroke"]);
      const second = sc.attrs["second-keystroke"] ? jbKeystroke(sc.attrs["second-keystroke"]) : "";
      const label = [sc.attrs["first-keystroke"], sc.attrs["second-keystroke"]].filter(Boolean).join(", ");
      if (!cmd) km.skipped.push({ action: id, keys: label, reason: "unsupported" });
      else if (!first || second === null) km.skipped.push({ action: id, keys: label, reason: "badKey" });
      else add(km, cmd, second ? `${first} ${second}` : first, id);
    }
    if (cmd && !shortcuts.length) km.skipped.push({ action: id, keys: "", reason: "removed" });
  }
  // Actions the file doesn't mention keep the parent keymap's defaults.
  const parent = (keymap.attrs.parent ?? "$default").toLowerCase();
  if (parent === "$default" || /windows|xwin|gnome|kde|default for/.test(parent)) {
    for (const [id, keys] of Object.entries(JB_DEFAULTS)) {
      if (seen.has(id)) continue;
      for (const k of keys) {
        const c = jbKeystroke(k);
        if (c) add(km, JB_ACTIONS[id], c, id);
      }
    }
  }
  return km;
}

// ---- Sublime Text --------------------------------------------------------------------------

function sublimeCommand(command: string, args: any): string | undefined {
  switch (command) {
    case "save":
      return "file.save";
    case "show_panel":
      return args?.panel === "find" ? "edit.find" : args?.panel === "replace" ? "edit.replace" : args?.panel === "find_in_files" ? "view.search" : undefined;
    case "goto_definition":
    case "lsp_symbol_definition":
      return "nav.definition";
    case "toggle_comment":
      return args?.block ? "code.blockComment" : "code.comment";
    case "duplicate_line":
      return "code.duplicateLine";
    case "run_macro_file":
      return /delete line/i.test(String(args?.file ?? "")) ? "code.deleteLine" : undefined;
    case "swap_line_up":
      return "code.moveLineUp";
    case "swap_line_down":
      return "code.moveLineDown";
    case "lsp_format_document":
    case "reindent":
      return "code.format";
    case "lsp_symbol_rename":
      return "code.rename";
    case "build":
      return "run.run";
    case "lsp_code_actions":
      return "code.quickFix";
    case "lsp_symbol_references":
      return "nav.references";
    case "show_overlay":
      if (args?.overlay === "command_palette") return "nav.palette";
      if (args?.overlay === "goto" && args?.text === ":") return "nav.line";
      if (args?.overlay === "goto" && args?.text === "@") return undefined;
      if (args?.overlay === "goto" && args?.show_files) return "nav.quickOpen";
      return undefined;
    default:
      return undefined;
  }
}

export function sublimeKeymap(text: string, name = "Sublime Text keymap"): ImportedKeymap {
  const list = parseJsonc(text);
  if (!Array.isArray(list)) throw new Error("A .sublime-keymap file must be a list of key bindings.");
  const km: ImportedKeymap = { name, source: "Sublime Text", bindings: {}, imported: [], skipped: [] };
  for (const b of list) {
    if (!b || !Array.isArray(b.keys) || typeof b.command !== "string") continue;
    const label = b.keys.join(", ");
    const cmd = sublimeCommand(b.command, b.args);
    const action = b.args ? `${b.command} ${JSON.stringify(b.args)}` : b.command;
    const keys = b.keys.length <= 2 ? b.keys.map((k: string) => plusKeys(String(k))) : [null];
    if (!cmd) km.skipped.push({ action, keys: label, reason: "unsupported" });
    else if (keys.some((k: string | null) => !k)) km.skipped.push({ action, keys: label, reason: "badKey" });
    else add(km, cmd, keys.join(" "), action);
  }
  return km;
}

// ---- VS Code -------------------------------------------------------------------------------

const VSCODE_COMMANDS: Record<string, string> = {
  "workbench.action.files.save": "file.save",
  "actions.find": "edit.find",
  "editor.action.startFindReplaceAction": "edit.replace",
  "editor.action.revealDefinition": "nav.definition",
  "editor.action.goToDeclaration": "nav.definition",
  "editor.action.commentLine": "code.comment",
  "editor.action.blockComment": "code.blockComment",
  "editor.action.copyLinesDownAction": "code.duplicateLine",
  "editor.action.duplicateSelection": "code.duplicateLine",
  "editor.action.deleteLines": "code.deleteLine",
  "editor.action.moveLinesUpAction": "code.moveLineUp",
  "editor.action.moveLinesDownAction": "code.moveLineDown",
  "editor.action.formatDocument": "code.format",
  "editor.action.rename": "code.rename",
  "workbench.action.debug.run": "run.run",
  "workbench.action.debug.start": "run.run",
  "editor.action.quickFix": "code.quickFix",
  "workbench.action.quickOpen": "nav.quickOpen",
  "workbench.action.showCommands": "nav.palette",
  "workbench.action.gotoLine": "nav.line",
  "workbench.action.findInFiles": "view.search",
  "workbench.view.search": "view.search",
  "editor.action.organizeImports": "code.organizeImports",
  "editor.action.goToReferences": "nav.references",
  "editor.action.referenceSearch.trigger": "nav.references",
  "workbench.action.showAllSymbols": "nav.symbol",
};

export function vscodeKeymap(text: string, name = "VS Code keybindings"): ImportedKeymap {
  const list = parseJsonc(text);
  if (!Array.isArray(list)) throw new Error("keybindings.json must be a list of key bindings.");
  const km: ImportedKeymap = { name, source: "VS Code", bindings: {}, imported: [], skipped: [] };
  for (const b of list) {
    if (!b || typeof b.key !== "string" || typeof b.command !== "string") continue;
    if (b.command.startsWith("-")) {
      km.skipped.push({ action: b.command, keys: b.key, reason: "removed" });
      continue;
    }
    const cmd = VSCODE_COMMANDS[b.command];
    const keys = plusKeys(b.key);
    if (!cmd) km.skipped.push({ action: b.command, keys: b.key, reason: "unsupported" });
    else if (!keys) km.skipped.push({ action: b.command, keys: b.key, reason: "badKey" });
    else add(km, cmd, keys, b.command);
  }
  return km;
}

// ---- detect ------------------------------------------------------------------------------------

export function parseKeymapFile(fileName: string, text: string): ImportedKeymap {
  const n = fileName.toLowerCase();
  const base = fileName.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "");
  if (n.endsWith(".xml") || isJetBrainsKeymap(text)) return jetbrainsKeymap(text, base);
  if (n.endsWith(".sublime-keymap")) return sublimeKeymap(text, base);
  const list = parseJsonc(text);
  if (Array.isArray(list) && list.some((b) => b && Array.isArray(b.keys))) return sublimeKeymap(text, base);
  return vscodeKeymap(text, base);
}
