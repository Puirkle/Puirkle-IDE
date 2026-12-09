// Beginner quick fixes for Java that Eclipse JDT (jdtls) doesn't offer itself.
// They show in the same lightbulb menu as the language server's fixes.
import { monaco } from "./monacoSetup";
import { t } from "./i18n";

type Fix = monaco.languages.CodeAction;

const NUMBER_PARSE: Record<string, string> = {
  int: "Integer.parseInt", long: "Long.parseLong", double: "Double.parseDouble", float: "Float.parseFloat",
  short: "Short.parseShort", byte: "Byte.parseByte", Integer: "Integer.parseInt", Long: "Long.parseLong", Double: "Double.parseDouble",
};
const NUMERIC = new Set(["int", "long", "double", "float", "short", "byte", "Integer", "Long", "Double", "Float"]);

function edit(model: monaco.editor.ITextModel, range: monaco.IRange, text: string): monaco.languages.IWorkspaceTextEdit {
  return { resource: model.uri, textEdit: { range, text }, versionId: model.getVersionId() };
}

function fix(title: string, marker: monaco.editor.IMarkerData, edits: monaco.languages.IWorkspaceTextEdit[], preferred = false): Fix {
  return { title, kind: "quickfix", diagnostics: [marker], isPreferred: preferred, edit: { edits } };
}

const indentOf = (s: string) => /^\s*/.exec(s)![0];

/** Move a statement that sits directly in a class body into main (creating main if needed). */
function moveIntoMain(model: monaco.editor.ITextModel, marker: monaco.editor.IMarkerData): Fix | undefined {
  const ln = marker.startLineNumber;
  const stmt = model.getLineContent(ln);
  if (!stmt.trim()) return undefined;
  const lineRange = { startLineNumber: ln, startColumn: 1, endLineNumber: ln + 1, endColumn: 1 };
  const indent = indentOf(stmt) || "    ";
  for (let i = 1; i <= model.getLineCount(); i++) {
    if (i === ln || !/\bstatic\s+void\s+main\s*\(/.test(model.getLineContent(i))) continue;
    // Opening brace of main: on this line or one of the next few.
    for (let j = i; j <= Math.min(i + 3, model.getLineCount()); j++) {
      if (!model.getLineContent(j).includes("{")) continue;
      const inner = indentOf(model.getLineContent(i)) + "    ";
      const insertAt = { startLineNumber: j + 1, startColumn: 1, endLineNumber: j + 1, endColumn: 1 };
      return fix(t("jx.fix.moveToMain"), marker, [edit(model, lineRange, ""), edit(model, insertAt, inner + stmt.trim() + "\n")], true);
    }
  }
  const wrapped = `${indent}public static void main(String[] args) {\n${indent}    ${stmt.trim()}\n${indent}}\n`;
  return fix(t("jx.fix.wrapMain"), marker, [edit(model, lineRange, wrapped)], true);
}

function typeMismatchFixes(model: monaco.editor.ITextModel, marker: monaco.editor.IMarkerData, from: string, to: string): Fix[] {
  const range = { startLineNumber: marker.startLineNumber, startColumn: marker.startColumn, endLineNumber: marker.endLineNumber, endColumn: marker.endColumn };
  const text = model.getValueInRange(range);
  if (!text.trim()) return [];
  const out: Fix[] = [];
  if (from === "String" && NUMBER_PARSE[to]) {
    const lit = /^"(-?\d+(?:\.\d+)?)"$/.exec(text.trim());
    if (lit) out.push(fix(t("jx.fix.removeQuotes"), marker, [edit(model, range, lit[1])], true));
    out.push(fix(t("jx.fix.parse", { parse: NUMBER_PARSE[to] }), marker, [edit(model, range, `${NUMBER_PARSE[to]}(${text})`)], !lit));
  } else if (to === "String" && NUMERIC.has(from)) {
    if (/^-?\d+(?:\.\d+)?[dDfFlL]?$/.test(text.trim())) out.push(fix(t("jx.fix.addQuotes"), marker, [edit(model, range, `"${text.trim()}"`)], true));
    out.push(fix(t("jx.fix.valueOf"), marker, [edit(model, range, `String.valueOf(${text})`)]));
  } else if (to === "boolean") {
    // `if (a = b)`: an assignment where a comparison was meant.
    const m = /^(.+?)\s*(?<![=!<>])=(?!=)\s*(.+)$/.exec(text.trim());
    if (m) {
      const isText = from === "String" || /^"/.test(m[2]);
      out.push(
        isText
          ? fix(t("jx.fix.useEquals"), marker, [edit(model, range, `${m[1]}.equals(${m[2]})`)], true)
          : fix(t("jx.fix.useDoubleEquals"), marker, [edit(model, range, `${m[1]} == ${m[2]}`)], true),
      );
    }
  }
  return out;
}

/** Puirkle's own Java fixes for one error (also used by the small-mistake prompt and the Fix list). */
export function fixesFor(model: monaco.editor.ITextModel, marker: monaco.editor.IMarkerData): Fix[] {
  // Marker text is "plain explanation\n\ncompiler message"; match on the compiler's part.
  const msg = marker.message.split("\n").pop() ?? marker.message;
  if (/Syntax error on token "\.", @ expected after this token|to complete MethodHeaderName|^<identifier> expected/.test(msg)) {
    const f = moveIntoMain(model, marker);
    return f ? [f] : [];
  }
  if (/Syntax error, insert ";" to complete/.test(msg)) {
    const at = { startLineNumber: marker.endLineNumber, startColumn: marker.endColumn, endLineNumber: marker.endLineNumber, endColumn: marker.endColumn };
    return [fix(t("jx.fix.insertSemicolon"), marker, [edit(model, at, ";")], true)];
  }
  if (/Syntax error, insert "}" to complete/.test(msg)) {
    const last = model.getLineCount();
    const end = { startLineNumber: last, startColumn: model.getLineMaxColumn(last), endLineNumber: last, endColumn: model.getLineMaxColumn(last) };
    return [fix(t("jx.fix.insertBrace"), marker, [edit(model, end, (model.getLineContent(last).trim() ? "\n" : "") + "}\n")], true)];
  }
  const tm = /Type mismatch: cannot convert from (\S+) to (\S+)/.exec(msg);
  if (tm) return typeMismatchFixes(model, marker, tm[1].replace(/^.*\./, ""), tm[2].replace(/^.*\./, ""));
  return [];
}

let registered = false;
/** Register once; Monaco merges these with the language server's own code actions. */
export function registerJavaQuickFixes() {
  if (registered) return;
  registered = true;
  monaco.languages.registerCodeActionProvider(
    "java",
    {
      provideCodeActions(model, _range, context) {
        const seen = new Set<string>();
        const actions: Fix[] = [];
        for (const m of context.markers) {
          if (m.severity !== monaco.MarkerSeverity.Error) continue;
          for (const f of fixesFor(model, m)) {
            if (seen.has(f.title)) continue; // one syntax error often comes as 3–4 markers on a line
            seen.add(f.title);
            actions.push(f);
          }
        }
        return { actions, dispose() {} };
      },
    },
    { providedCodeActionKinds: ["quickfix"] },
  );
}
