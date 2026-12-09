import { useMemo, useState } from "react";
import { useStore, getState } from "../store";
import { api, basename, dirname, relativeTo, type SearchHit } from "../ipc";
import { openFile } from "../workspace";
import { folderOf } from "../project";

/** Folder-relative location; prefixed with the folder name when several folders are open. */
function searchLocation(path: string, root: string): string {
  const f = folderOf(path) ?? root;
  const dir = dirname(path);
  const rel = dir.toLowerCase() === f.toLowerCase() ? "" : relativeTo(f, dir);
  return getState().folders.length > 1 ? `${basename(f)}${rel ? " · " + rel : ""}` : rel;
}
import { fileIcon } from "./fileIcons";

export function SearchView() {
  const root = useStore((s) => s.root);
  const [q, setQ] = useState("");
  const [regex, setRegex] = useState(false);
  const [cs, setCs] = useState(false);
  const [ww, setWw] = useState(false);
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const run = async (query = q) => {
    if (!root || !query) return setHits(null);
    setBusy(true);
    setError(null);
    try {
      const { folders } = getState();
      const roots = folders.length ? folders : [root];
      setHits((await Promise.all(roots.map((r) => api.search(r, query, regex, cs, ww)))).flat());
    } catch (e) {
      setError(String(e));
      setHits(null);
    }
    setBusy(false);
  };

  const groups = useMemo(() => {
    const m = new Map<string, SearchHit[]>();
    for (const h of hits ?? []) {
      if (!m.has(h.path)) m.set(h.path, []);
      m.get(h.path)!.push(h);
    }
    return [...m.entries()];
  }, [hits]);

  const toggle = (on: boolean, set: (v: boolean) => void) => () => { set(!on); setTimeout(() => run(), 0); };

  return (
    <div className="view">
      <h2 className="view-title">Search</h2>
      <div className="search-box">
        <div className="input-wrap">
          <input
            id="search-input"
            placeholder="Search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && run()}
            spellCheck={false}
          />
          <button className={`opt ${cs ? "on" : ""}`} title="Match Case" onClick={toggle(cs, setCs)}><i className="codicon codicon-case-sensitive" /></button>
          <button className={`opt ${ww ? "on" : ""}`} title="Match Whole Word" onClick={toggle(ww, setWw)}><i className="codicon codicon-whole-word" /></button>
          <button className={`opt ${regex ? "on" : ""}`} title="Use Regular Expression" onClick={toggle(regex, setRegex)}><i className="codicon codicon-regex" /></button>
        </div>
      </div>
      {!root && <div className="empty-hint">Open a folder to search.</div>}
      {error && <div className="empty-hint error">{error}</div>}
      {busy && <div className="progress-bar" />}
      {hits && (
        <div className="empty-hint">
          {hits.length === 0 ? "No results found." : `${hits.length}${hits.length >= 5000 ? "+" : ""} results in ${groups.length} files`}
        </div>
      )}
      <div className="tree scroll">
        {groups.map(([path, list]) => {
          const fi = fileIcon(path);
          const isCol = collapsed.has(path);
          return (
            <div key={path}>
              <div className="tree-row" onClick={() => setCollapsed((c) => { const n = new Set(c); n.has(path) ? n.delete(path) : n.add(path); return n; })}>
                <i className={`codicon codicon-chevron-${isCol ? "right" : "down"} twisty`} />
                <i className={`codicon codicon-${fi.icon} ficon`} style={{ color: fi.color }} />
                <span className="tree-label">{basename(path)}</span>
                <span className="tree-detail">{root ? searchLocation(path, root) : ""}</span>
                <span className="count-badge">{list.length}</span>
              </div>
              {!isCol &&
                list.map((h, i) => {
                  const start = Math.max(0, h.col - 1 - 30);
                  const pre = h.text.slice(start, h.col - 1);
                  const match = h.text.slice(h.col - 1, h.col - 1 + h.len);
                  const post = h.text.slice(h.col - 1 + h.len, h.col - 1 + h.len + 80);
                  return (
                    <div key={i} className="tree-row hit" style={{ paddingLeft: 36 }} onClick={() => openFile(h.path, { line: h.line, col: h.col, endCol: h.col + h.len, preview: true })}>
                      <span className="hit-text">
                        {start > 0 && "…"}
                        {pre.trimStart()}
                        <mark>{match}</mark>
                        {post}
                      </span>
                    </div>
                  );
                })}
            </div>
          );
        })}
      </div>
    </div>
  );
}
