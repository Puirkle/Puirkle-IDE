// Colour theme converters. Every format is first turned into a VS Code colour theme
// ({ type, colors, tokenColors }), which is then turned into a Monaco theme. No DOM or Monaco
// imports here, so the converters can be tested headless.
import { findAll, findFirst, parseJsonc, parsePlist, parseXml, type XmlNode } from "./xml";

export interface TokenColor {
  name?: string;
  scope?: string | string[];
  settings: { foreground?: string; background?: string; fontStyle?: string };
}

export interface VsTheme {
  name: string;
  type: "dark" | "light" | "hc";
  colors: Record<string, string>;
  tokenColors: TokenColor[];
}

export interface MonacoThemeData {
  base: "vs" | "vs-dark" | "hc-black" | "hc-light";
  inherit: boolean;
  rules: { token: string; foreground?: string; background?: string; fontStyle?: string }[];
  colors: Record<string, string>;
}

// ---- colours ------------------------------------------------------------------------------

const NAMED: Record<string, string> = {
  black: "#000000", white: "#ffffff", red: "#ff0000", green: "#008000", blue: "#0000ff", yellow: "#ffff00",
  orange: "#ffa500", purple: "#800080", gray: "#808080", grey: "#808080", silver: "#c0c0c0", maroon: "#800000",
  navy: "#000080", teal: "#008080", olive: "#808000", lime: "#00ff00", aqua: "#00ffff", cyan: "#00ffff",
  fuchsia: "#ff00ff", magenta: "#ff00ff", pink: "#ffc0cb", brown: "#a52a2a", transparent: "#00000000",
};

const hex2 = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, "0");

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  h = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] = h < 60 ? [c, x, 0] : h < 120 ? [x, c, 0] : h < 180 ? [0, c, x] : h < 240 ? [0, x, c] : h < 300 ? [x, 0, c] : [c, 0, x];
  return [(r + m) * 255, (g + m) * 255, (b + m) * 255];
}

/** Normalise a CSS-ish colour to "#rrggbb" or "#rrggbbaa"; undefined if it isn't one. */
export function normalizeColor(input: unknown): string | undefined {
  if (typeof input !== "string") return undefined;
  const s = input.trim().toLowerCase();
  if (NAMED[s]) return NAMED[s];
  let m = /^#([0-9a-f]{3,8})$/.exec(s);
  if (m) {
    const h = m[1];
    if (h.length === 3 || h.length === 4) return "#" + [...h].map((c) => c + c).join("");
    if (h.length === 6 || h.length === 8) return "#" + h;
    return undefined;
  }
  m = /^(rgba?|hsla?)\(\s*([^)]*)\)$/.exec(s);
  if (m) {
    const parts = m[2].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3) return undefined;
    const num = (p: string, scale: number) => (p.endsWith("%") ? (parseFloat(p) / 100) * scale : parseFloat(p));
    let rgb: [number, number, number];
    if (m[1].startsWith("rgb")) rgb = [num(parts[0], 255), num(parts[1], 255), num(parts[2], 255)];
    else rgb = hslToRgb(parseFloat(parts[0]), num(parts[1], 1) / (parts[1].endsWith("%") ? 1 : 100), num(parts[2], 1) / (parts[2].endsWith("%") ? 1 : 100));
    if (rgb.some((v) => Number.isNaN(v))) return undefined;
    const a = parts[3] !== undefined ? num(parts[3], 1) : 1;
    return "#" + rgb.map(hex2).join("") + (a < 1 ? hex2(a * 255) : "");
  }
  return undefined;
}

/** Relative luminance (0 dark .. 1 light) of a normalised colour. */
export function luminance(hex: string): number {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

function themeTypeFromBackground(bg: string | undefined, fallback: VsTheme["type"] = "dark"): VsTheme["type"] {
  const c = normalizeColor(bg);
  return c ? (luminance(c) < 0.4 ? "dark" : "light") : fallback;
}

// ---- VS Code theme JSON -------------------------------------------------------------------

/** Merge an included theme (parent) with the theme that includes it (child wins). */
export function mergeThemes(parent: Partial<VsTheme>, child: Partial<VsTheme>): Partial<VsTheme> {
  return {
    ...parent,
    ...child,
    colors: { ...(parent.colors ?? {}), ...(child.colors ?? {}) },
    tokenColors: [...(parent.tokenColors ?? []), ...(child.tokenColors ?? [])],
  };
}

/** Parse a VS Code colour theme file (JSON with comments). `include` and string `tokenColors`
 *  are left to the caller, which can read the referenced files. */
export function parseVsTheme(text: string): any {
  return parseJsonc(text);
}

/** Finish a VS Code theme object (after includes are merged). `uiTheme` is the package.json value. */
export function finishVsTheme(raw: any, name: string, uiTheme?: string): VsTheme {
  const colors: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw?.colors ?? {})) {
    const c = normalizeColor(v);
    if (c) colors[k] = c;
  }
  const tokenColors: TokenColor[] = Array.isArray(raw?.tokenColors) ? raw.tokenColors.filter((t: any) => t && typeof t === "object" && t.settings) : [];
  let type: VsTheme["type"];
  if (uiTheme === "vs") type = "light";
  else if (uiTheme === "hc-black" || uiTheme === "hc-light") type = "hc";
  else if (uiTheme === "vs-dark") type = "dark";
  else if (raw?.type === "light" || raw?.type === "dark" || raw?.type === "hc") type = raw.type;
  else type = themeTypeFromBackground(colors["editor.background"]);
  return { name: raw?.name || name, type, colors, tokenColors };
}

// ---- TextMate .tmTheme (also Sublime's old format) -----------------------------------------

/** Convert a .tmTheme (plist XML) to a VS Code theme. */
export function tmThemeToVs(text: string, fallbackName = "Theme"): VsTheme {
  const p = parsePlist(text) as { name?: string; settings?: any[] };
  return tmSettingsToVs(p.settings ?? [], p.name || fallbackName);
}

export function tmSettingsToVs(settings: any[], name: string): VsTheme {
  const colors: Record<string, string> = {};
  const tokenColors: TokenColor[] = [];
  for (const s of settings) {
    if (!s || typeof s !== "object" || !s.settings) continue;
    if (!s.scope) {
      const g = s.settings;
      const set = (key: string, v: unknown) => {
        const c = normalizeColor(v);
        if (c) colors[key] = c;
      };
      set("editor.background", g.background);
      set("editor.foreground", g.foreground);
      set("editorCursor.foreground", g.caret);
      set("editor.selectionBackground", g.selection);
      set("editor.lineHighlightBackground", g.lineHighlight);
      set("editorWhitespace.foreground", g.invisibles);
      set("editorIndentGuide.background1", g.guide);
      set("editorGutter.background", g.gutter);
      set("editorLineNumber.foreground", g.gutterForeground);
      set("editor.findMatchHighlightBackground", g.findHighlight);
      continue;
    }
    tokenColors.push({ name: s.name, scope: s.scope, settings: { foreground: s.settings.foreground, background: s.settings.background, fontStyle: s.settings.fontStyle } });
  }
  return { name, type: themeTypeFromBackground(colors["editor.background"]), colors, tokenColors };
}

// ---- Sublime Text .sublime-color-scheme -----------------------------------------------------

/** Resolve Sublime colour expressions: var(x), color(var(x) alpha(0.5)), plain CSS colours. */
function sublimeColor(v: unknown, vars: Record<string, string>, depth = 0): string | undefined {
  if (typeof v !== "string" || depth > 8) return undefined;
  const s = v.trim();
  const varM = /^var\(\s*([\w-]+)\s*\)$/.exec(s);
  if (varM) return sublimeColor(vars[varM[1]], vars, depth + 1);
  const colorM = /^color\(\s*(var\([\w-]+\)|#[0-9a-fA-F]+|[a-z]+\([^)]*\)|[a-z]+)\s*(.*)\)$/.exec(s);
  if (colorM) {
    const base = sublimeColor(colorM[1], vars, depth + 1);
    if (!base) return undefined;
    const alpha = /(?:alpha|a)\(\s*([\d.]+)(%?)\s*\)/.exec(colorM[2]);
    if (alpha) {
      const a = parseFloat(alpha[1]) / (alpha[2] ? 100 : 1);
      return base.slice(0, 7) + hex2(a * 255);
    }
    return base;
  }
  return normalizeColor(s);
}

export function sublimeSchemeToVs(text: string, fallbackName = "Sublime scheme"): VsTheme {
  const j = parseJsonc(text);
  const vars: Record<string, string> = j.variables ?? {};
  const g = j.globals ?? {};
  const colors: Record<string, string> = {};
  const set = (key: string, v: unknown) => {
    const c = sublimeColor(v, vars);
    if (c) colors[key] = c;
  };
  set("editor.background", g.background);
  set("editor.foreground", g.foreground);
  set("editorCursor.foreground", g.caret);
  set("editor.selectionBackground", g.selection);
  set("editor.lineHighlightBackground", g.line_highlight);
  set("editorWhitespace.foreground", g.invisibles);
  set("editorGutter.background", g.gutter);
  set("editorLineNumber.foreground", g.gutter_foreground);
  set("editorLineNumber.activeForeground", g.gutter_foreground_highlight);
  set("editorIndentGuide.background1", g.guide);
  set("editorIndentGuide.activeBackground1", g.active_guide);
  set("editor.findMatchHighlightBackground", g.find_highlight);
  const tokenColors: TokenColor[] = [];
  for (const r of j.rules ?? []) {
    if (!r || !r.scope) continue;
    const fontStyle = typeof r.font_style === "string" ? r.font_style.split(/\s+/).filter((w: string) => ["bold", "italic", "underline"].includes(w)).join(" ") : undefined;
    tokenColors.push({
      name: r.name,
      scope: r.scope,
      settings: { foreground: sublimeColor(r.foreground, vars), background: sublimeColor(r.background, vars), fontStyle },
    });
  }
  return { name: j.name || fallbackName, type: themeTypeFromBackground(colors["editor.background"]), colors, tokenColors };
}

// ---- JetBrains .icls / colour scheme XML ---------------------------------------------------

/** JetBrains attribute -> TextMate scopes. Language-specific attributes (JAVA_KEYWORD, ...) fall back
 *  to the DEFAULT_ one with the same suffix. */
const JB_SCOPES: Record<string, string[]> = {
  DEFAULT_KEYWORD: ["keyword", "storage.type", "storage.modifier", "keyword.control"],
  DEFAULT_STRING: ["string"],
  DEFAULT_NUMBER: ["constant.numeric"],
  DEFAULT_LINE_COMMENT: ["comment", "comment.line"],
  DEFAULT_BLOCK_COMMENT: ["comment.block"],
  DEFAULT_DOC_COMMENT: ["comment.block.documentation"],
  DEFAULT_DOC_COMMENT_TAG: ["storage.type.class.jsdoc", "keyword.other.documentation"],
  DEFAULT_FUNCTION_DECLARATION: ["entity.name.function"],
  DEFAULT_FUNCTION_CALL: ["meta.function-call", "support.function", "entity.name.function.call"],
  DEFAULT_INSTANCE_METHOD: ["entity.name.function.member"],
  DEFAULT_STATIC_METHOD: ["entity.name.function.static"],
  DEFAULT_CLASS_NAME: ["entity.name.type", "entity.name.class", "support.class", "support.type"],
  DEFAULT_CLASS_REFERENCE: ["entity.name.type.class"],
  DEFAULT_INTERFACE_NAME: ["entity.name.type.interface", "entity.other.inherited-class"],
  DEFAULT_CONSTANT: ["constant", "variable.other.constant", "constant.language"],
  DEFAULT_IDENTIFIER: ["variable", "variable.other"],
  DEFAULT_LOCAL_VARIABLE: ["variable.other.local"],
  DEFAULT_GLOBAL_VARIABLE: ["variable.other.global"],
  DEFAULT_PARAMETER: ["variable.parameter"],
  DEFAULT_INSTANCE_FIELD: ["variable.other.property", "variable.other.member", "support.variable.property"],
  DEFAULT_STATIC_FIELD: ["variable.other.static"],
  DEFAULT_OPERATION_SIGN: ["keyword.operator"],
  DEFAULT_BRACES: ["punctuation.section.block", "meta.brace.curly"],
  DEFAULT_BRACKETS: ["punctuation.section.brackets", "meta.brace.square"],
  DEFAULT_PARENTHS: ["punctuation.section.parens", "meta.brace.round"],
  DEFAULT_COMMA: ["punctuation.separator", "punctuation.separator.comma"],
  DEFAULT_SEMICOLON: ["punctuation.terminator"],
  DEFAULT_DOT: ["punctuation.accessor", "punctuation.separator.dot"],
  DEFAULT_METADATA: ["meta.annotation", "storage.type.annotation", "entity.name.function.decorator", "meta.decorator"],
  DEFAULT_VALID_STRING_ESCAPE: ["constant.character.escape"],
  DEFAULT_INVALID_STRING_ESCAPE: ["invalid.illegal"],
  DEFAULT_TAG: ["entity.name.tag"],
  DEFAULT_ATTRIBUTE: ["entity.other.attribute-name"],
  DEFAULT_ENTITY: ["constant.character.entity"],
  DEFAULT_LABEL: ["entity.name.label"],
  DEFAULT_PREDEFINED_SYMBOL: ["support.function.builtin", "variable.language"],
  DEFAULT_TEMPLATE_LANGUAGE_COLOR: ["meta.embedded"],
  DEFAULT_NAMESPACE: ["entity.name.namespace", "entity.name.package"],
};

/** The JetBrains built-in schemes our users' schemes usually inherit from (only differences are saved). */
const JB_PARENTS: Record<"dark" | "light", { colors: Record<string, string>; attrs: Record<string, { fg?: string; bg?: string; font?: number }> }> = {
  dark: {
    colors: { CARET_COLOR: "bbbbbb", CARET_ROW_COLOR: "323232", SELECTION_BACKGROUND: "214283", LINE_NUMBERS_COLOR: "606366", GUTTER_BACKGROUND: "313335", INDENT_GUIDE: "373737" },
    attrs: {
      TEXT: { fg: "a9b7c6", bg: "2b2b2b" },
      DEFAULT_KEYWORD: { fg: "cc7832", font: 1 },
      DEFAULT_STRING: { fg: "6a8759" },
      DEFAULT_NUMBER: { fg: "6897bb" },
      DEFAULT_LINE_COMMENT: { fg: "808080" },
      DEFAULT_BLOCK_COMMENT: { fg: "808080" },
      DEFAULT_DOC_COMMENT: { fg: "629755", font: 2 },
      DEFAULT_FUNCTION_DECLARATION: { fg: "ffc66d" },
      DEFAULT_INSTANCE_FIELD: { fg: "9876aa" },
      DEFAULT_STATIC_FIELD: { fg: "9876aa", font: 2 },
      DEFAULT_CONSTANT: { fg: "9876aa", font: 2 },
      DEFAULT_METADATA: { fg: "bbb529" },
      DEFAULT_VALID_STRING_ESCAPE: { fg: "cc7832" },
      DEFAULT_TAG: { fg: "e8bf6a" },
      DEFAULT_ATTRIBUTE: { fg: "bababa" },
      DEFAULT_PARAMETER: { fg: "a9b7c6" },
    },
  },
  light: {
    colors: { CARET_COLOR: "000000", CARET_ROW_COLOR: "fffae3", SELECTION_BACKGROUND: "a6d2ff", LINE_NUMBERS_COLOR: "999999", GUTTER_BACKGROUND: "f0f0f0", INDENT_GUIDE: "e6e6e6" },
    attrs: {
      TEXT: { fg: "000000", bg: "ffffff" },
      DEFAULT_KEYWORD: { fg: "000080", font: 1 },
      DEFAULT_STRING: { fg: "008000", font: 1 },
      DEFAULT_NUMBER: { fg: "0000ff" },
      DEFAULT_LINE_COMMENT: { fg: "808080", font: 2 },
      DEFAULT_BLOCK_COMMENT: { fg: "808080", font: 2 },
      DEFAULT_DOC_COMMENT: { fg: "808080", font: 2 },
      DEFAULT_FUNCTION_DECLARATION: { fg: "00627a" },
      DEFAULT_INSTANCE_FIELD: { fg: "660e7a", font: 1 },
      DEFAULT_STATIC_FIELD: { fg: "660e7a", font: 3 },
      DEFAULT_CONSTANT: { fg: "660e7a", font: 3 },
      DEFAULT_METADATA: { fg: "808000" },
      DEFAULT_VALID_STRING_ESCAPE: { fg: "000080", font: 1 },
      DEFAULT_TAG: { fg: "000080", font: 1 },
      DEFAULT_ATTRIBUTE: { fg: "0000ff", font: 1 },
    },
  },
};

/** JetBrains writes colours as hex without "#", and without leading zeros ("80" is #000080). */
function jbColor(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const s = v.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{1,8}$/.test(s)) return undefined;
  return "#" + (s.length > 6 ? s.padStart(8, "0") : s.padStart(6, "0")).toLowerCase();
}

const fontStyleOf = (font?: number) => (font === 1 ? "bold" : font === 2 ? "italic" : font === 3 ? "bold italic" : "");

/** Is this XML a JetBrains colour scheme? */
export function isJetBrainsScheme(text: string): boolean {
  return /<scheme[\s>]/.test(text) && /<(colors|attributes)[\s>]/.test(text);
}

/** Convert a JetBrains colour scheme (.icls, or colors/*.xml in an exported settings zip). */
export function jetbrainsToVs(text: string, fallbackName = "JetBrains scheme"): VsTheme {
  const doc = parseXml(text);
  const scheme = findFirst(doc, "scheme");
  if (!scheme) throw new Error("No <scheme> element: this is not a JetBrains colour scheme.");
  const parentName = (scheme.attrs.parent_scheme ?? "").toLowerCase();
  const colorsNode = scheme.children.find((c) => c.name === "colors");
  const attrsNode = scheme.children.find((c) => c.name === "attributes");
  const own = new Map<string, string>();
  for (const o of colorsNode?.children ?? []) if (o.name === "option" && o.attrs.name) own.set(o.attrs.name, o.attrs.value ?? "");
  const ownAttrs = new Map<string, { fg?: string; bg?: string; font?: number; base?: string }>();
  for (const o of attrsNode?.children ?? []) {
    if (o.name !== "option" || !o.attrs.name) continue;
    if (o.attrs.baseAttributes) {
      ownAttrs.set(o.attrs.name, { base: o.attrs.baseAttributes });
      continue;
    }
    const value = o.children.find((c) => c.name === "value");
    const get = (n: string) => value?.children.find((c) => c.name === "option" && c.attrs.name === n)?.attrs.value;
    const font = get("FONT_TYPE");
    ownAttrs.set(o.attrs.name, { fg: get("FOREGROUND"), bg: get("BACKGROUND"), font: font ? parseInt(font, 10) : undefined });
  }
  // Dark or light parent: by name, else by the scheme's own background.
  const ownBg = jbColor(ownAttrs.get("TEXT")?.bg);
  const dark = parentName.includes("darcula") || parentName.includes("dark") ? true : ownBg ? luminance(ownBg) < 0.4 : false;
  const parent = JB_PARENTS[dark ? "dark" : "light"];
  const attr = (name: string, depth = 0): { fg?: string; bg?: string; font?: number } | undefined => {
    const a = ownAttrs.get(name);
    if (a?.base && depth < 6) return attr(a.base, depth + 1);
    if (a) return a;
    return parent.attrs[name];
  };
  const color = (name: string) => jbColor(own.get(name) ?? parent.colors[name]);

  const colors: Record<string, string> = {};
  const textAttr = attr("TEXT");
  const put = (k: string, v: string | undefined) => {
    if (v) colors[k] = v;
  };
  put("editor.background", jbColor(textAttr?.bg));
  put("editor.foreground", jbColor(textAttr?.fg));
  put("editorCursor.foreground", color("CARET_COLOR"));
  put("editor.lineHighlightBackground", color("CARET_ROW_COLOR"));
  put("editor.selectionBackground", color("SELECTION_BACKGROUND"));
  put("editorLineNumber.foreground", color("LINE_NUMBERS_COLOR"));
  put("editorLineNumber.activeForeground", color("LINE_NUMBER_ON_CARET_ROW_COLOR"));
  put("editorGutter.background", color("GUTTER_BACKGROUND"));
  put("editorIndentGuide.background1", color("INDENT_GUIDE"));
  put("editorIndentGuide.activeBackground1", color("SELECTED_INDENT_GUIDE"));
  put("editorWhitespace.foreground", color("WHITESPACES"));
  put("editorWidget.background", color("DOCUMENTATION_COLOR"));

  const tokenColors: TokenColor[] = [];
  const names = new Set<string>([...Object.keys(JB_SCOPES)]);
  for (const name of names) {
    const a = attr(name);
    if (!a || (!a.fg && !a.font)) continue;
    tokenColors.push({ name, scope: JB_SCOPES[name], settings: { foreground: jbColor(a.fg), fontStyle: fontStyleOf(a.font) || undefined } });
  }
  return {
    name: scheme.attrs.name || fallbackName,
    type: dark ? "dark" : "light",
    colors,
    tokenColors,
  };
}

// ---- Detect and convert any supported theme file ---------------------------------------------

export type ThemeFormat = "vscode" | "tmTheme" | "sublime" | "jetbrains";

export function detectThemeFormat(fileName: string, text: string): ThemeFormat | null {
  const n = fileName.toLowerCase();
  if (n.endsWith(".icls") || (n.endsWith(".xml") && isJetBrainsScheme(text))) return "jetbrains";
  if (n.endsWith(".tmtheme") || (/<plist[\s>]/.test(text) && /<key>settings<\/key>/.test(text))) return "tmTheme";
  if (n.endsWith(".sublime-color-scheme")) return "sublime";
  if (n.endsWith(".json") || n.endsWith(".jsonc")) {
    try {
      const j = parseJsonc(text);
      if (j && (j.tokenColors || j.colors || j.include)) return "vscode";
      if (j && (j.globals || j.rules)) return "sublime";
    } catch {
      return null;
    }
  }
  return null;
}

/** Convert a standalone theme file (no includes) of any supported format. */
export function convertThemeFile(fileName: string, text: string): VsTheme {
  const base = fileName.replace(/^.*[\\/]/, "").replace(/\.[^.]+$/, "").replace(/-color-theme$/i, "");
  switch (detectThemeFormat(fileName, text)) {
    case "jetbrains":
      return jetbrainsToVs(text, base);
    case "tmTheme":
      return tmThemeToVs(text, base);
    case "sublime":
      return sublimeSchemeToVs(text, base);
    case "vscode": {
      const raw = parseVsTheme(text);
      if (typeof raw.tokenColors === "string") raw.tokenColors = [];
      return finishVsTheme(raw, base);
    }
    default:
      throw new Error("This file is not a colour theme Puirkle can read.");
  }
}

// ---- VS Code theme -> Monaco ---------------------------------------------------------------

function selectorsOf(scope: TokenColor["scope"]): string[] {
  const list = Array.isArray(scope) ? scope : typeof scope === "string" ? scope.split(",") : [];
  return list
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      // "source.js string" (descendant) or "a - b" (exclusion): keep the most specific plain scope.
      const noExcl = s.split(/\s+-\s+/)[0];
      const parts = noExcl.split(/\s+/);
      return parts[parts.length - 1].replace(/^[(|&]+|[)|&]+$/g, "");
    })
    .filter((s) => /^[\w.+-]+$/.test(s));
}

function hexNoHash(c: string | undefined): string | undefined {
  const n = normalizeColor(c);
  // Monaco token colours are #rrggbb only (alpha is ignored).
  return n ? n.slice(1, 7) : undefined;
}

/** Find the colour a theme gives a TextMate scope (longest matching selector wins). */
export function lookupScope(theme: VsTheme, scope: string): TokenColor["settings"] | undefined {
  let best: TokenColor["settings"] | undefined;
  let bestLen = -1;
  for (const tc of theme.tokenColors) {
    for (const sel of selectorsOf(tc.scope)) {
      if ((scope === sel || scope.startsWith(sel + ".")) && sel.length >= bestLen && (tc.settings.foreground || tc.settings.fontStyle)) {
        best = tc.settings;
        bestLen = sel.length;
      }
    }
  }
  return best;
}

/** Monaco's own token names (built-in tokenizers and the LSP semantic tokens) -> TextMate scopes. */
const MONACO_ALIASES: [string, string[]][] = [
  ["keyword", ["keyword", "storage.type", "storage"]],
  ["comment", ["comment"]],
  ["string", ["string"]],
  ["string.escape", ["constant.character.escape"]],
  ["number", ["constant.numeric"]],
  ["regexp", ["string.regexp"]],
  ["type", ["entity.name.type", "support.type", "storage.type"]],
  ["type.identifier", ["entity.name.type", "support.class", "entity.name.class"]],
  ["class", ["entity.name.type.class", "entity.name.class", "entity.name.type"]],
  ["interface", ["entity.name.type.interface", "entity.name.type"]],
  ["enum", ["entity.name.type.enum", "entity.name.type"]],
  ["typeParameter", ["entity.name.type.parameter", "entity.name.type"]],
  ["enumMember", ["variable.other.enummember", "constant.other", "constant"]],
  ["function", ["entity.name.function", "support.function"]],
  ["method", ["entity.name.function.member", "entity.name.function"]],
  ["variable", ["variable.other.readwrite", "variable"]],
  ["variable.readonly", ["variable.other.constant", "constant"]],
  ["property", ["variable.other.property", "variable.other.member", "support.variable.property"]],
  ["parameter", ["variable.parameter"]],
  ["namespace", ["entity.name.namespace", "entity.name.package"]],
  ["annotation", ["meta.annotation", "storage.type.annotation", "entity.name.function.decorator", "meta.decorator"]],
  ["decorator", ["entity.name.function.decorator", "meta.decorator", "meta.annotation"]],
  ["macro", ["entity.name.function.preprocessor", "meta.preprocessor"]],
  ["operator", ["keyword.operator"]],
  ["delimiter", ["punctuation"]],
  ["tag", ["entity.name.tag"]],
  ["metatag", ["entity.name.tag", "meta.tag"]],
  ["attribute.name", ["entity.other.attribute-name"]],
  ["attribute.value", ["string"]],
  ["string.key.json", ["support.type.property-name"]],
  ["string.value.json", ["string"]],
  ["constant", ["constant.language", "constant"]],
];

/** Convert a VS Code theme to Monaco theme data. */
export function vsToMonaco(theme: VsTheme): MonacoThemeData {
  const base: MonacoThemeData["base"] = theme.type === "light" ? "vs" : theme.type === "hc" ? "hc-black" : "vs-dark";
  const rules: MonacoThemeData["rules"] = [];
  const defined = new Set<string>();
  // Default foreground/background: from colors, else from a tokenColors entry without scope.
  const global = theme.tokenColors.find((t) => !t.scope)?.settings ?? {};
  const fg = hexNoHash(theme.colors["editor.foreground"] ?? global.foreground);
  const bg = hexNoHash(theme.colors["editor.background"] ?? global.background);
  rules.push({ token: "", ...(fg ? { foreground: fg } : {}), ...(bg ? { background: bg } : {}) });
  for (const tc of theme.tokenColors) {
    if (!tc.scope) continue;
    const foreground = hexNoHash(tc.settings.foreground);
    const fontStyle = typeof tc.settings.fontStyle === "string" ? tc.settings.fontStyle.replace(/\s+/g, " ").trim() : undefined;
    if (!foreground && fontStyle === undefined) continue;
    for (const sel of selectorsOf(tc.scope)) {
      rules.push({ token: sel, ...(foreground ? { foreground } : {}), ...(fontStyle !== undefined ? { fontStyle } : {}) });
      defined.add(sel);
    }
  }
  for (const [token, scopes] of MONACO_ALIASES) {
    if (defined.has(token)) continue;
    for (const s of scopes) {
      const st = lookupScope(theme, s);
      if (st && (st.foreground || st.fontStyle)) {
        const foreground = hexNoHash(st.foreground);
        rules.push({ token, ...(foreground ? { foreground } : {}), ...(st.fontStyle ? { fontStyle: st.fontStyle } : {}) });
        break;
      }
    }
  }
  const colors: Record<string, string> = {};
  for (const [k, v] of Object.entries(theme.colors)) {
    const c = normalizeColor(v);
    if (c) colors[k] = c;
  }
  if (bg && !colors["editor.background"]) colors["editor.background"] = "#" + bg;
  if (fg && !colors["editor.foreground"]) colors["editor.foreground"] = "#" + fg;
  return { base, inherit: true, rules, colors };
}

/** Make a VS Code theme JSON file (for saving an imported theme). */
export function vsThemeToJson(theme: VsTheme): string {
  return JSON.stringify({ name: theme.name, type: theme.type, colors: theme.colors, tokenColors: theme.tokenColors }, null, 2);
}

/** All XML nodes helper re-exported for the importer (colour schemes inside settings archives). */
export function jetbrainsSchemeNames(text: string): string[] {
  return findAll(parseXml(text), "scheme").map((n: XmlNode) => n.attrs.name).filter(Boolean);
}
