// Settings page section: editor colour theme (from extensions/imports) and grammar use.
import { useEffect } from "react";
import { setState, toast, updateSettings, useStore } from "../store";
import { t } from "../i18n";
import { getExtState, loadExtensions, themeKindLabel, chooseEditorTheme, useExtState } from "./manager";

export function ExtensionSettings({ query }: { query: string }) {
  const editorTheme = useStore((s) => s.settings.editorTheme);
  const everywhere = useStore((s) => s.settings.extGrammarsEverywhere);
  const themes = useExtState((s) => s.themes);
  useEffect(() => {
    if (!getExtState().loaded) void loadExtensions();
  }, []);
  const sec = t("ext.settings.section");
  const rows = [
    { id: "theme", text: `${sec} ${t("ext.settings.theme")} ${t("ext.settings.theme.desc")} theme colour color` },
    { id: "grammars", text: `${sec} ${t("ext.settings.grammars")} ${t("ext.settings.grammars.desc")} syntax grammar textmate` },
  ].filter((r) => !query || r.text.toLowerCase().includes(query));
  if (!rows.length) return null;
  return (
    <section className="settings-section" id="extension-settings">
      <h2>{sec}</h2>
      {rows.some((r) => r.id === "theme") && (
        <div className="setting-row">
          <span className="setting-title">{sec}: <b>{t("ext.settings.theme")}</b></span>
          <span className="setting-desc">{t("ext.settings.theme.desc")}</span>
          <select className="setting-input" value={themes.some((th) => th.id === editorTheme) ? editorTheme : ""} onChange={(e) => chooseEditorTheme(e.target.value)}>
            <option value="">{t("ext.theme.default")}</option>
            {themes.map((th) => (
              <option key={th.id} value={th.id}>{`${th.label} (${themeKindLabel(th.type)}, ${th.extName})`}</option>
            ))}
          </select>
          <span className="setting-desc">
            <a className="link" href="#" onClick={(e) => { e.preventDefault(); setState({ sidebarOpen: true, sidebar: "extensions" }); }}>{t("ext.settings.manage")}</a>
          </span>
        </div>
      )}
      {rows.some((r) => r.id === "grammars") && (
        <div className="setting-row bool">
          <label className="setting-bool">
            <input
              type="checkbox"
              checked={everywhere}
              onChange={(e) => {
                updateSettings({ extGrammarsEverywhere: e.target.checked });
                toast("info", t("toast.reloadToApply"), [{ label: t("toast.reloadNow"), run: () => location.reload() }]);
              }}
            />
            <span>
              <span className="setting-title">{sec}: <b>{t("ext.settings.grammars")}</b></span>
              <span className="setting-desc">{t("ext.settings.grammars.desc")}</span>
            </span>
          </label>
        </div>
      )}
    </section>
  );
}
