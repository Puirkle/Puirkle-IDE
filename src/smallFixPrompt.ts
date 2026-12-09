// The "Small mistake on line 5. Fix it?" prompt next to a small mistake, and automatic fixing of
// small mistakes the student chose to have fixed. It only looks once the student has stopped
// typing, never fixes the line the cursor is on, and never fixes the same mistake twice (so an
// Undo or Ctrl+Z sticks).
import { monaco } from "./monacoSetup";
import { lsp } from "./lsp/manager";
import { getState, subscribe, toast, dismissToast, updateSettings } from "./store";
import { t, type MessageKey } from "./i18n";
import { applyTracked, candidateFor, diagKey, type FixCandidate } from "./smallFixes";
import { describe, preview, type SmallKind } from "./fixAnalysis";

/** Quiet time after typing before looking for small mistakes. */
const IDLE_MS = 1200;
/** After this long without typing, also ask (never auto-fix) about the line the cursor is on. */
const LONG_IDLE_MS = 5000;
/** How long the "Fixed ... Undo" notice stays. */
const NOTICE_MS = 8000;

export const kindName = (k: SmallKind | string) => t(`fix.kind.${k}` as MessageKey);

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}

/** The before/after lines of a fix, as a small diff. */
export function diffNode(model: monaco.editor.ITextModel, c: FixCandidate, maxLines = 4): HTMLElement {
  const p = preview(model, c.edits, maxLines);
  const box = el("div", "sfx-diff");
  for (const l of p.before) {
    const row = el("div", "sfx-line del");
    row.append(el("span", "sfx-sign", "−"), el("code", undefined, l || " "));
    row.setAttribute("aria-label", `${t("fix.prompt.before")}: ${l}`);
    box.append(row);
  }
  for (const l of p.after) {
    const row = el("div", "sfx-line add");
    row.append(el("span", "sfx-sign", "+"), el("code", undefined, l || " "));
    row.setAttribute("aria-label", `${t("fix.prompt.after")}: ${l}`);
    box.append(row);
  }
  return box;
}

/** "Added the missing ; on line 5." and the like. */
function doneText(model: monaco.editor.ITextModel, c: FixCandidate): string {
  const kind = c.kind as SmallKind;
  const info = describe(model, kind, c.edits);
  const line = kind === "import" ? c.line : c.edits[0].range.startLineNumber;
  if (kind === "punct") return t("fix.done.punct", { char: info.char ?? "", line });
  if (kind === "import") return t("fix.done.import", { text: info.text ?? "", line });
  return t("fix.done.change", { from: info.from ?? "", to: info.to ?? "", line });
}

const openSettings = () => void import("./workspace").then((m) => m.openFile(m.SETTINGS_TAB));

/** Watch an editor for small mistakes. */
export function installSmallFixes(ed: monaco.editor.IStandaloneCodeEditor): monaco.IDisposable {
  let timer = 0;
  let lastEdit = 0;
  /** uri -> when the student last changed that file / when its diagnostics last arrived. */
  const editedAt = new Map<string, number>();
  const diagsAt = new Map<string, number>();
  /** Mistakes the student said "Not now" to (or typed past), and ones already fixed automatically. */
  const notNow = new Set<string>();
  const autoDone = new Set<string>();
  /** `${version}|${key}` -> the fix found (null: no small fix). */
  const cache = new Map<string, FixCandidate | null>();
  let running = false;
  let ownEdit = false;
  let prompt: { widget: monaco.editor.IContentWidget; cand: FixCandidate } | null = null;
  const promptOpen = ed.createContextKey<boolean>("puirkleSmallFixPrompt", false);

  const schedule = (ms = IDLE_MS) => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void evaluate(), ms);
  };

  function hidePrompt(dismissed: boolean) {
    if (!prompt) return;
    if (dismissed) notNow.add(prompt.cand.key);
    ed.removeContentWidget(prompt.widget);
    prompt = null;
    promptOpen.set(false);
  }

  /** Apply a fix the student asked for (or chose to have done automatically). */
  function apply(model: monaco.editor.ITextModel, c: FixCandidate): (() => boolean) | null {
    if (model.isDisposed() || model.getVersionId() !== c.version) return null;
    autoDone.add(c.key); // never fix the same mistake twice: Ctrl+Z brings it back for good
    ownEdit = true;
    try {
      return applyTracked(model, c.edits);
    } finally {
      ownEdit = false;
    }
  }

  function autoFix(model: monaco.editor.ITextModel, c: FixCandidate) {
    const msg = doneText(model, c);
    const undo = apply(model, c);
    if (!undo) return;
    const id = toast("info", msg, [
      { label: t("fix.undo"), run: () => { if (!undo()) toast("info", t("fix.undo.tooLate")); } },
    ]);
    setTimeout(() => dismissToast(id), NOTICE_MS);
  }

  function showPrompt(model: monaco.editor.ITextModel, c: FixCandidate) {
    const kind = c.kind as SmallKind;
    const node = el("div", "sfx-prompt");
    node.setAttribute("role", "group");
    node.setAttribute("aria-label", t("fix.prompt.label"));
    const head = el("div", "sfx-head");
    head.append(el("i", "codicon codicon-lightbulb"), el("span", undefined, t("fix.prompt.title", { line: c.line })));
    const why = el("div", "sfx-why", c.explain);
    const buttons = el("div", "sfx-buttons");
    const fix = el("button", "btn small primary", t("fix.prompt.fix"));
    const later = el("button", "btn small", t("fix.prompt.notNow"));
    const always = el("button", "btn small", t("fix.prompt.always"));
    always.title = t("fix.prompt.always.hint", { kind: kindName(kind) });
    for (const b of [fix, later, always]) b.type = "button";
    buttons.append(fix, later, always);
    node.append(head, why, diffNode(model, c), buttons);
    // Keep clicks inside the prompt away from the editor (it would move the cursor).
    node.addEventListener("mousedown", (e) => e.stopPropagation());

    fix.onclick = () => {
      hidePrompt(false);
      apply(model, c);
      ed.focus();
      schedule(600);
    };
    later.onclick = () => {
      hidePrompt(true);
      ed.focus();
    };
    always.onclick = () => {
      const kinds = getState().settings.autoFixKinds;
      if (!kinds.includes(kind)) updateSettings({ autoFixKinds: [...kinds, kind] });
      hidePrompt(false);
      apply(model, c);
      ed.focus();
      toast("info", t("fix.always.done", { kind: kindName(kind) }), [{ label: t("fix.openSettings"), run: openSettings }]);
      schedule(600);
    };

    const position = { lineNumber: c.line, column: Math.max(1, c.diag.range.start.character + 1) };
    const widget: monaco.editor.IContentWidget = {
      allowEditorOverflow: true,
      getId: () => "puirkle.smallFixPrompt",
      getDomNode: () => node,
      getPosition: () => ({
        position,
        preference: [monaco.editor.ContentWidgetPositionPreference.BELOW, monaco.editor.ContentWidgetPositionPreference.ABOVE],
      }),
    };
    prompt = { widget, cand: c };
    ed.addContentWidget(widget);
    promptOpen.set(true);
  }

  async function evaluate() {
    if (running || prompt) return;
    const s = getState().settings;
    if (s.smallFixes === "off") return;
    const model = ed.getModel();
    if (!model || model.uri.scheme !== "file" || model.isDisposed()) return;
    const uri = model.uri.toString();
    const idle = Date.now() - lastEdit;
    if (idle < IDLE_MS) return schedule(IDLE_MS - idle + 50);
    const raw = lsp.rawDiags.get(uri);
    if (!raw?.length) return;
    // Only trust diagnostics made for the text as it is now. A server that sends the document
    // version tells us; otherwise they must have arrived after the last edit (their arrival
    // schedules another look).
    const version = model.getVersionId();
    const dv = lsp.diagVersions.get(uri);
    if (dv !== undefined ? dv !== version : (diagsAt.get(uri) ?? 0) < (editedAt.get(uri) ?? 0)) return;

    const cursorLine = ed.getPosition()?.lineNumber ?? 0;
    const longIdle = idle >= LONG_IDLE_MS;
    const todo = raw
      .filter((d) => (d.severity ?? 1) <= 2)
      .map((d) => ({ d, key: diagKey(model, d), from: d.range.start.line + 1, to: d.range.end.line + 1 }))
      .filter((x) => !notNow.has(x.key) && !autoDone.has(x.key) && cache.get(`${version}|${x.key}`) !== null)
      .sort((a, b) => Math.abs(a.from - cursorLine) - Math.abs(b.from - cursorLine))
      .slice(0, 8);
    if (!todo.length) return;
    if (cache.size > 300) cache.clear();
    running = true;
    let waiting = false;
    try {
      for (const x of todo) {
        const ck = `${version}|${x.key}`;
        let c = cache.get(ck);
        if (c === undefined) {
          c = await candidateFor(model, x.d).catch(() => null);
          if (ed.getModel() !== model || model.getVersionId() !== version) return;
          cache.set(ck, c?.kind ? c : null);
        }
        if (!c?.kind || prompt) continue;
        const st = getState().settings;
        if (st.smallFixes === "off") return;
        const auto = st.smallFixes === "auto" || st.autoFixKinds.includes(c.kind);
        const touchesCursor = (cursorLine >= x.from && cursorLine <= x.to) || c.edits.some((e) => cursorLine >= e.range.startLineNumber && cursorLine <= e.range.endLineNumber);
        // Leave the line being typed on alone: auto-fix once the cursor moves away; ask only after a longer pause.
        if (touchesCursor && (auto || !longIdle)) {
          waiting = true;
          continue;
        }
        if (auto) autoFix(model, c);
        else showPrompt(model, c);
        return;
      }
    } finally {
      running = false;
    }
    if (waiting && !longIdle) schedule(LONG_IDLE_MS - idle + 50);
  }

  // Escape closes the prompt ("Not now") unless something else in the editor wants it.
  ed.addCommand(monaco.KeyCode.Escape, () => hidePrompt(true), "puirkleSmallFixPrompt && !suggestWidgetVisible && !findWidgetVisible && !parameterHintsVisible");

  let lastLine = 0;
  const subs: monaco.IDisposable[] = [
    ed.onDidChangeModelContent(() => {
      const m = ed.getModel();
      if (m) editedAt.set(m.uri.toString(), Date.now());
      if (ownEdit) return;
      lastEdit = Date.now();
      if (prompt) hidePrompt(true); // typed past it: same as "Not now"
      schedule();
    }),
    ed.onDidChangeCursorPosition((e) => {
      if (e.position.lineNumber === lastLine) return;
      lastLine = e.position.lineNumber;
      schedule(Math.max(300, IDLE_MS - (Date.now() - lastEdit)));
    }),
    ed.onDidChangeModel(() => {
      hidePrompt(false);
      schedule();
    }),
  ];
  const unDiags = lsp.onDiagnosticsChanged((uri) => {
    diagsAt.set(uri, Date.now());
    if (ed.getModel()?.uri.toString() === uri) schedule(Math.max(300, IDLE_MS - (Date.now() - lastEdit)));
  });
  let mode = getState().settings.smallFixes;
  const unStore = subscribe(() => {
    const m = getState().settings.smallFixes;
    if (m === mode) return;
    mode = m;
    if (m === "off") hidePrompt(false);
    else schedule(300);
  });

  return {
    dispose() {
      clearTimeout(timer);
      hidePrompt(false);
      subs.forEach((d) => d.dispose());
      unDiags();
      unStore();
    },
  };
}
