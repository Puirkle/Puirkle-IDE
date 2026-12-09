import * as monaco from "monaco-editor";
import EditorWorker from "monaco-editor/editor/editor.worker?worker";
import { basename, extname } from "./ipc";

(self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

// Monaco's built-in JSON/CSS/HTML/TS "smart" modes need extra workers; we use real
// language servers for those instead, so keep Monaco's own heavy services quiet.
// Monaco 0.58 moved these namespaces to the top level (monaco.json, …); older ones used monaco.languages.*.
// Left on, they ask our plain editor worker for CSS/JSON services and flood the console with
// "Missing requestHandler" errors.
for (const ns of [monaco, monaco.languages] as any[]) {
  try {
    ns.typescript?.typescriptDefaults?.setModeConfiguration?.({});
    ns.typescript?.javascriptDefaults?.setModeConfiguration?.({});
    ns.json?.jsonDefaults?.setModeConfiguration?.({});
    ns.css?.cssDefaults?.setModeConfiguration?.({});
    ns.css?.scssDefaults?.setModeConfiguration?.({});
    ns.css?.lessDefaults?.setModeConfiguration?.({});
    ns.html?.htmlDefaults?.setModeConfiguration?.({});
    ns.html?.handlebarDefaults?.setModeConfiguration?.({});
    ns.html?.razorDefaults?.setModeConfiguration?.({});
  } catch { /* optional */ }
}

// Editor palette: the studio's own code colours (not VS Code's Dark+/Light+). The editor
// surface is the tile itself, and the current-line wash uses the edition accent.
function hexA(hex: string, alpha: number) {
  return hex.slice(0, 7) + Math.round(alpha * 255).toString(16).padStart(2, "0");
}

/** Extra rules so TextMate grammars from extensions (which emit scopes such as "constant.numeric"
 *  or "entity.name.function") are coloured in the studio palette too. */
function tmRules(p: Record<"comment" | "keyword" | "string" | "escape" | "number" | "type" | "fn" | "param" | "operator" | "delimiter" | "tag" | "attr" | "namespace", string>) {
  return [
    { token: "punctuation.definition.comment", foreground: p.comment },
    { token: "string.regexp", foreground: p.escape },
    { token: "constant.numeric", foreground: p.number },
    { token: "constant.language", foreground: p.number },
    { token: "constant.other", foreground: p.number },
    { token: "constant.character.escape", foreground: p.escape },
    { token: "storage", foreground: p.keyword },
    { token: "variable.language", foreground: p.keyword },
    { token: "meta.preprocessor", foreground: p.keyword },
    { token: "entity.name.type", foreground: p.type },
    { token: "entity.name.class", foreground: p.type },
    { token: "entity.other.inherited-class", foreground: p.type },
    { token: "support.type", foreground: p.type },
    { token: "support.class", foreground: p.type },
    { token: "entity.name.function", foreground: p.fn },
    { token: "support.function", foreground: p.fn },
    { token: "variable.parameter", foreground: p.param },
    { token: "keyword.operator", foreground: p.operator },
    { token: "punctuation", foreground: p.delimiter },
    { token: "entity.name.tag", foreground: p.tag },
    { token: "entity.other.attribute-name", foreground: p.attr },
    { token: "entity.name.namespace", foreground: p.namespace },
    { token: "markup.heading", foreground: p.keyword, fontStyle: "bold" },
    { token: "markup.bold", fontStyle: "bold" },
    { token: "markup.italic", fontStyle: "italic" },
    { token: "markup.underline.link", foreground: p.escape, fontStyle: "underline" },
    { token: "markup.inline.raw", foreground: p.string },
  ];
}

export function defineEditorThemes(accent = "#E8762B") {
  monaco.editor.defineTheme("puirkle-dark", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "", foreground: "E6E1DA" },
      { token: "comment", foreground: "9C978E", fontStyle: "italic" },
      { token: "keyword", foreground: "C792EA" },
      { token: "string", foreground: "A5D6A7" },
      { token: "string.escape", foreground: "89DDFF" },
      { token: "number", foreground: "F78C6C" },
      { token: "type", foreground: "FFCB6B" },
      { token: "type.identifier", foreground: "FFCB6B" },
      { token: "class", foreground: "FFCB6B" },
      { token: "interface", foreground: "FFCB6B", fontStyle: "italic" },
      { token: "enum", foreground: "FFCB6B" },
      { token: "enumMember", foreground: "F78C6C" },
      { token: "typeParameter", foreground: "FFCB6B" },
      { token: "method", foreground: "82AAFF" },
      { token: "function", foreground: "82AAFF" },
      { token: "property", foreground: "E6E1DA" },
      { token: "property.static", foreground: "F78C6C", fontStyle: "italic" },
      { token: "variable", foreground: "E6E1DA" },
      { token: "variable.readonly", foreground: "F78C6C" },
      { token: "parameter", foreground: "F2C9A0" },
      { token: "namespace", foreground: "B8B2A8" },
      { token: "annotation", foreground: "89DDFF" },
      { token: "decorator", foreground: "89DDFF" },
      { token: "macro", foreground: "C792EA" },
      { token: "delimiter", foreground: "A9A39A" },
      { token: "operator", foreground: "89DDFF" },
      // Markup, styles and data files (HTML, XML, CSS, JSON, Markdown) in the same palette as code.
      { token: "tag", foreground: "82AAFF" },
      { token: "tag.html", foreground: "82AAFF" },
      { token: "tag.xml", foreground: "82AAFF" },
      { token: "tag.css", foreground: "82AAFF" },
      { token: "tag.scss", foreground: "82AAFF" },
      { token: "tag.less", foreground: "82AAFF" },
      { token: "metatag", foreground: "C792EA" },
      { token: "metatag.html", foreground: "C792EA" },
      { token: "metatag.xml", foreground: "C792EA" },
      { token: "metatag.css", foreground: "C792EA" },
      { token: "metatag.scss", foreground: "C792EA" },
      { token: "metatag.less", foreground: "C792EA" },
      { token: "metatag.content", foreground: "A5D6A7" },
      { token: "metatag.content.html", foreground: "A5D6A7" },
      { token: "metatag.content.xml", foreground: "A5D6A7" },
      { token: "metatag.content.css", foreground: "A5D6A7" },
      { token: "metatag.content.scss", foreground: "A5D6A7" },
      { token: "metatag.content.less", foreground: "A5D6A7" },
      { token: "attribute.name", foreground: "F2C9A0" },
      { token: "attribute.name.html", foreground: "F2C9A0" },
      { token: "attribute.name.xml", foreground: "F2C9A0" },
      { token: "attribute.name.css", foreground: "F2C9A0" },
      { token: "attribute.name.scss", foreground: "F2C9A0" },
      { token: "attribute.name.less", foreground: "F2C9A0" },
      { token: "attribute.value", foreground: "A5D6A7" },
      { token: "attribute.value.html", foreground: "A5D6A7" },
      { token: "attribute.value.xml", foreground: "A5D6A7" },
      { token: "attribute.value.css", foreground: "A5D6A7" },
      { token: "attribute.value.scss", foreground: "A5D6A7" },
      { token: "attribute.value.less", foreground: "A5D6A7" },
      { token: "attribute.value.number", foreground: "F78C6C" },
      { token: "attribute.value.number.html", foreground: "F78C6C" },
      { token: "attribute.value.number.xml", foreground: "F78C6C" },
      { token: "attribute.value.number.css", foreground: "F78C6C" },
      { token: "attribute.value.number.scss", foreground: "F78C6C" },
      { token: "attribute.value.number.less", foreground: "F78C6C" },
      { token: "attribute.value.unit", foreground: "F78C6C" },
      { token: "attribute.value.unit.html", foreground: "F78C6C" },
      { token: "attribute.value.unit.xml", foreground: "F78C6C" },
      { token: "attribute.value.unit.css", foreground: "F78C6C" },
      { token: "attribute.value.unit.scss", foreground: "F78C6C" },
      { token: "attribute.value.unit.less", foreground: "F78C6C" },
      { token: "attribute.value.hex", foreground: "F78C6C" },
      { token: "attribute.value.hex.html", foreground: "F78C6C" },
      { token: "attribute.value.hex.xml", foreground: "F78C6C" },
      { token: "attribute.value.hex.css", foreground: "F78C6C" },
      { token: "attribute.value.hex.scss", foreground: "F78C6C" },
      { token: "attribute.value.hex.less", foreground: "F78C6C" },
      { token: "delimiter.html", foreground: "A9A39A" },
      { token: "delimiter.xml", foreground: "A9A39A" },
      { token: "string.key.json", foreground: "F2C9A0" },
      { token: "string.value.json", foreground: "A5D6A7" },
      { token: "keyword.json", foreground: "C792EA" },
      { token: "keyword.md", foreground: "C792EA", fontStyle: "bold" },
      { token: "strong", fontStyle: "bold" },
      { token: "emphasis", fontStyle: "italic" },
      { token: "string.link", foreground: "89DDFF", fontStyle: "underline" },
      { token: "variable.source", foreground: "A5D6A7" },
      { token: "regexp", foreground: "89DDFF" },
      { token: "*.deprecated", fontStyle: "strikethrough" },
      ...tmRules({ comment: "9C978E", keyword: "C792EA", string: "A5D6A7", escape: "89DDFF", number: "F78C6C", type: "FFCB6B", fn: "82AAFF", param: "F2C9A0", operator: "89DDFF", delimiter: "A9A39A", tag: "82AAFF", attr: "F2C9A0", namespace: "B8B2A8" }),
    ],
    colors: {
      "editor.background": "#1E1D1B",
      "editor.foreground": "#E6E1DA",
      "editorGutter.background": "#1E1D1B",
      "editor.lineHighlightBackground": hexA(accent, 0.07),
      "editor.lineHighlightBorder": "#00000000",
      "editor.selectionBackground": hexA(accent, 0.28),
      "editor.inactiveSelectionBackground": hexA(accent, 0.14),
      "editorCursor.foreground": accent,
      "editorLineNumber.foreground": "#8C877E",
      "editorLineNumber.activeForeground": "#E6E1DA",
      "editorIndentGuide.background1": "#2E2C29",
      "editorIndentGuide.activeBackground1": "#4A4741",
      "editorWidget.background": "#262522",
      "editorWidget.border": "#38352F",
      // Right-click menu (Monaco draws it from these; without them it has no background).
      "menu.background": "#252421",
      "menu.foreground": "#E6E1DA",
      "menu.border": "#3A3732",
      "menu.selectionBackground": hexA(accent, 0.24),
      "menu.selectionForeground": "#FFFFFF",
      "menu.separatorBackground": "#3A3732",
      "widget.shadow": "#00000080",
      "editorSuggestWidget.background": "#262522",
      "editorSuggestWidget.selectedBackground": hexA(accent, 0.22),
      "editorHoverWidget.background": "#262522",
      "editorGhostText.foreground": "#8F8A82",
      "scrollbarSlider.background": "#A39C9147",
      "scrollbarSlider.hoverBackground": "#A39C9170",
      "scrollbarSlider.activeBackground": "#A39C9190",
      "minimap.background": "#1E1D1B",
    },
  });
  monaco.editor.defineTheme("puirkle-light", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "", foreground: "24221F" },
      { token: "comment", foreground: "66625B", fontStyle: "italic" },
      { token: "keyword", foreground: "8340C0" },
      { token: "string", foreground: "1E6B24" },
      { token: "number", foreground: "B4400C" },
      { token: "type", foreground: "8A5300" },
      { token: "type.identifier", foreground: "8A5300" },
      { token: "class", foreground: "8A5300" },
      { token: "interface", foreground: "8A5300", fontStyle: "italic" },
      { token: "enum", foreground: "8A5300" },
      { token: "enumMember", foreground: "B4400C" },
      { token: "method", foreground: "2453C9" },
      { token: "function", foreground: "2453C9" },
      { token: "property", foreground: "24221F" },
      { token: "variable", foreground: "24221F" },
      { token: "variable.readonly", foreground: "B4400C" },
      { token: "parameter", foreground: "8C3D10" },
      { token: "annotation", foreground: "0B6A7C" },
      { token: "string.escape", foreground: "0B6A7C" },
      { token: "delimiter", foreground: "5C5850" },
      // Markup, styles and data files (HTML, XML, CSS, JSON, Markdown) in the same palette as code.
      { token: "tag", foreground: "2453C9" },
      { token: "tag.html", foreground: "2453C9" },
      { token: "tag.xml", foreground: "2453C9" },
      { token: "tag.css", foreground: "2453C9" },
      { token: "tag.scss", foreground: "2453C9" },
      { token: "tag.less", foreground: "2453C9" },
      { token: "metatag", foreground: "8340C0" },
      { token: "metatag.html", foreground: "8340C0" },
      { token: "metatag.xml", foreground: "8340C0" },
      { token: "metatag.css", foreground: "8340C0" },
      { token: "metatag.scss", foreground: "8340C0" },
      { token: "metatag.less", foreground: "8340C0" },
      { token: "metatag.content", foreground: "1E6B24" },
      { token: "metatag.content.html", foreground: "1E6B24" },
      { token: "metatag.content.xml", foreground: "1E6B24" },
      { token: "metatag.content.css", foreground: "1E6B24" },
      { token: "metatag.content.scss", foreground: "1E6B24" },
      { token: "metatag.content.less", foreground: "1E6B24" },
      { token: "attribute.name", foreground: "8C3D10" },
      { token: "attribute.name.html", foreground: "8C3D10" },
      { token: "attribute.name.xml", foreground: "8C3D10" },
      { token: "attribute.name.css", foreground: "8C3D10" },
      { token: "attribute.name.scss", foreground: "8C3D10" },
      { token: "attribute.name.less", foreground: "8C3D10" },
      { token: "attribute.value", foreground: "1E6B24" },
      { token: "attribute.value.html", foreground: "1E6B24" },
      { token: "attribute.value.xml", foreground: "1E6B24" },
      { token: "attribute.value.css", foreground: "1E6B24" },
      { token: "attribute.value.scss", foreground: "1E6B24" },
      { token: "attribute.value.less", foreground: "1E6B24" },
      { token: "attribute.value.number", foreground: "B4400C" },
      { token: "attribute.value.number.html", foreground: "B4400C" },
      { token: "attribute.value.number.xml", foreground: "B4400C" },
      { token: "attribute.value.number.css", foreground: "B4400C" },
      { token: "attribute.value.number.scss", foreground: "B4400C" },
      { token: "attribute.value.number.less", foreground: "B4400C" },
      { token: "attribute.value.unit", foreground: "B4400C" },
      { token: "attribute.value.unit.html", foreground: "B4400C" },
      { token: "attribute.value.unit.xml", foreground: "B4400C" },
      { token: "attribute.value.unit.css", foreground: "B4400C" },
      { token: "attribute.value.unit.scss", foreground: "B4400C" },
      { token: "attribute.value.unit.less", foreground: "B4400C" },
      { token: "attribute.value.hex", foreground: "B4400C" },
      { token: "attribute.value.hex.html", foreground: "B4400C" },
      { token: "attribute.value.hex.xml", foreground: "B4400C" },
      { token: "attribute.value.hex.css", foreground: "B4400C" },
      { token: "attribute.value.hex.scss", foreground: "B4400C" },
      { token: "attribute.value.hex.less", foreground: "B4400C" },
      { token: "delimiter.html", foreground: "5C5850" },
      { token: "delimiter.xml", foreground: "5C5850" },
      { token: "string.key.json", foreground: "8C3D10" },
      { token: "string.value.json", foreground: "1E6B24" },
      { token: "keyword.json", foreground: "8340C0" },
      { token: "keyword.md", foreground: "8340C0", fontStyle: "bold" },
      { token: "strong", fontStyle: "bold" },
      { token: "emphasis", fontStyle: "italic" },
      { token: "string.link", foreground: "0B6A7C", fontStyle: "underline" },
      { token: "variable.source", foreground: "1E6B24" },
      { token: "regexp", foreground: "0B6A7C" },
      { token: "*.deprecated", fontStyle: "strikethrough" },
      ...tmRules({ comment: "66625B", keyword: "8340C0", string: "1E6B24", escape: "0B6A7C", number: "B4400C", type: "8A5300", fn: "2453C9", param: "8C3D10", operator: "5C5850", delimiter: "5C5850", tag: "2453C9", attr: "8C3D10", namespace: "5C5850" }),
    ],
    colors: {
      "editor.background": "#FFFFFF",
      "editorGutter.background": "#FFFFFF",
      "editor.lineHighlightBackground": hexA(accent, 0.07),
      "editor.lineHighlightBorder": "#00000000",
      "editor.selectionBackground": hexA(accent, 0.24),
      "editorCursor.foreground": accent,
      "editorLineNumber.foreground": "#78736B",
      "editorLineNumber.activeForeground": "#24221F",
      "editorWidget.background": "#F7F6F3",
      "menu.background": "#FFFFFF",
      "menu.foreground": "#24221F",
      "menu.border": "#DDD9D2",
      "menu.selectionBackground": hexA(accent, 0.16),
      "menu.selectionForeground": "#24221F",
      "menu.separatorBackground": "#E6E2DB",
      "widget.shadow": "#00000033",
      "editorSuggestWidget.selectedBackground": hexA(accent, 0.16),
      "editorGhostText.foreground": "#77726A",
      "scrollbarSlider.background": "#5C585033",
      "scrollbarSlider.hoverBackground": "#5C585055",
      "scrollbarSlider.activeBackground": "#5C585077",
    },
  });
}
defineEditorThemes();

// Languages Monaco doesn't ship, each under its own id so the right language server picks it up:
// Vue single-file components (coloured like HTML; @vue/language-server does the rest) and indented
// Sass (coloured like SCSS; it has no braces, so the CSS server would only report false errors).
type MonarchDef = { conf: monaco.languages.LanguageConfiguration; language: monaco.languages.IMonarchLanguage };
function borrowColours(id: string, extensions: string[], alias: string, load: () => Promise<unknown>) {
  monaco.languages.register({ id, extensions, aliases: [alias] });
  monaco.languages.onLanguage(id, () => {
    void (load() as Promise<MonarchDef>).then(({ conf, language }) => {
      monaco.languages.setLanguageConfiguration(id, conf);
      monaco.languages.setMonarchTokensProvider(id, language);
    });
  });
}
// @ts-ignore Monaco ships no type declarations for its language definitions.
borrowColours("vue", [".vue"], "Vue", () => import("monaco-editor/languages/definitions/html/html"));
// @ts-ignore Monaco ships no type declarations for its language definitions.
borrowColours("sass", [".sass"], "Sass", () => import("monaco-editor/languages/definitions/scss/scss"));

/** Brackets and quotes for languages that come without their own rules (extension grammars without a
 *  language-configuration.json, plain text), so ( [ { " ' ` close themselves everywhere. */
export const DEFAULT_BRACKETS: monaco.languages.LanguageConfiguration = {
  brackets: [["{", "}"], ["[", "]"], ["(", ")"]],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: '"', close: '"', notIn: ["string"] },
    { open: "'", close: "'", notIn: ["string", "comment"] },
    { open: "`", close: "`", notIn: ["string", "comment"] },
  ],
  surroundingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: '"', close: '"' },
    { open: "'", close: "'" },
    { open: "`", close: "`" },
  ],
};
// Prose has apostrophes, so plain text only pairs brackets and double quotes.
monaco.languages.setLanguageConfiguration("plaintext", {
  brackets: DEFAULT_BRACKETS.brackets,
  autoClosingPairs: DEFAULT_BRACKETS.autoClosingPairs!.slice(0, 4),
  surroundingPairs: DEFAULT_BRACKETS.surroundingPairs!.slice(0, 4),
});
/** File names / extensions (".toml", "justfile") claimed by installed extensions; they win over the
 *  defaults below. Filled by src/extensions/manager.ts. */
export const extensionFileLanguages = new Map<string, string>();

/** Pick a Monaco language for a file path using Monaco's own language registry (~80 languages). */
export function languageForPath(path: string): string {
  const name = basename(path).toLowerCase();
  const ext = "." + extname(path);
  const fromExt = extensionFileLanguages.get(name) ?? extensionFileLanguages.get(ext);
  if (fromExt) return fromExt;
  const special: Record<string, string> = {
    "cmakelists.txt": "plaintext",
    "makefile": "plaintext",
    ".gitignore": "plaintext",
    "gradlew": "shell",
    "mvnw": "shell",
  };
  if (special[name]) return special[name];
  const extra: Record<string, string> = {
    ".gradle": "java", ".kts": "kotlin", ".kt": "kotlin", ".h": "c", ".hpp": "cpp", ".cc": "cpp", ".cxx": "cpp",
    ".mjs": "javascript", ".cjs": "javascript", ".jsx": "javascript", ".tsx": "typescript", ".mts": "typescript",
    ".jsonc": "json", ".zsh": "shell", ".bash": "shell", ".toml": "ini", ".properties": "ini", ".env": "ini",
    ".gd": "python", ".lua": "lua", ".vue": "vue", ".svelte": "html", ".sass": "sass", ".mongodb": "javascript",
    ".rmd": "r",
  };
  if (extra[ext]) return extra[ext];
  for (const lang of monaco.languages.getLanguages()) {
    if (lang.filenames?.some((f) => f.toLowerCase() === name)) return lang.id;
  }
  for (const lang of monaco.languages.getLanguages()) {
    if (lang.extensions?.some((e) => e.toLowerCase() === ext)) return lang.id;
  }
  return "plaintext";
}

/** LSP languageId for a Monaco language id. */
export function lspLanguageId(monacoLang: string, path: string): string {
  if (monacoLang === "shell") return "shellscript";
  if (monacoLang === "javascript" && /\.jsx$/i.test(path)) return "javascriptreact";
  if (monacoLang === "typescript" && /\.tsx$/i.test(path)) return "typescriptreact";
  return monacoLang;
}

export { monaco };

// F2 works in every file: when no language server offers a rename, rename the word everywhere it
// appears in this file (whole word, same case). A language server's rename, when there is one, wins.
monaco.languages.registerRenameProvider("*", {
  resolveRenameLocation(model, position) {
    const w = model.getWordAtPosition(position);
    if (!w) return { range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column), text: "", rejectReason: "Put the cursor on a name to rename it." };
    return { range: new monaco.Range(position.lineNumber, w.startColumn, position.lineNumber, w.endColumn), text: w.word };
  },
  provideRenameEdits(model, position, newName) {
    const w = model.getWordAtPosition(position);
    if (!w) return { edits: [], rejectReason: "Put the cursor on a name to rename it." };
    const matches = model.findMatches(w.word, false, false, true, "`~!@#$%^&*()-=+[{]}\\|;:'\",.<>/? \t", false);
    return {
      edits: matches.map((m) => ({ resource: model.uri, versionId: model.getVersionId(), textEdit: { range: m.range, text: newName } })),
    };
  },
});