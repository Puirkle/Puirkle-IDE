// Small UI building blocks shared by the native tool windows.
import type { ReactNode } from "react";

export function Btn(props: { icon?: string; label?: string; title?: string; onClick: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <button
      className={`btn small ${props.primary ? "primary" : ""}`}
      title={props.title ?? props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    >
      {props.icon && <i className={`codicon codicon-${props.icon}`} />}
      {props.label}
    </button>
  );
}

export function IconBtn(props: { icon: string; title: string; onClick: () => void; className?: string }) {
  return (
    <button
      className={`icon-btn ${props.className ?? ""}`}
      title={props.title}
      onClick={(e) => {
        e.stopPropagation();
        props.onClick();
      }}
    >
      <i className={`codicon codicon-${props.icon}`} />
    </button>
  );
}

export function Section(props: { title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="tw-section">
      <h4 style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <span style={{ flex: 1 }}>{props.title}</span>
        {props.right}
      </h4>
      {props.children}
    </div>
  );
}

export function Row(props: { icon?: string; label: ReactNode; detail?: ReactNode; onClick?: () => void; actions?: ReactNode; indent?: number; title?: string }) {
  return (
    <div className="tw-row" style={{ paddingLeft: 12 + (props.indent ?? 0) * 14, cursor: props.onClick ? "pointer" : "default" }} onClick={props.onClick} title={props.title}>
      {props.icon && <i className={`codicon codicon-${props.icon}`} />}
      <span className="grow">{props.label}</span>
      {props.detail != null && <span className="tw-tag">{props.detail}</span>}
      {props.actions}
    </div>
  );
}

export function Empty(props: { children: ReactNode }) {
  return <div className="tw-empty">{props.children}</div>;
}

export function Loading() {
  return (
    <div className="tw-empty">
      <i className="codicon codicon-loading codicon-modifier-spin" /> Loading…
    </div>
  );
}
