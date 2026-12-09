import { useSyncExternalStore } from "react";
import type { Jdk, ProjectInfo, ServerInfo } from "./ipc";

export type SidebarView = "explorer" | "search" | "run" | "languages" | "extensions";
export type PanelView = "problems" | "output" | "terminal" | "servers";

export interface Tab {
  /** File path, or a special id such as "puirkle:settings" / "jdt://..." */
  id: string;
  title: string;
  dirty: boolean;
  readOnly?: boolean;
  preview?: boolean;
}

export interface Settings {
  theme: "dark" | "light";
  fontSize: number;
  fontFamily: string;
  tabSize: number;
  wordWrap: boolean;
  minimap: boolean;
  formatOnSave: boolean;
  fixOnSave: boolean;
  autoSave: "off" | "afterDelay" | "onFocusChange";
  autoInstallServers: boolean;
  javaHome: string;
  /** "imported": a keymap imported from another IDE (see importedKeymap). */
  keymap: "vscode" | "eclipse" | "imported";
  /** Extension folder id of the imported keymap used when keymap is "imported". */
  importedKeymap: string;
  /** Editor colour theme from an extension or import ("" = Puirkle's own, following `theme`). */
  editorTheme: string;
  /** Use extension TextMate grammars even for languages Monaco already colours. */
  extGrammarsEverywhere: boolean;
  inlayHints: boolean;
  spellCheck: boolean;
  /** Fill new files with starter code for their language. */
  fileTemplates: boolean;
  lineHeight: number;
  fontLigatures: boolean;
  stickyScroll: boolean;
  bracketColors: boolean;
  renderWhitespace: "none" | "selection" | "all";
  /** Edition (JetBrains-style per-language UI). "auto" picks from the project. */
  edition: string;
  /**
   * Small mistakes (a missing ;, a missing import, a capital-letter slip...): "ask" shows a prompt
   * next to the mistake, "auto" fixes them a moment after the student moves on, "off" leaves them
   * to the lightbulb.
   */
  smallFixes: "ask" | "auto" | "off";
  /** Kinds of small mistakes the student said "Always fix" to (see SmallKind in fixAnalysis.ts). */
  autoFixKinds: string[];
}

export const defaultSettings: Settings = {
  theme: "dark",
  fontSize: 14,
  fontFamily: "'Cascadia Code', Consolas, 'Courier New', monospace",
  tabSize: 4,
  wordWrap: false,
  minimap: true,
  formatOnSave: false,
  fixOnSave: true,
  autoSave: "afterDelay",
  autoInstallServers: true,
  javaHome: "",
  keymap: "vscode",
  importedKeymap: "",
  editorTheme: "",
  extGrammarsEverywhere: false,
  inlayHints: true,
  spellCheck: true,
  fileTemplates: true,
  lineHeight: 22,
  fontLigatures: true,
  stickyScroll: true,
  bracketColors: true,
  renderWhitespace: "selection",
  edition: "auto",
  smallFixes: "ask",
  autoFixKinds: [],
};

export interface Diag {
  severity: 1 | 2 | 3 | 4;
  message: string;
  /** Plain-language explanation of `message` (Java), shown first in the Problems panel. */
  explain?: string;
  source?: string;
  code?: string;
  line: number; // 1-based
  col: number;
  endLine: number;
  endCol: number;
}

export type ServerState = "stopped" | "installing" | "starting" | "ready" | "error";

export interface Toast {
  id: number;
  kind: "info" | "warning" | "error";
  message: string;
  actions?: { label: string; run: () => void }[];
  progress?: boolean;
}

export interface RunSession {
  id: string;
  title: string;
  /** The file that was run, when a single file was (points the "What went wrong" box at it). */
  file?: string;
  running: boolean;
  exitCode: number | null | undefined;
  chunks: { text: string; err: boolean; meta?: boolean }[];
}

export interface State {
  /** Active folder: the workspace folder holding the file being edited (tools, run and build use it). */
  root: string | null;
  /** Every folder open in the workspace, in the order they were added; root is one of them. */
  folders: string[];
  project: ProjectInfo | null;
  tabs: Tab[];
  active: string | null;
  sidebarOpen: boolean;
  sidebar: SidebarView;
  panelOpen: boolean;
  panel: PanelView;
  settings: Settings;
  jdks: Jdk[];
  servers: ServerInfo[];
  serverState: Record<string, { state: ServerState; message?: string }>;
  diagnostics: Record<string, { path: string; diags: Diag[] }>;
  cursor: { line: number; col: number; sel: number } | null;
  activeLanguage: string | null;
  toasts: Toast[];
  runs: RunSession[];
  activeRun: string | null;
  serverLog: string[];
  recent: string[];
  explorerVersion: number;
  /** Focus mode: hide everything but the editor (Ctrl+K Z). */
  zen: boolean;
  /** Open right-side tool window id (JetBrains-style tool strip), or null. */
  rightTool: string | null;
  /** Edition detected from the open project (used when settings.edition is "auto"). */
  edition: string;
}

function loadSettings(): Settings {
  try {
    return { ...defaultSettings, ...JSON.parse(localStorage.getItem("puirkle.settings") || "{}") };
  } catch {
    return defaultSettings;
  }
}
function loadRecent(): string[] {
  try {
    return JSON.parse(localStorage.getItem("puirkle.recent") || "[]");
  } catch {
    return [];
  }
}

let state: State = {
  root: null,
  folders: [],
  project: null,
  tabs: [],
  active: null,
  sidebarOpen: true,
  sidebar: "explorer",
  panelOpen: false,
  panel: "output",
  settings: loadSettings(),
  jdks: [],
  servers: [],
  serverState: {},
  diagnostics: {},
  cursor: null,
  activeLanguage: null,
  toasts: [],
  runs: [],
  activeRun: null,
  serverLog: [],
  recent: loadRecent(),
  explorerVersion: 0,
  zen: false,
  rightTool: null,
  edition: "general",
};

const listeners = new Set<() => void>();

export function getState(): State {
  return state;
}

export function setState(patch: Partial<State> | ((s: State) => Partial<State>)) {
  const p = typeof patch === "function" ? patch(state) : patch;
  state = { ...state, ...p };
  if (p.settings) {
    try { localStorage.setItem("puirkle.settings", JSON.stringify(state.settings)); } catch { /* ignore */ }
  }
  if (p.recent) {
    try { localStorage.setItem("puirkle.recent", JSON.stringify(state.recent)); } catch { /* ignore */ }
  }
  listeners.forEach((l) => l());
}

export function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useStore<T>(sel: (s: State) => T): T {
  return useSyncExternalStore(subscribe, () => sel(state));
}

export function updateSettings(p: Partial<Settings>) {
  setState((s) => ({ settings: { ...s.settings, ...p } }));
}

let toastId = 1;
export function toast(kind: Toast["kind"], message: string, actions?: Toast["actions"], opts?: { sticky?: boolean; progress?: boolean }): number {
  const id = toastId++;
  setState((s) => ({ toasts: [...s.toasts.slice(-4), { id, kind, message, actions, progress: opts?.progress }] }));
  if (!opts?.sticky && !actions?.length && !opts?.progress) {
    setTimeout(() => dismissToast(id), kind === "error" ? 9000 : 5000);
  }
  return id;
}
export function dismissToast(id: number) {
  setState((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
}
/** Change the text of a toast that is still showing. */
export function updateToast(id: number, message: string) {
  setState((s) => ({ toasts: s.toasts.map((t) => (t.id === id ? { ...t, message } : t)) }));
}

export function logServer(line: string) {
  setState((s) => ({ serverLog: [...s.serverLog.slice(-1500), line] }));
}

export function javaHome(): string | undefined {
  const s = state.settings.javaHome;
  if (s) return s;
  return state.jdks[0]?.home;
}
