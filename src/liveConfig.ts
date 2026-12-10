// Realtime config: push setting changes to running language servers immediately and
// re-detect tools/JDKs when the window regains focus. No reload or restart needed.
import { getState, setState, subscribe, type Settings } from "./store";
import { lsp } from "./lsp/manager";
import { serverSettings, setLspPythonPath } from "./lsp/serverConfig";
import { api } from "./ipc";

const LSP_KEYS: (keyof Settings)[] = ["javaHome", "inlayHints", "tabSize"];

let started = false;

export function startLiveConfig() {
  if (started) return;
  started = true;

  let prev = getState().settings;
  let prevJdks = getState().jdks;
  let timer = 0;
  subscribe(() => {
    const s = getState();
    const settingsChanged = s.settings !== prev && LSP_KEYS.some((k) => s.settings[k] !== prev[k]);
    const jdksChanged = s.jdks !== prevJdks;
    const javaHomeChanged = s.settings.javaHome !== prev.javaHome;
    prev = s.settings;
    prevJdks = s.jdks;
    if (!settingsChanged && !jdksChanged) return;
    clearTimeout(timer);
    timer = window.setTimeout(() => {
      for (const c of lsp.runningServers()) {
        c.notify("workspace/didChangeConfiguration", { settings: serverSettings(c.serverId) });
      }
      // jdtls picks up a new default runtime from the config; it rebuilds the project by itself.
      void javaHomeChanged;
    }, 250);
  });

  // Tools installed outside the IDE (winget, installers) show up as soon as you come back.
  let lastScan = 0;
  const rescan = async () => {
    if (Date.now() - lastScan < 3000) return;
    lastScan = Date.now();
    const [jdks] = await Promise.all([api.detectJdks().catch(() => getState().jdks), lsp.refreshServers().catch(() => null)]);
    if (JSON.stringify(jdks) !== JSON.stringify(getState().jdks)) setState({ jdks });
    window.dispatchEvent(new Event("puirkle:tools-changed"));
  };
  window.addEventListener("focus", () => void rescan());
}

/** Point Pyright at this Python (e.g. a project's .venv) so it sees the installed packages.
 *  `waitFor`: a file that appears once packages are installed; Pyright is refreshed again then. */
export function usePythonForLsp(python: string | undefined, waitFor?: string) {
  const push = () => {
    for (const c of lsp.runningServers()) if (c.serverId === "pyright") c.notify("workspace/didChangeConfiguration", { settings: serverSettings("pyright") });
  };
  if (setLspPythonPath(python && python !== "python" ? python : undefined)) push();
  if (!waitFor) return;
  const until = Date.now() + 10 * 60_000;
  const poll = async () => {
    if (await api.pathExists(waitFor).catch(() => false)) return push();
    if (Date.now() < until) setTimeout(poll, 3000);
  };
  setTimeout(poll, 3000);
}
