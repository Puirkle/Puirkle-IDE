import { useState } from "react";
import { useStore, updateSettings, toast, type Settings } from "../store";
import { t, LANGUAGES, LOCALE_KEY, type MessageKey } from "../i18n";
import { ExtensionSettings } from "../extensions/ExtensionSettings";
import { AiSettings } from "../ai/AiSettings";

type Row = {
  key: keyof Settings;
  title: string;
  desc: string;
  type: "bool" | "number" | "text" | "select";
  options?: { value: string; label: string }[];
  min?: number;
  max?: number;
};

const row = (key: keyof Settings & string, type: Row["type"], extra?: Partial<Row>): Row => {
  const k = `settings.${key}` as MessageKey;
  return { key, title: t(k), desc: t(`${k}.desc` as MessageKey), type, ...extra };
};

const SECTIONS: { title: string; rows: Row[] }[] = [
  {
    title: t("settings.section.appearance"),
    rows: [
      row("theme", "select", { options: [{ value: "dark", label: t("settings.theme.dark") }, { value: "light", label: t("settings.theme.light") }] }),
      row("fontSize", "number", { min: 9, max: 32 }),
      row("fontFamily", "text"),
      row("lineHeight", "number", { min: 14, max: 40 }),
      row("fontLigatures", "bool"),
      row("minimap", "bool"),
      row("wordWrap", "bool"),
      row("stickyScroll", "bool"),
      row("bracketColors", "bool"),
      row("renderWhitespace", "select", { options: [{ value: "none", label: t("settings.renderWhitespace.none") }, { value: "selection", label: t("settings.renderWhitespace.selection") }, { value: "all", label: t("settings.renderWhitespace.all") }] }),
      row("inlayHints", "bool"),
    ],
  },
  {
    title: t("settings.section.editing"),
    rows: [
      row("tabSize", "number", { min: 1, max: 8 }),
      row("autoSave", "select", { options: [{ value: "off", label: t("settings.autoSave.off") }, { value: "afterDelay", label: t("settings.autoSave.afterDelay") }, { value: "onFocusChange", label: t("settings.autoSave.onFocusChange") }] }),
      row("formatOnSave", "bool"),
      {
        key: "smallFixes",
        title: t("fix.settings.mode"),
        desc: t("fix.settings.mode.desc"),
        type: "select",
        options: [
          { value: "ask", label: t("fix.settings.mode.ask") },
          { value: "auto", label: t("fix.settings.mode.auto") },
          { value: "off", label: t("fix.settings.mode.off") },
        ],
      },
      row("fixOnSave", "bool", { desc: t("fix.settings.fixOnSave.desc") }),
      row("spellCheck", "bool"),
      row("fileTemplates", "bool"),
    ],
  },
  {
    title: t("settings.section.keyboard"),
    rows: [
      row("keymap", "select", { options: [{ value: "vscode", label: "VS Code" }, { value: "eclipse", label: "Eclipse" }, { value: "imported", label: t("ext.keymap.option") }] }),
    ],
  },
  {
    title: t("settings.section.languages"),
    rows: [
      row("autoInstallServers", "bool"),
      row("javaHome", "select"),
    ],
  },
];

/** UI language: stored in localStorage and applied on the next start. */
function LanguageSection({ query }: { query: string }) {
  const [value, setValue] = useState(() => {
    try {
      return localStorage.getItem(LOCALE_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const sec = t("settings.section.general");
  const title = t("settings.language");
  const desc = t("settings.language.desc");
  const names = LANGUAGES.map((l) => l.name).join(" ");
  if (query && !(sec + " " + title + " " + desc + " language " + names).toLowerCase().includes(query)) return null;
  const change = (v: string) => {
    setValue(v);
    try {
      if (v) localStorage.setItem(LOCALE_KEY, v);
      else localStorage.removeItem(LOCALE_KEY);
    } catch {
      /* storage unavailable */
    }
    toast("info", t("toast.reloadToApply"), [{ label: t("toast.reloadNow"), run: () => location.reload() }]);
  };
  return (
    <section className="settings-section">
      <h2>{sec}</h2>
      <div className="setting-row">
        <span className="setting-title">{sec}: <b>{title}</b></span>
        <span className="setting-desc">{desc}</span>
        <select className="setting-input" value={value} onChange={(e) => change(e.target.value)}>
          <option value="">{t("settings.language.system")}</option>
          {LANGUAGES.map((l) => <option key={l.code} value={l.code} lang={l.code}>{l.name}</option>)}
        </select>
      </div>
    </section>
  );
}

export function SettingsPage() {
  const settings = useStore((s) => s.settings);
  const jdks = useStore((s) => s.jdks);
  const [q, setQ] = useState("");
  const query = q.trim().toLowerCase();

  const control = (r: Row) => {
    const v = settings[r.key] as unknown;
    switch (r.type) {
      case "bool":
        return <input type="checkbox" checked={!!v} onChange={(e) => updateSettings({ [r.key]: e.target.checked } as Partial<Settings>)} />;
      case "number":
        return (
          <input
            type="number"
            className="setting-input narrow"
            min={r.min}
            max={r.max}
            value={v as number}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (!Number.isNaN(n)) updateSettings({ [r.key]: Math.max(r.min ?? n, Math.min(r.max ?? n, n)) } as Partial<Settings>);
            }}
          />
        );
      case "text":
        return <input className="setting-input" value={v as string} spellCheck={false} onChange={(e) => updateSettings({ [r.key]: e.target.value } as Partial<Settings>)} />;
      case "select": {
        const options = r.key === "javaHome"
          ? [{ value: "", label: jdks[0] ? t("settings.javaHome.autoVersion", { version: jdks[0].version }) : t("settings.javaHome.auto") }, ...jdks.map((j) => ({ value: j.home, label: `JDK ${j.version} — ${j.home}` }))]
          : r.options ?? [];
        return (
          <select className="setting-input" value={v as string} onChange={(e) => updateSettings({ [r.key]: e.target.value } as Partial<Settings>)}>
            {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
        );
      }
    }
  };

  return (
    <div className="page settings">
      <div className="settings-inner">
        <h1>{t("settings.title")}</h1>
        <div className="settings-search">
          <i className="codicon codicon-search" />
          <input placeholder={t("settings.search")} value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false} autoFocus />
        </div>
        <LanguageSection query={query} />
        {SECTIONS.map((sec) => {
          const rows = sec.rows.filter((r) => !query || (r.title + " " + r.desc + " " + sec.title).toLowerCase().includes(query));
          if (!rows.length) return null;
          return (
            <section key={sec.title} className="settings-section">
              <h2>{sec.title}</h2>
              {rows.map((r) => (
                <div key={r.key} className={`setting-row ${r.type === "bool" ? "bool" : ""}`}>
                  {r.type === "bool" ? (
                    <label className="setting-bool">
                      {control(r)}
                      <span>
                        <span className="setting-title">{sec.title}: <b>{r.title}</b></span>
                        <span className="setting-desc">{r.desc}</span>
                      </span>
                    </label>
                  ) : (
                    <>
                      <span className="setting-title">{sec.title}: <b>{r.title}</b></span>
                      <span className="setting-desc">{r.desc}</span>
                      {control(r)}
                      {r.key === "smallFixes" && settings.autoFixKinds.length > 0 && (
                        <span className="setting-desc setting-extra">
                          {t("fix.settings.always", { kinds: settings.autoFixKinds.map((k) => t(`fix.kind.${k}` as MessageKey)).join(", ") })}{" "}
                          <button type="button" className="btn small" onClick={() => updateSettings({ autoFixKinds: [] })}>
                            {t("fix.settings.forget")}
                          </button>
                        </span>
                      )}
                    </>
                  )}
                </div>
              ))}
            </section>
          );
        })}
        <ExtensionSettings query={query} />
        <AiSettings query={query} />
      </div>
    </div>
  );
}
