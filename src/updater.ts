// Update check: asks GitHub for the newest Puirkle IDE release a few seconds after start (and
// from Help > Check for Updates). When it is newer than this copy, a toast offers to install it:
// on Windows the installer is downloaded and started, elsewhere the release page opens.
import { invoke } from "@tauri-apps/api/core";
import { toast } from "./store";

type UpdateInfo = { current: string; latest: string; newer: boolean; page: string; installer: string | null };

const SKIP_KEY = "puirkle.skipVersion";
let busy = false;

export async function checkForUpdates(manual = false) {
  if (busy) return;
  busy = true;
  try {
    const u = await invoke<UpdateInfo>("update_check");
    if (!u.newer) {
      if (manual) toast("info", `Puirkle IDE ${u.current} is the newest version.`);
      return;
    }
    if (!manual && localStorage.getItem(SKIP_KEY) === u.latest) return;
    toast("info", `Puirkle IDE ${u.latest} is out (you have ${u.current}).`, [
      { label: u.installer ? "Update now" : "Download", run: () => void install(u) },
      { label: "Skip this version", run: () => localStorage.setItem(SKIP_KEY, u.latest) },
    ], { sticky: true });
  } catch (e) {
    if (manual) toast("error", `Could not reach GitHub to check for updates: ${e}`);
    else console.warn("[update]", e);
  } finally {
    busy = false;
  }
}

async function install(u: UpdateInfo) {
  if (u.installer) toast("info", `Downloading Puirkle IDE ${u.latest}… the installer opens when it's done.`, undefined, { progress: true });
  try {
    await invoke("update_install", { installer: u.installer, page: u.page });
  } catch (e) {
    toast("error", `Update failed: ${e}`);
  }
}

/** Check once, a little after start-up, so it never slows opening a project. Off in dev builds. */
export function startUpdateCheck() {
  if (import.meta.env.DEV) return;
  setTimeout(() => void checkForUpdates(false), 8000);
}
