// Call Hierarchy and Type Hierarchy tool windows. Generic: they work with any language server
// that supports textDocument/prepareCallHierarchy or textDocument/prepareTypeHierarchy.
import { useCallback, useEffect, useRef, useState } from "react";
import { registerTool } from "../editions";
import { useStore } from "../store";
import { getEditor, openFile } from "../workspace";
import { lsp } from "../lsp/manager";
import { docUri, fromPos, uriToPathOrId, type LRange } from "../lsp/convert";
import { symbolIcon } from "../commands";
import { basename } from "../ipc";

interface HItem {
  name: string;
  kind: number;
  detail?: string;
  uri: string;
  range: LRange;
  selectionRange: LRange;
  data?: unknown;
}

interface HNode {
  item: HItem;
  /** Where to jump when clicked (call site for incoming calls). */
  jump?: { uri: string; range: LRange };
  children?: HNode[];
  expanded: boolean;
  loading: boolean;
  error?: string;
}

type Mode = "call" | "type";
type Dir = "in" | "out"; // incoming/outgoing calls, or supertypes/subtypes

const LABELS: Record<Mode, Record<Dir, string>> = {
  call: { in: "Callers", out: "Callees" },
  type: { in: "Supertypes", out: "Subtypes" },
};

function activeTarget() {
  const ed = getEditor();
  const model = ed?.getModel();
  const pos = ed?.getPosition();
  if (!ed || !model || !pos) return null;
  return { model, pos, client: lsp.clientForModel(model) };
}

function supports(mode: Mode, caps: any): boolean {
  return mode === "call" ? !!caps?.callHierarchyProvider : !!caps?.typeHierarchyProvider;
}

async function fetchChildren(mode: Mode, dir: Dir, item: HItem): Promise<HNode[]> {
  const t = activeTarget();
  const client = t?.client;
  if (!client) return [];
  const mk = (it: HItem, jump?: HNode["jump"]): HNode => ({ item: it, jump, expanded: false, loading: false });
  if (mode === "call") {
    if (dir === "in") {
      const res: any[] = (await client.request("callHierarchy/incomingCalls", { item }, undefined, 30000)) ?? [];
      return res.map((c) => mk(c.from, c.fromRanges?.[0] ? { uri: c.from.uri, range: c.fromRanges[0] } : undefined));
    }
    const res: any[] = (await client.request("callHierarchy/outgoingCalls", { item }, undefined, 30000)) ?? [];
    return res.map((c) => mk(c.to));
  }
  const res: HItem[] = (await client.request(dir === "in" ? "typeHierarchy/supertypes" : "typeHierarchy/subtypes", { item }, undefined, 30000)) ?? [];
  return res.map((it) => mk(it));
}

function HierarchyView({ mode }: { mode: Mode }) {
  const [dir, setDir] = useState<Dir>(mode === "call" ? "in" : "out");
  const [follow, setFollow] = useState(true);
  const [roots, setRoots] = useState<HNode[]>([]);
  const [status, setStatus] = useState<string>("Put the cursor on a method or class.");
  const [busy, setBusy] = useState(false);
  const [, bump] = useState(0);
  const rerender = () => bump((n) => n + 1);
  const lastKey = useRef("");
  const cursor = useStore((s) => s.cursor);
  const active = useStore((s) => s.active);
  const serverState = useStore((s) => s.serverState);

  const expand = useCallback(
    async (n: HNode, d: Dir = dir) => {
      if (n.children) {
        n.expanded = !n.expanded;
        rerender();
        return;
      }
      n.loading = true;
      n.expanded = true;
      rerender();
      try {
        n.children = await fetchChildren(mode, d, n.item);
      } catch (e) {
        n.error = String(e);
        n.children = [];
      }
      n.loading = false;
      rerender();
    },
    [dir, mode],
  );

  const show = useCallback(
    async (manual: boolean, d: Dir = dir) => {
      const t = activeTarget();
      if (!t) {
        if (manual) setStatus("Open a file and put the cursor on a symbol.");
        return;
      }
      const word = t.model.getWordAtPosition(t.pos);
      const key = `${t.model.uri.toString()}|${word?.word}|${t.pos.lineNumber}:${word?.startColumn}|${d}`;
      if (!manual && (!word || key === lastKey.current)) return;
      if (!t.client) {
        if (manual || !roots.length) setStatus("No language server is running for this file yet.");
        return;
      }
      if (!supports(mode, t.client.caps)) {
        setStatus(`The ${t.client.serverId} language server doesn't support ${mode === "call" ? "call" : "type"} hierarchy.`);
        setRoots([]);
        return;
      }
      lastKey.current = key;
      setBusy(true);
      try {
        const method = mode === "call" ? "textDocument/prepareCallHierarchy" : "textDocument/prepareTypeHierarchy";
        const items: HItem[] = (await t.client.request(method, { textDocument: { uri: docUri(t.model) }, position: fromPos(t.pos) }, undefined, 20000)) ?? [];
        if (!items.length) {
          if (manual) {
            setRoots([]);
            setStatus(`No ${mode === "call" ? "method or function" : "type"} at the cursor.`);
          }
          return;
        }
        const nodes: HNode[] = items.map((item) => ({ item, expanded: false, loading: false }));
        setRoots(nodes);
        setStatus("");
        for (const n of nodes) void expand(n, d);
      } catch (e) {
        if (manual) setStatus(String(e));
      } finally {
        setBusy(false);
      }
    },
    [dir, expand, mode, roots.length],
  );

  // Follow the cursor (debounced).
  useEffect(() => {
    if (!follow) return;
    const h = setTimeout(() => void show(false), 700);
    return () => clearTimeout(h);
  }, [cursor, active, follow, serverState]); // eslint-disable-line react-hooks/exhaustive-deps

  const switchDir = (d: Dir) => {
    setDir(d);
    // Re-root the current tree in the new direction.
    const nodes = roots.map((r) => ({ item: r.item, expanded: false, loading: false }) as HNode);
    setRoots(nodes);
    lastKey.current = lastKey.current.replace(/\|(in|out)$/, `|${d}`);
    for (const n of nodes) void expandDir(n, d);
  };
  const expandDir = (n: HNode, d: Dir) => {
    n.loading = true;
    n.expanded = true;
    rerender();
    fetchChildren(mode, d, n.item)
      .then((c) => (n.children = c))
      .catch((e) => {
        n.error = String(e);
        n.children = [];
      })
      .finally(() => {
        n.loading = false;
        rerender();
      });
  };

  const go = (n: HNode) => {
    const target = n.jump ?? { uri: n.item.uri, range: n.item.selectionRange };
    void openFile(uriToPathOrId(target.uri), { line: target.range.start.line + 1, col: target.range.start.character + 1 });
  };

  const renderNode = (n: HNode, depth: number, key: string): React.ReactNode => (
    <div key={key}>
      <div className="tw-row hier-row" style={{ paddingLeft: 8 + depth * 14 }} onClick={() => go(n)} title={`${n.item.name}${n.item.detail ? " — " + n.item.detail : ""}\n${uriToPathOrId(n.item.uri)}`}>
        <i
          className={`codicon codicon-${n.loading ? "loading codicon-modifier-spin" : n.expanded ? "chevron-down" : "chevron-right"}`}
          style={{ opacity: n.children && !n.children.length ? 0.25 : 1 }}
          onClick={(e) => {
            e.stopPropagation();
            void (n.children || n.loading ? expand(n) : expandDir(n, dir));
          }}
        />
        <i className={`codicon codicon-${symbolIcon(n.item.kind)}`} style={{ color: "var(--accent)" }} />
        <span className="grow">
          {n.item.name}
          <span style={{ color: "var(--fg-muted)", marginLeft: 6 }}>{n.item.detail || basename(uriToPathOrId(n.item.uri))}</span>
        </span>
      </div>
      {n.expanded && n.error && <div className="tw-empty" style={{ paddingLeft: 24 + depth * 14 }}>{n.error}</div>}
      {n.expanded && n.children && !n.children.length && !n.error && depth === 0 && (
        <div className="tw-empty" style={{ paddingLeft: 24 + depth * 14, paddingTop: 4, paddingBottom: 4 }}>
          No {LABELS[mode][dir].toLowerCase()}.
        </div>
      )}
      {n.expanded && n.children?.map((c, i) => renderNode(c, depth + 1, `${key}.${i}`))}
    </div>
  );

  return (
    <>
      <div className="tw-toolbar">
        <button className={`btn small ${dir === "in" ? "primary" : ""}`} onClick={() => switchDir("in")}>
          <i className={`codicon codicon-${mode === "call" ? "call-incoming" : "arrow-up"}`} /> {LABELS[mode].in}
        </button>
        <button className={`btn small ${dir === "out" ? "primary" : ""}`} onClick={() => switchDir("out")}>
          <i className={`codicon codicon-${mode === "call" ? "call-outgoing" : "arrow-down"}`} /> {LABELS[mode].out}
        </button>
        <span style={{ flex: 1 }} />
        <button className="icon-btn" title="Show for symbol at cursor" onClick={() => void show(true)}>
          <i className={`codicon codicon-${busy ? "loading codicon-modifier-spin" : "target"}`} />
        </button>
        <button className={`icon-btn ${follow ? "active" : ""}`} title={follow ? "Following the cursor (click to pin)" : "Pinned (click to follow the cursor)"} onClick={() => setFollow(!follow)}>
          <i className={`codicon codicon-${follow ? "eye" : "pinned"}`} />
        </button>
      </div>
      {status && <div className="tw-empty">{status}</div>}
      <div>{roots.map((r, i) => renderNode(r, 0, String(i)))}</div>
    </>
  );
}

registerTool({ id: "hierarchy.call", title: "Call Hierarchy", icon: "call-incoming", component: () => <HierarchyView mode="call" /> });
registerTool({ id: "hierarchy.type", title: "Type Hierarchy", icon: "type-hierarchy", component: () => <HierarchyView mode="type" /> });
