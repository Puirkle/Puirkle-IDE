// Shared helpers for tool windows: background tasks shown in the Output panel, live file-change hooks,
// and terminals that open with a command already typed.
import { useEffect, useRef } from "react";
import { api, on, normPath, type Step } from "../ipc";
import { getState, setState, toast, type RunSession } from "../store";
import { newTerminal, setActiveTerminal, activeTerminal } from "../terminals";

// ---------------- tasks (captured processes in the Output panel) ----------------
interface Task {
  chunks: RunSession["chunks"];
  resolve: (code: number | null) => void;
  flush?: number;
}
const tasks = new Map<string, Task>();
let wired: Promise<void> | null = null;

function flush(id: string) {
  const t = tasks.get(id);
  if (!t || t.flush) return;
  // Deferred so it lands after any other proc-out listener: our buffer is the source of truth.
  t.flush = window.setTimeout(() => {
    t.flush = undefined;
    const chunks = t.chunks.slice(-4000);
    setState((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, chunks } : r)) }));
  }, 0);
}

function wire() {
  wired ??= (async () => {
    await on<{ id: string; data: string; err: boolean }>("proc-out", ({ id, data, err }) => {
      const t = tasks.get(id);
      if (!t) return;
      t.chunks.push({ text: data, err, meta: data.startsWith("> ") });
      flush(id);
    });
    await on<{ id: string; code: number | null }>("proc-exit", ({ id, code }) => {
      const t = tasks.get(id);
      if (!t) return;
      t.chunks.push({ text: `\n[${code === 0 ? "Done" : code == null ? "Stopped" : "Exited with code " + code}]\n`, err: code !== 0, meta: true });
      tasks.delete(id);
      window.setTimeout(() => {
        setState((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, running: false, exitCode: code, chunks: t.chunks.slice(-4000) } : r)) }));
        t.resolve(code);
      }, 0);
    });
  })();
  return wired;
}

/** Run steps as a background task with live output in the Output panel. Resolves with the exit code. */
export async function runTask(title: string, steps: Step[], opts: { reveal?: boolean } = {}): Promise<number | null> {
  await wire();
  const id = `tool-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const session: RunSession = { id, title, running: true, exitCode: undefined, chunks: [] };
  const done = new Promise<number | null>((resolve) => tasks.set(id, { chunks: [], resolve }));
  const reveal = opts.reveal ?? true;
  setState((s) => ({
    runs: [...s.runs.filter((r) => r.running || r.title !== title).slice(-8), session],
    activeRun: id,
    ...(reveal ? { panelOpen: true, panel: "output" as const } : {}),
  }));
  try {
    await api.runSteps(id, steps);
  } catch (e) {
    tasks.get(id)?.resolve(null);
    tasks.delete(id);
    setState((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, running: false, exitCode: null, chunks: [{ text: String(e) + "\n", err: true }] } : r)) }));
    toast("error", String(e));
    return null;
  }
  return done;
}

/** Captured exec that never throws. */
export async function sh(program: string, args: string[], cwd: string, timeoutSecs = 60, env?: Record<string, string>) {
  try {
    return await api.exec(program, args, cwd, env, timeoutSecs);
  } catch (e) {
    return { code: null as number | null, stdout: "", stderr: String(e) };
  }
}

// ---------------- live file changes ----------------
type FsListener = (paths: string[], kind: string) => void;
const fsListeners = new Set<FsListener>();
let fsWired = false;
function wireFs() {
  if (fsWired) return;
  fsWired = true;
  void on<{ kind: string; paths: string[] }>("fs-changed", ({ kind, paths }) => fsListeners.forEach((l) => l(paths, kind))).catch(() => {});
}

/** Call `cb` (debounced) whenever a changed path matches `test`. */
export function useFsChange(test: (path: string) => boolean, cb: () => void, deps: unknown[] = [], delay = 400) {
  const cbRef = useRef(cb);
  cbRef.current = cb;
  const testRef = useRef(test);
  testRef.current = test;
  useEffect(() => {
    wireFs();
    let timer: number | undefined;
    const l: FsListener = (paths) => {
      if (!paths.some((p) => testRef.current(p))) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => cbRef.current(), delay);
    };
    fsListeners.add(l);
    return () => {
      fsListeners.delete(l);
      window.clearTimeout(timer);
    };
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
}

export const under = (root: string, p: string) => normPath(p).startsWith(normPath(root) + "\\");

// ---------------- terminals ----------------
/**
 * Open a fresh terminal tab named `title` and type `command` into it.
 * `keepActive: false` leaves the previously active terminal in front (used for embedded consoles).
 */
export async function terminalWith(title: string, command: string, cwd: string, opts: { keepActive?: boolean; reveal?: boolean } = {}) {
  const prev = activeTerminal()?.id;
  const ui = { panelOpen: getState().panelOpen, panel: getState().panel };
  const t = await newTerminal(cwd);
  t.title = title;
  if (opts.keepActive === false) {
    setActiveTerminal(prev ?? "");
    setState(ui);
  } else if (opts.reveal === false) {
    setState(ui);
  }
  setTimeout(() => api.ptyWrite(t.id, command + "\r").catch(() => {}), 450);
  return t;
}

/** Quote a path for PowerShell. */
export const psq = (s: string) => `'${s.replace(/'/g, "''")}'`;
