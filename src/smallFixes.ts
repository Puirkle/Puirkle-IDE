// Finds the one obvious fix for each problem in a file (from the language server, plus Puirkle's
// own Java fixes), says whether it is a "small" fix, and applies fixes so they can be undone.
// Used by the small-mistake prompt (smallFixPrompt.ts) and the Fix list (components/FixList.tsx).
import { monaco } from "./monacoSetup";
import { lsp } from "./lsp/manager";
import type { LspClient } from "./lsp/client";
import { fromRange, toRange } from "./lsp/convert";
import { getState } from "./store";
import { t } from "./i18n";
import { explain, explainLang } from "./explain";
import { fixesFor as javaFixes } from "./javaQuickFixes";
import { classify, deletesCode, editsForModel, type PlainEdit, type SmallKind } from "./fixAnalysis";

export interface FixCandidate {
  /** Identifies the mistake: file, the text of its line and the message (changes when the line is edited). */
  key: string;
  /** The raw LSP diagnostic. */
  diag: any;
  /** 1-based line of the mistake. */
  line: number;
  /** Plain-language explanation, worded as in the Problems panel. */
  explain: string;
  /** The fix's own title ("Import 'Scanner' (java.util)"). */
  title: string;
  /** Edits in this file. */
  edits: PlainEdit[];
  /** Also changes other files (or creates, renames or deletes files). */
  elsewhere: boolean;
  /** Needs a server command to finish, so it can't be fully previewed. */
  needsCommand: boolean;
  /** Removes code (a statement, a variable, a whole line...). */
  deletes: boolean;
  /** The kind of small mistake, or null when this fix needs a closer look. */
  kind: SmallKind | null;
  /** Model version the fix was computed for. */
  version: number;
  client?: LspClient;
  action?: any;
}

interface Option {
  title: string;
  edits: PlainEdit[];
  elsewhere: boolean;
  needsCommand: boolean;
  preferred: boolean;
  client?: LspClient;
  action?: any;
}

/** Identifies a mistake until its line is edited. */
export function diagKey(model: monaco.editor.ITextModel, d: any): string {
  const line = d.range.start.line + 1;
  const text = line <= model.getLineCount() ? model.getLineContent(line).trim() : "";
  return `${model.uri.toString()}|${text}|${d.message}`;
}

const norm = (p: string) => p.replace(/\\/g, "/").toLowerCase();

/** The same plain-language words the Problems panel shows for this diagnostic. */
function explanationFor(model: monaco.editor.ITextModel, d: any): string {
  const path = norm(model.uri.fsPath);
  const followOn = t("jx.followOn");
  for (const v of Object.values(getState().diagnostics)) {
    if (!v || norm(v.path) !== path) continue;
    const hit = v.diags.find((x) => x.line === d.range.start.line + 1 && x.message === d.message);
    if (hit?.explain && hit.explain !== followOn) return hit.explain;
  }
  return explain(explainLang(model.getLanguageId()), d.message) ?? d.message;
}

const editSig = (e: PlainEdit) => `${e.range.startLineNumber}:${e.range.startColumn}-${e.range.endLineNumber}:${e.range.endColumn}=${e.text}`;

/** Every fix on offer for one diagnostic, duplicates removed. */
async function optionsFor(model: monaco.editor.ITextModel, d: any): Promise<Option[]> {
  const out: Option[] = [];
  for (const { client, action } of await lsp.quickFixesFor(model, d)) {
    if (typeof action.command === "string") {
      out.push({ title: action.title, edits: [], elsewhere: false, needsCommand: true, preferred: false, client, action });
      continue;
    }
    const { edits, elsewhere } = editsForModel(model, action.edit);
    out.push({ title: action.title, edits, elsewhere, needsCommand: !!action.command || !action.edit, preferred: !!action.isPreferred, client, action });
  }
  if (model.getLanguageId() === "java" && (d.severity ?? 1) === 1) {
    const r = toRange(d.range);
    const marker: monaco.editor.IMarkerData = {
      severity: monaco.MarkerSeverity.Error,
      message: d.message,
      startLineNumber: r.startLineNumber,
      startColumn: r.startColumn,
      endLineNumber: r.endLineNumber,
      endColumn: r.endColumn,
    };
    for (const f of javaFixes(model, marker)) {
      const edits = (f.edit?.edits ?? [])
        .filter((e): e is monaco.languages.IWorkspaceTextEdit => "textEdit" in e)
        .map((e) => ({ range: e.textEdit.range, text: e.textEdit.text }));
      out.push({ title: f.title, edits, elsewhere: false, needsCommand: false, preferred: !!f.isPreferred });
    }
  }
  const seen = new Set<string>();
  return out.filter((o) => {
    const sig = o.needsCommand ? `cmd:${o.title}` : o.edits.map(editSig).join("|");
    if (!o.needsCommand && !o.edits.length && !o.elsewhere) return false; // nothing to do
    if (seen.has(sig)) return false;
    seen.add(sig);
    return true;
  });
}

/**
 * The one obvious fix: the preferred one, the only one, or the only small one next to fixes of a
 * different nature ("Import 'Scanner'" next to "Create class 'Scanner'"). Its kind is null unless
 * it is a small fix that has exactly one obvious answer.
 */
function pick(model: monaco.editor.ITextModel, opts: Option[]): { opt: Option; kind: SmallKind | null } | null {
  if (!opts.length) return null;
  const kinds = opts.map((o) => (o.needsCommand || o.elsewhere ? null : classify(model, o.edits, o.preferred)));
  const preferred = opts.map((_, i) => i).filter((i) => opts[i].preferred);
  let i: number;
  let obvious = true;
  if (preferred.length >= 1) {
    i = preferred[0];
    obvious = preferred.length === 1;
  } else if (opts.length === 1) {
    i = 0;
  } else {
    const small = kinds.map((_, j) => j).filter((j) => kinds[j] && kinds[j] !== "equals");
    if (small.length !== 1) return null; // several real choices: the student picks with the lightbulb
    i = small[0];
  }
  let kind = obvious ? kinds[i] : null;
  if (kind === "equals" && !opts[i].preferred) kind = null; // = → == only when the server prefers it
  return { opt: opts[i], kind };
}

/** The obvious fix for one diagnostic, or null (none, several to choose from, or the code changed meanwhile). */
export async function candidateFor(model: monaco.editor.ITextModel, d: any): Promise<FixCandidate | null> {
  const version = model.getVersionId();
  const opts = await optionsFor(model, d);
  if (model.isDisposed() || model.getVersionId() !== version) return null;
  const p = pick(model, opts);
  if (!p) return null;
  const o = p.opt;
  return {
    key: diagKey(model, d),
    diag: d,
    line: d.range.start.line + 1,
    explain: explanationFor(model, d),
    title: o.title,
    edits: o.edits,
    elsewhere: o.elsewhere,
    needsCommand: o.needsCommand,
    deletes: !o.needsCommand && deletesCode(model, o.edits),
    kind: p.kind,
    version,
    client: o.client,
    action: o.action,
  };
}

/** Obvious fixes for every error and warning in the file (for the Fix list). */
export async function candidatesForModel(model: monaco.editor.ITextModel, max = 60): Promise<{ list: FixCandidate[]; unfixed: number }> {
  const raw = (lsp.rawDiags.get(model.uri.toString()) ?? []).filter((d) => (d.severity ?? 1) <= 2);
  const out: FixCandidate[] = [];
  for (let i = 0; i < Math.min(raw.length, max); i += 6) {
    const batch = await Promise.all(raw.slice(i, Math.min(i + 6, max)).map((d) => candidateFor(model, d).catch(() => null)));
    for (const c of batch) if (c) out.push(c);
  }
  // One mistake is often reported twice (two servers, or two messages): keep one fix for it.
  const seen = new Set<string>();
  const list = out
    .filter((c) => {
      const sig = c.needsCommand ? `cmd:${c.line}:${c.title}` : c.edits.map(editSig).join("|");
      if (seen.has(sig)) return false;
      seen.add(sig);
      return true;
    })
    .sort((a, b) => a.line - b.line);
  return { list, unfixed: Math.max(0, raw.length - out.length) };
}

/** A fix that is just text edits in this file (no command, no other files). */
export const isPlain = (c: FixCandidate) => !c.needsCommand && !c.elsewhere && c.edits.length > 0;

/**
 * Apply edits as one undo step. Returns a function that takes exactly this change back, even after
 * more typing elsewhere; it returns false when the fixed text itself was changed since.
 */
export function applyTracked(model: monaco.editor.ITextModel, edits: PlainEdit[]): () => boolean {
  let inverse: monaco.editor.IValidEditOperation[] = [];
  model.pushStackElement();
  model.pushEditOperations([], edits.map((e) => ({ range: e.range, text: e.text, forceMoveMarkers: true })), (inv) => {
    inverse = inv;
    return null;
  });
  model.pushStackElement();
  const after = model.getAlternativeVersionId();
  const inserted = inverse.map((op) => model.getValueInRange(op.range));
  let decos = model.deltaDecorations([], inverse.map((op) => ({ range: op.range, options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } })));
  let done = false;
  return () => {
    if (done || model.isDisposed()) return false;
    const ranges = decos.map((d) => model.getDecorationRange(d));
    const intact = ranges.every((r, i) => r && model.getValueInRange(r) === inserted[i]);
    if (!intact) return false;
    done = true;
    if (model.getAlternativeVersionId() === after) {
      void model.undo();
    } else {
      model.pushStackElement();
      model.pushEditOperations([], inverse.map((op, i) => ({ range: ranges[i]!, text: op.text ?? "" })), () => null);
      model.pushStackElement();
    }
    model.deltaDecorations(decos, []);
    decos = [];
    return true;
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Apply the fixes the student ticked in the Fix list. Plain text fixes go in together as one undo
 * step (a fix that would overlap another is skipped); fixes that need the server (commands, other
 * files) are asked for again afterwards, so they fit the updated code. Returns how many were applied.
 */
export async function applyMany(model: monaco.editor.ITextModel, chosen: FixCandidate[]): Promise<number> {
  const plain = chosen.filter(isPlain);
  const other = chosen.filter((c) => !isPlain(c));
  const kept: PlainEdit[] = [];
  const seen = new Set<string>();
  let applied = 0;
  for (const c of plain) {
    const fresh = c.edits.filter((e) => !seen.has(editSig(e)));
    if (fresh.some((e) => kept.some((k) => monaco.Range.areIntersecting(k.range, e.range)))) continue;
    for (const e of fresh) {
      seen.add(editSig(e));
      kept.push(e);
    }
    applied++;
  }
  // Remember where the other fixes' mistakes are, so their positions follow the edits.
  const decos = model.deltaDecorations([], other.map((c) => ({ range: toRange(c.diag.range), options: { stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges } })));
  if (kept.length) {
    model.pushStackElement();
    model.pushEditOperations([], kept.map((e) => ({ range: e.range, text: e.text, forceMoveMarkers: true })), () => null);
    model.pushStackElement();
  }
  for (let i = 0; i < other.length; i++) {
    const r = model.getDecorationRange(decos[i]);
    if (!r || model.isDisposed()) continue;
    if (kept.length || i > 0) await wait(700); // let the server catch up with the changed text
    const c = other[i];
    const again = (await lsp.quickFixesFor(model, { ...c.diag, range: fromRange(r) })).find((x) => x.action.title === c.title);
    if (!again) continue;
    await lsp.applyAction(again.client, again.action);
    applied++;
  }
  if (!model.isDisposed()) model.deltaDecorations(decos, []);
  return applied;
}
