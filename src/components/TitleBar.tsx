import { useEffect, useRef, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useStore } from "../store";
import { basename } from "../ipc";
import { commands, keysFor, prettyKey, quickOpen, runCommand, runCurrent } from "../commands";
import { getEditor } from "../workspace";
import { useEdition } from "../editions";
import { SPACES, enterSpace, useCurrentSpace } from "../spaces";
import { stopRun } from "../run";
import { t } from "../i18n";
import { openFolder } from "../project";
import { chooseJava } from "./JavaVersionPicker";

type Item = { label: string; cmd?: string; run?: () => unknown; key?: string } | "-";

const ed = (id: string) => () => {
  const e = getEditor();
  e?.focus();
  if (id === "clipboard.paste") navigator.clipboard.readText().then((text) => e?.trigger("menu", "type", { text }));
  else if (id === "clipboard.copy") document.execCommand("copy");
  else if (id === "clipboard.cut") document.execCommand("cut");
  else e?.trigger("menu", id, null);
};

function menus(recent: string[]): { title: string; items: Item[] }[] {
  return [
    { title: t("menu.file"), items: [
      { label: t("menu.file.newProject"), cmd: "file.newProject" },
      { label: t("menu.file.newFile"), cmd: "file.newFile" },
      { label: t("menu.file.newJavaClass"), cmd: "java.newClass" },
      "-",
      { label: t("menu.file.openFile"), cmd: "file.openFile" },
      { label: t("menu.file.openFolder"), cmd: "file.openFolder" },
      { label: t("menu.file.addFolder"), cmd: "file.addFolder" },
      { label: t("menu.file.importProject"), cmd: "file.importProject" },
      ...recent.slice(0, 5).map((r) => ({ label: t("menu.file.openRecent", { name: basename(r) }), run: () => openFolder(r) })),
      "-",
      { label: t("menu.file.save"), cmd: "file.save" },
      { label: t("menu.file.saveAll"), cmd: "file.saveAll" },
      "-",
      { label: t("menu.file.settings"), cmd: "view.settings" },
      "-",
      { label: t("menu.file.closeEditor"), cmd: "file.close" },
      { label: t("menu.file.closeFolder"), cmd: "file.closeFolder" },
      { label: t("menu.file.exit"), cmd: "window.close" },
    ] },
    { title: t("menu.edit"), items: [
      { label: t("menu.edit.undo"), run: ed("undo"), key: "Ctrl+Z" },
      { label: t("menu.edit.redo"), run: ed("redo"), key: "Ctrl+Y" },
      "-",
      { label: t("menu.edit.cut"), run: ed("clipboard.cut"), key: "Ctrl+X" },
      { label: t("menu.edit.copy"), run: ed("clipboard.copy"), key: "Ctrl+C" },
      { label: t("menu.edit.paste"), run: ed("clipboard.paste"), key: "Ctrl+V" },
      "-",
      { label: t("menu.edit.find"), run: ed("actions.find"), key: "Ctrl+F" },
      { label: t("menu.edit.replace"), run: ed("editor.action.startFindReplaceAction"), key: "Ctrl+H" },
      { label: t("menu.edit.findInFiles"), cmd: "view.search" },
      "-",
      { label: t("menu.edit.lineComment"), cmd: "code.comment" },
      { label: t("menu.edit.blockComment"), cmd: "code.blockComment" },
    ] },
    { title: t("menu.code"), items: [
      { label: t("menu.code.quickFix"), cmd: "code.quickFix" },
      { label: t("menu.code.fixAll"), cmd: "code.fixAll" },
      { label: t("menu.code.organizeImports"), cmd: "code.organizeImports" },
      { label: t("menu.code.format"), cmd: "code.format" },
      "-",
      { label: t("menu.code.source"), cmd: "code.source" },
      { label: t("menu.code.refactor"), cmd: "code.refactor" },
      { label: t("menu.code.rename"), cmd: "code.rename" },
      { label: t("menu.code.extractMethod"), cmd: "code.extractMethod" },
      { label: t("menu.code.extractVar"), cmd: "code.extractVar" },
    ] },
    { title: t("menu.view"), items: [
      { label: t("menu.view.palette"), cmd: "nav.palette" },
      "-",
      { label: t("menu.view.explorer"), cmd: "view.explorer" },
      { label: t("menu.view.search"), cmd: "view.search" },
      { label: t("menu.view.run"), cmd: "view.run" },
      { label: t("menu.view.languages"), cmd: "view.languages" },
      "-",
      { label: t("menu.view.problems"), cmd: "view.problems" },
      { label: t("menu.view.output"), cmd: "view.output" },
      { label: t("menu.view.terminal"), cmd: "view.terminal" },
      { label: t("menu.view.servers"), cmd: "view.servers" },
      "-",
      { label: t("menu.view.sidebar"), cmd: "view.sidebar" },
      { label: t("menu.view.panel"), cmd: "view.panel" },
      { label: t("menu.view.theme"), cmd: "view.theme" },
      { label: t("menu.view.zoomIn"), cmd: "view.zoomIn" },
      { label: t("menu.view.zoomOut"), cmd: "view.zoomOut" },
    ] },
    { title: t("menu.go"), items: [
      { label: t("menu.go.file"), cmd: "nav.quickOpen" },
      { label: t("menu.go.symbol"), cmd: "nav.symbol" },
      { label: t("menu.go.outline"), cmd: "nav.outline" },
      { label: t("menu.go.line"), cmd: "nav.line" },
      "-",
      { label: t("menu.go.definition"), cmd: "nav.definition" },
      { label: t("menu.go.peekDefinition"), cmd: "nav.peekDefinition" },
      { label: t("menu.go.implementations"), cmd: "nav.implementation" },
      { label: t("menu.go.references"), cmd: "nav.references" },
      "-",
      { label: t("menu.go.nextProblem"), cmd: "nav.nextProblem" },
      { label: t("menu.go.prevProblem"), cmd: "nav.prevProblem" },
    ] },
    { title: t("menu.run"), items: [
      { label: t("menu.run.run"), cmd: "run.run" },
      { label: t("menu.run.stop"), cmd: "run.stop" },
      "-",
      { label: t("menu.run.showView"), cmd: "view.run" },
    ] },
    { title: "AI", items: [
      { label: "Generate or Edit Code…", cmd: "ai.edit" },
      { label: "Fix Code", cmd: "ai.fix" },
      { label: "Suggest Code Here", cmd: "ai.suggest" },
      "-",
      { label: "Open AI Chat", cmd: "ai.chat" },
      { label: "Add Selected Code to Chat", cmd: "ai.addToChat" },
      { label: "Autocomplete On/Off", cmd: "ai.toggleInline" },
      { label: "Connect AI (API Key / Model)…", cmd: "ai.settings" },
    ] },
    { title: t("menu.terminal"), items: [
      { label: t("menu.terminal.new"), cmd: "view.newTerminal" },
      { label: t("menu.terminal.toggle"), cmd: "view.terminal" },
    ] },
    { title: t("menu.help"), items: [
      { label: t("menu.help.welcome"), cmd: "view.welcome" },
      { label: t("setup.menu"), cmd: "help.languages" },
      { label: "Check for Updates", cmd: "help.checkUpdates" },
      { label: t("menu.help.allCommands"), cmd: "nav.palette" },
      "-",
      { label: t("menu.help.keymapEclipse"), cmd: "view.keymapEclipse" },
      { label: t("menu.help.keymapVscode"), cmd: "view.keymapVscode" },
      "-",
      { label: t("menu.help.reload"), cmd: "window.reload" },
    ] },
  ];
}

/** Studio header: neutral, owns project, Spaces, find, and the run pill (Run, Fix). */
export function TitleBar() {
  const root = useStore((s) => s.root);
  const recent = useStore((s) => s.recent);
  const project = useStore((s) => s.project);
  const jdks = useStore((s) => s.jdks);
  const javaHome = useStore((s) => s.settings.javaHome);
  const running = useStore((s) => s.runs.some((r) => r.running));
  const active = useStore((s) => s.active);
  const fixable = useStore((s) => {
    const norm = (f: string) => f.replace(/\\/g, "/").toLowerCase();
    const p = s.active ? norm(s.active) : null;
    const d = p ? Object.values(s.diagnostics).find((x) => norm(x.path) === p) : undefined;
    return d ? d.diags.filter((x) => x.severity <= 2).length : 0;
  });
  const edition = useEdition();
  const space = useCurrentSpace();
  const [menuOpen, setMenuOpen] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const w = getCurrentWindow();
    w.isMaximized().then(setMaximized).catch(() => {});
    const un = w.onResized(() => w.isMaximized().then(setMaximized).catch(() => {}));
    return () => { un.then((f) => f()).catch(() => {}); };
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setMenuOpen(false);
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
    };
  }, [menuOpen]);

  const m = menus(recent);
  const tool = project?.gradle ? "Gradle" : project?.maven ? "Maven" : null;
  const jdk = jdks.find((j) => j.home === javaHome) ?? jdks[0];
  const fileName = active && !active.startsWith("puirkle:") && !active.includes("://") ? basename(active) : null;

  return (
    <div className="header" data-tauri-drag-region>
      <div className="hd-logo" data-tauri-drag-region>
        <img src="/logo.png" alt="" />
      </div>
      <div className="menu-anchor" ref={menuRef}>
        <button className={`hd-btn hd-project ${menuOpen ? "open" : ""}`} aria-haspopup="menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((v) => !v)} title={t("window.menu")}>
          {root ? basename(root) : "Puirkle IDE"}
          <i className="codicon codicon-chevron-down" />
        </button>
        {menuOpen && (
          <div className="menu-dropdown wide" role="menu">
            {m.map((group) => (
              <div key={group.title} className="menu-group">
                <h4>{group.title}</h4>
                {group.items.map((it, i) =>
                  it === "-" ? (
                    <div key={i} className="menu-sep" />
                  ) : (
                    <button
                      key={i}
                      role="menuitem"
                      className="menu-item"
                      onClick={() => {
                        setMenuOpen(false);
                        if (it.cmd) runCommand(it.cmd);
                        else it.run?.();
                      }}
                    >
                      <span title={it.label}>{it.label}</span>
                      <span className="menu-key">{it.key ?? (it.cmd ? prettyKey(keysFor(commands.find((c) => c.id === it.cmd)!)[0]) : "")}</span>
                    </button>
                  ),
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      {root && (
        <div className="hd-chips" data-tauri-drag-region>
          <span className="chip" title={edition.tagline}>{edition.short}</span>
          {tool && <span className="chip quiet">{tool}</span>}
          {edition.id === "java" && (
            <button className="chip quiet chip-btn" title={jdk ? `${jdk.home}\nClick to use or download another Java version` : "Choose a Java version to download"} onClick={() => void chooseJava()}>
              {jdk ? `JDK ${jdk.major}` : "No JDK"}
            </button>
          )}
        </div>
      )}
      {(
        <div className="hd-spaces" role="tablist" aria-label={t("space.spaces")}>
          {/* Without a folder only Learn makes sense. */}
          {SPACES.filter((sp) => root || sp.id === "learn").map((sp) => (
            <button key={sp.id} role="tab" aria-label={sp.label} aria-selected={space === sp.id} className={`space ${space === sp.id ? "on" : ""}`} title={sp.hint} onClick={() => enterSpace(sp.id)}>
              <i className={`codicon codicon-${sp.icon}`} />
              <span className="label">{sp.label}</span>
            </button>
          ))}
        </div>
      )}
      <div className="hd-fill" data-tauri-drag-region />
      <button className="hd-find" aria-label={t("find.anything")} onClick={() => quickOpen()} title={t("find.hint")}>
        <i className="codicon codicon-search" />
        <span>{t("find.anything")}</span>
        <kbd>Ctrl P</kbd>
      </button>
      <div className="runpill">
        <button className="rp-btn cfg" title={t("run.config.hint")} onClick={() => runCommand("run.configuration")}>
          <i className="codicon codicon-symbol-method" />
          <span>{fileName ?? t("run.currentFile")}</span>
          <i className="codicon codicon-chevron-down" />
        </button>
        {running ? (
          <button className="rp-btn stop" title={t("run.stop.hint")} onClick={() => stopRun()}>
            <i className="codicon codicon-debug-stop" />
            {t("run.stop")}
          </button>
        ) : (
          <button className="rp-btn go" title={t("run.run.hint")} onClick={runCurrent}>
            <i className="codicon codicon-play" />
            {t("run.run")}
          </button>
        )}
        <button
          className="rp-btn"
          disabled={!fixable}
          aria-label={fixable ? `${t("run.fix")} ${fixable}` : t("run.nothingToFix")}
          title={fixable ? t("fix.button.hint", { count: fixable }) : t("run.nothingToFix")}
          onClick={() => runCommand("code.fixAll")}
        >
          <i className="codicon codicon-wand" />
          <span className="label">{t("run.fix")}{fixable ? ` ${fixable > 99 ? "99+" : fixable}` : ""}</span>
        </button>
      </div>
      <div className="win-controls">
        <button onClick={() => getCurrentWindow().minimize()} title={t("window.minimize")} aria-label={t("window.minimize")}>
          <i className="codicon codicon-chrome-minimize" />
        </button>
        <button onClick={() => getCurrentWindow().toggleMaximize()} title={maximized ? t("window.restore") : t("window.maximize")} aria-label={maximized ? t("window.restore") : t("window.maximize")}>
          <i className={`codicon codicon-chrome-${maximized ? "restore" : "maximize"}`} />
        </button>
        <button className="close" onClick={() => getCurrentWindow().close()} title={t("window.close")} aria-label={t("window.close")}>
          <i className="codicon codicon-chrome-close" />
        </button>
      </div>
    </div>
  );
}
