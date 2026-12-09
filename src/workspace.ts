// Open documents, tabs, saving and the single Monaco editor instance.
import { monaco, languageForPath } from "./monacoSetup";
import { api, basename, normPath, samePath, dirname } from "./ipc";
import { getState, setState, toast, type Tab } from "./store";
import { lsp } from "./lsp/manager";
import { confirmDialog } from "./dialogs";
import { watchSpelling } from "./spell";
import { t as tr } from "./i18n";
import { BIN_SCHEME, VIEW_PREFIX, binDocId, binaryText, mediaKind, parseBinDoc, viewTabId } from "./viewers";

export const SETTINGS_TAB = "puirkle:settings";
export const WELCOME_TAB = "puirkle:welcome";

interface Doc {
  id: string;
  model: monaco.editor.ITextModel;
  savedVersion: number;
  viewState: monaco.editor.ICodeEditorViewState | null;
  readOnly: boolean;
  autosaveTimer?: number;
}

const docs = new Map<string, Doc>();
let editor: monaco.editor.IStandaloneCodeEditor | null = null;
let pendingReveal: { id: string; range: monaco.IRange } | null = null;

const key = (id: string) => (id.includes("://") ? id : normPath(id));

export function getEditor() {
  return editor;
}
export function getDoc(id: string) {
  return docs.get(key(id));
}
export function allDocs() {
  return [...docs.values()];
}
export function isSpecial(id: string) {
  return id.startsWith("puirkle:");
}
export function modelForPath(path: string): monaco.editor.ITextModel | null {
  return docs.get(key(path))?.model ?? null;
}

export function attachEditor(e: monaco.editor.IStandaloneCodeEditor | null) {
  editor = e;
  if (e) {
    const { active } = getState();
    if (active && !isSpecial(active)) showDoc(active);
  }
}

function setDirty(id: string, dirty: boolean) {
  setState((s) => ({ tabs: s.tabs.map((t) => (key(t.id) === key(id) && t.dirty !== dirty ? { ...t, dirty } : t)) }));
}

function addTab(tab: Tab) {
  setState((s) => {
    const existing = s.tabs.find((t) => key(t.id) === key(tab.id));
    if (existing) {
      return {
        active: existing.id,
        tabs: tab.preview ? s.tabs : s.tabs.map((t) => (t === existing ? { ...t, preview: false } : t)),
      };
    }
    let tabs = s.tabs;
    // A single preview tab is reused, like VS Code's single-click preview.
    const previewIdx = tab.preview ? tabs.findIndex((t) => t.preview && !t.dirty) : -1;
    if (previewIdx >= 0) {
      const old = tabs[previewIdx];
      tabs = tabs.slice();
      tabs[previewIdx] = tab;
      setTimeout(() => releaseDoc(old.id), 0);
    } else {
      const idx = s.active ? tabs.findIndex((t) => t.id === s.active) : -1;
      tabs = [...tabs.slice(0, idx + 1), tab, ...tabs.slice(idx + 1)];
    }
    return { tabs, active: tab.id };
  });
}

export function pinTab(id: string) {
  setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, preview: false } : t)) }));
}

function trackModel(doc: Doc, path: string) {
  doc.model.onDidChangeContent((e) => {
    const dirty = doc.model.getAlternativeVersionId() !== doc.savedVersion;
    setDirty(doc.id, dirty);
    if (dirty) pinTab(doc.id);
    lsp.didChange(doc.model, e);
    if (dirty && getState().settings.autoSave === "afterDelay" && !doc.readOnly) {
      clearTimeout(doc.autosaveTimer);
      doc.autosaveTimer = window.setTimeout(() => saveDoc(doc.id, { auto: true }), 1200);
    }
  });
  void path;
}

/** Create (or get) a model for a file without opening a tab. */
export async function ensureDoc(path: string): Promise<Doc | null> {
  const k = key(path);
  const existing = docs.get(k);
  if (existing) return existing;
  let text: string;
  try {
    text = await api.readFile(path);
  } catch (e) {
    const msg = String(e);
    toast(msg === "BINARY" ? "info" : "error", msg === "BINARY" ? tr("toast.binaryFile", { name: basename(path) }) : msg);
    return null;
  }
  const again = docs.get(k);
  if (again) return again;
  const uri = monaco.Uri.file(path);
  const model = monaco.editor.getModel(uri) ?? monaco.editor.createModel(text, languageForPath(path), uri);
  const s = getState().settings;
  model.updateOptions({ tabSize: s.tabSize, insertSpaces: !/(^|\n)\t/.test(text) });
  const doc: Doc = { id: path, model, savedVersion: model.getAlternativeVersionId(), viewState: null, readOnly: false };
  docs.set(k, doc);
  trackModel(doc, path);
  lsp.didOpen(model);
  watchSpelling(model);
  return doc;
}

/** Register a virtual read-only document (e.g. decompiled class from jdt://). */
export function ensureVirtualDoc(uri: string, text: string, language: string): Doc {
  const k = key(uri);
  const existing = docs.get(k);
  if (existing) return existing;
  const muri = monaco.Uri.parse(uri);
  const model = monaco.editor.getModel(muri) ?? monaco.editor.createModel(text, language, muri);
  const doc: Doc = { id: uri, model, savedVersion: model.getAlternativeVersionId(), viewState: null, readOnly: true };
  docs.set(k, doc);
  return doc;
}

export function virtualTitle(uri: string): string {
  const m = /\/([^/?]+?)(?:\.class)?\?/.exec(uri) || /\/([^/?]+)$/.exec(uri);
  return m ? decodeURIComponent(m[1]) + ".class" : uri;
}

export interface OpenOpts {
  line?: number;
  col?: number;
  endLine?: number;
  endCol?: number;
  preview?: boolean;
  /** Keep keyboard focus where it is (single click in the file tree), so F2/Delete still act on the file. */
  preserveFocus?: boolean;
}

/** Open a binary file as read-only text: javap for classes, a file list for archives, else bytes. */
export async function openBinary(path: string, opts: OpenOpts & { hex?: boolean } = {}) {
  const id = binDocId(path, opts.hex);
  let doc = docs.get(key(id));
  if (!doc) {
    try {
      const info = await api.fileInfo(path);
      const { text, language } = await binaryText(path, info.size, opts.hex);
      doc = ensureVirtualDoc(id, text, language);
    } catch (e) {
      toast("error", tr("view.failed", { name: basename(path), error: String(e) }));
      return;
    }
  }
  addTab({ id: doc.id, title: basename(path), dirty: false, readOnly: true, preview: opts.preview });
  showDoc(doc.id, !opts.preserveFocus);
}

export async function openFile(id: string, opts: OpenOpts = {}) {
  if (id.startsWith(VIEW_PREFIX)) {
    addTab({ id, title: basename(id.slice(VIEW_PREFIX.length)), dirty: false, readOnly: true, preview: opts.preview });
    return;
  }
  if (isSpecial(id)) {
    addTab({ id, title: id === SETTINGS_TAB ? "Settings" : "Welcome", dirty: false });
    return;
  }
  if (id.startsWith(BIN_SCHEME)) {
    const { path, hex } = parseBinDoc(id);
    return openBinary(path, { ...opts, hex });
  }
  let doc: Doc | null | undefined;
  if (id.includes("://") && !id.startsWith("file://")) {
    doc = docs.get(key(id));
    if (!doc) {
      const text = await lsp.fetchVirtual(id);
      if (text == null) return;
      doc = ensureVirtualDoc(id, text, "java");
    }
  } else {
    if (id.startsWith("file://")) id = monaco.Uri.parse(id).fsPath;
    if (mediaKind(id)) {
      addTab({ id: viewTabId(id), title: basename(id), dirty: false, readOnly: true, preview: opts.preview });
      return;
    }
    if (!docs.get(key(id))) {
      const info = await api.fileInfo(id).catch(() => null);
      if (info?.binary) return openBinary(id, opts);
    }
    doc = await ensureDoc(id);
  }
  if (!doc) return;
  const range =
    opts.line != null
      ? { startLineNumber: opts.line, startColumn: opts.col ?? 1, endLineNumber: opts.endLine ?? opts.line, endColumn: opts.endCol ?? opts.col ?? 1 }
      : null;
  if (range) pendingReveal = { id: doc.id, range };
  addTab({ id: doc.id, title: doc.readOnly ? virtualTitle(doc.id) : basename(doc.id), dirty: false, readOnly: doc.readOnly, preview: opts.preview });
  showDoc(doc.id, !opts.preserveFocus);
}

let shownId: string | null = null;
export function showDoc(id: string, focus = true) {
  if (!editor) return;
  const doc = docs.get(key(id));
  if (!doc) return;
  if (shownId !== doc.id) {
    const prev = shownId ? docs.get(key(shownId)) : null;
    if (prev && editor.getModel() === prev.model) prev.viewState = editor.saveViewState();
    editor.setModel(doc.model);
    editor.updateOptions({ readOnly: doc.readOnly });
    if (doc.viewState) editor.restoreViewState(doc.viewState);
    shownId = doc.id;
  }
  if (pendingReveal && key(pendingReveal.id) === key(doc.id)) {
    const r = pendingReveal.range;
    editor.setSelection(r);
    editor.revealRangeInCenterIfOutsideViewport(r);
    pendingReveal = null;
  }
  setState({ activeLanguage: doc.model.getLanguageId() });
  if (focus) setTimeout(() => editor?.focus(), 0);
  lsp.onActiveChanged(doc.model);
}

function releaseDoc(id: string) {
  const k = key(id);
  const doc = docs.get(k);
  if (!doc) return;
  if (getState().tabs.some((t) => key(t.id) === k)) return;
  clearTimeout(doc.autosaveTimer);
  lsp.didClose(doc.model);
  docs.delete(k);
  if (shownId && key(shownId) === k) shownId = null;
  doc.model.dispose();
}

/** Recently closed tabs, newest last, for Reopen Closed Editor (Ctrl+Shift+T). */
export const closedTabs: string[] = [];

export async function closeTab(id: string, force = false): Promise<boolean> {
  const tab = getState().tabs.find((t) => t.id === id);
  if (!tab) return true;
  if (tab.dirty && !force) {
    const choice = await confirmDialog(`Do you want to save the changes you made to ${tab.title}?`, "Your changes will be lost if you don't save them.", ["Save", "Don't Save", "Cancel"]);
    if (choice === "Cancel" || choice == null) return false;
    if (choice === "Save" && !(await saveDoc(id))) return false;
  }
  setState((s) => {
    const idx = s.tabs.findIndex((t) => t.id === id);
    const tabs = s.tabs.filter((t) => t.id !== id);
    let active = s.active;
    if (s.active === id) active = tabs[Math.min(idx, tabs.length - 1)]?.id ?? null;
    return { tabs, active };
  });
  releaseDoc(id);
  if (!isSpecial(id)) {
    const i = closedTabs.indexOf(id);
    if (i >= 0) closedTabs.splice(i, 1);
    closedTabs.push(id);
    if (closedTabs.length > 30) closedTabs.shift();
  }
  const { active } = getState();
  if (active && !isSpecial(active)) showDoc(active);
  return true;
}

export async function closeAll(except?: string) {
  for (const t of [...getState().tabs]) {
    if (t.id !== except && !(await closeTab(t.id))) return;
  }
}

export function activate(id: string) {
  setState({ active: id });
  if (!isSpecial(id)) showDoc(id);
}

export async function saveDoc(id: string, opts: { auto?: boolean } = {}): Promise<boolean> {
  const doc = docs.get(key(id));
  if (!doc || doc.readOnly) return true;
  clearTimeout(doc.autosaveTimer);
  const s = getState().settings;
  // Auto-fix / organize imports / format before writing (skipped for background auto-save so
  // the code doesn't jump under the cursor while typing).
  if (!opts.auto) {
    try {
      if (s.fixOnSave) await lsp.fixOnSave(doc.model);
      if (s.formatOnSave) await lsp.formatDocument(doc.model);
    } catch (e) {
      console.warn("save actions failed", e);
    }
  }
  try {
    await api.writeFile(doc.id, doc.model.getValue());
  } catch (e) {
    toast("error", tr("toast.saveFailed", { name: basename(doc.id), error: String(e) }));
    return false;
  }
  doc.savedVersion = doc.model.getAlternativeVersionId();
  setDirty(doc.id, false);
  lsp.didSave(doc.model);
  return true;
}

export async function saveAll() {
  for (const t of getState().tabs) if (t.dirty) await saveDoc(t.id);
}

export async function saveActive() {
  const { active } = getState();
  if (active) await saveDoc(active);
}

/** Apply text edits to a file whether or not it's open. */
export async function editFile(path: string, apply: (model: monaco.editor.ITextModel) => void) {
  const open = docs.get(key(path));
  if (open) {
    apply(open.model);
    return;
  }
  const doc = await ensureDoc(path);
  if (!doc) return;
  apply(doc.model);
  // Not shown in a tab: write straight back to disk and drop the model.
  await api.writeFile(path, doc.model.getValue());
  doc.savedVersion = doc.model.getAlternativeVersionId();
  if (!getState().tabs.some((t) => key(t.id) === key(path))) {
    lsp.didSave(doc.model);
    releaseDoc(path);
  }
}

/** React to files changed on disk outside the IDE. */
export async function onDiskChange(paths: string[], kind: string) {
  for (const p of paths) {
    const doc = docs.get(key(p));
    if (!doc || doc.readOnly) continue;
    if (kind.startsWith("Remove")) continue;
    if (doc.model.getAlternativeVersionId() !== doc.savedVersion) continue; // user has unsaved edits
    try {
      const text = await api.readFile(doc.id);
      if (text !== doc.model.getValue()) {
        doc.model.pushEditOperations([], [{ range: doc.model.getFullModelRange(), text }], () => null);
        doc.savedVersion = doc.model.getAlternativeVersionId();
        setDirty(doc.id, false);
      }
    } catch { /* deleted or unreadable */ }
  }
}

/** Keep open tabs valid when files are renamed in the explorer. */
export async function onRenamed(from: string, to: string) {
  const affected = getState().tabs.filter((t) => samePath(t.id, from) || normPath(t.id).startsWith(normPath(from) + "\\"));
  for (const t of affected) {
    const newPath = to + t.id.slice(from.length);
    await closeTab(t.id, true);
    await openFile(newPath);
  }
  void dirname;
}
