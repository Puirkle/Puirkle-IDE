// Headless tests for the theme, keymap and snippet converters. Run with `npm run test:ext`
// (bundled by rolldown and run by Node, no browser or Tauri needed).
import { convertThemeFile, detectThemeFormat, jetbrainsToVs, lookupScope, normalizeColor, sublimeSchemeToVs, tmThemeToVs, vsToMonaco, finishVsTheme, mergeThemes } from "./themes";
import { jetbrainsKeymap, parseKeymapFile, sublimeKeymap, vscodeKeymap } from "./keymaps";
import { parseSublimeSnippet, parseVsSnippets, scopeToLanguages, snippetsToVsJson } from "./snippetFiles";
import { parseJsonc, parsePlist } from "./xml";

let passed = 0;
const failures: string[] = [];
function test(name: string, fn: () => void) {
  try {
    fn();
    passed++;
  } catch (e) {
    failures.push(`${name}: ${(e as Error).message}`);
  }
}
function eq(actual: unknown, expected: unknown, msg = "") {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`${msg} expected ${b}, got ${a}`);
}
function ok(v: unknown, msg = "expected truthy") {
  if (!v) throw new Error(msg);
}

// ---- sample files ----------------------------------------------------------------------------

const TM_THEME = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>name</key><string>Sample &amp; Dark</string>
  <key>settings</key>
  <array>
    <dict>
      <key>settings</key>
      <dict>
        <key>background</key><string>#1E1E2E</string>
        <key>foreground</key><string>#CDD6F4</string>
        <key>caret</key><string>#F5E0DC</string>
        <key>selection</key><string>#45475A80</string>
        <key>lineHighlight</key><string>#313244</string>
      </dict>
    </dict>
    <dict>
      <key>name</key><string>Comment</string>
      <key>scope</key><string>comment, punctuation.definition.comment</string>
      <key>settings</key><dict><key>foreground</key><string>#6C7086</string><key>fontStyle</key><string>italic</string></dict>
    </dict>
    <dict>
      <key>scope</key><string>keyword, storage.type</string>
      <key>settings</key><dict><key>foreground</key><string>#CBA6F7</string></dict>
    </dict>
    <dict>
      <key>scope</key><string>constant.numeric</string>
      <key>settings</key><dict><key>foreground</key><string>#FAB387</string></dict>
    </dict>
  </array>
  <key>uuid</key><string>1234</string>
</dict>
</plist>`;

const SUBLIME_SCHEME = `{
  // Sublime colour schemes allow comments
  "name": "Sample Sublime",
  "variables": { "bg": "#fafafa", "fg": "hsl(0, 0%, 20%)", "blue": "#4078f2", "sel": "color(var(blue) alpha(0.25))" },
  "globals": { "background": "var(bg)", "foreground": "var(fg)", "caret": "var(blue)", "selection": "var(sel)" },
  "rules": [
    { "name": "Keywords", "scope": "keyword, storage", "foreground": "var(blue)", "font_style": "bold" },
    { "scope": "string", "foreground": "rgb(80, 161, 79)" },
    { "scope": "comment", "foreground": "#a0a1a7", "font_style": "italic glow" },
  ]
}`;

const VS_THEME = `{
  "name": "Sample VS",
  "type": "dark",
  // comment
  "colors": { "editor.background": "#282a36", "editor.foreground": "#f8f8f2", "editorCursor.foreground": "#f8f8f0", "bogus": "not-a-colour" },
  "tokenColors": [
    { "scope": "comment", "settings": { "foreground": "#6272a4" } },
    { "scope": ["string", "string.quoted"], "settings": { "foreground": "#f1fa8c" } },
    { "scope": "source.js entity.name.function", "settings": { "foreground": "#50fa7b" } },
    { "scope": "constant.numeric", "settings": { "foreground": "#bd93f9" } },
  ],
}`;

const ICLS = `<scheme name="Sample Darcula" version="142" parent_scheme="Darcula">
  <metaInfo><property name="ide">idea</property></metaInfo>
  <colors>
    <option name="CARET_ROW_COLOR" value="2f2f2f" />
    <option name="SELECTION_BACKGROUND" value="80" />
  </colors>
  <attributes>
    <option name="DEFAULT_KEYWORD">
      <value><option name="FOREGROUND" value="ff8800" /><option name="FONT_TYPE" value="1" /></value>
    </option>
    <option name="DEFAULT_STRING">
      <value><option name="FOREGROUND" value="a5c25c" /></value>
    </option>
    <option name="DEFAULT_DOC_COMMENT" baseAttributes="DEFAULT_LINE_COMMENT" />
    <option name="TEXT">
      <value><option name="FOREGROUND" value="d0d0d0" /><option name="BACKGROUND" value="1b1b1b" /></value>
    </option>
  </attributes>
</scheme>`;

const ICLS_LIGHT = `<scheme name="Paper" version="142" parent_scheme="Default">
  <attributes>
    <option name="DEFAULT_NUMBER"><value><option name="FOREGROUND" value="aa00" /></value></option>
  </attributes>
</scheme>`;

const JB_KEYMAP = `<keymap version="1" name="My IntelliJ" parent="$default">
  <action id="EditorDuplicate">
    <keyboard-shortcut first-keystroke="control shift D" />
  </action>
  <action id="ReformatCode">
    <keyboard-shortcut first-keystroke="control K" second-keystroke="control F" />
  </action>
  <action id="EditorDeleteLine" />
  <action id="Vcs.Push">
    <keyboard-shortcut first-keystroke="control shift K" />
  </action>
  <action id="Find">
    <keyboard-shortcut first-keystroke="control F" />
    <mouse-shortcut keystroke="button4" />
  </action>
  <action id="MoveLineUp">
    <keyboard-shortcut first-keystroke="alt shift UP" />
  </action>
</keymap>`;

const SUBLIME_KEYMAP = `[
  // user keys
  { "keys": ["ctrl+shift+d"], "command": "duplicate_line" },
  { "keys": ["ctrl+/"], "command": "toggle_comment", "args": { "block": false } },
  { "keys": ["ctrl+shift+/"], "command": "toggle_comment", "args": { "block": true } },
  { "keys": ["ctrl+shift+k"], "command": "run_macro_file", "args": {"file": "res://Packages/Default/Delete Line.sublime-macro"} },
  { "keys": ["ctrl+shift+up"], "command": "swap_line_up" },
  { "keys": ["super+shift+p"], "command": "show_overlay", "args": {"overlay": "command_palette"} },
  { "keys": ["ctrl+p"], "command": "show_overlay", "args": {"overlay": "goto", "show_files": true} },
  { "keys": ["ctrl+k", "ctrl+u"], "command": "upper_case" },
  { "keys": ["f7"], "command": "build" },
]`;

const VSCODE_KEYS = `// Place your key bindings in this file
[
  { "key": "ctrl+shift+d", "command": "editor.action.copyLinesDownAction", "when": "editorTextFocus" },
  { "key": "ctrl+k ctrl+f", "command": "editor.action.formatDocument" },
  { "key": "cmd+s", "command": "workbench.action.files.save" },
  { "key": "ctrl+shift+k", "command": "-editor.action.deleteLines" },
  { "key": "ctrl+alt+g", "command": "gitlens.showGraph" },
  { "key": "alt+up", "command": "editor.action.moveLinesUpAction" },
  { "key": "f12", "command": "editor.action.revealDefinition" },
]`;

const VS_SNIPPETS = `{
  // comment
  "Print to console": {
    "prefix": ["log", "cl"],
    "body": ["console.log('$1');", "$2"],
    "description": "Log output to console",
  },
  "Scoped": { "prefix": "sc", "body": "x", "scope": "typescript,javascript" },
  "Broken": { "description": "no body" },
}`;

const SUBLIME_SNIPPET = `<snippet>
  <content><![CDATA[
def \${1:name}(\${2:args}):
    \${0:pass}
]]></content>
  <tabTrigger>def</tabTrigger>
  <scope>source.python</scope>
  <description>Function &lt;def&gt;</description>
</snippet>`;

// ---- tests -----------------------------------------------------------------------------------

test("jsonc: comments and trailing commas", () => {
  eq(parseJsonc('{ "a": "http://x//y", /* c */ "b": [1, 2,], }'), { a: "http://x//y", b: [1, 2] });
  eq(parseJsonc('{"s": "a,]"}'), { s: "a,]" });
});

test("plist parse", () => {
  const p = parsePlist(TM_THEME) as any;
  eq(p.name, "Sample & Dark");
  eq(p.settings.length, 4);
  eq(p.uuid, "1234");
});

test("colours", () => {
  eq(normalizeColor("#abc"), "#aabbcc");
  eq(normalizeColor("#AABBCC80"), "#aabbcc80");
  eq(normalizeColor("rgb(255, 0, 0)"), "#ff0000");
  eq(normalizeColor("rgba(0, 0, 255, 0.5)"), "#0000ff80");
  eq(normalizeColor("hsl(0, 0%, 20%)"), "#333333");
  eq(normalizeColor("white"), "#ffffff");
  eq(normalizeColor("nonsense"), undefined);
});

test("tmTheme -> VS Code -> Monaco", () => {
  const vs = tmThemeToVs(TM_THEME);
  eq(vs.name, "Sample & Dark");
  eq(vs.type, "dark");
  eq(vs.colors["editor.background"], "#1e1e2e");
  eq(vs.colors["editor.selectionBackground"], "#45475a80");
  const m = vsToMonaco(vs);
  eq(m.base, "vs-dark");
  ok(m.rules.some((r) => r.token === "comment" && r.foreground === "6c7086" && r.fontStyle === "italic"), "comment rule");
  ok(m.rules.some((r) => r.token === "number" && r.foreground === "fab387"), "Monaco 'number' alias from constant.numeric");
  ok(m.rules.some((r) => r.token === "keyword" && r.foreground === "cba6f7"), "keyword rule");
  eq(m.rules[0], { token: "", foreground: "cdd6f4", background: "1e1e2e" });
  eq(detectThemeFormat("x.tmTheme", TM_THEME), "tmTheme");
});

test("Sublime colour scheme", () => {
  const vs = sublimeSchemeToVs(SUBLIME_SCHEME);
  eq(vs.name, "Sample Sublime");
  eq(vs.type, "light");
  eq(vs.colors["editor.foreground"], "#333333");
  eq(vs.colors["editor.selectionBackground"], "#4078f240");
  eq(lookupScope(vs, "keyword.control.python")?.foreground, "#4078f2");
  eq(lookupScope(vs, "comment.line")?.fontStyle, "italic");
  eq(lookupScope(vs, "string.quoted")?.foreground, "#50a14f");
  eq(vsToMonaco(vs).base, "vs");
  eq(detectThemeFormat("Sample.sublime-color-scheme", SUBLIME_SCHEME), "sublime");
});

test("VS Code theme JSON", () => {
  const vs = convertThemeFile("dracula-color-theme.json", VS_THEME);
  eq(vs.name, "Sample VS");
  eq(vs.type, "dark");
  eq(vs.colors.bogus, undefined, "invalid colours dropped");
  const m = vsToMonaco(vs);
  ok(m.rules.some((r) => r.token === "entity.name.function" && r.foreground === "50fa7b"), "descendant selector keeps last part");
  ok(m.rules.some((r) => r.token === "string.quoted"), "array scopes");
  ok(m.rules.some((r) => r.token === "function" && r.foreground === "50fa7b"), "Monaco 'function' alias");
  // uiTheme from package.json wins over the file's type
  eq(finishVsTheme({ colors: { "editor.background": "#000000" } }, "x", "vs").type, "light");
  // include merge: child overrides parent
  const merged = mergeThemes({ colors: { a: "#111111", b: "#222222" }, tokenColors: [{ scope: "x", settings: { foreground: "#111111" } }] }, { colors: { b: "#333333" } });
  eq(merged.colors, { a: "#111111", b: "#333333" });
  eq(merged.tokenColors?.length, 1);
});

test("JetBrains .icls (Darcula parent)", () => {
  const vs = jetbrainsToVs(ICLS);
  eq(vs.name, "Sample Darcula");
  eq(vs.type, "dark");
  eq(vs.colors["editor.background"], "#1b1b1b");
  eq(vs.colors["editor.lineHighlightBackground"], "#2f2f2f");
  eq(vs.colors["editor.selectionBackground"], "#000080", "short JetBrains colours are zero-padded");
  eq(vs.colors["editorCursor.foreground"], "#bbbbbb", "inherited from Darcula");
  eq(lookupScope(vs, "keyword.control")?.foreground, "#ff8800");
  eq(lookupScope(vs, "keyword")?.fontStyle, "bold");
  eq(lookupScope(vs, "constant.numeric")?.foreground, "#6897bb", "number inherited from Darcula");
  eq(lookupScope(vs, "comment.block.documentation")?.foreground, "#808080", "baseAttributes");
  eq(detectThemeFormat("colors/Sample.xml", ICLS), "jetbrains");
  const m = vsToMonaco(vs);
  ok(m.rules.some((r) => r.token === "keyword" && r.foreground === "ff8800" && r.fontStyle === "bold"), "monaco keyword");
});

test("JetBrains .icls (light parent)", () => {
  const vs = jetbrainsToVs(ICLS_LIGHT);
  eq(vs.type, "light");
  eq(vs.colors["editor.background"], "#ffffff");
  eq(lookupScope(vs, "constant.numeric")?.foreground, "#00aa00");
  eq(vsToMonaco(vs).base, "vs");
});

test("JetBrains keymap", () => {
  const km = jetbrainsKeymap(JB_KEYMAP);
  eq(km.name, "My IntelliJ");
  eq(km.bindings["code.duplicateLine"], ["ctrl+shift+d"]);
  eq(km.bindings["code.format"], ["ctrl+k ctrl+f"]);
  eq(km.bindings["edit.find"], ["ctrl+f"]);
  eq(km.bindings["code.moveLineUp"], ["shift+alt+up"]);
  eq(km.bindings["code.deleteLine"], undefined, "removed shortcut stays removed");
  eq(km.bindings["file.save"], ["ctrl+s"], "parent default");
  eq(km.bindings["code.quickFix"], ["alt+enter"], "parent default");
  eq(km.bindings["code.rename"], ["shift+f6"]);
  eq(km.bindings["code.comment"], ["ctrl+/"]);
  ok(km.skipped.some((s) => s.action === "Vcs.Push" && s.reason === "unsupported"), "unknown action skipped");
  ok(km.skipped.some((s) => s.action === "EditorDeleteLine" && s.reason === "removed"), "removed reported");
});

test("Sublime keymap", () => {
  const km = sublimeKeymap(SUBLIME_KEYMAP);
  eq(km.bindings["code.duplicateLine"], ["ctrl+shift+d"]);
  eq(km.bindings["code.comment"], ["ctrl+/"]);
  eq(km.bindings["code.blockComment"], ["ctrl+shift+/"]);
  eq(km.bindings["code.deleteLine"], ["ctrl+shift+k"]);
  eq(km.bindings["code.moveLineUp"], ["ctrl+shift+up"]);
  eq(km.bindings["nav.palette"], ["ctrl+shift+p"], "super maps to ctrl");
  eq(km.bindings["nav.quickOpen"], ["ctrl+p"]);
  eq(km.bindings["run.run"], ["f7"]);
  ok(km.skipped.some((s) => s.action === "upper_case"), "upper_case skipped");
  eq(parseKeymapFile("Default (Windows).sublime-keymap", SUBLIME_KEYMAP).source, "Sublime Text");
});

test("VS Code keybindings.json", () => {
  const km = vscodeKeymap(VSCODE_KEYS);
  eq(km.bindings["code.duplicateLine"], ["ctrl+shift+d"]);
  eq(km.bindings["code.format"], ["ctrl+k ctrl+f"]);
  eq(km.bindings["file.save"], ["ctrl+s"]);
  eq(km.bindings["code.moveLineUp"], ["alt+up"]);
  eq(km.bindings["nav.definition"], ["f12"]);
  ok(km.skipped.some((s) => s.action === "gitlens.showGraph" && s.reason === "unsupported"));
  ok(km.skipped.some((s) => s.reason === "removed"));
  eq(km.imported.length, 5);
  eq(parseKeymapFile("keybindings.json", VSCODE_KEYS).source, "VS Code");
  eq(parseKeymapFile("Mine.xml", JB_KEYMAP).source, "JetBrains");
});

test("VS Code snippets", () => {
  const s = parseVsSnippets(VS_SNIPPETS, ["javascript"]);
  eq(s.length, 2);
  eq(s[0].prefix, ["log", "cl"]);
  eq(s[0].body, "console.log('$1');\n$2");
  eq(s[0].languages, ["javascript"]);
  eq(s[1].languages, ["typescript", "javascript"]);
});

test("Sublime snippet", () => {
  const s = parseSublimeSnippet(SUBLIME_SNIPPET, "C:\\x\\def.sublime-snippet");
  eq(s.prefix, ["def"]);
  eq(s.body, "def ${1:name}(${2:args}):\n    ${0:pass}");
  eq(s.languages, ["python"]);
  eq(s.description, "Function <def>");
  eq(scopeToLanguages("source.c++, source.js.embedded"), ["cpp", "javascript"]);
  // round trip through the saved format
  const back = parseVsSnippets(snippetsToVsJson([s]));
  eq(back[0].body, s.body);
  eq(back[0].languages, ["python"]);
});

const g = globalThis as any;
if (failures.length) {
  console.error(`${failures.length} failed, ${passed} passed:\n  ` + failures.join("\n  "));
  g.process?.exit?.(1);
} else {
  console.log(`All ${passed} converter tests passed.`);
}
