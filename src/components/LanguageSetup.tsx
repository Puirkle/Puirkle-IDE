// First-run "What do you want to code in?" picker. Languages whose tools are already on this
// computer (on PATH, or inside another IDE) show as Ready; the rest are installed per user.
import { useEffect, useState } from "react";
import { fileIcon } from "./fileIcons";
import { installRuntime, runtimeStatus, type RuntimeStatus } from "../runtimes";
import { t } from "../i18n";
import { installJava } from "./JavaVersionPicker";

const JAVA_VERSIONS: { v: number; label: string }[] = [
  { v: 25, label: "Java 25 (recommended, newest long-term)" },
  { v: 21, label: "Java 21 (Minecraft 1.20.5 to 1.21)" },
  { v: 17, label: "Java 17 (Minecraft 1.18 to 1.20.4, many courses)" },
  { v: 11, label: "Java 11 (older projects)" },
  { v: 8, label: "Java 8 (very old projects and courses)" },
];

interface Lang {
  name: string;
  /** A file name whose icon stands for the language. */
  sample: string;
  /** runtimes.rs ids this language needs, in install order. */
  needs: string[];
}

const LANGS: Lang[] = [
  { name: "Java", sample: "a.java", needs: ["jdk"] },
  { name: "Python", sample: "a.py", needs: ["python"] },
  { name: "JavaScript / TypeScript", sample: "a.ts", needs: ["node"] },
  { name: "C / C++", sample: "a.cpp", needs: ["cpp"] },
  { name: "C#", sample: "a.cs", needs: ["dotnet"] },
  { name: "Rust", sample: "a.rs", needs: ["rust"] },
  { name: "Go", sample: "a.go", needs: ["go"] },
  { name: "Kotlin", sample: "a.kt", needs: ["jdk", "kotlin"] },
  { name: "PHP", sample: "a.php", needs: ["php"] },
  { name: "Ruby", sample: "a.rb", needs: ["ruby"] },
  { name: "Lua", sample: "a.lua", needs: ["lua"] },
  { name: "SQL (SQLite)", sample: "a.sql", needs: ["sqlite"] },
  { name: "R", sample: "a.r", needs: ["r"] },
  { name: "MongoDB", sample: "a.mongodb", needs: ["mongosh"] },
  { name: "Bash / Git", sample: "a.sh", needs: ["git"] },
];

const DONE_KEY = "puirkle.setupDone";
const OPEN_EVENT = "puirkle:language-setup";

export function openLanguageSetup() {
  window.dispatchEvent(new Event(OPEN_EVENT));
}

type Phase = "pick" | "installing" | "done";
type RowState = "ready" | "install" | "installing" | "done" | "failed";

export function LanguageSetup() {
  const [open, setOpen] = useState(() => !localStorage.getItem(DONE_KEY) && !new URLSearchParams(location.search).has("quiet"));
  const [status, setStatus] = useState<RuntimeStatus[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [phase, setPhase] = useState<Phase>("pick");
  const [rows, setRows] = useState<Record<string, RowState>>({});
  const [javaVersion, setJavaVersion] = useState(25);

  useEffect(() => {
    const h = () => {
      setPhase("pick");
      setRows({});
      setStatus(null);
      setOpen(true);
    };
    window.addEventListener(OPEN_EVENT, h);
    return () => window.removeEventListener(OPEN_EVENT, h);
  }, []);

  // Find what's already installed; those languages start ticked.
  useEffect(() => {
    if (!open || status) return;
    void runtimeStatus().then((st) => {
      setStatus(st);
      const has = new Set(st.filter((r) => r.path).map((r) => r.id));
      setPicked(new Set(LANGS.filter((l) => l.needs.every((n) => has.has(n))).map((l) => l.name)));
    });
  }, [open, status]);

  if (!open) return null;

  const has = (id: string) => !!status?.find((r) => r.id === id)?.path;
  const ready = (l: Lang) => l.needs.every(has);
  const toInstall = LANGS.filter((l) => picked.has(l.name) && !ready(l));

  const close = () => {
    localStorage.setItem(DONE_KEY, "1");
    setOpen(false);
  };

  const toggle = (l: Lang) => {
    if (phase !== "pick") return;
    setPicked((p) => {
      const n = new Set(p);
      if (n.has(l.name)) n.delete(l.name);
      else n.add(l.name);
      return n;
    });
  };

  const install = async () => {
    setPhase("installing");
    const ok = new Set(status?.filter((r) => r.path).map((r) => r.id));
    const failed = new Set<string>();
    for (const l of toInstall) {
      setRows((r) => ({ ...r, [l.name]: "installing" }));
      let good = true;
      for (const id of l.needs) {
        if (ok.has(id)) continue;
        const installed = !failed.has(id) && (id === "jdk" ? (await installJava(javaVersion)) !== null : await installRuntime(id));
        if (!installed) {
          failed.add(id);
          good = false;
          break;
        }
        ok.add(id);
      }
      setRows((r) => ({ ...r, [l.name]: good ? "done" : "failed" }));
    }
    setPhase("done");
  };

  const rowState = (l: Lang): RowState | null => rows[l.name] ?? (picked.has(l.name) ? (ready(l) ? "ready" : "install") : null);

  const label: Record<RowState, string> = {
    ready: t("setup.status.ready"),
    install: t("setup.status.install"),
    installing: t("setup.status.installing"),
    done: t("setup.status.done"),
    failed: t("setup.status.failed"),
  };

  return (
    <div className="overlay-backdrop modal-backdrop">
      <div className="modal lang-setup" role="dialog" aria-labelledby="lang-setup-title">
        <img className="lang-setup-logo" src="/logo.png" alt="" />
        <h2 id="lang-setup-title" className="lang-setup-title">{t("setup.title")}</h2>
        <p className="lang-setup-lead">{t("setup.lead")}</p>
        {!status ? (
          <div className="lang-setup-loading"><i className="codicon codicon-loading codicon-modifier-spin" /></div>
        ) : (
          <div className="lang-setup-grid">
            {LANGS.map((l) => {
              const fi = fileIcon(l.sample);
              const st = rowState(l);
              const on = picked.has(l.name);
              return (
                <button
                  key={l.name}
                  type="button"
                  className={`lang-card${on ? " on" : ""}${st ? " st-" + st : ""}`}
                  aria-pressed={on}
                  disabled={phase !== "pick"}
                  onClick={() => toggle(l)}
                >
                  <i className={`codicon codicon-${fi.icon} lang-card-icon`} style={{ color: fi.color }} />
                  <span className="lang-card-name">{l.name}</span>
                  <span className="lang-card-state">
                    {st === "installing" && <i className="codicon codicon-loading codicon-modifier-spin" />}
                    {(st === "ready" || st === "done") && <i className="codicon codicon-check" />}
                    {st === "failed" && <i className="codicon codicon-error" />}
                    {st ? label[st] : ready(l) ? label.ready : ""}
                  </span>
                </button>
              );
            })}
          </div>
        )}
        {toInstall.some((l) => l.needs.includes("jdk")) && !has("jdk") && (
          <label className="lang-setup-java">
            <span>Which Java version?</span>
            <select value={javaVersion} disabled={phase !== "pick"} onChange={(e) => setJavaVersion(Number(e.target.value))}>
              {JAVA_VERSIONS.map((j) => <option key={j.v} value={j.v}>{j.label}</option>)}
            </select>
          </label>
        )}
        <p className="lang-setup-note">{t("setup.note")}</p>
        <div className="modal-buttons lang-setup-buttons">
          {phase === "pick" && (
            <>
              <button className="btn" onClick={close}>{t("setup.skip")}</button>
              {toInstall.length > 0 ? (
                <button className="btn primary" onClick={install}>{t("setup.go", { count: String(toInstall.length) })}</button>
              ) : (
                <button className="btn primary" onClick={close} disabled={!status}>{t("setup.continue")}</button>
              )}
            </>
          )}
          {phase === "installing" && <button className="btn" onClick={close}>{t("setup.skip")}</button>}
          {phase === "done" && <button className="btn primary" onClick={close}>{t("setup.done")}</button>}
        </div>
      </div>
    </div>
  );
}
