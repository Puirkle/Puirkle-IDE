import { useEffect, useMemo, useState } from "react";
import { useStore, setState, updateSettings } from "../store";
import { getDoc, getEditor } from "../workspace";
import { lsp } from "../lsp/manager";
import { monaco } from "../monacoSetup";
import { t } from "../i18n";
import { aiReady, providerLabel, setAiConfig, useAiConfig, useAiStatus } from "../ai/config";

function Item(props: { children: React.ReactNode; title?: string; onClick?: () => void; className?: string }) {
  return (
    <button className={`sb-item ${props.onClick ? "clickable" : ""} ${props.className ?? ""}`} title={props.title} onClick={props.onClick} tabIndex={-1}>
      {props.children}
    </button>
  );
}

function languageName(id: string | null): string {
  if (!id) return "";
  const l = monaco.languages.getLanguages().find((x) => x.id === id);
  return l?.aliases?.[0] ?? id;
}

export function StatusBar() {
  const root = useStore((s) => s.root);
  const diagnostics = useStore((s) => s.diagnostics);
  const cursor = useStore((s) => s.cursor);
  const active = useStore((s) => s.active);
  const lang = useStore((s) => s.activeLanguage);
  const servers = useStore((s) => s.servers);
  const serverState = useStore((s) => s.serverState);
  const runs = useStore((s) => s.runs);
  const keymap = useStore((s) => s.settings.keymap);
  const importedKeymap = useStore((s) => s.settings.importedKeymap);
  const spell = useStore((s) => s.settings.spellCheck);
  const ai = useAiConfig();
  const aiStatus = useAiStatus();
  const tabSize = useStore((s) => s.settings.tabSize);
  const toastCount = useStore((s) => s.toasts.length);
  const tabs = useStore((s) => s.tabs);
  const [, setTick] = useState(0);

  // Follow the active editor live: model switches, EOL/indent changes and language changes.
  useEffect(() => {
    let subs: { dispose(): void }[] = [];
    let raf = 0;
    const bump = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => setTick((n) => n + 1));
    };
    const attach = () => {
      subs.forEach((d) => d.dispose());
      subs = [];
      const ed = getEditor();
      if (!ed) return;
      subs.push(ed.onDidChangeModel(bump), ed.onDidChangeModelOptions(bump), ed.onDidChangeModelLanguage(bump));
      subs.push(ed.onDidChangeModelContent((e) => { if (e.eol !== undefined || e.isFlush) bump(); }));
    };
    attach();
    // The editor may be created after the status bar mounts.
    const retry = getEditor() ? 0 : window.setInterval(() => { if (getEditor()) { attach(); bump(); clearInterval(retry); } }, 300);
    return () => {
      clearInterval(retry);
      cancelAnimationFrame(raf);
      subs.forEach((d) => d.dispose());
    };
  }, [active]);

  const { errors, warnings } = useMemo(() => {
    let errors = 0;
    let warnings = 0;
    for (const g of Object.values(diagnostics))
      for (const d of g.diags) {
        if (d.severity === 1) errors++;
        else if (d.severity === 2) warnings++;
      }
    return { errors, warnings };
  }, [diagnostics]);

  const isFile = !!active && !active.startsWith("puirkle:");
  const doc = isFile ? getDoc(active!) : undefined;
  const eol = doc && !doc.model.isDisposed() ? (doc.model.getEOL() === "\r\n" ? "CRLF" : "LF") : null;
  const spaces = doc && !doc.model.isDisposed() ? doc.model.getOptions() : null;
  void tabs; // re-render when tabs (and so the active model) change

  const server = isFile && lang ? servers.find((s) => s.languages.includes(lang)) : undefined;
  const st = server ? serverState[server.id] : undefined;
  const running = runs.find((r) => r.running);
  const langLabel = languageName(lang);

  let serverItem: React.ReactNode = null;
  if (server) {
    const icon = lang === "java" ? "coffee" : "symbol-namespace";
    if (st?.state === "starting" || st?.state === "installing") {
      serverItem = (
        <Item title={st.message ?? t("status.serverStarting")} onClick={() => setState({ panelOpen: true, panel: "servers" })}>
          <i className="codicon codicon-loading codicon-modifier-spin" /> {langLabel}: {st.state === "installing" ? t("status.installing") : st.message ? truncate(st.message, 40) : t("status.starting")}
        </Item>
      );
    } else if (st?.state === "ready") {
      serverItem = (
        <Item title={t("status.ready.hint", { name: server.name })} onClick={() => setState({ sidebarOpen: true, sidebar: "languages" })}>
          <i className={`codicon codicon-${icon}`} /> {langLabel}: {t("status.ready")}
        </Item>
      );
    } else if (st?.state === "error") {
      serverItem = (
        <Item className="sb-warn" title={st.message ?? t("status.serverError")} onClick={() => setState({ panelOpen: true, panel: "servers" })}>
          <i className="codicon codicon-warning" /> {langLabel}: {t("status.error")}
        </Item>
      );
    } else if (!server.installed) {
      serverItem = (
        <Item title={t("status.install.hint", { name: server.name })} onClick={() => (server.auto_install ? lsp.install(server.id) : setState({ sidebarOpen: true, sidebar: "languages" }))}>
          <i className="codicon codicon-cloud-download" /> {langLabel}: {t("status.install")}
        </Item>
      );
    } else {
      serverItem = (
        <Item title={t("status.notRunning", { name: server.name })} onClick={() => setState({ sidebarOpen: true, sidebar: "languages" })}>
          <i className={`codicon codicon-${icon}`} /> {langLabel}
        </Item>
      );
    }
  }

  return (
    <div className={`statusbar ${root ? "" : "nofolder"}`}>
      <div className="sb-left">
        <Item className="sb-brand" title="Puirkle IDE">
          <i className="codicon codicon-remote" /> Puirkle
        </Item>
        <Item title={t("status.problems.hint", { errors, warnings })} onClick={() => setState({ panelOpen: true, panel: "problems" })}>
          <i className="codicon codicon-error" /> {errors} <i className="codicon codicon-warning" /> {warnings}
        </Item>
        {serverItem}
        {running && (
          <Item title={t("status.running.hint")} onClick={() => setState({ panelOpen: true, panel: "output", activeRun: running.id })}>
            <i className="codicon codicon-play" /> {t("status.running", { name: running.title })}
          </Item>
        )}
      </div>
      <div className="sb-right">
        {isFile && cursor && (
          <Item title={t("status.gotoLine")} onClick={() => { const e = getEditor(); e?.focus(); e?.trigger("status", "editor.action.gotoLine", null); }}>
            {t("status.position", { line: cursor.line, col: cursor.col })}
            {cursor.sel > 0 ? " " + t("status.selected", { count: cursor.sel }) : ""}
          </Item>
        )}
        {isFile && spaces && (
          <Item title={t("status.indentation")}>{spaces.insertSpaces ? t("status.spaces", { size: spaces.tabSize }) : t("status.tabSize", { size: spaces.tabSize ?? tabSize })}</Item>
        )}
        {isFile && <Item title={t("status.encoding")}>UTF-8</Item>}
        {isFile && eol && <Item title={t("status.eol")}>{eol}</Item>}
        {isFile && langLabel && <Item title={t("status.languageMode")}>{langLabel}</Item>}
        <Item
          title={
            !aiReady(ai)
              ? t("status.ai.setup")
              : aiStatus.error
                ? t("status.ai.error", { error: aiStatus.error })
                : t(ai.inline ? "status.ai.on" : "status.ai.off", { model: `${providerLabel(ai)}: ${ai.completionModel[ai.provider] || ai.model[ai.provider]}` })
          }
          onClick={() => (aiReady(ai) ? setAiConfig({ inline: !ai.inline }) : window.dispatchEvent(new CustomEvent("puirkle:open-ai-settings")))}
          className={!aiReady(ai) || !ai.inline ? "sb-off" : aiStatus.error ? "sb-warn" : ""}
        >
          <i className={`codicon codicon-${aiStatus.busy ? "loading codicon-modifier-spin" : "sparkle"}`} /> AI
        </Item>
        <Item
          title={spell ? t("status.spell.on") : t("status.spell.off")}
          onClick={() => updateSettings({ spellCheck: !spell })}
          className={spell ? "" : "sb-off"}
        >
          <i className="codicon codicon-whole-word" /> {t("status.spell")}
        </Item>
        <Item
          title={t("status.keymap.hint")}
          onClick={() => updateSettings({ keymap: keymap === "vscode" ? "eclipse" : keymap === "eclipse" && importedKeymap ? "imported" : "vscode" })}
        >
          <i className="codicon codicon-keyboard" /> {keymap === "eclipse" ? t("status.keymap.eclipse") : keymap === "imported" ? t("ext.keymap.status") : t("status.keymap.vscode")}
        </Item>
        <Item title={toastCount ? t("status.notifications", { count: toastCount }) : t("status.noNotifications")}>
          <i className={`codicon codicon-${toastCount ? "bell-dot" : "bell"}`} />
        </Item>
      </div>
    </div>
  );
}

function truncate(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + "…" : s;
}
