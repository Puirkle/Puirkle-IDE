// Code the user attaches to the AI chat, like Cursor: a selection with its file and lines
// (Ctrl+L, right-click → Add to AI Chat, or pasting code copied from the editor) or a whole
// file (@ mention). Shown as chips above the input; sent along with the next message.
import { useSyncExternalStore } from "react";
import { monaco } from "../monacoSetup";
import { api, basename } from "../ipc";
import { getState, setState, toast } from "../store";
import { getEditor } from "../workspace";

export interface Attachment {
  id: string;
  path: string;
  /** 1-based, inclusive; absent = the whole file */
  start?: number;
  end?: number;
  /** Code for a range; for a whole file it is read when the message is sent. */
  text?: string;
  lang: string;
}

let items: Attachment[] = [];
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const same = (a: Attachment, b: Attachment) => a.path === b.path && a.start === b.start && a.end === b.end;

export function useAttachments() {
  return useSyncExternalStore((l) => (listeners.add(l), () => listeners.delete(l)), () => items);
}
export function addAttachment(a: Omit<Attachment, "id">) {
  const full = { ...a, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` };
  if (!items.some((x) => same(x, full))) items = [...items, full];
  emit();
}
export function removeAttachment(id: string) {
  items = items.filter((x) => x.id !== id);
  emit();
}
export function takeAttachments(): Attachment[] {
  const out = items;
  items = [];
  emit();
  return out;
}

export function chipLabel(a: Attachment) {
  const name = basename(a.path);
  return a.start ? `${name} (${a.start === a.end ? a.start : `${a.start}-${a.end}`})` : name;
}

/** The text sent to the AI for these attachments. */
export async function attachmentPrompt(list: Attachment[]): Promise<string> {
  const parts: string[] = [];
  for (const a of list) {
    if (a.start) {
      parts.push(`${a.path} lines ${a.start}-${a.end}:\n\`\`\`${a.lang}\n${a.text ?? ""}\n\`\`\``);
    } else {
      const model = monaco.editor.getModels().find((m) => m.uri.scheme === "file" && m.uri.fsPath.toLowerCase() === a.path.toLowerCase());
      let text = model?.getValue() ?? (await api.readFile(a.path).catch((e) => `(could not read: ${e})`));
      if (text.length > 100_000) text = text.slice(0, 100_000) + "\n…(cut at 100 000 characters)";
      const numbered = text.split("\n").map((l, i) => `${String(i + 1).padStart(4)}  ${l}`).join("\n");
      parts.push(`${a.path} (line numbers added):\n\`\`\`${a.lang}\n${numbered}\n\`\`\``);
    }
  }
  return parts.join("\n\n");
}

function openChat() {
  setState({ rightTool: "ai.chat" });
  setTimeout(() => window.dispatchEvent(new Event("puirkle:chat-focus")), 50);
}

function rangeOf(ed: monaco.editor.ICodeEditor) {
  const model = ed.getModel();
  const sel = ed.getSelection();
  if (!model || !sel) return null;
  // No selection: the current line. A selection ending at column 1 does not include that line.
  let start = sel.startLineNumber;
  let end = sel.isEmpty() ? sel.startLineNumber : sel.endColumn === 1 && sel.endLineNumber > start ? sel.endLineNumber - 1 : sel.endLineNumber;
  if (sel.isEmpty()) start = end = sel.positionLineNumber;
  const text = model.getValueInRange(new monaco.Range(start, 1, end, model.getLineMaxColumn(end)));
  return { path: model.uri.fsPath, start, end, text, lang: model.getLanguageId() };
}

/** Ctrl+L / right-click: attach the selection (or the current line) with its lines. */
export function addSelectionToChat(ed: monaco.editor.ICodeEditor | null | undefined = getEditor()) {
  if (!ed?.getModel() || ed.getModel()!.uri.scheme !== "file") return toast("info", "Open a file and select some code first.");
  const r = rangeOf(ed);
  if (r) addAttachment(r);
  openChat();
}

/** The last code copied from the editor, so pasting it into the chat becomes a reference. */
let lastCopy: { text: string; path: string; start: number; end: number; lang: string } | null = null;
const norm = (s: string) => s.replace(/\r\n/g, "\n").trim();

export function trackEditorCopies() {
  const onCopy = () => {
    const ed = getEditor();
    if (!ed?.hasTextFocus() || ed.getModel()?.uri.scheme !== "file") return;
    const r = rangeOf(ed);
    if (r) lastCopy = r;
  };
  document.addEventListener("copy", onCopy, true);
  document.addEventListener("cut", onCopy, true);
}

/** If the pasted text is the code last copied from the editor, attach it as a reference instead. */
export function pasteAsReference(text: string): boolean {
  if (!lastCopy || !text.includes("\n") && text.length < 40) return false;
  const p = norm(text);
  if (!p || (p !== norm(lastCopy.text) && !norm(lastCopy.text).includes(p))) return false;
  // Pasting part of what was copied: find the lines it came from.
  let { start, end } = lastCopy;
  if (p !== norm(lastCopy.text)) {
    const before = lastCopy.text.slice(0, lastCopy.text.replace(/\r\n/g, "\n").indexOf(p));
    start = lastCopy.start + (before.match(/\n/g)?.length ?? 0);
    end = start + (p.match(/\n/g)?.length ?? 0);
  }
  addAttachment({ path: lastCopy.path, start, end, text: p, lang: lastCopy.lang });
  return true;
}

// ---- @ mentions: project files -------------------------------------------------------------

const SKIP = /[\\/](node_modules|\.git|target|build|out|bin|obj|\.gradle|\.idea|dist|__pycache__|\.venv)([\\/]|$)/i;
let fileCache: { root: string; files: string[]; at: number } | null = null;

export async function projectFiles(): Promise<string[]> {
  const root = getState().root;
  if (!root) return [];
  if (fileCache && fileCache.root === root && Date.now() - fileCache.at < 15_000) return fileCache.files;
  const files = (await api.listFiles(root).catch(() => [] as string[])).filter((f) => !SKIP.test(f));
  fileCache = { root, files, at: Date.now() };
  return files;
}

/** Best matches for "@query": open tabs first, then by name, then by path. */
export function matchFiles(files: string[], query: string, limit = 8): string[] {
  const q = query.toLowerCase();
  const open = new Set(getState().tabs.map((t) => t.id.toLowerCase()));
  const scored: { f: string; s: number }[] = [];
  for (const f of files) {
    const name = basename(f).toLowerCase();
    const path = f.toLowerCase();
    let s = -1;
    if (!q) s = 1;
    else if (name.startsWith(q)) s = 4;
    else if (name.includes(q)) s = 3;
    else if (path.includes(q)) s = 2;
    if (s < 0) continue;
    if (open.has(path)) s += 5;
    scored.push({ f, s });
  }
  return scored.sort((a, b) => b.s - a.s || a.f.length - b.f.length).slice(0, limit).map((x) => x.f);
}

// ---- send a message from elsewhere (e.g. "Fix in Chat") ---------------------------------------

let pending: string | null = null;
/** Open the chat and send this message (with any attachments already added). */
export function askInChat(text: string) {
  pending = text;
  setState({ rightTool: "ai.chat" });
  setTimeout(() => window.dispatchEvent(new Event("puirkle:chat-ask")), 60);
}
export function takePendingAsk(): string | null {
  const p = pending;
  pending = null;
  return p;
}

/** Right-click → AI: Fix in Chat: the file and its errors go to the chat. */
export function fixInChat(ed: monaco.editor.ICodeEditor | null | undefined = getEditor()) {
  const model = ed?.getModel();
  if (!model || model.uri.scheme !== "file") return toast("info", "Open a file first.");
  const errs = monaco.editor
    .getModelMarkers({ resource: model.uri })
    .filter((m) => m.severity >= monaco.MarkerSeverity.Warning)
    .slice(0, 20);
  addAttachment({ path: model.uri.fsPath, lang: model.getLanguageId() });
  askInChat(
    errs.length
      ? "Fix these problems in this file:\n" + errs.map((m) => `- line ${m.startLineNumber}: ${m.message}`).join("\n")
      : "Check this file for bugs and fix them. Explain what you changed.",
  );
}
