// Monaco editors for Learning mode. They use their own models (scheme "puirkle-learn"), so they
// never show up as tabs, never reach language servers and never touch the user's files.
import { useEffect, useRef } from "react";
import { monaco } from "../monacoSetup";
import { useStore } from "../store";
import { t } from "../i18n";
import { analyze, ghostText, type Mistake, type TypeReport } from "./typeAlong";

let modelSeq = 0;
function newModel(text: string, language: string) {
  return monaco.editor.createModel(text, language, monaco.Uri.from({ scheme: "puirkle-learn", path: `/lesson-${++modelSeq}` }));
}

/** Editor options for students: no autocomplete, no auto-closing, nothing typed for them. */
function learnOptions(fontSize: number, fontFamily: string, strict: boolean): monaco.editor.IStandaloneEditorConstructionOptions {
  return {
    fontSize: Math.max(fontSize, 15),
    fontFamily,
    lineHeight: Math.round(Math.max(fontSize, 15) * 1.6),
    fontLigatures: false,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    automaticLayout: true,
    tabSize: 4,
    insertSpaces: true,
    detectIndentation: false,
    padding: { top: 10, bottom: 10 },
    lineNumbersMinChars: 3,
    folding: false,
    glyphMargin: false,
    renderLineHighlight: "line",
    quickSuggestions: false,
    suggestOnTriggerCharacters: false,
    wordBasedSuggestions: "off",
    parameterHints: { enabled: false },
    inlineSuggest: { enabled: false },
    snippetSuggestions: "none",
    tabCompletion: "off",
    acceptSuggestionOnEnter: "off",
    codeLens: false,
    lightbulb: { enabled: "off" as never },
    hover: { enabled: "on", delay: 200 },
    linkedEditing: false,
    formatOnType: false,
    formatOnPaste: false,
    stickyScroll: { enabled: false },
    overviewRulerLanes: 0,
    hideCursorInOverviewRuler: true,
    occurrencesHighlight: "off",
    selectionHighlight: false,
    bracketPairColorization: { enabled: false },
    guides: { indentation: false },
    // Type along: really type every bracket and quote yourself. Try it / Challenge: a little help is fine.
    autoClosingBrackets: strict ? "never" : "languageDefined",
    autoClosingQuotes: strict ? "never" : "languageDefined",
    autoClosingOvertype: strict ? "never" : "auto",
    autoSurround: strict ? "never" : "languageDefined",
    autoIndent: strict ? "none" : "full",
    scrollbar: { alwaysConsumeMouseWheel: false, verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
    fixedOverflowWidgets: true,
  };
}

function useTheme() {
  return useStore((s) => (s.settings.theme === "dark" ? "puirkle-dark" : "puirkle-light"));
}

/** Height that fits `lines` lines (plus some room) without an inner scrollbar. */
export function editorHeight(lines: number, fontSize: number, min = 6) {
  const lh = Math.round(Math.max(fontSize, 15) * 1.6);
  return Math.max(min, lines + 1) * lh + 20;
}

// ---------------------------------------------------------------- plain editor (Try it, Challenge)

export function CodeEditor(props: {
  value: string;
  language: string;
  onChange: (text: string) => void;
  /** Changing this key replaces the text with `value` (e.g. "reset to example"). */
  resetKey?: string | number;
  minLines?: number;
  label: string;
}) {
  const host = useRef<HTMLDivElement>(null);
  const ed = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const settings = useStore((s) => s.settings);
  const theme = useTheme();
  const onChange = useRef(props.onChange);
  onChange.current = props.onChange;

  useEffect(() => {
    const model = newModel(props.value, props.language);
    const e = monaco.editor.create(host.current!, { ...learnOptions(settings.fontSize, settings.fontFamily, false), model, theme, ariaLabel: props.label });
    ed.current = e;
    const sub = model.onDidChangeContent(() => onChange.current(model.getValue()));
    return () => {
      sub.dispose();
      e.dispose();
      model.dispose();
      ed.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const m = ed.current?.getModel();
    if (m && props.resetKey !== undefined && m.getValue() !== props.value) m.setValue(props.value);
  }, [props.resetKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => monaco.editor.setTheme(theme), [theme]);

  const lines = Math.max(props.value.split("\n").length + 2, props.minLines ?? 6);
  return <div className="learn-editor" ref={host} style={{ height: editorHeight(Math.min(lines, 22), settings.fontSize) }} />;
}

// ---------------------------------------------------------------- type along (ghost text)

export function describeMistake(m: Mistake): string {
  if (m.want === "space") return t("learn.type.expectedSpace");
  if (m.want === "end") return t("learn.type.expectedEnd");
  if (m.want === "none") return t("learn.type.expectedNone");
  return t("learn.type.expected", { char: m.want });
}

/**
 * The student types in a normal Monaco editor with a transparent background. Behind it, a second,
 * read-only Monaco editor shows the rest of the example as faint ghost text, so both use exactly
 * the same text layout.
 */
export function TypeAlongEditor(props: {
  target: string;
  language: string;
  initial: string;
  resetKey: number;
  onReport: (r: TypeReport, text: string) => void;
}) {
  const ghostHost = useRef<HTMLDivElement>(null);
  const frontHost = useRef<HTMLDivElement>(null);
  const front = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const settings = useStore((s) => s.settings);
  const theme = useTheme();
  const onReport = useRef(props.onReport);
  onReport.current = props.onReport;

  useEffect(() => {
    const target = props.target.replace(/\s+$/, "");
    const targetLines = target.split("\n");
    const opts = learnOptions(settings.fontSize, settings.fontFamily, true);
    const ghostModel = newModel(ghostText(props.initial, target), props.language);
    const ghost = monaco.editor.create(ghostHost.current!, {
      ...opts,
      model: ghostModel,
      theme,
      readOnly: true,
      domReadOnly: true,
      renderLineHighlight: "none",
      cursorStyle: "line-thin",
      matchBrackets: "never",
      hover: { enabled: "off" },
      scrollbar: { vertical: "hidden", horizontal: "hidden", handleMouseWheel: false },
    } as monaco.editor.IStandaloneEditorConstructionOptions);
    const model = newModel(props.initial, props.language);
    const ed = monaco.editor.create(frontHost.current!, { ...opts, model, theme, ariaLabel: t("learn.step.type") });
    front.current = ed;
    const marks = ed.createDecorationsCollection();
    const next = ghost.createDecorationsCollection();

    const refresh = () => {
      const text = model.getValue();
      ghostModel.setValue(ghostText(text, target));
      const r = analyze(text, target);
      marks.set(
        r.mistakes.map((m) => ({
          range: new monaco.Range(m.line, m.col, m.line, m.col + m.len),
          options: {
            inlineClassName: m.want === "end" || m.want === "none" ? "learn-extra" : "learn-wrong",
            hoverMessage: { value: describeMistake(m) },
            stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
          },
        })),
      );
      // The next character to type glows a little in the ghost text.
      const pos = ed.getPosition();
      if (pos && !r.done) {
        const w = targetLines[pos.lineNumber - 1];
        if (w !== undefined && pos.column <= w.length) {
          next.set([{ range: new monaco.Range(pos.lineNumber, pos.column, pos.lineNumber, pos.column + 1), options: { inlineClassName: "learn-next" } }]);
        } else next.clear();
      } else next.clear();
      onReport.current(r, text);
    };

    const subs = [
      model.onDidChangeContent(() => refresh()),
      // Enter starts the new line with the example's indentation, like a helpful teacher.
      ed.onKeyDown((e) => {
        if (e.keyCode !== monaco.KeyCode.Enter || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
        const sel = ed.getSelection();
        if (!sel) return;
        const want = targetLines[sel.endLineNumber]; // the line after the cursor's line
        const indent = want ? /^ */.exec(want)![0] : "";
        e.preventDefault();
        e.stopPropagation();
        ed.executeEdits("learn", [{ range: sel, text: "\n" + indent, forceMoveMarkers: true }]);
        ed.setPosition({ lineNumber: sel.startLineNumber + 1, column: indent.length + 1 });
        ed.pushUndoStop();
      }),
      ed.onDidChangeCursorPosition(() => refresh()),
      ed.onDidScrollChange((e) => ghost.setScrollPosition({ scrollTop: e.scrollTop, scrollLeft: e.scrollLeft })),
    ];
    refresh();
    setTimeout(() => ed.focus(), 50);
    return () => {
      subs.forEach((d) => d.dispose());
      ed.dispose();
      ghost.dispose();
      model.dispose();
      ghostModel.dispose();
      front.current = null;
    };
  }, [props.target, props.resetKey, settings.fontSize, settings.fontFamily]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => monaco.editor.setTheme(theme), [theme]);

  const lines = props.target.split("\n").length + 2;
  return (
    <div className="learn-typealong" style={{ height: editorHeight(lines, settings.fontSize, 5) }}>
      <div className="learn-ghost" ref={ghostHost} aria-hidden="true" />
      <div className="learn-front" ref={frontHost} />
    </div>
  );
}

/** Syntax-coloured, read-only code (Teach step, answers). */
export function CodeBlock({ code, language }: { code: string; language: string }) {
  const ref = useRef<HTMLPreElement>(null);
  useEffect(() => {
    let live = true;
    monaco.editor.colorize(code, language, { tabSize: 4 }).then((html) => {
      if (live && ref.current) ref.current.innerHTML = html;
    });
    return () => {
      live = false;
    };
  }, [code, language]);
  return (
    <pre className="learn-code" ref={ref}>
      {code}
    </pre>
  );
}
