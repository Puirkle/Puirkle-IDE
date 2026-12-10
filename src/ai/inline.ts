// AI features in the editor:
//  - ghost-text autocomplete while typing (Tab accepts, Esc dismisses, Ctrl+→ accepts a word)
//  - Ctrl+I "Ask AI to edit / generate" for the selection or at the cursor
//  - "✨ Fix with AI" quick fix on errors and warnings
import { monaco } from "../monacoSetup";
import { inputBox } from "../dialogs";
import { dismissToast, toast } from "../store";
import { aiReady, getAiConfig, setAiConfig } from "./config";
import { ask, ollamaFim } from "./providers";
import { t as tr } from "../i18n";

const COMPLETE_SYSTEM = [
  "You are a code completion engine inside an IDE.",
  "The user's file is given with a <CURSOR> marker. Reply with ONLY the exact text to insert at <CURSOR>.",
  "Rules: no explanations, no markdown fences, never repeat the code before or after the cursor,",
  "match the file's indentation and style, finish the current statement or the smallest useful block.",
  "If nothing useful can be inserted, reply with nothing.",
].join(" ");

const EDIT_SYSTEM = [
  "You are an expert programmer editing code inside an IDE.",
  "Return ONLY the replacement code for the given region — no explanations, no markdown fences.",
  "Keep the surrounding indentation, the language and the code style. Keep everything the instruction does not ask to change.",
].join(" ");

function stripFences(s: string): string {
  const m = s.match(/^\s*```[\w+#.-]*\n([\s\S]*?)\n?```\s*$/);
  return m ? m[1] : s;
}

/** Remove parts of a completion that duplicate the text around the cursor. */
function clean(raw: string, linePrefix: string, suffix: string, maxLines: number): string {
  let s = stripFences(raw).replace(/\r\n/g, "\n");
  s = s.replace(/<CURSOR>/g, "");
  // The model sometimes repeats the current line before continuing it.
  const lp = linePrefix.trimStart();
  if (lp && s.trimStart().startsWith(lp) && lp.length > 2) s = s.trimStart().slice(lp.length);
  // Cut text that already follows the cursor.
  const after = suffix.replace(/\r\n/g, "\n");
  const firstAfter = after.split("\n")[0].trim();
  if (firstAfter.length > 1) {
    const i = s.lastIndexOf(firstAfter);
    if (i > 0 && s.slice(i).trim() === after.slice(0, s.length - i).trim()) s = s.slice(0, i);
    else if (s.trimEnd().endsWith(firstAfter)) s = s.trimEnd().slice(0, -firstAfter.length);
  }
  const lines = s.split("\n");
  if (lines.length > maxLines) s = lines.slice(0, maxLines).join("\n");
  return s.replace(/\s+$/, (ws) => (ws.includes("\n") ? "" : ws));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const cache = new Map<string, string>();

function fileLabel(model: monaco.editor.ITextModel) {
  const p = model.uri.path;
  return `${p.slice(p.lastIndexOf("/") + 1)} (${model.getLanguageId()})`;
}

async function complete(model: monaco.editor.ITextModel, pos: monaco.Position, token: monaco.CancellationToken): Promise<string> {
  const c = getAiConfig();
  const full = model.getValue();
  const offset = model.getOffsetAt(pos);
  const prefix = full.slice(Math.max(0, offset - 6000), offset);
  const suffix = full.slice(offset, offset + 2000);
  const linePrefix = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
  const key = `${model.uri}|${prefix.slice(-400)}|${suffix.slice(0, 200)}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  let raw: string | null = null;
  if (c.provider === "ollama") raw = await ollamaFim(prefix, suffix, c.maxLines * 24);
  if (raw === null) {
    if (token.isCancellationRequested) return "";
    raw = await ask({
      fast: true,
      system: COMPLETE_SYSTEM,
      user: `File: ${fileLabel(model)}\n<file>\n${prefix}<CURSOR>${suffix}\n</file>`,
    });
  }
  const text = clean(raw, linePrefix, suffix, c.maxLines);
  cache.set(key, text);
  if (cache.size > 200) cache.delete(cache.keys().next().value!);
  return text;
}

let registered = false;

export function registerAi() {
  if (registered) return;
  registered = true;

  // ---- ghost text -------------------------------------------------------------------
  monaco.languages.registerInlineCompletionsProvider({ pattern: "**" }, {
    async provideInlineCompletions(model, position, context, token) {
      const c = getAiConfig();
      if (!c.inline || !aiReady(c)) return { items: [] };
      // Only real files (not jdt:// and other read-only virtual documents).
      if (model.uri.scheme !== "file") return { items: [] };
      const explicit = context.triggerKind === monaco.languages.InlineCompletionTriggerKind.Explicit;
      if (!explicit) {
        await sleep(c.debounceMs);
        if (token.isCancellationRequested) return { items: [] };
        // Don't suggest in the middle of a word or on an empty file.
        const line = model.getLineContent(position.lineNumber);
        const next = line.charAt(position.column - 1);
        if (/\w/.test(next)) return { items: [] };
        if (model.getValueLength() < 3) return { items: [] };
      }
      try {
        const text = await complete(model, position, token);
        if (token.isCancellationRequested || !text.trim()) return { items: [] };
        return { items: [{ insertText: text, range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column) }] };
      } catch {
        return { items: [] };
      }
    },
    disposeInlineCompletions() {},
  });

  // ---- Ctrl+I: edit selection / generate at cursor -----------------------------------
  monaco.editor.addEditorAction({
    id: "puirkle.ai.edit",
    label: "AI: Edit Selection or Generate Code…",
    keybindings: [monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyI],
    contextMenuGroupId: "0_ai",
    contextMenuOrder: 1,
    run: (ed) => aiEdit(ed as monaco.editor.IStandaloneCodeEditor),
  });
  monaco.editor.addEditorAction({
    id: "puirkle.ai.addToChat",
    label: "AI: Add to Chat",
    contextMenuGroupId: "0_ai",
    contextMenuOrder: 0,
    run: (ed) => void import("./chatContext").then((m) => m.addSelectionToChat(ed)),
  });
  monaco.editor.addEditorAction({
    id: "puirkle.ai.fixInChat",
    label: "AI: Fix in Chat",
    contextMenuGroupId: "0_ai",
    contextMenuOrder: 3,
    run: (ed) => void import("./chatContext").then((m) => m.fixInChat(ed)),
  });
  monaco.editor.addEditorAction({
    id: "puirkle.ai.fixFile",
    label: "AI: Fix Code",
    contextMenuGroupId: "0_ai",
    contextMenuOrder: 2,
    run: (ed) => aiFixCode(ed as monaco.editor.IStandaloneCodeEditor),
  });
  monaco.editor.addEditorAction({
    id: "puirkle.ai.suggest",
    label: "AI: Suggest Code Here",
    keybindings: [monaco.KeyMod.Alt | monaco.KeyCode.Backslash],
    run: (ed) => {
      if (!ensureReady()) return;
      ed.trigger("ai", "editor.action.inlineSuggest.trigger", {});
    },
  });
  monaco.editor.addEditorAction({
    id: "puirkle.ai.toggleInline",
    label: "AI: Toggle Autocomplete",
    run: () => {
      const on = !getAiConfig().inline;
      setAiConfig({ inline: on });
      toast("info", on ? tr("toast.ai.on") : tr("toast.ai.off"));
    },
  });

  // ---- quick fix: Fix with AI -------------------------------------------------------
  monaco.editor.registerCommand("puirkle.ai.fix", (_a, uri: string, line: number, endLine: number, problems: string) => {
    const model = monaco.editor.getModel(monaco.Uri.parse(uri));
    if (model) void fixWithAi(model, line, endLine, problems);
  });
  monaco.languages.registerCodeActionProvider({ pattern: "**" }, {
    provideCodeActions(model, range, context) {
      if (!aiReady() || !context.markers.length) return { actions: [], dispose() {} };
      const markers = context.markers.filter((m) => m.severity >= monaco.MarkerSeverity.Warning);
      if (!markers.length) return { actions: [], dispose() {} };
      const line = Math.min(range.startLineNumber, ...markers.map((m) => m.startLineNumber));
      const endLine = Math.max(range.endLineNumber, ...markers.map((m) => m.endLineNumber));
      const problems = markers.map((m) => `line ${m.startLineNumber}: ${m.message}`).join("\n");
      return {
        actions: [{
          title: "Fix with AI",
          kind: "quickfix",
          diagnostics: markers,
          command: { id: "puirkle.ai.fix", title: "Fix with AI", arguments: [model.uri.toString(), line, endLine, problems] },
        }],
        dispose() {},
      };
    },
  });
}

function ensureReady(): boolean {
  if (aiReady()) return true;
  toast("info", tr("toast.ai.setup"), [
    { label: tr("toast.openAiSettings"), run: () => window.dispatchEvent(new CustomEvent("puirkle:open-ai-settings")) },
  ]);
  return false;
}

/** Replace lines [start, end] of the model with an AI rewrite (one undo step). */
async function rewriteRegion(model: monaco.editor.ITextModel, range: monaco.Range, instruction: string, busyMsg: string) {
  const original = model.getValueInRange(range);
  const before = model.getValueInRange(new monaco.Range(Math.max(1, range.startLineNumber - 60), 1, range.startLineNumber, range.startColumn));
  const after = model.getValueInRange(new monaco.Range(range.endLineNumber, range.endColumn, Math.min(model.getLineCount(), range.endLineNumber + 30), 10_000));
  const versionAtStart = model.getAlternativeVersionId();
  const id = toast("info", busyMsg, undefined, { progress: true, sticky: true });
  try {
    const reply = await ask({
      system: EDIT_SYSTEM,
      user:
        `File: ${fileLabel(model)}\nInstruction: ${instruction}\n\n` +
        `<before>\n${before}\n</before>\n` +
        (original ? `<region>\n${original}\n</region>\n` : `<region>\n</region>  (empty: write new code to insert here)\n`) +
        `<after>\n${after}\n</after>\n\nReturn only the new content for <region>.`,
    });
    let text = stripFences(reply.replace(/^\s*<region>\n?|\n?<\/region>\s*$/g, ""));
    if (original.endsWith("\n") && !text.endsWith("\n")) text += "\n";
    if (model.isDisposed()) return;
    if (model.getAlternativeVersionId() !== versionAtStart && model.getValueInRange(range) !== original) {
      toast("warning", tr("toast.ai.changed"));
      return;
    }
    model.pushStackElement();
    model.pushEditOperations([], [{ range, text }], () => null);
    model.pushStackElement();
    toast("info", tr("toast.ai.applied"));
  } catch (e) {
    toast("error", tr("toast.ai.failed", { error: String((e as Error)?.message ?? e) }));
  } finally {
    dismissToast(id);
  }
}

async function aiEdit(ed: monaco.editor.IStandaloneCodeEditor) {
  if (!ensureReady()) return;
  const model = ed.getModel();
  const sel = ed.getSelection();
  if (!model || !sel) return;
  const hasSel = !sel.isEmpty();
  const instruction = await inputBox({
    prompt: hasSel ? "AI: what should change in the selected code?" : "AI: what code should be written here?",
    placeholder: hasSel ? "e.g. add null checks, convert to a stream, add comments" : "e.g. a method that reads a CSV file into a List<Customer>",
  });
  if (!instruction) return;
  const range = hasSel
    ? new monaco.Range(sel.startLineNumber, 1, sel.endLineNumber, model.getLineMaxColumn(sel.endLineNumber))
    : new monaco.Range(sel.startLineNumber, sel.startColumn, sel.startLineNumber, sel.startColumn);
  await rewriteRegion(model, range, instruction, "AI is writing code…");
}

async function fixWithAi(model: monaco.editor.ITextModel, line: number, endLine: number, problems: string) {
  if (!ensureReady()) return;
  const start = Math.max(1, line - 3);
  const end = Math.min(model.getLineCount(), endLine + 3);
  const range = new monaco.Range(start, 1, end, model.getLineMaxColumn(end));
  await rewriteRegion(model, range, `Fix these problems, changing as little as possible:\n${problems}`, "AI is fixing the problem…");
}

/** AI: Fix Code — fixes the errors and warnings in this file (or in the selection). With no
 *  problems reported, it reviews the selection (or the whole file) for bugs and fixes them. */
async function aiFixCode(ed: monaco.editor.IStandaloneCodeEditor) {
  if (!ensureReady()) return;
  const model = ed.getModel();
  const sel = ed.getSelection();
  if (!model || !sel) return;
  const hasSel = !sel.isEmpty();
  const markers = monaco.editor
    .getModelMarkers({ resource: model.uri })
    .filter((m) => m.severity >= monaco.MarkerSeverity.Warning)
    .filter((m) => !hasSel || (m.startLineNumber >= sel.startLineNumber && m.endLineNumber <= sel.endLineNumber));
  let start = hasSel ? sel.startLineNumber : 1;
  let end = hasSel ? sel.endLineNumber : model.getLineCount();
  if (markers.length && !hasSel) {
    // Only rewrite the part of the file around the problems.
    start = Math.max(1, Math.min(...markers.map((m) => m.startLineNumber)) - 3);
    end = Math.min(model.getLineCount(), Math.max(...markers.map((m) => m.endLineNumber)) + 3);
  }
  const range = new monaco.Range(start, 1, end, model.getLineMaxColumn(end));
  const instruction = markers.length
    ? `Fix these problems, changing as little as possible:\n${markers.map((m) => `line ${m.startLineNumber}: ${m.message}`).join("\n")}`
    : "Find and fix bugs in this code (wrong logic, crashes, off-by-one, missing null checks). Change as little as possible and keep working code as it is.";
  await rewriteRegion(model, range, instruction, markers.length ? "AI is fixing the problems…" : "AI is checking the code for bugs…");
}

/** Run an AI editor action from a menu or the command palette. */
export function runAiAction(id: "puirkle.ai.edit" | "puirkle.ai.fixFile" | "puirkle.ai.suggest", ed: monaco.editor.ICodeEditor | null | undefined) {
  if (!ed || !ed.getModel()) return toast("info", "Open a file first.");
  const editor = ed as monaco.editor.IStandaloneCodeEditor;
  editor.focus();
  if (id === "puirkle.ai.edit") void aiEdit(editor);
  else if (id === "puirkle.ai.fixFile") void aiFixCode(editor);
  else if (ensureReady()) editor.trigger("ai", "editor.action.inlineSuggest.trigger", {});
}
