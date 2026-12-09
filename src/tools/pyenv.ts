// Python interpreter discovery and selection, shared by every Python tool window.
// Contract (read by run.ts): localStorage "puirkle.pythonInterpreter" = JSON {root, path};
// window event "puirkle:python-changed" (detail {root, path}) fires when it changes.
import { useSyncExternalStore } from "react";
import { api, join, normPath, samePath } from "../ipc";
import { getState, subscribe as subscribeStore } from "../store";
import { sh } from "./toolkit";

export interface Interp {
  path: string;
  version: string;
  /** "venv" | "py launcher" | "PATH" */
  source: string;
  label: string;
}

export const PY_KEY = "puirkle.pythonInterpreter";
export const PY_EVENT = "puirkle:python-changed";

interface PyState {
  root: string | null;
  interps: Interp[];
  scanning: boolean;
  selected: string | null;
}
let st: PyState = { root: null, interps: [], scanning: false, selected: null };
const ls = new Set<() => void>();
function set(p: Partial<PyState>) {
  st = { ...st, ...p };
  ls.forEach((l) => l());
}
export function usePy(): PyState {
  return useSyncExternalStore((l) => { ls.add(l); return () => ls.delete(l); }, () => st);
}
export function pyState() {
  return st;
}

function stored(root: string | null): string | null {
  try {
    const v = JSON.parse(localStorage.getItem(PY_KEY) || "null") as { root: string; path: string } | null;
    if (v && root && v.root && samePath(v.root, root)) return v.path;
  } catch { /* ignore */ }
  return null;
}

export function selectInterpreter(path: string) {
  const root = getState().root;
  localStorage.setItem(PY_KEY, JSON.stringify({ root, path }));
  set({ selected: path });
  window.dispatchEvent(new CustomEvent(PY_EVENT, { detail: { root, path } }));
}

/** The interpreter to use for this project (explicit choice, else project venv, else first found). */
export function python(): string {
  return st.selected ?? st.interps[0]?.path ?? "python";
}

const VENV_DIRS = [".venv", "venv", "env", ".env"];

async function probe(exe: string, cwd: string): Promise<{ path: string; version: string } | null> {
  const r = await sh(exe, ["-c", "import sys;print(sys.executable);print(sys.version.split()[0])"], cwd, 15, { PYTHONIOENCODING: "utf-8" });
  if (r.code !== 0) return null;
  const [path, version] = r.stdout.trim().split(/\r?\n/);
  // The Windows Store alias prints nothing useful.
  if (!path || !version || /WindowsApps/i.test(path)) return null;
  return { path: path.trim(), version: version.trim() };
}

let scanSeq = 0;
export async function scanInterpreters() {
  const root = getState().root;
  const seq = ++scanSeq;
  set({ root, scanning: true, selected: stored(root) });
  const cwd = root ?? "C:\\";
  const found: Interp[] = [];
  const add = (i: Interp) => {
    if (!found.some((f) => samePath(f.path, i.path))) found.push(i);
  };
  // 1. Project virtual environments
  if (root) {
    for (const d of VENV_DIRS) {
      for (const rel of [["Scripts", "python.exe"], ["bin", "python"]]) {
        const exe = join(root, d, ...rel);
        if (await api.pathExists(exe).catch(() => false)) {
          const p = await probe(exe, cwd);
          add({ path: exe, version: p?.version ?? "?", source: "venv", label: d });
        }
      }
    }
  }
  // 2. py launcher
  const py = await sh("py", ["-0p"], cwd, 15);
  if (py.code === 0) {
    for (const line of py.stdout.split(/\r?\n/)) {
      const m = /^\s*-(?:V:)?(\S+)\s+(?:\*\s+)?(.+?\.exe)\s*$/i.exec(line);
      if (m) {
        const p = await probe(m[2], cwd);
        add({ path: m[2], version: p?.version ?? m[1].replace(/-64$/, ""), source: "py launcher", label: `Python ${m[1]}` });
      }
    }
  }
  // 3. PATH
  for (const name of ["python", "python3"]) {
    const p = await probe(name, cwd);
    if (p) add({ path: p.path, version: p.version, source: "PATH", label: name });
  }
  if (seq !== scanSeq) return;
  let selected = stored(root);
  if (selected && !found.some((f) => samePath(f.path, selected!))) {
    // Remembered interpreter vanished (venv deleted): keep it only if it still exists.
    if (!(await api.pathExists(selected).catch(() => false))) selected = null;
  }
  set({ interps: found, scanning: false, selected });
}

// Rescan when the project changes.
let lastRoot: string | null | undefined;
subscribeStore(() => {
  const r = getState().root;
  if (r !== lastRoot) {
    lastRoot = r;
    if (ls.size) void scanInterpreters();
    else st = { ...st, root: r, interps: [], selected: stored(r) };
  }
});

/** Start a scan if nothing is known for the current project yet. */
export function ensureScanned() {
  const root = getState().root;
  if (st.scanning) return;
  if (st.interps.length === 0 || (root ?? "") !== (st.root ?? "")) void scanInterpreters();
}

export const isVenvChange = (root: string, p: string) => {
  const n = normPath(p);
  const r = normPath(root);
  return VENV_DIRS.some((d) => n === `${r}\\${d}` || n.startsWith(`${r}\\${d}\\scripts\\python`) || n.startsWith(`${r}\\${d}\\pyvenv.cfg`));
};
