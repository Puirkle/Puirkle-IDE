// Looks at a proposed fix (a set of text edits) and decides what kind of change it is: a "small"
// fix that is local, safe and has one obvious answer, or something that removes or rewrites code
// and must be shown to the student first. Used by the inline "Small mistake" prompt, the Fix list
// and fix-on-save. No language-server or UI code here, so the LSP manager can import it too.
import { monaco } from "./monacoSetup";
import { toRange } from "./lsp/convert";

/** The kinds of small mistakes that may be fixed without a full review. */
export type SmallKind = "punct" | "import" | "case" | "spelling" | "equals";
export const SMALL_KINDS: SmallKind[] = ["punct", "import", "case", "spelling", "equals"];

/** One text replacement in a model (Monaco coordinates). */
export interface PlainEdit {
  range: monaco.IRange;
  text: string;
}

const sameUri = (model: monaco.editor.ITextModel, uri: string) => {
  try {
    return monaco.Uri.parse(uri).toString().toLowerCase() === model.uri.toString().toLowerCase();
  } catch {
    return false;
  }
};

/** This model's edits in an LSP WorkspaceEdit, and whether it also touches other files (or creates, renames or deletes files). */
export function editsForModel(model: monaco.editor.ITextModel, edit: any): { edits: PlainEdit[]; elsewhere: boolean } {
  const edits: PlainEdit[] = [];
  let elsewhere = false;
  if (!edit) return { edits, elsewhere };
  if (Array.isArray(edit.documentChanges)) {
    for (const ch of edit.documentChanges) {
      if (ch.kind) elsewhere = true; // create / rename / delete a file
      else if (ch.textDocument && sameUri(model, ch.textDocument.uri)) {
        for (const e of ch.edits ?? []) edits.push({ range: toRange(e.range), text: e.newText ?? "" });
      } else if (ch.textDocument && (ch.edits ?? []).length) elsewhere = true;
    }
  } else if (edit.changes) {
    for (const [uri, list] of Object.entries(edit.changes as Record<string, any[]>)) {
      if (sameUri(model, uri)) for (const e of list ?? []) edits.push({ range: toRange(e.range), text: e.newText ?? "" });
      else if ((list ?? []).length) elsewhere = true;
    }
  }
  return { edits, elsewhere };
}

const strip = (s: string) => s.replace(/\s+/g, "");

/** What an edit takes away and puts in, ignoring spaces and the parts that stay the same. */
function delta(oldText: string, newText: string): { removed: string; added: string } {
  const o = strip(oldText);
  const n = strip(newText);
  let p = 0;
  while (p < o.length && p < n.length && o[p] === n[p]) p++;
  let s = 0;
  while (s < o.length - p && s < n.length - p && o[o.length - 1 - s] === n[n.length - 1 - s]) s++;
  return { removed: o.slice(p, o.length - s), added: n.slice(p, n.length - s) };
}

/**
 * True when the edits remove code: a statement, a variable, a cast, a whole line... Small spelling or
 * capital-letter changes (one or two letters swapped) don't count.
 */
export function deletesCode(model: monaco.editor.ITextModel, edits: PlainEdit[]): boolean {
  for (const e of edits) {
    const { removed, added } = delta(model.getValueInRange(e.range), e.text);
    if (removed.length > 0 && (added.length === 0 || removed.length > added.length + 2)) return true;
  }
  return false;
}

const lines = (s: string) => s.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

/** Non-blank lines that are there before the edits and gone after them (and the new lines that appear). */
export function lineChanges(model: monaco.editor.ITextModel, edits: PlainEdit[]): { lost: string[]; gained: string[] } {
  const lost: string[] = [];
  const gained: string[] = [];
  for (const e of edits) {
    const before = lines(model.getValueInRange(e.range));
    const after = lines(e.text);
    const count = new Map<string, number>();
    for (const l of after) count.set(l, (count.get(l) ?? 0) + 1);
    for (const l of before) {
      const n = count.get(l) ?? 0;
      if (n > 0) count.set(l, n - 1);
      else lost.push(l);
    }
    for (const [l, n] of count) for (let i = 0; i < n; i++) gained.push(l);
  }
  return { lost, gained };
}

/** An import / include / using line in any of the supported languages. */
const IMPORT_LINE = new RegExp(
  [
    String.raw`^import\s+(?:static\s+)?[\w.]+(?:\.\*)?\s*;$`, // Java
    String.raw`^import\s+[\w.]+(?:\.\*)?(?:\s+as\s+\w+)?$`, // Kotlin, Python
    String.raw`^from\s+[\w.]+\s+import\s+[\w\s,*()]+$`, // Python
    String.raw`^import\s.+\sfrom\s+['"][^'"]+['"];?$`, // JS / TS
    String.raw`^import\s+['"][^'"]+['"];?$`, // JS / TS side-effect import
    String.raw`^#\s*include\s*[<"][^>"]+[>"]$`, // C / C++
    String.raw`^using\s+(?:static\s+)?[\w.]+\s*;$`, // C#
    String.raw`^using\s+namespace\s+[\w:]+\s*;$`, // C++
    String.raw`^use\s+[\w:{}, *]+;$`, // Rust, PHP
    String.raw`^import\s*\(?\s*"[\w./-]+"\s*\)?$`, // Go
    String.raw`^"[\w./-]+"$`, // Go, a line inside an import ( ... ) block
    String.raw`^import\s*\($`, // Go, opening an import block
    String.raw`^\)$`, // Go, closing it
  ].join("|"),
);
export const isImportLine = (l: string) => IMPORT_LINE.test(l.trim());

const PUNCT = new Set([";", ")", "}", "]"]);
const IDENT = /^[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*$/;

function levenshtein(a: string, b: string): number {
  const d = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0];
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j];
      d[j] = Math.min(d[j] + 1, d[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length];
}

const oneLine = (e: PlainEdit) => e.range.startLineNumber === e.range.endLineNumber && !/[\r\n]/.test(e.text);

/**
 * What kind of small fix this is, or null when it isn't one. `preferred` says whether the server
 * marked it as its preferred fix (needed for `=` → `==`). The caller decides whether the fix is the
 * one obvious answer for its mistake.
 */
export function classify(model: monaco.editor.ITextModel, edits: PlainEdit[], preferred: boolean): SmallKind | null {
  if (!edits.length || deletesCode(model, edits)) return null;
  if (edits.length === 1) {
    const e = edits[0];
    const oldText = model.getValueInRange(e.range);
    const { removed, added } = delta(oldText, e.text);
    // A missing ; ) } or ]: the fix only puts that one character in.
    if (!removed && PUNCT.has(added)) return "punct";
    if (oneLine(e) && oldText && oldText !== e.text) {
      const o = oldText.trim();
      const n = e.text.trim();
      if (IDENT.test(o) && IDENT.test(n) && o.toLowerCase() === n.toLowerCase()) return "case";
      if (preferred && strip(o).replace(/(?<![=!<>])=(?!=)/, "==") === strip(n)) return "equals";
      if (IDENT.test(o) && IDENT.test(n) && Math.min(o.length, n.length) >= 3 && levenshtein(o, n) <= Math.max(1, Math.min(2, Math.floor(Math.max(o.length, n.length) / 3)))) return "spelling";
    }
  }
  // Adding an import / #include / using: only import lines appear (or are rewritten), nothing else.
  const { lost, gained } = lineChanges(model, edits);
  if (gained.some((l) => !/^(?:import\s*\(|\))$/.test(l)) && gained.every(isImportLine) && lost.every(isImportLine)) {
    // Every edit adds text; none takes any away (apart from an import line it rewrites).
    if (edits.every((e) => !delta(model.getValueInRange(e.range), e.text).removed || lines(model.getValueInRange(e.range)).every(isImportLine))) return "import";
  }
  return null;
}

/**
 * Safe to run on save: nothing but import lines may disappear (organising imports), and with
 * `importsOnly` false not even those.
 */
export function safeOnSave(model: monaco.editor.ITextModel, edits: PlainEdit[], importsOnly: boolean): boolean {
  const { lost } = lineChanges(model, edits);
  if (importsOnly) return lost.every(isImportLine) && edits.every((e) => !deletesCode(model, [e]) || lines(model.getValueInRange(e.range)).every(isImportLine));
  return !lost.length && !deletesCode(model, edits);
}

/** Lines before and after the edits, for a preview. */
export function preview(model: monaco.editor.ITextModel, edits: PlainEdit[], maxLines = 8): { line: number; before: string[]; after: string[]; more: boolean } {
  if (!edits.length) return { line: 1, before: [], after: [], more: false };
  const start = Math.min(...edits.map((e) => e.range.startLineNumber));
  const end = Math.max(...edits.map((e) => e.range.endLineNumber));
  const regionStart = model.getOffsetAt({ lineNumber: start, column: 1 });
  let text = model.getValueInRange({ startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn: model.getLineMaxColumn(end) });
  const sorted = [...edits].sort((a, b) => model.getOffsetAt({ lineNumber: b.range.startLineNumber, column: b.range.startColumn }) - model.getOffsetAt({ lineNumber: a.range.startLineNumber, column: a.range.startColumn }));
  for (const e of sorted) {
    const s = model.getOffsetAt({ lineNumber: e.range.startLineNumber, column: e.range.startColumn }) - regionStart;
    const t = model.getOffsetAt({ lineNumber: e.range.endLineNumber, column: e.range.endColumn }) - regionStart;
    text = text.slice(0, s) + e.text + text.slice(t);
  }
  let before = model.getValueInRange({ startLineNumber: start, startColumn: 1, endLineNumber: end, endColumn: model.getLineMaxColumn(end) }).split(/\r?\n/);
  let after = text.split(/\r?\n/);
  // Drop identical lines at both ends (an import inserted after the package line, say), then blank
  // lines at the edges, so only what really changes is shown.
  let line = start;
  while (before.length && after.length && before[0] === after[0]) {
    before = before.slice(1);
    after = after.slice(1);
    line++;
  }
  while (before.length && after.length && before[before.length - 1] === after[after.length - 1]) {
    before = before.slice(0, -1);
    after = after.slice(0, -1);
  }
  const trimBlank = (a: string[]) => {
    let s = 0;
    let e = a.length;
    while (s < e && !a[s].trim()) s++;
    while (e > s && !a[e - 1].trim()) e--;
    return a.slice(s, e);
  };
  before = trimBlank(before);
  after = trimBlank(after);
  const more = before.length > maxLines || after.length > maxLines;
  return { line, before: before.slice(0, maxLines), after: after.slice(0, maxLines), more };
}

/** A short "what changed" for the notice after an automatic fix: the character, import line or old/new word. */
export function describe(model: monaco.editor.ITextModel, kind: SmallKind, edits: PlainEdit[]): { char?: string; text?: string; from?: string; to?: string } {
  const e = edits[0];
  const cut = (s: string) => (s.length > 60 ? s.slice(0, 57) + "…" : s);
  switch (kind) {
    case "punct":
      return { char: delta(model.getValueInRange(e.range), e.text).added };
    case "import":
      return { text: cut(lineChanges(model, edits).gained.filter(isImportLine).join(", ")) };
    default:
      return { from: cut(model.getValueInRange(e.range).trim()), to: cut(e.text.trim()) };
  }
}
