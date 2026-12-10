import { useEffect, useRef, useState } from "react";
import "./editor.css";
import { monaco } from "../monacoSetup";
import { editorThemeName } from "../extensions/themeName";
import { useStore, setState, getState, type Settings } from "../store";
import { api, basename, relativeTo } from "../ipc";
import {
  activate, attachEditor, closeAll, closeTab, getEditor, isSpecial, openFile, pinTab, saveDoc, SETTINGS_TAB, WELCOME_TAB,
} from "../workspace";
import { runFile } from "../run";
import { javaMainInText } from "../javaMain";
import { fileIcon } from "./fileIcons";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { WelcomePage } from "./WelcomePage";
import { SettingsPage } from "./SettingsPage";
import { FileViewer } from "./FileViewer";
import { BIN_SCHEME, VIEW_PREFIX, parseBinDoc } from "../viewers";
import { commands, keysFor, prettyKey, runCommand } from "../commands";
import { installSmallFixes } from "../smallFixPrompt";

function editorOptions(s: Settings): monaco.editor.IEditorOptions & monaco.editor.IGlobalEditorOptions {
  return {
    fontSize: s.fontSize,
    fontFamily: s.fontFamily,
    lineHeight: s.lineHeight,
    fontLigatures: s.fontLigatures,
    minimap: { enabled: s.minimap, renderCharacters: false, maxColumn: 100 },
    wordWrap: s.wordWrap ? "on" : "off",
    tabSize: s.tabSize,
    stickyScroll: { enabled: s.stickyScroll },
    bracketPairColorization: { enabled: s.bracketColors },
    guides: { bracketPairs: "active", indentation: true, highlightActiveIndentation: true },
    renderWhitespace: s.renderWhitespace,
    smoothScrolling: true,
    cursorBlinking: "smooth",
    cursorSmoothCaretAnimation: "on",
    "semanticHighlighting.enabled": true,
    inlayHints: { enabled: s.inlayHints ? "on" : "off" },
    lightbulb: { enabled: "on" } as any,
    fixedOverflowWidgets: true,
    padding: { top: 8 },
    scrollBeyondLastLine: false,
    linkedEditing: true,
    // Close ( [ { and quotes as you type, type over the closing one, and wrap selected text.
    autoClosingBrackets: "always",
    autoClosingQuotes: "always",
    autoClosingOvertype: "always",
    autoClosingDelete: "always",
    autoSurround: "languageDefined",
    autoIndent: "full",
    formatOnType: true,
    suggest: { preview: true, showStatusBar: true, showWords: true },
    quickSuggestions: { other: true, comments: false, strings: false },
    parameterHints: { enabled: true, cycle: true },
    renderLineHighlight: "all",
    occurrencesHighlight: "singleFile",
    mouseWheelZoom: true,
    formatOnPaste: false,
    tabCompletion: "on",
    snippetSuggestions: "inline",
  } as any;
}

// ---- Run CodeLens (registered once) ----
let lensRegistered = false;
const RUN_LENS_CMD = "puirkle.runLens";
function registerRunLens() {
  if (lensRegistered) return;
  lensRegistered = true;
  monaco.editor.registerCommand(RUN_LENS_CMD, (_a, path: string, mainClass?: { class_name: string; path: string; line: number }) => {
    void runFile(path, mainClass ? { mainClass } : {});
  });
  const patterns: Record<string, RegExp> = {
    java: /^[ \t]*(?:public\s+)?(?:static\s+)?void\s+main\s*\(/m,
    python: /^if\s+__name__\s*==\s*["']__main__["']\s*:/m,
    rust: /^[ \t]*(?:pub\s+)?(?:async\s+)?fn\s+main\s*\(/m,
    go: /^func\s+main\s*\(/m,
    c: /^[ \t]*int\s+main\s*\(/m,
    cpp: /^[ \t]*(?:auto|int)\s+main\s*\(/m,
    csharp: /^[ \t]*(?:public\s+)?static\s+(?:async\s+Task(?:<int>)?|void|int)\s+Main\s*\(/m,
    kotlin: /^[ \t]*fun\s+main\s*\(/m,
    javascript: /^/,
    typescript: /^/,
  };
  for (const [lang, re] of Object.entries(patterns)) {
    monaco.languages.registerCodeLensProvider(lang, {
      provideCodeLenses(model) {
        if (model.uri.scheme !== "file") return { lenses: [], dispose() {} };
        const text = model.getValue();
        const path = model.uri.fsPath;
        if (lang === "javascript" || lang === "typescript") {
          // Only offer for small script-like files at the top.
          return { lenses: [{ range: new monaco.Range(1, 1, 1, 1), command: { id: RUN_LENS_CMD, title: "$(play) Run file", arguments: [path] } }], dispose() {} };
        }
        let mainClass: { class_name: string; path: string; line: number } | undefined;
        let line: number;
        if (lang === "java") {
          // Same reading as the Run button, so the lens and Run always start the same class.
          mainClass = javaMainInText(text, path) ?? undefined;
          if (!mainClass) return { lenses: [], dispose() {} };
          line = mainClass.line;
        } else {
          const m = re.exec(text);
          if (!m) return { lenses: [], dispose() {} };
          line = text.slice(0, m.index + (m[0].match(/^\s*/)?.[0].length ?? 0)).split("\n").length;
        }
        return {
          lenses: [{ range: new monaco.Range(line, 1, line, 1), command: { id: RUN_LENS_CMD, title: "$(play) Run", arguments: [path, mainClass] } }],
          dispose() {},
        };
      },
      resolveCodeLens: (_m, l) => l,
    });
  }
}

let openerRegistered = false;
function registerOpener() {
  if (openerRegistered) return;
  openerRegistered = true;
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, sel) {
      const id = resource.scheme === "file" ? resource.fsPath : resource.toString(true);
      let line: number | undefined, col: number | undefined, endLine: number | undefined, endCol: number | undefined;
      if (sel) {
        if ("startLineNumber" in sel) {
          line = sel.startLineNumber; col = sel.startColumn; endLine = sel.endLineNumber; endCol = sel.endColumn;
        } else {
          line = sel.lineNumber; col = sel.column;
        }
      }
      void openFile(id, { line, col, endLine, endCol });
      return true;
    },
  });
}

function Tabs() {
  const tabs = useStore((s) => s.tabs);
  const active = useStore((s) => s.active);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bar.current?.querySelector(".tab.active")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active]);

  if (!tabs.length) return null;
  return (
    <div
      className="tabs"
      ref={bar}
      onWheel={(e) => { if (bar.current) bar.current.scrollLeft += e.deltaY + e.deltaX; }}
    >
      {tabs.map((t) => {
        const viewPath = t.id.startsWith(VIEW_PREFIX) ? t.id.slice(VIEW_PREFIX.length) : null;
        const special = isSpecial(t.id) && !viewPath;
        const fi = viewPath ? fileIcon(viewPath) : special ? { icon: t.id === SETTINGS_TAB ? "settings-gear" : "home", color: "var(--accent)" } : fileIcon(t.id.split("?")[0]);
        return (
          <div
            key={t.id}
            className={`tab ${t.id === active ? "active" : ""} ${t.preview ? "preview" : ""} ${t.dirty ? "dirty" : ""}`}
            title={t.id}
            onMouseDown={(e) => {
              if (e.button === 1) { e.preventDefault(); void closeTab(t.id); }
              else if (e.button === 0) activate(t.id);
            }}
            onDoubleClick={() => pinTab(t.id)}
            onContextMenu={(e) => {
              e.preventDefault();
              const items: MenuItem[] = [
                { label: "Close", key: "Ctrl+W", run: () => closeTab(t.id) },
                { label: "Close Others", run: () => closeAll(t.id) },
                { label: "Close All", run: () => closeAll() },
              ];
              if (!special && !t.id.includes("://")) {
                items.push("-", { label: "Copy Path", run: () => navigator.clipboard.writeText(t.id) }, { label: "Reveal in File Explorer", run: () => api.revealInOs(t.id) });
              }
              setMenu({ x: e.clientX, y: e.clientY, items });
            }}
          >
            <i className={`codicon codicon-${fi.icon} tab-icon`} style={{ color: fi.color }} />
            <span className="tab-title">{t.title}</span>
            {t.readOnly && <i className="codicon codicon-lock tab-lock" title="Read-only" />}
            <button
              className="tab-close"
              title="Close (Ctrl+W)"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => { e.stopPropagation(); void closeTab(t.id); }}
            >
              <i className="codicon codicon-close" />
              <i className="codicon codicon-circle-filled dirty-dot" />
            </button>
          </div>
        );
      })}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

function Breadcrumbs() {
  const active = useStore((s) => s.active);
  const root = useStore((s) => s.root);
  if (!active || isSpecial(active)) return null;
  let parts: string[];
  const file = active.startsWith(BIN_SCHEME) ? parseBinDoc(active).path : active;
  if (file.includes("://")) parts = [decodeURIComponent(active.replace(/^jdt:\/\/contents\//, "").split("?")[0])].flatMap((p) => p.split("/"));
  else {
    const rel = root ? relativeTo(root, file) : file;
    parts = rel.split(/[\\/]/).filter(Boolean);
    if (root && rel !== file) parts.unshift(basename(root));
  }
  return (
    <div className="breadcrumbs">
      {parts.map((p, i) => (
        <span key={i} className={`crumb ${i === parts.length - 1 ? "last" : ""}`}>
          {i > 0 && <i className="codicon codicon-chevron-right crumb-sep" />}
          {i === parts.length - 1 && !active.includes("://") && (
            <i className={`codicon codicon-${fileIcon(active).icon}`} style={{ color: fileIcon(active).color }} />
          )}
          {p}
        </span>
      ))}
    </div>
  );
}

function Watermark() {
  const keymap = useStore((s) => s.settings.keymap);
  void keymap;
  const rows: [string, string][] = [
    ["Show All Commands", "nav.palette"],
    ["Go to File", "nav.quickOpen"],
    ["Open Folder", "file.openFolder"],
    ["New Project", "file.newProject"],
    ["Run", "run.run"],
    ["Toggle Terminal", "view.terminal"],
    ["Focus Mode", "view.zen"],
  ];
  return (
    <div className="watermark">
      <img src="/logo.png" alt="" className="watermark-logo" />
      <div className="watermark-rows">
        {rows.map(([label, id]) => {
          const c = commands.find((x) => x.id === id);
          const k = c ? prettyKey(keysFor(c)[0]) : "";
          return (
            <div key={id} className="watermark-row" onClick={() => runCommand(id)}>
              <span className="wm-label">{label}</span>
              <span className="wm-keys">{k ? k.split(" ").map((chord, i) => <kbd key={i}>{chord}</kbd>) : <span className="muted">—</span>}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function EditorArea() {
  const host = useRef<HTMLDivElement>(null);
  const settings = useStore((s) => s.settings);
  const active = useStore((s) => s.active);
  const hasTabs = useStore((s) => s.tabs.length > 0);

  useEffect(() => {
    if (!host.current) return;
    registerOpener();
    registerRunLens();
    const s = getState().settings;
    const ed = monaco.editor.create(host.current, {
      ...editorOptions(s),
      model: null,
      theme: editorThemeName(s),
      automaticLayout: true,
    });
    attachEditor(ed);
    const smallFixes = installSmallFixes(ed);
    let cursorTimer = 0;
    const subs = [
      ed.onDidChangeCursorSelection((e) => {
        clearTimeout(cursorTimer);
        cursorTimer = window.setTimeout(() => {
          const model = ed.getModel();
          const sel = e.selection;
          setState({
            cursor: {
              line: sel.positionLineNumber,
              col: sel.positionColumn,
              sel: model ? model.getValueLengthInRange(sel) : 0,
            },
          });
        }, 60);
      }),
      ed.onDidBlurEditorText(() => {
        const st = getState();
        if (st.settings.autoSave === "onFocusChange" && st.active && st.tabs.find((t) => t.id === st.active)?.dirty) {
          void saveDoc(st.active, { auto: true });
        }
      }),
    ];
    return () => {
      subs.forEach((d) => d.dispose());
      smallFixes.dispose();
      attachEditor(null);
      ed.dispose();
    };
  }, []);

  useEffect(() => {
    const ed = getEditor();
    if (!ed) return;
    ed.updateOptions(editorOptions(settings));
    monaco.editor.setTheme(editorThemeName(settings));
    for (const m of monaco.editor.getModels()) m.updateOptions({ tabSize: settings.tabSize });
  }, [settings]);

  const showEditor = hasTabs && !!active && !isSpecial(active);

  return (
    <div className="editor-area">
      <Tabs />
      {showEditor && <Breadcrumbs />}
      <div className="editor-body">
        <div ref={host} className="monaco-host" style={{ display: showEditor ? "block" : "none" }} />
        {active === WELCOME_TAB && <WelcomePage />}
        {active === SETTINGS_TAB && <SettingsPage />}
        {active?.startsWith(VIEW_PREFIX) && <FileViewer path={active.slice(VIEW_PREFIX.length)} />}
        {!hasTabs && <Watermark />}
      </div>
    </div>
  );
}
