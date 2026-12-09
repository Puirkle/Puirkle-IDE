import { useStore } from "../store";
import { Explorer } from "./Explorer";
import { SearchView } from "./SearchView";
import { RunView } from "./RunView";
import { LanguagesView } from "./LanguagesView";
import { ExtensionsView } from "./ExtensionsView";

export function SideBar() {
  const view = useStore((s) => s.sidebar);
  switch (view) {
    case "explorer":
      return <Explorer />;
    case "search":
      return <SearchView />;
    case "run":
      return <RunView />;
    case "languages":
      return <LanguagesView />;
    case "extensions":
      return <ExtensionsView />;
  }
}

export function SectionHeader(props: { title: string; open: boolean; onToggle: () => void; actions?: React.ReactNode }) {
  return (
    <div className="section-header" onClick={props.onToggle}>
      <i className={`codicon codicon-chevron-${props.open ? "down" : "right"}`} />
      <span className="section-title">{props.title}</span>
      <div className="section-actions" onClick={(e) => e.stopPropagation()}>
        {props.actions}
      </div>
    </div>
  );
}

export function IconBtn(props: { icon: string; title: string; onClick: () => void; className?: string }) {
  return (
    <button className={`icon-btn ${props.className ?? ""}`} title={props.title} onClick={props.onClick}>
      <i className={`codicon codicon-${props.icon}`} />
    </button>
  );
}
