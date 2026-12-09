// Shared helpers for the native-language tool windows (Rust, Go, C/C++, .NET) and TODO.
import { useEffect, useRef, useState } from "react";
import { api, on, dirname, join, type Step } from "../ipc";
import { getState, setState, toast, useStore, type RunSession } from "../store";
import { saveAll } from "../workspace";

// ---- streaming tasks into the Output panel ----

/** Last chunk object we appended per run id — used to avoid double-appending if run.ts is also listening. */
const lastSeen = new Map<string, unknown>();
let wired: Promise<void> | null = null;

function wire(): Promise<void> {
  if (wired) return wired;
  wired = (async () => {
    await on<{ id: string; data: string; err: boolean }>("proc-out", ({ id, data, err }) => {
      if (!lastSeen.has(id)) return; // not one of ours
      // Defer one tick: if run.ts's listener is wired too, it will already have appended this chunk.
      setTimeout(() => {
        const run = getState().runs.find((r) => r.id === id);
        if (!run) return;
        const last = run.chunks[run.chunks.length - 1];
        if (last !== lastSeen.get(id)) {
          lastSeen.set(id, last);
          return;
        }
        const chunk = { text: data, err, meta: data.startsWith("> ") };
        lastSeen.set(id, chunk);
        setState((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, chunks: [...r.chunks.slice(-4000), chunk] } : r)) }));
      }, 0);
    });
    await on<{ id: string; code: number | null }>("proc-exit", ({ id, code }) => {
      if (!lastSeen.has(id)) return;
      setTimeout(() => {
        const run = getState().runs.find((r) => r.id === id);
        lastSeen.delete(id);
        taskDone(id, code);
        if (!run || !run.running) return;
        const msg = `\n[${code === 0 ? "Done" : code == null ? "Stopped" : "Exited with code " + code}]\n`;
        setState((s) => ({
          runs: s.runs.map((r) => (r.id === id ? { ...r, running: false, exitCode: code, chunks: [...r.chunks, { text: msg, err: code !== 0, meta: true }] } : r)),
        }));
      }, 0);
    });
  })();
  return wired;
}

const doneCbs = new Map<string, (code: number | null) => void>();
function taskDone(id: string, code: number | null) {
  const cb = doneCbs.get(id);
  doneCbs.delete(id);
  cb?.(code);
  window.dispatchEvent(new CustomEvent("puirkle:task-done", { detail: { id, code } }));
}

/** Run build steps with output streamed to the Output panel. Resolves with the exit code when finished. */
export async function runTask(title: string, steps: Step[]): Promise<number | null> {
  await wire();
  await saveAll();
  const prev = getState().runs.find((r) => r.title === title && r.running);
  if (prev) await api.procKill(prev.id).catch(() => {});
  const id = `tool-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const header = steps.map((s) => `> ${s.program} ${s.args.join(" ")}\n`).join("");
  const first = { text: header, err: false, meta: true };
  lastSeen.set(id, first);
  const session: RunSession = { id, title, running: true, exitCode: undefined, chunks: [first] };
  setState((s) => ({
    runs: [...s.runs.filter((r) => r.running || r.title !== title).slice(-8), session],
    activeRun: id,
    panelOpen: true,
    panel: "output",
  }));
  return new Promise((resolve) => {
    doneCbs.set(id, resolve);
    api.runSteps(id, steps).catch((e) => {
      toast("error", String(e));
      lastSeen.delete(id);
      doneCbs.delete(id);
      setState((s) => ({ runs: s.runs.map((r) => (r.id === id ? { ...r, running: false, exitCode: -1 } : r)) }));
      resolve(-1);
    });
  });
}

// ---- small utilities ----

export async function findUp(startDir: string, marker: string, stopAt?: string | null): Promise<string | null> {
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

/** Find the directory containing `marker`: nearest to the active file (inside the root), else the root itself. */
export async function locate(marker: string): Promise<string | null> {
  const { root, active } = getState();
  if (!root) return null;
  if (active && !active.includes("://") && active.toLowerCase().startsWith(root.toLowerCase())) {
    const hit = await findUp(dirname(active), marker, root);
    if (hit) return hit;
  }
  return (await api.pathExists(join(root, marker))) ? root : null;
}

export async function readText(path: string): Promise<string | null> {
  try {
    return await api.readFile(path);
  } catch {
    return null;
  }
}

/** Run a command and return stdout ("" on failure). */
export async function capture(program: string, args: string[], cwd: string, timeoutSecs = 60): Promise<{ ok: boolean; out: string; err: string }> {
  try {
    const r = await api.exec(program, args, cwd, undefined, timeoutSecs);
    return { ok: r.code === 0, out: r.stdout, err: r.stderr };
  } catch (e) {
    return { ok: false, out: "", err: String(e) };
  }
}

/**
 * Re-run `load` whenever the project changes on disk, the active editor changes, or a task finishes.
 * Debounced, and stale results are dropped. No refresh buttons needed.
 */
export function useLive<T>(load: () => Promise<T>, extraDeps: unknown[] = [], debounceMs = 350): { data: T | undefined; loading: boolean; reload: () => void } {
  const root = useStore((s) => s.root);
  const version = useStore((s) => s.explorerVersion);
  const active = useStore((s) => s.active);
  const [data, setData] = useState<T>();
  const [loading, setLoading] = useState(false);
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  useEffect(() => {
    const onDone = () => setTick((t) => t + 1);
    window.addEventListener("puirkle:task-done", onDone);
    return () => window.removeEventListener("puirkle:task-done", onDone);
  }, []);
  useEffect(() => {
    const my = ++seq.current;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const v = await loadRef.current();
        if (my === seq.current) setData(v);
      } catch (e) {
        console.warn("tool load failed", e);
      } finally {
        if (my === seq.current) setLoading(false);
      }
    }, data === undefined ? 0 : debounceMs);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, version, active, tick, ...extraDeps]);
  return { data, loading, reload: () => setTick((t) => t + 1) };
}

/** A persisted (localStorage) piece of UI state. */
export function usePersist<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw == null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  return [
    v,
    (nv: T) => {
      setV(nv);
      localStorage.setItem(key, JSON.stringify(nv));
    },
  ];
}
