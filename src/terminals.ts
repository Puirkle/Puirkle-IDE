import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, on } from "./ipc";
import { getState, setState, javaHome } from "./store";
import { useSyncExternalStore } from "react";

export interface Term {
  id: string;
  title: string;
  term: Terminal;
  fit: FitAddon;
  el: HTMLDivElement;
  alive: boolean;
}

const terms: Term[] = [];
let activeId: string | null = null;
let seq = 1;
const listeners = new Set<() => void>();
let snapshot: { terms: Term[]; active: string | null } = { terms: [], active: null };
function emit() {
  snapshot = { terms: [...terms], active: activeId };
  listeners.forEach((l) => l());
}
export function useTerminals() {
  return useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l); }, () => snapshot);
}

let wired = false;
async function wire() {
  if (wired) return;
  wired = true;
  await on<{ id: string; data: string }>("pty-out", ({ id, data }) => terms.find((t) => t.id === id)?.term.write(data));
  await on<{ id: string }>("pty-exit", ({ id }) => {
    const t = terms.find((x) => x.id === id);
    if (t) {
      t.alive = false;
      t.term.write("\r\n\x1b[90m[process exited — press any key to close]\x1b[0m");
      t.term.onKey(() => closeTerminal(id));
    }
  });
}

function themeColors() {
  const dark = getState().settings.theme === "dark";
  return dark
    ? { background: "#181818", foreground: "#CCCCCC", cursor: "#CCCCCC", selectionBackground: "#264F78" }
    : { background: "#F8F8F8", foreground: "#3B3B3B", cursor: "#3B3B3B", selectionBackground: "#ADD6FF" };
}

export async function newTerminal(cwd?: string): Promise<Term> {
  await wire();
  const id = `term-${seq++}`;
  const s = getState().settings;
  const term = new Terminal({
    fontFamily: s.fontFamily,
    fontSize: Math.max(11, s.fontSize - 1),
    cursorBlink: true,
    allowProposedApi: true,
    scrollback: 5000,
    theme: themeColors(),
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const el = document.createElement("div");
  el.className = "xterm-host";
  const t: Term = { id, title: "powershell", term, fit, el, alive: true };
  terms.push(t);
  activeId = id;
  term.open(el);
  term.onData((d) => api.ptyWrite(id, d).catch(() => {}));
  term.onResize(({ cols, rows }) => api.ptyResize(id, cols, rows).catch(() => {}));
  // Ctrl+C copies when there's a selection, Ctrl+V pastes (like VS Code's terminal).
  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== "keydown") return true;
    if (e.ctrlKey && e.key === "c" && term.hasSelection()) {
      navigator.clipboard.writeText(term.getSelection());
      term.clearSelection();
      return false;
    }
    if (e.ctrlKey && e.key === "v") {
      navigator.clipboard.readText().then((txt) => api.ptyWrite(id, txt));
      return false;
    }
    // Let app-level shortcuts through
    if (e.ctrlKey && (e.key === "`" || e.key === "j" || e.key === "p" || e.key === "b")) return false;
    return true;
  });
  const dir = cwd ?? getState().root ?? undefined;
  await api.ptyOpen(id, dir ?? "C:\\", 100, 24, javaHome());
  emit();
  setState({ panelOpen: true, panel: "terminal" });
  return t;
}

export function activeTerminal(): Term | undefined {
  return terms.find((t) => t.id === activeId);
}

export function setActiveTerminal(id: string) {
  activeId = id;
  emit();
}

export function closeTerminal(id: string) {
  const i = terms.findIndex((t) => t.id === id);
  if (i < 0) return;
  const [t] = terms.splice(i, 1);
  api.ptyClose(id).catch(() => {});
  t.term.dispose();
  if (activeId === id) activeId = terms[Math.max(0, i - 1)]?.id ?? null;
  emit();
}

/** Run a command line in a terminal (opening one if needed). */
export async function runInTerminal(command: string, cwd?: string) {
  let t = activeTerminal();
  if (!t || !t.alive) t = await newTerminal(cwd);
  setState({ panelOpen: true, panel: "terminal" });
  setTimeout(() => api.ptyWrite(t!.id, command + "\r"), 400);
}

export function refitTerminals() {
  for (const t of terms) {
    if (t.el.isConnected && t.el.offsetWidth > 0) {
      try { t.fit.fit(); } catch { /* not visible */ }
    }
    t.term.options.theme = themeColors();
  }
}
