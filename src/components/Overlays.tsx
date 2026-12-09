import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useOverlay, closeOverlay, finishOverlay, type QuickItem, type Overlay } from "../dialogs";
import { fuzzyFilter } from "../commands";

export function Overlays() {
  const ov = useOverlay();
  if (!ov) return null;
  if (ov.kind === "confirm") return <Confirm ov={ov} />;
  if (ov.kind === "custom") return <>{ov.render((v) => finishOverlay(v))}</>;
  return <QuickInput key={ov.kind + (ov.kind === "pick" ? ov.placeholder : ov.placeholder)} ov={ov} />;
}

function Confirm({ ov }: { ov: Extract<Overlay, { kind: "confirm" }> }) {
  const first = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    first.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); closeOverlay(); }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return (
    <div className="overlay-backdrop modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeOverlay()}>
      <div className="modal" role="dialog">
        <div className="modal-body">
          <i className="codicon codicon-warning modal-icon" />
          <div>
            <div className="modal-title">{ov.title}</div>
            {ov.detail && <div className="modal-detail">{ov.detail}</div>}
          </div>
        </div>
        <div className="modal-buttons">
          {ov.buttons.map((b, i) => (
            <button key={b} ref={i === 0 ? first : undefined} className={`btn ${i === 0 ? "primary" : ""}`} onClick={() => finishOverlay(b)}>
              {b}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const ROW_H = 24;

function QuickInput({ ov }: { ov: Extract<Overlay, { kind: "pick" | "input" }> }) {
  const isPick = ov.kind === "pick";
  const [value, setValue] = useState(isPick ? ov.initial ?? "" : ov.value ?? "");
  const [items, setItems] = useState<QuickItem[]>([]);
  const [activeIdx, setActiveIdx] = useState(0);
  const [loading, setLoading] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const seq = useRef(0);

  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.focus();
    if (ov.kind === "input" && ov.selection) el.setSelectionRange(ov.selection[0], ov.selection[1]);
    else el.select();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Compute items for the current query (async-safe: only the latest result wins).
  useEffect(() => {
    if (ov.kind !== "pick") return;
    const my = ++seq.current;
    const src = ov.items;
    if (Array.isArray(src)) {
      const q = value.trim().toLowerCase();
      setItems(q ? fuzzyFilter(src, q, (i) => `${i.label} ${i.description ?? ""}`) : src);
      setActiveIdx(0);
      return;
    }
    setLoading(true);
    Promise.resolve(src(value))
      .then((r) => {
        if (my !== seq.current) return;
        setItems(r ?? []);
        setActiveIdx(0);
      })
      .catch(() => my === seq.current && setItems([]))
      .finally(() => my === seq.current && setLoading(false));
  }, [value, ov]);

  useEffect(() => {
    list.current?.querySelector(".qi-row.active")?.scrollIntoView({ block: "nearest" });
  }, [activeIdx]);

  const error = ov.kind === "input" && ov.validate ? ov.validate(value) : null;

  const accept = (idx = activeIdx) => {
    if (ov.kind === "pick") {
      const it = items[idx];
      if (it) finishOverlay(it);
    } else if (!error) finishOverlay(value);
  };

  const onKey = (e: React.KeyboardEvent) => {
    const page = 12;
    switch (e.key) {
      case "Escape": e.preventDefault(); closeOverlay(); break;
      case "Enter": e.preventDefault(); accept(); break;
      case "ArrowDown": e.preventDefault(); setActiveIdx((i) => (items.length ? (i + 1) % items.length : 0)); break;
      case "ArrowUp": e.preventDefault(); setActiveIdx((i) => (items.length ? (i - 1 + items.length) % items.length : 0)); break;
      case "PageDown": e.preventDefault(); setActiveIdx((i) => Math.min(items.length - 1, i + page)); break;
      case "PageUp": e.preventDefault(); setActiveIdx((i) => Math.max(0, i - page)); break;
    }
    e.stopPropagation();
  };

  return (
    <div className="overlay-backdrop" onMouseDown={(e) => e.target === e.currentTarget && closeOverlay()}>
      <div className="quick-input" onKeyDown={onKey}>
        {ov.kind === "input" && ov.prompt && <div className="qi-prompt">{ov.prompt}</div>}
        <div className={`qi-box ${error && value ? "invalid" : ""}`}>
          <input
            ref={input}
            value={value}
            placeholder={ov.placeholder}
            spellCheck={false}
            onChange={(e) => setValue(e.target.value)}
          />
        </div>
        {ov.kind === "input" && error && value && <div className="qi-error">{error}</div>}
        {ov.kind === "input" && !error && <div className="qi-hint">Press Enter to confirm or Escape to cancel</div>}
        {loading && <div className="qi-progress" />}
        {isPick && (
          <div className="qi-list" ref={list} style={{ maxHeight: ROW_H * 14 }}>
            {items.length === 0 && !loading && <div className="qi-empty">{value ? "No matching results" : "Start typing to search"}</div>}
            {items.map((it, i) => (
              <div
                key={i}
                className={`qi-row ${i === activeIdx ? "active" : ""}`}
                onMouseMove={() => setActiveIdx(i)}
                onMouseDown={(e) => { e.preventDefault(); accept(i); }}
              >
                {it.icon && <i className={`codicon codicon-${it.icon} qi-icon`} />}
                <span className="qi-label">{it.label}</span>
                {it.description && <span className="qi-desc">{it.description}</span>}
                {it.detail && <span className="qi-detail">{it.detail}</span>}
                {it.keybinding && <span className="qi-key">{it.keybinding.split(" ").map((k, j) => <kbd key={j}>{k}</kbd>)}</span>}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
