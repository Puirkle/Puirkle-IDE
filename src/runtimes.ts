// Language runtimes the IDE installs by itself (see src-tauri/src/runtimes.rs): when a program a
// run or a language server needs is missing, it is found or installed per user, with progress
// shown in one toast per runtime.
import { listen } from "@tauri-apps/api/event";
import { api } from "./ipc";
import { dismissToast, setState, toast, updateToast } from "./store";
import { t } from "./i18n";

export interface RuntimeStatus {
  id: string;
  name: string;
  path: string | null;
  ours: boolean;
}

const progress = new Map<string, number>();
let wired = false;

export function wireRuntimeProgress() {
  if (wired) return;
  wired = true;
  void listen<{ id: string; line: string; done: boolean; ok: boolean }>("runtime-install", ({ payload: e }) => {
    let tid = progress.get(e.id);
    if (!e.done) {
      const msg = t("setup.installing", { what: e.line });
      if (tid == null) progress.set(e.id, toast("info", msg, undefined, { progress: true }));
      else updateToast(tid, msg);
      return;
    }
    if (tid != null) dismissToast(tid);
    progress.delete(e.id);
    toast(e.ok ? "info" : "error", e.ok ? t("setup.ready", { what: e.line.replace(/ is ready$/, "") }) : t("setup.failed", { error: e.line }));
    if (e.ok && e.id.startsWith("jdk")) void api.detectJdks().then((jdks) => setState({ jdks }));
    if (e.ok) window.dispatchEvent(new Event("puirkle:tools-changed"));
  });
}

const inflight = new Map<string, Promise<boolean>>();

/** Make sure `program` can run: found on this computer, or installed now. False if that failed. */
export function ensureTool(program: string): Promise<boolean> {
  wireRuntimeProgress();
  const key = program.toLowerCase();
  const running = inflight.get(key);
  if (running) return running;
  const p = api
    .runtimeEnsure(program)
    .then(() => true)
    .catch((e) => {
      // Install errors were already shown by the progress listener; this covers unknown programs.
      if (/doesn't know how to install/.test(String(e))) toast("warning", String(e));
      return false;
    })
    .finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
}

export function runtimeStatus(): Promise<RuntimeStatus[]> {
  return api.runtimeStatus();
}

/** Install a runtime by id (first-run picker, Languages view). */
export function installRuntime(id: string): Promise<boolean> {
  wireRuntimeProgress();
  return api
    .runtimeInstall(id)
    .then(() => true)
    .catch(() => false);
}
