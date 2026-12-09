import { useCallback, useEffect, useState } from "react";
import { useStore, getState } from "../store";
import { api, basename, extname, type Entry } from "../ipc";
import { openFile, pinTab, getEditor, getDoc } from "../workspace";
import { addFolder, deletePath, folderOf, newFile, newFolder, newJavaClass, openFolder, removeFolder, renamePath, newProject } from "../project";
import { runFile } from "../run";
import { runInTerminal } from "../terminals";
import { fileIcon } from "./fileIcons";
import { ContextMenu, type MenuItem } from "./ContextMenu";
import { IconBtn, SectionHeader } from "./SideBar";
import { lsp } from "../lsp/manager";
import { docUri } from "../lsp/convert";
import { symbolIcon } from "../commands";
import { t } from "../i18n";
import { monaco } from "../monacoSetup";

const children = new Map<string, Entry[]>();

export function Explorer() {
  const root = useStore((s) => s.root);
  const storeFolders = useStore((s) => s.folders);
  const folders = storeFolders.length ? storeFolders : root ? [root] : [];
  const [closedFolders, setClosedFolders] = useState<Set<string>>(() => new Set());
  const version = useStore((s) => s.explorerVersion);
  const active = useStore((s) => s.active);
  const recent = useStore((s) => s.recent);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const [, force] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);
  const [treeOpen, setTreeOpen] = useState(true);
  const [outlineOpen, setOutlineOpen] = useState(true);

  const load = useCallback(async (dir: string) => {
    try {
      children.set(dir, await api.listDir(dir));
    } catch {
      children.delete(dir);
    }
    force((n) => n + 1);
  }, []);

  useEffect(() => {
    for (const f of folders) if (!children.has(f)) void load(f);
  }, [folders.join("|"), load]); // eslint-disable-line react-hooks/exhaustive-deps

  // Refresh every loaded folder when the disk changes.
  useEffect(() => {
    if (!root) return;
    const dirs = [...folders, ...expanded];
    void Promise.all(dirs.map((d) => api.listDir(d).then((e) => children.set(d, e)).catch(() => children.delete(d)))).then(() => force((n) => n + 1));
  }, [version]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => setSelected(active), [active]);

  if (!root) {
    return (
      <div className="view">
        <h2 className="view-title">Project</h2>
        <div className="empty-view">
          <p>You have not yet opened a folder.</p>
          <button className="btn primary wide" onClick={() => openFolder()}>Open Folder</button>
          <button className="btn wide" onClick={newProject}>New Project</button>
          {recent.length > 0 && <p className="muted">Recent</p>}
          {recent.slice(0, 6).map((r) => (
            <a key={r} className="link" title={r} onClick={() => openFolder(r)}>{basename(r)}</a>
          ))}
        </div>
      </div>
    );
  }

  const toggle = (dir: string) => {
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(dir)) n.delete(dir);
      else {
        n.add(dir);
        if (!children.has(dir)) void load(dir);
      }
      return n;
    });
  };

  const isJava = !!getState().project?.kinds.some((k) => k === "maven" || k === "gradle") || true;
  const folderMenu = (dir: string): MenuItem[] => [
    { label: "New File…", icon: "new-file", run: () => newFile(dir) },
    { label: "New Folder…", icon: "new-folder", run: () => newFolder(dir) },
    ...(isJava ? [{ label: "New Java Class…", icon: "symbol-class", run: () => newJavaClass(dir) } as MenuItem] : []),
    "-",
    { label: "Open in Integrated Terminal", icon: "terminal", run: () => runInTerminal(`cd "${dir}"`) },
    { label: "Reveal in File Explorer", icon: "folder-opened", run: () => api.revealInOs(dir) },
    { label: "Copy Path", icon: "copy", run: () => navigator.clipboard.writeText(dir) },
    ...(!folders.includes(dir)
      ? (["-", { label: "Rename…", icon: "edit", key: "F2", run: () => renamePath(dir) }, { label: "Delete", icon: "trash", key: "Delete", run: () => deletePath(dir) }] as MenuItem[])
      : ([
          "-",
          { label: t("explorer.addFolder"), icon: "root-folder", run: () => addFolder() },
          ...(folders.length > 1 ? [{ label: t("explorer.removeFolder"), icon: "close", run: () => removeFolder(dir) }] : []),
        ] as MenuItem[])),
  ];
  const fileMenu = (p: string): MenuItem[] => [
    { label: "Open", icon: "go-to-file", run: () => openFile(p) },
    { label: "Run", icon: "play", run: () => runFile(p) },
    "-",
    { label: "Rename…", icon: "edit", key: "F2", run: () => renamePath(p) },
    { label: "Delete", icon: "trash", key: "Delete", run: () => deletePath(p) },
    "-",
    { label: "Copy Path", icon: "copy", run: () => navigator.clipboard.writeText(p) },
    { label: "Reveal in File Explorer", icon: "folder-opened", run: () => api.revealInOs(p) },
  ];

  const renderDir = (dir: string, depth: number): React.ReactNode => {
    const list = children.get(dir);
    if (!list) return null;
    return list.map((e) => {
      const isOpen = expanded.has(e.path);
      const fi = e.is_dir ? null : fileIcon(e.path);
      const dim = e.is_dir && /^(out|target|build|bin|node_modules|\.gradle|\.idea|\.vscode)$/i.test(e.name);
      return (
        <div key={e.path}>
          <div
            className={`tree-row ${selected === e.path ? "selected" : ""} ${dim ? "dim" : ""}`}
            style={{ paddingLeft: 8 + depth * 12 }}
            tabIndex={0}
            onClick={() => {
              setSelected(e.path);
              if (e.is_dir) toggle(e.path);
              else void openFile(e.path, { preview: true, preserveFocus: true });
            }}
            onDoubleClick={() => { if (!e.is_dir) { pinTab(e.path); void openFile(e.path); } }}
            onKeyDown={(ev) => {
              if (ev.key === "F2") renamePath(e.path);
              if (ev.key === "Delete") deletePath(e.path);
              if (ev.key === "Enter") e.is_dir ? toggle(e.path) : openFile(e.path);
            }}
            onContextMenu={(ev) => {
              ev.preventDefault();
              setSelected(e.path);
              setMenu({ x: ev.clientX, y: ev.clientY, items: e.is_dir ? folderMenu(e.path) : fileMenu(e.path) });
            }}
            title={e.path}
          >
            <i className={`codicon codicon-${e.is_dir ? (isOpen ? "chevron-down" : "chevron-right") : "blank"} twisty`} />
            {e.is_dir ? (
              <i className={`codicon codicon-${isOpen ? "folder-opened" : "folder"} ficon folder`} />
            ) : (
              <i className={`codicon codicon-${fi!.icon} ficon`} style={{ color: fi!.color }} />
            )}
            <span className="tree-label">{e.name}</span>
          </div>
          {e.is_dir && isOpen && renderDir(e.path, depth + 1)}
        </div>
      );
    });
  };

  return (
    <div className="view">
      <h2 className="view-title">Project</h2>
      {folders.map((folder) => {
        const open = !closedFolders.has(folder);
        const toggleFolder = () =>
          setClosedFolders((c) => {
            const n = new Set(c);
            if (n.has(folder)) n.delete(folder);
            else n.add(folder);
            return n;
          });
        const multi = folders.length > 1;
        return (
          <div key={folder} className={`ws-folder ${open ? "" : "closed"} ${multi && folder === root ? "active" : ""}`}>
            <SectionHeader
              title={basename(folder)}
              open={open}
              onToggle={toggleFolder}
              actions={
                <>
                  <IconBtn icon="new-file" title="New File" onClick={() => newFile(selectedDir(folder))} />
                  <IconBtn icon="new-folder" title="New Folder" onClick={() => newFolder(selectedDir(folder))} />
                  <IconBtn icon="symbol-class" title="New Java Class" onClick={() => newJavaClass(selectedDir(folder))} />
                  <IconBtn icon="collapse-all" title="Collapse All" onClick={() => setExpanded((s) => new Set([...s].filter((d) => folderOf(d) !== folder)))} />
                  {folder === folders[folders.length - 1] && <IconBtn icon="root-folder" title={t("explorer.addFolder")} onClick={() => addFolder()} />}
                  {multi && <IconBtn icon="close" title={t("explorer.removeFolder")} onClick={() => removeFolder(folder)} />}
                </>
              }
            />
            {open && (
              <div
                className="tree scroll"
                onContextMenu={(ev) => {
                  if ((ev.target as HTMLElement).closest(".tree-row")) return;
                  ev.preventDefault();
                  setMenu({ x: ev.clientX, y: ev.clientY, items: folderMenu(folder) });
                }}
              >
                {renderDir(folder, 0)}
              </div>
            )}
          </div>
        );
      })}
      <SectionHeader title="Outline" open={outlineOpen} onToggle={() => setOutlineOpen(!outlineOpen)} />
      {outlineOpen && <Outline />}
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  );

  /** Where "New File" goes: the selected folder (or the selected file's folder) if it is inside this workspace folder. */
  function selectedDir(folder: string): string {
    if (!selected || folderOf(selected) !== folder) return folder;
    const isDir = [...children.values()].flat().find((e) => e.path === selected)?.is_dir;
    return isDir ? selected : selected.slice(0, Math.max(selected.lastIndexOf("\\"), selected.lastIndexOf("/"))) || folder;
  }
}

interface Sym { name: string; detail?: string; kind: number; line: number; col: number; children: Sym[] }

function Outline() {
  const active = useStore((s) => s.active);
  const ready = useStore((s) => Object.values(s.serverState).filter((x) => x.state === "ready").length);
  const [syms, setSyms] = useState<Sym[]>([]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  useEffect(() => {
    let timer = 0;
    let disposed = false;
    const refresh = async () => {
      const doc = active ? getDoc(active) : null;
      if (!doc) return setSyms([]);
      const c = lsp.clientForModel(doc.model);
      if (!c?.caps?.documentSymbolProvider) {
        // Fallback: Monaco's own symbol providers aren't available without a server; show nothing.
        return setSyms([]);
      }
      const r: any[] = (await c.request("textDocument/documentSymbol", { textDocument: { uri: docUri(doc.model) } }).catch(() => null)) ?? [];
      const conv = (s: any): Sym => ({
        name: s.name,
        detail: s.detail,
        kind: s.kind,
        line: (s.selectionRange ?? s.location?.range ?? s.range).start.line + 1,
        col: (s.selectionRange ?? s.location?.range ?? s.range).start.character + 1,
        children: (s.children ?? []).map(conv),
      });
      if (!disposed) setSyms(r.map(conv));
    };
    void refresh();
    const ed = getEditor();
    const sub = ed?.onDidChangeModelContent(() => {
      clearTimeout(timer);
      timer = window.setTimeout(refresh, 800);
    });
    return () => {
      disposed = true;
      clearTimeout(timer);
      sub?.dispose();
    };
  }, [active, ready]);

  if (!syms.length) return <div className="outline empty-hint">{active && !active.startsWith("puirkle:") ? "No symbols (needs the language server)." : "Open a file to see its outline."}</div>;
  const render = (list: Sym[], depth: number, prefix: string): React.ReactNode =>
    list.map((s, i) => {
      const id = `${prefix}/${i}`;
      const isCollapsed = collapsed.has(id);
      return (
        <div key={id}>
          <div
            className="tree-row"
            style={{ paddingLeft: 8 + depth * 12 }}
            onClick={() => {
              const ed = getEditor();
              if (!ed) return;
              ed.setPosition({ lineNumber: s.line, column: s.col });
              ed.revealPositionInCenter({ lineNumber: s.line, column: s.col });
              ed.focus();
            }}
          >
            <i
              className={`codicon codicon-${s.children.length ? (isCollapsed ? "chevron-right" : "chevron-down") : "blank"} twisty`}
              onClick={(e) => {
                e.stopPropagation();
                setCollapsed((c) => { const n = new Set(c); n.has(id) ? n.delete(id) : n.add(id); return n; });
              }}
            />
            <i className={`codicon codicon-${symbolIcon(s.kind)} ficon sym-${s.kind}`} />
            <span className="tree-label">{s.name}</span>
            {s.detail && <span className="tree-detail">{s.detail}</span>}
          </div>
          {!isCollapsed && render(s.children, depth + 1, id)}
        </div>
      );
    });
  return <div className="outline scroll">{render(syms, 0, "")}</div>;
}

void extname;
void monaco;
