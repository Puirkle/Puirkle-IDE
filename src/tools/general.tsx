// Tool windows shared by every edition: TODO list.
import { useMemo, useState } from "react";
import { registerTool } from "../editions";
import { api, basename, relativeTo, type SearchHit } from "../ipc";
import { useStore } from "../store";
import { openFile } from "../workspace";
import { useLive } from "./nativeUtil";
import { Empty, IconBtn, Loading } from "./nativeUi";

const TAGS = ["TODO", "FIXME", "HACK", "XXX", "BUG"] as const;
type Tag = (typeof TAGS)[number];
const TAG_COLOR: Record<Tag, string> = { TODO: "#4fc1ff", FIXME: "#f14c4c", HACK: "#cca700", XXX: "#c586c0", BUG: "#f14c4c" };
// A tag inside a comment (//, #, /*, *, <!--, --, ;, ').
const PATTERN = "(//|#|/\*|^\s*\*|<!--|--|;|')[^\n]*?\b(TODO|FIXME|HACK|XXX|BUG)\b";

interface Item { path: string; line: number; col: number; tag: Tag; text: string }

function toItem(h: SearchHit): Item | null {
  const m = /\b(TODO|FIXME|HACK|XXX|BUG)\b[:\s(]*(.*)$/.exec(h.text);
  if (!m) return null;
  const text = m[2].replace(/\*\/\s*$|-->\s*$/, "").trim();
  return { path: h.path, line: h.line, col: h.text.indexOf(m[1]) + 1, tag: m[1] as Tag, text };
}

function TodoTool() {
  const root = useStore((s) => s.root);
  const { data, loading } = useLive(async () => {
    if (!root) return null;
    const hits = await api.search(root, PATTERN, true, true, false).catch(() => [] as SearchHit[]);
    return hits.map(toItem).filter((x): x is Item => !!x);
  }, [root], 600);
  const [off, setOff] = useState<Set<Tag>>(new Set());
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [filter, setFilter] = useState("");

  const groups = useMemo(() => {
    const m = new Map<string, Item[]>();
    const f = filter.toLowerCase();
    for (const it of data ?? []) {
      if (off.has(it.tag)) continue;
      if (f && !it.text.toLowerCase().includes(f) && !it.path.toLowerCase().includes(f)) continue;
      m.set(it.path, [...(m.get(it.path) ?? []), it]);
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [data, off, filter]);

  if (!root) return <Empty>Open a folder to collect TODO comments.</Empty>;
  if (data === undefined) return <Loading />;
  const counts = Object.fromEntries(TAGS.map((t) => [t, (data ?? []).filter((i) => i.tag === t).length])) as Record<Tag, number>;
  const shown = groups.reduce((n, [, l]) => n + l.length, 0);

  return (
    <>
      <div className="tw-toolbar">
        {TAGS.map((t) => (
          <button
            key={t}
            className="tw-tag"
            style={{ border: "none", cursor: "pointer", opacity: off.has(t) ? 0.4 : 1, background: `color-mix(in srgb, ${TAG_COLOR[t]} 25%, transparent)`, color: "var(--fg)" }}
            title={off.has(t) ? `Show ${t}` : `Hide ${t}`}
            onClick={() => { const n = new Set(off); n.has(t) ? n.delete(t) : n.add(t); setOff(n); }}
          >
            {t} {counts[t]}
          </button>
        ))}
        <span style={{ flex: 1 }} />
        {loading && <i className="codicon codicon-loading codicon-modifier-spin" />}
        <IconBtn icon="collapse-all" title="Collapse all" onClick={() => setCollapsed(Object.fromEntries(groups.map(([p]) => [p, true])))} />
      </div>
      <div className="tw-section" style={{ paddingTop: 4, paddingBottom: 4 }}>
        <input className="tw-input" placeholder="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} />
      </div>
      {groups.map(([path, items]) => (
        <div key={path}>
          <div className="tw-row" style={{ cursor: "pointer" }} onClick={() => setCollapsed({ ...collapsed, [path]: !collapsed[path] })} title={path}>
            <i className={`codicon codicon-chevron-${collapsed[path] ? "right" : "down"}`} />
            <span className="grow">
              <b>{basename(path)}</b> <span style={{ color: "var(--fg-muted)" }}>{relativeTo(root, path).slice(0, -basename(path).length).replace(/[\/]$/, "")}</span>
            </span>
            <span className="tw-tag">{items.length}</span>
          </div>
          {!collapsed[path] &&
            items.map((it) => (
              <div
                key={it.line + ":" + it.col}
                className="tw-row"
                style={{ paddingLeft: 30, cursor: "pointer" }}
                onClick={() => openFile(it.path, { line: it.line, col: it.col })}
                title={`${it.tag}: ${it.text}`}
              >
                <span style={{ color: TAG_COLOR[it.tag], fontWeight: 600, fontSize: 11, minWidth: 40 }}>{it.tag}</span>
                <span className="grow">{it.text || <i style={{ color: "var(--fg-muted)" }}>(no text)</i>}</span>
                <span style={{ color: "var(--fg-muted)", fontSize: 11 }}>{it.line}</span>
              </div>
            ))}
        </div>
      ))}
      {!shown && <Empty>{data?.length ? "Nothing matches the current filter." : "No TODO, FIXME, HACK, XXX or BUG comments. Nice and tidy!"}</Empty>}
    </>
  );
}

registerTool({ id: "todo", title: "TODO", icon: "checklist", component: TodoTool });
