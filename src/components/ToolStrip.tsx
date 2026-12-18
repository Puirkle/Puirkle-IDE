// Right tool belt (the edition's tools, labelled) and the tool tile it opens on the canvas.
import { useEffect, useState } from "react";
import { useStore, setState } from "../store";
import { getTool, useEdition } from "../editions";
import { refitTerminals } from "../terminals";
import { useAiConfig } from "../ai/config";
import { useChats } from "../ai/chatSessions";

/** The edition's tools, plus AI Chat once an AI is connected or an agent (Antigravity) was used. */
function useBeltTools(): string[] {
  const edition = useEdition();
  const ai = useAiConfig();
  const agentUsed = useChats().sessions.some((s) => s.agent);
  return ai.enabled || agentUsed ? ["ai.chat", ...edition.tools] : edition.tools;
}
import "./toolstrip.css";

export function ToolStrip() {
  const edition = useEdition();
  const open = useStore((s) => s.rightTool);
  const tools = useBeltTools().map(getTool).filter(Boolean);
  if (!tools.length) return null;
  return (
    <nav className="belt right" aria-label={`${edition.short} tools`}>
      {tools.map((t) => (
        <button
          key={t!.id}
          className={`belt-item ${open === t!.id ? "on" : ""}`}
          title={t!.title}
          aria-pressed={open === t!.id}
          onClick={() => setState({ rightTool: open === t!.id ? null : t!.id })}
        >
          <i className={`codicon codicon-${t!.icon}`} />
          <span>{t!.label ?? t!.title}</span>
        </button>
      ))}
    </nav>
  );
}

export function ToolWindowHost() {
  const open = useStore((s) => s.rightTool);
  const edition = useEdition();
  const [width, setWidth] = useState(() => Number(localStorage.getItem("puirkle.toolW")) || 340);
  useEffect(() => localStorage.setItem("puirkle.toolW", String(width)), [width]);
  // Close a tool that doesn't belong to the current edition.
  useEffect(() => {
    if (open && !edition.tools.includes(open)) setState({ rightTool: null });
  }, [edition.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const tool = open ? getTool(open) : undefined;
  if (!tool) return null;
  const Comp = tool.component;
  const drag = (e: React.MouseEvent) => {
    e.preventDefault();
    let last = e.clientX;
    const move = (ev: MouseEvent) => {
      const dx = last - ev.clientX;
      last = ev.clientX;
      setWidth((w) => Math.max(220, Math.min(900, w + dx)));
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
  return (
    <>
      <div className="sash sash-v" onMouseDown={drag} />
      <section className="tile toolwindow" style={{ width }} aria-label={tool.title}>
        <div className="tw-header">
          <i className={`codicon codicon-${tool.icon}`} />
          <span className="tw-title">{tool.title}</span>
          <button className="icon-btn" title="Close tile" aria-label={`Close ${tool.title}`} onClick={() => setState({ rightTool: null })}>
            <i className="codicon codicon-close" />
          </button>
        </div>
        <div className="tw-body">
          <Comp />
        </div>
      </section>
    </>
  );
}
