import { useEffect, useRef, useState } from "react";
import { useStore, setState, getState, updateSettings } from "./store";
import { enterSpace, type SpaceId } from "./spaces";
import { defineEditorThemes } from "./monacoSetup";

/** Text colour for a filled accent surface: dark ink unless the accent is dark enough for white (WCAG AA). */
function inkOn(hex: string): string {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const L = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return (1.05 / (L + 0.05)) >= 4.5 ? "#ffffff" : "#1a1917";
}
import { api } from "./ipc";
import { lsp } from "./lsp/manager";
import { installKeybindings } from "./commands";
import { addFolder, openFolder, restoreWorkspace, showWelcome } from "./project";
import { openFile, SETTINGS_TAB } from "./workspace";
import { refitTerminals } from "./terminals";
import { registerSnippets } from "./snippets";
import { registerSpellActions } from "./spell";
import { registerJavaQuickFixes } from "./javaQuickFixes";
import { registerAbbreviations } from "./abbrev";
import { startLiveConfig } from "./liveConfig";
import { loadExtensions } from "./extensions/manager";
import { TitleBar } from "./components/TitleBar";
import { ActivityBar } from "./components/ActivityBar";
import { SideBar } from "./components/SideBar";
import { EditorArea } from "./components/EditorArea";
import { Panel } from "./components/Panel";
import { StatusBar } from "./components/StatusBar";
import { Overlays } from "./components/Overlays";
import { Toasts } from "./components/Toasts";
import { LanguageSetup } from "./components/LanguageSetup";
import { JavaVersionPicker } from "./components/JavaVersionPicker";
import { ToolStrip, ToolWindowHost } from "./components/ToolStrip";
import { useEdition } from "./editions";
import "./tools";
import { LearnView } from "./learning/LearnView";
import { registerAi } from "./ai/inline";
import { setLearn, useLearn } from "./learning/state";

function useDrag(onMove: (dx: number, dy: number) => void) {
  return (e: React.MouseEvent) => {
    e.preventDefault();
    let lx = e.clientX;
    let ly = e.clientY;
    const move = (ev: MouseEvent) => {
      onMove(ev.clientX - lx, ev.clientY - ly);
      lx = ev.clientX;
      ly = ev.clientY;
    };
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      document.body.classList.remove("dragging");
      refitTerminals();
    };
    document.body.classList.add("dragging");
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  };
}

export function App() {
  const theme = useStore((s) => s.settings.theme);
  const sidebarOpen = useStore((s) => s.sidebarOpen);
  const panelOpen = useStore((s) => s.panelOpen);
  const zen = useStore((s) => s.zen);
  const learning = useLearn((s) => s.open);
  const activeTab = useStore((s) => s.active);
  const edition = useEdition();
  const [sideW, setSideW] = useState(() => Number(localStorage.getItem("puirkle.sideW")) || 280);
  const [panelH, setPanelH] = useState(() => Number(localStorage.getItem("puirkle.panelH")) || 260);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    installKeybindings();
    registerSnippets();
    registerJavaQuickFixes();
    registerSpellActions();
    registerAbbreviations();
    startLiveConfig();
    registerAi();
    void import("./ai/mcp").then((m) => m.startMcp());
    void import("./ai/chatContext").then((m) => m.trackEditorCopies());
    window.addEventListener("puirkle:open-ai-settings", async () => {
      await openFile(SETTINGS_TAB);
      setTimeout(() => document.getElementById("ai-settings")?.scrollIntoView({ behavior: "smooth", block: "start" }), 80);
    });
    void loadExtensions();
    void import("./updater").then((m) => m.startUpdateCheck());
    (async () => {
      const jdks = await api.detectJdks().catch(() => []);
      setState({ jdks });
      await lsp.init();
      const args = await api.startupPaths().catch(() => [] as string[]);
      if (args.length) {
        for (const arg of args) {
          const isDir = await api.listDir(arg).then(() => true).catch(() => false);
          if (!isDir) await openFile(arg);
          else if (!getState().root) await openFolder(arg);
          else await addFolder(arg);
        }
      } else if (!getState().root && !(await restoreWorkspace())) {
        showWelcome();
      }
      // Dev-only screenshot states: ?theme=light&space=build&file=src/com/example/Main.java
      if (import.meta.env.DEV) {
        const q = new URLSearchParams(location.search);
        const t = q.get("theme");
        if (t === "light" || t === "dark") updateSettings({ theme: t });
        const f = q.get("file");
        if (f && getState().root) await openFile(getState().root + "\\" + f.replace(/\//g, "\\"));
        const sp = q.get("space");
        if (sp) enterSpace(sp as SpaceId);
        if (q.has("quiet")) setTimeout(() => setState({ toasts: [] }), 1200);
      }
    })();
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    refitTerminals();
  }, [theme]);

  // Each edition has its own accent colour (title pill, status bar, buttons) — applied live.
  useEffect(() => {
    const r = document.documentElement.style;
    r.setProperty("--accent", edition.accent);
    r.setProperty("--accent-ink", inkOn(edition.accent));
    defineEditorThemes(edition.accent);
    document.title = `${edition.product}`;
  }, [edition]);

  // Opening a file (Ctrl+P, a link, an error) leaves the Learn space.
  const lastTab = useRef(activeTab);
  useEffect(() => {
    if (activeTab !== lastTab.current && learning) setLearn({ open: false });
    lastTab.current = activeTab;
  }, [activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => localStorage.setItem("puirkle.sideW", String(sideW)), [sideW]);
  useEffect(() => localStorage.setItem("puirkle.panelH", String(panelH)), [panelH]);

  const dragSide = useDrag((dx) => setSideW((w) => Math.max(170, Math.min(700, w + dx))));
  const dragPanel = useDrag((_dx, dy) => setPanelH((h) => Math.max(100, Math.min(window.innerHeight - 200, h - dy))));

  return (
    <div className={`app ${zen ? "zen" : ""}`}>
      <TitleBar />
      <div className="main">
        {!zen && <ActivityBar />}
        <div className="canvas">
          {sidebarOpen && !zen && !learning && (
            <>
              <section className="tile sidebar" style={{ width: sideW }}>
                <SideBar />
              </section>
              <div className="sash sash-v" onMouseDown={dragSide} />
            </>
          )}
          <div className="canvas-col center">
            <section className="tile editor-tile" style={learning ? { display: "none" } : undefined}>
              <EditorArea />
            </section>
            {learning && (
              <section className="tile editor-tile">
                <LearnView />
              </section>
            )}
            {panelOpen && !zen && (
              <>
                <div className="sash sash-h" onMouseDown={dragPanel} />
                <section className="tile panel" style={{ height: panelH }}>
                  <Panel />
                </section>
              </>
            )}
          </div>
          {!zen && <ToolWindowHost />}
        </div>
        {!zen && <ToolStrip />}
      </div>
      <StatusBar />
      <Overlays />
      <LanguageSetup />
      <JavaVersionPicker />
      <Toasts />
    </div>
  );
}
