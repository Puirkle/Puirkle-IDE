import { useEffect, useLayoutEffect, useRef, useState } from "react";

export type MenuItem = { label: string; icon?: string; key?: string; run: () => unknown; disabled?: boolean } | "-";

export function ContextMenu(props: { x: number; y: number; items: MenuItem[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ x: props.x, y: props.y });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    setPos({ x: Math.min(props.x, window.innerWidth - r.width - 4), y: Math.min(props.y, window.innerHeight - r.height - 4) });
  }, [props.x, props.y]);
  useEffect(() => {
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) props.onClose(); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && props.onClose();
    window.addEventListener("mousedown", close);
    window.addEventListener("keydown", esc);
    window.addEventListener("blur", props.onClose);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("keydown", esc);
      window.removeEventListener("blur", props.onClose);
    };
  }, [props.onClose]);
  return (
    <div className="menu-dropdown context-menu" ref={ref} style={{ left: pos.x, top: pos.y }}>
      {props.items.map((it, i) =>
        it === "-" ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button key={i} className="menu-item" disabled={it.disabled} onClick={() => { props.onClose(); it.run(); }}>
            <span>{it.icon && <i className={`codicon codicon-${it.icon}`} />} {it.label}</span>
            <span className="menu-key">{it.key ?? ""}</span>
          </button>
        ),
      )}
    </div>
  );
}
