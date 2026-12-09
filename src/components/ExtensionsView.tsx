// Extensions view (left tool belt): search Open VSX, install / uninstall / turn on or off, and
// import themes, keymaps and snippets from other IDEs.
import { useEffect, useRef, useState } from "react";
import { useStore } from "../store";
import { t } from "../i18n";
import { SectionHeader, IconBtn } from "./SideBar";
import { searchOpenVsx, formatCount, type OvsxSummary } from "../extensions/openvsx";
import { getExtState, loadExtensions, setEnabled, uninstall, useExtState, usableSummary, chooseEditorTheme, type ExtInfo } from "../extensions/manager";
import { extKey, installFromOpenVsx } from "../extensions/install";
import { importFromIde } from "../extensions/importer";
import { askYesNo } from "../extensions/ExtDialogs";
import "../extensions/extensions.css";

function ExtIcon({ url }: { url?: string }) {
  const [broken, setBroken] = useState(false);
  if (!url || broken) return <i className="codicon codicon-package ext-icon ext-icon-fallback" aria-hidden />;
  return <img className="ext-icon" src={url} alt="" loading="lazy" onError={() => setBroken(true)} />;
}

function Adds({ ext }: { ext: ExtInfo }) {
  const adds = usableSummary(ext.contributes).map((x) => t(x.key, { count: x.count }));
  if (!adds.length) return null;
  return <div className="ext-desc ext-adds">{adds.join(" · ")}</div>;
}

async function confirmRemove(ext: ExtInfo) {
  const imported = ext.meta.kind === "imported";
  if (await askYesNo(t("ext.uninstall.confirm", { name: ext.displayName }), t("ext.uninstall.confirmDetail"), imported ? t("ext.btn.remove") : t("ext.btn.uninstall"), t("ext.btn.cancel"))) {
    await uninstall(ext);
  }
}

function InstalledCard({ ext }: { ext: ExtInfo }) {
  const busy = useExtState((s) => s.busy[ext.key ?? ext.id]);
  const allThemes = useExtState((s) => s.themes);
  const themes = allThemes.filter((th) => th.extId === ext.id);
  const editorTheme = useStore((s) => s.settings.editorTheme);
  const imported = ext.meta.kind === "imported";
  const remove = () => confirmRemove(ext);
  return (
    <div className={`ext-card ext-row ${ext.enabled ? "" : "off"}`}>
      {imported ? <i className={`codicon codicon-${ext.contributes.keymap ? "keyboard" : ext.contributes.themes.length ? "symbol-color" : "symbol-snippet"} ext-icon ext-icon-fallback`} aria-hidden /> : <ExtIcon url={ext.meta.iconUrl} />}
      <div className="ext-main">
        <div className="ext-head">
          <span className="ext-name" title={ext.id}>{ext.displayName}</span>
          {!ext.enabled ? <span className="pill dim">{t("ext.pill.disabled")}</span> : imported ? <span className="pill">{t("ext.pill.imported")}</span> : null}
        </div>
        <div className="ext-desc muted">
          {imported ? ext.meta.source ? t("ext.from", { source: ext.meta.source }) : "" : [ext.publisher && t("ext.by", { publisher: ext.publisher }), ext.version && `v${ext.version}`].filter(Boolean).join(" · ")}
        </div>
        <Adds ext={ext} />
        {ext.hasCode && <div className="ext-note small"><i className="codicon codicon-info" /> {t("ext.codeNote")}</div>}
        {ext.error && <div className="ext-desc error">{t("ext.error.load", { error: ext.error })}</div>}
        <div className="ext-actions">
          {ext.enabled && themes.map((th) => (
            <button key={th.id} className={`btn small ${editorTheme === th.id ? "primary" : ""}`} onClick={() => chooseEditorTheme(editorTheme === th.id ? "" : th.id)} title={t("ext.theme.useHint")}>
              <i className="codicon codicon-symbol-color" /> {th.label}
            </button>
          ))}
          <button className="btn small" disabled={!!busy} onClick={() => void setEnabled(ext, !ext.enabled)}>
            {ext.enabled ? t("ext.btn.disable") : t("ext.btn.enable")}
          </button>
          <button className="btn small" disabled={!!busy} onClick={() => void remove()}>
            {busy === "uninstall" ? t("ext.btn.removing") : imported ? t("ext.btn.remove") : t("ext.btn.uninstall")}
          </button>
        </div>
      </div>
    </div>
  );
}

function ResultCard({ item }: { item: OvsxSummary }) {
  const key = extKey(item.namespace, item.name);
  const busy = useExtState((s) => s.busy[key]);
  const installed = useExtState((s) => s.list.find((e) => e.key === key));
  const update = installed && installed.version && item.version && installed.version !== item.version;
  return (
    <div className="ext-card ext-row">
      <ExtIcon url={item.iconUrl} />
      <div className="ext-main">
        <div className="ext-head">
          <span className="ext-name" title={`${item.namespace}.${item.name}`}>{item.displayName}</span>
          {installed && <span className="pill ok">{t("ext.pill.installed")}</span>}
        </div>
        <div className="ext-desc muted">
          {t("ext.by", { publisher: item.namespace })} · <i className="codicon codicon-cloud-download ext-dl" aria-hidden /> {t("ext.downloads", { count: formatCount(item.downloadCount) })}
        </div>
        {item.description && <div className="ext-desc ext-blurb">{item.description}</div>}
        <div className="ext-actions">
          {(!installed || update) && (
            <button className={`btn small ${installed ? "" : "primary"}`} disabled={!!busy} onClick={() => void installFromOpenVsx(item)}>
              {busy === "install" ? t("ext.btn.installing") : update ? t("ext.btn.update", { version: item.version }) : t("ext.btn.install")}
            </button>
          )}
          {installed && (
            <button className="btn small" disabled={!!busy} onClick={() => void setEnabled(installed, !installed.enabled)}>
              {installed.enabled ? t("ext.btn.disable") : t("ext.btn.enable")}
            </button>
          )}
          {installed && (
            <button className="btn small" disabled={!!busy} onClick={() => void confirmRemove(installed)}>
              {busy === "uninstall" ? t("ext.btn.removing") : t("ext.btn.uninstall")}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function ExtensionsView() {
  const list = useExtState((s) => s.list);
  const loaded = useExtState((s) => s.loaded);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<OvsxSummary[] | null>(null);
  const [popular, setPopular] = useState<OvsxSummary[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState({ installed: true, popular: true });
  const seq = useRef(0);

  useEffect(() => {
    if (!getExtState().loaded) void loadExtensions();
  }, []);

  // Search as you type (debounced); an empty box shows installed + popular.
  useEffect(() => {
    const my = ++seq.current;
    const query = q.trim();
    if (!query) {
      setResults(null);
      setError(null);
      if (popular === null) {
        setBusy(true);
        searchOpenVsx("", 20, 0, "Themes")
          .then((r) => my === seq.current && setPopular(r.items))
          .catch((e) => my === seq.current && setError(String(e instanceof Error ? e.message : e)))
          .finally(() => my === seq.current && setBusy(false));
      }
      return;
    }
    const timer = window.setTimeout(() => {
      setBusy(true);
      setError(null);
      searchOpenVsx(query, 30)
        .then((r) => my === seq.current && setResults(r.items))
        .catch((e) => my === seq.current && setError(String(e instanceof Error ? e.message : e)))
        .finally(() => my === seq.current && setBusy(false));
    }, 350);
    return () => clearTimeout(timer);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const query = q.trim();
  return (
    <div className="view ext-view">
      <h2 className="view-title">{t("ext.title")}</h2>
      <div className="search-box">
        <div className="input-wrap">
          <input
            id="ext-search"
            placeholder={t("ext.search.placeholder")}
            aria-label={t("ext.search.placeholder")}
            value={q}
            spellCheck={false}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setQ("")}
          />
          {q && <IconBtn icon="close" title={t("ext.search.clear")} onClick={() => setQ("")} />}
        </div>
      </div>
      <div className="ext-toolbar">
        <button className="btn small" onClick={() => void importFromIde()} title={t("ext.import.hint")}>
          <i className="codicon codicon-desktop-download" /> {t("ext.import.button")}
        </button>
      </div>
      {busy && <div className="progress-bar" />}
      <div className="scroll grow">
        {error && <div className="empty-hint error">{t("ext.search.error", { error })}</div>}
        {query ? (
          <>
            <SectionHeader title={t("ext.section.results")} open onToggle={() => {}} />
            {results && !results.length && !busy && <div className="empty-hint">{t("ext.search.none", { query })}</div>}
            {results?.map((r) => <ResultCard key={`${r.namespace}.${r.name}`} item={r} />)}
          </>
        ) : (
          <>
            <SectionHeader title={t("ext.section.installed", { count: list.length })} open={open.installed} onToggle={() => setOpen({ ...open, installed: !open.installed })} />
            {open.installed && loaded && !list.length && <div className="empty-hint">{t("ext.installed.empty")}</div>}
            {open.installed && list.map((e) => <InstalledCard key={e.id} ext={e} />)}
            <SectionHeader title={t("ext.section.popular")} open={open.popular} onToggle={() => setOpen({ ...open, popular: !open.popular })} />
            {open.popular && popular?.map((r) => <ResultCard key={`${r.namespace}.${r.name}`} item={r} />)}
          </>
        )}
      </div>
    </div>
  );
}
