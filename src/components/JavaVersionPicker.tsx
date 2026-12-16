// "Which Java version?" — asked before Puirkle downloads a JDK (first Java run with no JDK on this
// computer, the first-run language picker, the Languages view and the JDK chip in the header).
// The chosen version is downloaded (Eclipse Temurin, per user, no admin) and becomes the project JDK.
import { useEffect, useState } from "react";
import { api } from "../ipc";
import { getState, setState, toast, updateSettings, useStore } from "../store";
import { wireRuntimeProgress } from "../runtimes";

/** What each version is good for, in plain words. */
const NOTES: Record<number, string> = {
  25: "Newest long-term version. Best for new projects and Minecraft 26+.",
  21: "Long-term version. Minecraft 1.20.5 to 1.21, Spring Boot 3, Android tools.",
  17: "Long-term version. Minecraft 1.18 to 1.20.4, many school courses.",
  11: "Long-term version. Older projects and courses.",
  8: "Very old projects, older school courses, Minecraft 1.16 and older.",
};
const FALLBACK = { available: [25, 21, 17, 11, 8], lts: [25, 21, 17, 11, 8], newest_lts: 25 };

interface PickOptions {
  title?: string;
  reason?: string;
  /** Version to start on (default: the Java in use, else the newest long-term one). */
  initial?: number;
  /** Lowest version that may be picked (e.g. 17 for a Discord bot). */
  min?: number;
  /** Label of the confirm button when the version still has to be downloaded. */
  confirm?: (v: number, installed: boolean) => string;
}
type Ask = PickOptions & { resolve: (major: number | null) => void };
let pending: Ask | null = null;
const OPEN = "puirkle:java-version";

/** Ask which Java version; resolves with the major version, or null when cancelled. Downloads nothing. */
export function pickJavaVersion(opts: PickOptions = {}): Promise<number | null> {
  pending?.resolve(null);
  return new Promise((resolve) => {
    pending = { ...opts, resolve };
    window.dispatchEvent(new Event(OPEN));
  });
}

/** Select Java `major` if it is on this computer, otherwise download it first. The JDK home, or null. */
export async function useJava(major: number): Promise<string | null> {
  const have = getState().jdks.find((j) => j.major === major && j.home === getState().settings.javaHome) ?? getState().jdks.find((j) => j.major === major);
  if (have) {
    updateSettings({ javaHome: have.home });
    return have.home;
  }
  return installJava(major);
}

/**
 * Ask which Java version to use, download it if needed and make it the selected JDK.
 * Resolves with the JDK home, or null if the user cancelled or the download failed.
 */
export async function chooseJava(reason?: string): Promise<string | null> {
  const major = await pickJavaVersion({ reason });
  return major == null ? null : useJava(major);
}

// ------------------------------------------------------------------ per-project Java version

const PROJECT_KEY = "puirkle.projectJava";
const norm = (p: string) => p.replace(/[\\/]+$/, "").toLowerCase();

/** Remember the Java version a project uses; it is selected again whenever the project opens. */
export function rememberProjectJava(root: string, major: number) {
  const all = JSON.parse(localStorage.getItem(PROJECT_KEY) ?? "{}") as Record<string, number>;
  all[norm(root)] = major;
  localStorage.setItem(PROJECT_KEY, JSON.stringify(all));
}

/** On opening a project: select the Java version it was created with, if that JDK is here. */
export function applyProjectJava(root: string) {
  const major = (JSON.parse(localStorage.getItem(PROJECT_KEY) ?? "{}") as Record<string, number>)[norm(root)];
  if (!major) return;
  const s = getState();
  if (s.jdks.find((j) => j.home === s.settings.javaHome)?.major === major) return;
  const jdk = s.jdks.find((j) => j.major === major);
  if (jdk) updateSettings({ javaHome: jdk.home });
}

/** Download Java `major` and select it. The JDK home, or null on failure (the error is shown). */
export async function installJava(major: number): Promise<string | null> {
  wireRuntimeProgress();
  try {
    const home = await api.javaInstall(major);
    const jdks = await api.detectJdks().catch(() => getState().jdks);
    setState({ jdks });
    updateSettings({ javaHome: jdks.find((j) => j.home.toLowerCase() === home.toLowerCase())?.home ?? home });
    window.dispatchEvent(new Event("puirkle:tools-changed"));
    return home;
  } catch (e) {
    toast("error", `Java ${major} couldn't be downloaded: ${String(e)}`);
    return null;
  }
}

export function JavaVersionPicker() {
  const [ask, setAsk] = useState<Ask | null>(null);
  const [versions, setVersions] = useState(FALLBACK);
  const [pick, setPick] = useState(25);
  const [busy, setBusy] = useState(false);
  const jdks = useStore((s) => s.jdks);

  useEffect(() => {
    const open = () => {
      setAsk(pending);
      setBusy(false);
      // Start on the asked version, else the Java in use, else the newest long-term version.
      const s = getState();
      const inUse = (s.jdks.find((j) => j.home === s.settings.javaHome) ?? (s.settings.javaHome ? undefined : s.jdks[0]))?.major;
      const min = pending?.min ?? 0;
      const current = pending?.initial ?? (inUse && inUse >= min ? inUse : undefined);
      setPick(current ?? 25);
      // The live list (one retry: a slow network shouldn't hide new versions).
      api.javaVersions().catch(() => api.javaVersions()).then((v) => {
        if (!v.available.length) return;
        setVersions(v);
        if (!current || !v.available.includes(current)) setPick(v.newest_lts);
      }, () => undefined);
    };
    window.addEventListener(OPEN, open);
    return () => window.removeEventListener(OPEN, open);
  }, []);

  if (!ask) return null;

  // Long-term versions (newest first), plus the newest non-LTS one if it is newer than every LTS.
  const newest = versions.available[0];
  const shown = [...versions.lts.filter((v) => v >= Math.max(8, ask.min ?? 0))];
  if (newest && newest > (shown[0] ?? 0)) shown.unshift(newest);
  const installed = (v: number) => jdks.find((j) => j.major === v);

  const finish = (major: number | null) => {
    const a = ask;
    pending = null;
    setAsk(null);
    a.resolve(major);
  };
  const go = () => finish(pick);

  return (
    <div className="overlay-backdrop modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && !busy && finish(null)}>
      <div className="modal java-pick" role="dialog" aria-labelledby="java-pick-title"
        onKeyDown={(e) => e.key === "Escape" && !busy && finish(null)}>
        <h2 id="java-pick-title">{ask.title ?? "Which Java version?"}</h2>
        <p className="java-pick-lead">
          {ask.reason ?? "Puirkle downloads it for you (Eclipse Temurin, free). It installs just for you, with no admin rights."}
          {" "}Not sure? Pick the recommended one.
        </p>
        <div className="java-pick-list" role="radiogroup" aria-label="Java version">
          {shown.map((v) => {
            const have = installed(v);
            const lts = versions.lts.includes(v);
            return (
              <label key={v} className={`java-pick-row${pick === v ? " on" : ""}`}>
                <input type="radio" name="java-version" checked={pick === v} onChange={() => setPick(v)} />
                <span className="java-pick-name">
                  Java {v}
                  {v === versions.newest_lts && <span className="chip">Recommended</span>}
                  {!lts && <span className="chip quiet">Short-term</span>}
                </span>
                <span className="java-pick-note">{NOTES[v] ?? (lts ? "Long-term version." : "Newest features; supported for six months only.")}</span>
                <span className="java-pick-state">{have ? <><i className="codicon codicon-check" /> On this PC</> : "Download"}</span>
              </label>
            );
          })}
        </div>
        <div className="modal-buttons">
          <button className="btn" onClick={() => finish(null)} disabled={busy}>Cancel</button>
          <button className="btn primary" autoFocus onClick={() => void go()} disabled={busy}>
            {ask.confirm ? ask.confirm(pick, !!installed(pick)) : installed(pick) ? `Use Java ${pick}` : `Download Java ${pick}`}
          </button>
        </div>
      </div>
    </div>
  );
}
