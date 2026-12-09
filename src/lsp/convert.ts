import { monaco } from "../monacoSetup";

export interface LPos { line: number; character: number }
export interface LRange { start: LPos; end: LPos }
export interface LTextEdit { range: LRange; newText: string }
export interface LLocation { uri: string; range: LRange }

export const toPos = (p: LPos): monaco.IPosition => ({ lineNumber: p.line + 1, column: p.character + 1 });
export const toRange = (r: LRange): monaco.Range =>
  new monaco.Range(r.start.line + 1, r.start.character + 1, r.end.line + 1, r.end.character + 1);
export const fromPos = (p: monaco.IPosition): LPos => ({ line: p.lineNumber - 1, character: p.column - 1 });
export const fromRange = (r: monaco.IRange): LRange => ({
  start: { line: r.startLineNumber - 1, character: r.startColumn - 1 },
  end: { line: r.endLineNumber - 1, character: r.endColumn - 1 },
});

/** Original URI strings for virtual docs (jdt://...) keyed by monaco's normalised form. */
const virtualUris = new Map<string, string>();
export function rememberVirtual(original: string) {
  virtualUris.set(monaco.Uri.parse(original).toString(), original);
}
/** Monaco writes Windows drives as `file:///c%3A/…`. Some servers (csharp-ls) decode that into
 *  a broken path, so send the plain `file:///c:/…` form, which every server accepts. */
const plainDrive = (uri: string) => uri.replace(/^file:\/\/\/([a-zA-Z])%3A/, "file:///$1:");
export function docUri(model: monaco.editor.ITextModel): string {
  const s = model.uri.toString();
  return virtualUris.get(s) ?? plainDrive(s);
}
export function pathToUri(path: string): string {
  return plainDrive(monaco.Uri.file(path).toString());
}
export function uriToPathOrId(uri: string): string {
  return uri.startsWith("file:") ? monaco.Uri.parse(uri).fsPath : uri;
}
export function modelForUri(uri: string): monaco.editor.ITextModel | null {
  return monaco.editor.getModel(monaco.Uri.parse(uri));
}

type MD = string | { language: string; value: string } | { kind: string; value: string };
export function toMarkdown(c: MD | MD[] | null | undefined): monaco.IMarkdownString[] {
  if (!c) return [];
  const arr = Array.isArray(c) ? c : [c];
  return arr
    .map((x) => {
      if (typeof x === "string") return { value: x };
      if ("language" in x) return { value: "```" + x.language + "\n" + x.value + "\n```" };
      if (x.kind === "plaintext") return { value: x.value.replace(/[\\`*_{}[\]()#+\-.!<>]/g, "\\$&") };
      return { value: x.value };
    })
    .filter((m) => m.value.trim().length > 0);
}
export function docToMarkdown(d: unknown): monaco.IMarkdownString | string | undefined {
  if (!d) return undefined;
  if (typeof d === "string") return d;
  const md = toMarkdown(d as MD)[0];
  return md;
}

const CK = monaco.languages.CompletionItemKind;
const completionKinds = [
  CK.Text, CK.Text, CK.Method, CK.Function, CK.Constructor, CK.Field, CK.Variable, CK.Class, CK.Interface,
  CK.Module, CK.Property, CK.Unit, CK.Value, CK.Enum, CK.Keyword, CK.Snippet, CK.Color, CK.File,
  CK.Reference, CK.Folder, CK.EnumMember, CK.Constant, CK.Struct, CK.Event, CK.Operator, CK.TypeParameter,
];
export const toCompletionKind = (k?: number) => completionKinds[k ?? 1] ?? CK.Text;
export const toSymbolKind = (k: number): monaco.languages.SymbolKind => (k - 1) as monaco.languages.SymbolKind;

export function toSeverity(s?: number): monaco.MarkerSeverity {
  switch (s) {
    case 1: return monaco.MarkerSeverity.Error;
    case 2: return monaco.MarkerSeverity.Warning;
    case 3: return monaco.MarkerSeverity.Info;
    default: return monaco.MarkerSeverity.Hint;
  }
}

/** Monaco/LSP locations from a definition-like response. */
export function toLocations(res: unknown): LLocation[] {
  if (!res) return [];
  const arr = Array.isArray(res) ? res : [res];
  return arr.map((l: any) =>
    "targetUri" in l ? { uri: l.targetUri, range: l.targetSelectionRange ?? l.targetRange } : { uri: l.uri, range: l.range },
  );
}
