// Left tool belt: labelled places (project, search, run, languages) and, at the bottom,
// the shared tiles (problems, terminal) plus settings.
import { useStore, setState, getState, type SidebarView, type PanelView } from "../store";
import { t } from "../i18n";
import { openFile, SETTINGS_TAB } from "../workspace";

const places: { id: SidebarView; icon: string; label: string; title: string }[] = [
  { id: "explorer", icon: "files", label: t("belt.project"), title: t("belt.project.hint") },
  { id: "search", icon: "search", label: t("belt.search"), title: t("belt.search.hint") },
  { id: "run", icon: "run-all", label: t("belt.run"), title: t("belt.run.hint") },
  { id: "languages", icon: "extensions", label: t("belt.tools"), title: t("belt.tools.hint") },
  { id: "extensions", icon: "package", label: t("ext.belt"), title: t("ext.belt.hint") },
];

function togglePanel(view: PanelView) {
  const s = getState();
  if (s.panelOpen && s.panel === view) setState({ panelOpen: false });
  else setState({ panelOpen: true, panel: view });
}

export function ActivityBar() {
  const view = useStore((s) => s.sidebar);
  const open = useStore((s) => s.sidebarOpen);
  const panelOpen = useStore((s) => s.panelOpen);
  const panel = useStore((s) => s.panel);
  const errors = useStore((s) => Object.values(s.diagnostics).reduce((n, d) => n + d.diags.filter((x) => x.severity === 1).length, 0));
  const missing = useStore((s) => Object.values(s.serverState).filter((x) => x.state === "error").length);
  return (
    <nav className="belt left" aria-label={t("belt.places")}>
      {places.map((it) => (
        <button
          key={it.id}
          title={it.title}
          aria-pressed={open && view === it.id}
          className={`belt-item ${open && view === it.id ? "on" : ""}`}
          onClick={() => {
            const s = getState();
            if (s.sidebarOpen && s.sidebar === it.id) setState({ sidebarOpen: false });
            else setState({ sidebarOpen: true, sidebar: it.id });
          }}
        >
          <i className={`codicon codicon-${it.icon}`} />
          <span>{it.label}</span>
          {it.id === "languages" && missing > 0 && <em className="badge warn" aria-label={t("belt.serversFailed", { count: missing })}>{missing}</em>}
        </button>
      ))}
      <div className="belt-gap" />
      <button
        className={`belt-item ${panelOpen && panel === "problems" ? "on" : ""}`}
        title={t("belt.problems.hint")}
        aria-pressed={panelOpen && panel === "problems"}
        onClick={() => togglePanel("problems")}
      >
        <i className="codicon codicon-warning" />
        <span>{t("panel.problems")}</span>
        {errors > 0 && <em className="badge" aria-label={t("belt.errors", { count: errors })}>{errors > 99 ? "99+" : errors}</em>}
      </button>
      <button
        className={`belt-item ${panelOpen && panel === "output" ? "on" : ""}`}
        title={t("belt.output.hint")}
        aria-pressed={panelOpen && panel === "output"}
        onClick={() => togglePanel("output")}
      >
        <i className="codicon codicon-output" />
        <span>{t("panel.output")}</span>
      </button>
      <button
        className={`belt-item ${panelOpen && panel === "terminal" ? "on" : ""}`}
        title={t("belt.terminal.hint")}
        aria-pressed={panelOpen && panel === "terminal"}
        onClick={() => togglePanel("terminal")}
      >
        <i className="codicon codicon-terminal" />
        <span>{t("panel.terminal")}</span>
      </button>
      <div className="belt-sep" />
      <button className="belt-item" title={t("belt.settings.hint")} onClick={() => openFile(SETTINGS_TAB)}>
        <i className="codicon codicon-settings-gear" />
        <span>{t("belt.settings")}</span>
      </button>
    </nav>
  );
}
