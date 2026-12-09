// Installed extensions: loading, enabling/disabling, and applying what Puirkle can use from them
// (colour themes, snippets, languages + language configuration, TextMate grammars, imported keymaps).
// JavaScript from an extension is never loaded or run: the Rust side doesn't even unpack it.
import { useSyncExternalStore } from "react";
import { api, type InstalledExtRaw } from "../ipc";
import { getState, subscribe, toast, updateSettings } from "../store";
import { setImportedKeymap } from "../commands";
import { quickPick } from "../dialogs";
import { t } from "../i18n";
import { DEFAULT_BRACKETS, extensionFileLanguages, languageForPath, monaco } from "../monacoSetup";
import { finishVsTheme, mergeThemes, tmThemeToVs, vsToMonaco, type VsTheme } from "./themes";
import { parseVsSnippets, type Snippet } from "./snippetFiles";
import { parseJsonc } from "./xml";
import { GrammarSet, type GrammarSource } from "./textmate";
import type { ImportedKeymap } from "./keymaps";
import { setExtensionThemes } from "./themeName";

export interface ExtMeta {
  kind: "openvsx" | "imported";
  namespace?: string;
  name?: string;
  version?: string;
  displayName?: string;
  description?: string;
  publisher?: string;
  iconUrl?: string;
  /** For imports: which IDE the item came from ("JetBrains", "Sublime Text", ...). */
  source?: string;
  enabled: boolean;
  installedAt?: string;
}

export interface Contributions {
  themes: { label: string; uiTheme?: string; path: string }[];
  snippets: { language?: string; path: string }[];
  languages: { id: string; aliases?: string[]; extensions?: string[]; filenames?: string[]; configuration?: string }[];
  grammars: { language?: string; scopeName: string; path: string; injectTo?: string[] }[];
  keymap?: string;
}

export interface ExtInfo {
  id: string;
  path: string;
  manifest: any;
  meta: ExtMeta;
  displayName: string;
  publisher: string;
  description: string;
  version: string;
  enabled: boolean;
  /** Has code (main/browser JavaScript, debuggers, commands) that only runs in VS Code. */
  hasCode: boolean;
  contributes: Contributions;
  /** "namespace.name" (lower case) for Open VSX extensions. */
  key?: string;
  error?: string;
}

export interface ThemeEntry {
  id: string;
  label: string;
  type: VsTheme["type"];
  extId: string;
  extName: string;
}

interface ExtState {
  loaded: boolean;
  list: ExtInfo[];
  themes: ThemeEntry[];
  /** Install/uninstall in progress, by "namespace.name" key or id. */
  busy: Record<string, string>;
}

let state: ExtState = { loaded: false, list: [], themes: [], busy: {} };
const listeners = new Set<() => void>();
function set(p: Partial<ExtState>) {
  state = { ...state, ...p };
  listeners.forEach((l) => l());
}
export function getExtState() {
  return state;
}
export function useExtState<T>(sel: (s: ExtState) => T): T {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => sel(state),
  );
}
export function setBusy(key: string, label: string | null) {
  const busy = { ...state.busy };
  if (label) busy[key] = label;
  else delete busy[key];
  set({ busy });
}

/** Languages Monaco colours by itself (snapshot before any extension registers languages). */
const BUILTIN_LANGUAGES = new Set(monaco.languages.getLanguages().map((l) => l.id));

// ---- reading an extension folder -----------------------------------------------------------

/** "./themes/x.json" -> "themes/x.json"; relative to a base file's folder when given. */
export function resolveRel(path: string, base = ""): string {
  const parts = (base ? base.split("/").slice(0, -1) : []).concat(path.replace(/\\/g, "/").split("/"));
  const out: string[] = [];
  for (const p of parts) {
    if (!p || p === ".") continue;
    if (p === "..") {
      if (!out.length) throw new Error(`Path leaves the extension folder: ${path}`);
      out.pop();
    } else out.push(p);
  }
  return out.join("/");
}

function arr<T>(v: unknown): T[] {
  return Array.isArray(v) ? (v as T[]) : [];
}

export function readContributions(manifest: any): Contributions {
  const c = manifest?.contributes ?? {};
  const str = (v: unknown) => (typeof v === "string" ? v : undefined);
  return {
    themes: arr<any>(c.themes).filter((x) => str(x?.path)).map((x) => ({ label: String(x.label ?? x.id ?? x.path), uiTheme: str(x.uiTheme), path: x.path })),
    snippets: arr<any>(c.snippets).filter((x) => str(x?.path)).map((x) => ({ language: str(x.language), path: x.path })),
    languages: arr<any>(c.languages).filter((x) => str(x?.id)).map((x) => ({
      id: x.id,
      aliases: arr<string>(x.aliases).filter((a) => typeof a === "string"),
      extensions: arr<string>(x.extensions).filter((a) => typeof a === "string"),
      filenames: arr<string>(x.filenames).filter((a) => typeof a === "string"),
      configuration: str(x.configuration),
    })),
    grammars: arr<any>(c.grammars).filter((x) => str(x?.scopeName) && str(x?.path)).map((x) => ({
      language: str(x.language),
      scopeName: x.scopeName,
      path: x.path,
      injectTo: arr<string>(x.injectTo),
    })),
    keymap: str(c.puirkleKeymap),
  };
}

export function manifestHasCode(manifest: any): boolean {
  const c = manifest?.contributes ?? {};
  return !!(manifest?.main || manifest?.browser || arr(c.debuggers).length || arr(c.commands).length);
}

/** Counts of what Puirkle can use, for cards and the install dialog. */
export function usableSummary(c: Contributions, manifest?: any): { key: "ext.adds.themes" | "ext.adds.snippets" | "ext.adds.languages" | "ext.adds.grammars" | "ext.adds.keymap"; count: number }[] {
  const out: ReturnType<typeof usableSummary> = [];
  if (c.themes.length) out.push({ key: "ext.adds.themes", count: c.themes.length });
  if (c.snippets.length) out.push({ key: "ext.adds.snippets", count: c.snippets.length });
  // Only languages that bring something (a file type or configuration) count.
  const langs = c.languages.filter((l) => l.extensions?.length || l.filenames?.length || l.configuration);
  if (langs.length) out.push({ key: "ext.adds.languages", count: langs.length });
  const grammars = c.grammars.filter((g) => g.language);
  if (grammars.length) out.push({ key: "ext.adds.grammars", count: grammars.length });
  if (c.keymap) out.push({ key: "ext.adds.keymap", count: 1 });
  void manifest;
  return out;
}

function toInfo(raw: InstalledExtRaw): ExtInfo {
  let manifest: any = {};
  let error: string | undefined;
  try {
    manifest = raw.manifest ? parseJsonc(raw.manifest) : {};
  } catch (e) {
    error = String(e);
  }
  let meta: ExtMeta = { kind: "openvsx", enabled: true };
  try {
    if (raw.meta) meta = { ...meta, ...JSON.parse(raw.meta) };
  } catch {
    /* keep defaults */
  }
  const nlsName = typeof manifest.displayName === "string" && !manifest.displayName.startsWith("%") ? manifest.displayName : undefined;
  const nlsDesc = typeof manifest.description === "string" && !manifest.description.startsWith("%") ? manifest.description : undefined;
  return {
    id: raw.id,
    path: raw.path,
    manifest,
    meta,
    displayName: meta.displayName || nlsName || manifest.name || raw.id,
    publisher: meta.publisher || meta.source || manifest.publisher || "",
    description: meta.description || nlsDesc || "",
    version: meta.version || manifest.version || "",
    enabled: meta.enabled !== false,
    hasCode: manifestHasCode(manifest),
    contributes: readContributions(manifest),
    key: meta.kind === "openvsx" && meta.namespace && meta.name ? `${meta.namespace}.${meta.name}`.toLowerCase() : undefined,
    error,
  };
}

// ---- applying contributions ----------------------------------------------------------------

let disposables: monaco.IDisposable[] = [];
let loadSeq = 0;

function themeIdFor(ext: ExtInfo, index: number): string {
  // Monaco theme names must be [a-z0-9-]; keep them stable across updates (no version).
  const base = (ext.key ?? ext.id).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `ext-${base}-${index}`;
}

async function readThemeFile(ext: ExtInfo, rel: string, depth = 0): Promise<Partial<VsTheme> & { uiTheme?: string }> {
  if (depth > 5) throw new Error("Theme includes nest too deeply.");
  const text = await api.extReadFile(ext.id, rel);
  if (/\.tmtheme$/i.test(rel) || /^\s*<\?xml|<plist/.test(text.slice(0, 200))) return tmThemeToVs(text, rel);
  const raw = parseJsonc(text);
  let parent: Partial<VsTheme> = {};
  if (typeof raw.include === "string") parent = await readThemeFile(ext, resolveRel(raw.include, rel), depth + 1);
  if (typeof raw.tokenColors === "string") {
    const tc = await readThemeFile(ext, resolveRel(raw.tokenColors, rel), depth + 1);
    raw.tokenColors = tc.tokenColors ?? [];
  }
  return mergeThemes(parent, { ...raw, colors: raw.colors ?? {}, tokenColors: Array.isArray(raw.tokenColors) ? raw.tokenColors : [] });
}

async function loadThemes(exts: ExtInfo[]): Promise<ThemeEntry[]> {
  const out: ThemeEntry[] = [];
  for (const ext of exts) {
    for (const [i, th] of ext.contributes.themes.entries()) {
      try {
        const merged = await readThemeFile(ext, resolveRel(th.path));
        const vs = finishVsTheme(merged, th.label, th.uiTheme);
        const id = themeIdFor(ext, i);
        monaco.editor.defineTheme(id, vsToMonaco(vs) as monaco.editor.IStandaloneThemeData);
        out.push({ id, label: th.label || vs.name, type: vs.type, extId: ext.id, extName: ext.displayName });
      } catch (e) {
        console.warn(`[extensions] theme ${th.path} in ${ext.id}`, e);
      }
    }
  }
  return out;
}

function snippetRange(model: monaco.editor.ITextModel, pos: monaco.Position, prefix: string): monaco.IRange {
  const before = model.getLineContent(pos.lineNumber).slice(0, pos.column - 1);
  // Prefixes like "#inc" or "!" include non-word characters: replace the whole typed run.
  const run = /^\w/.test(prefix) ? /\w*$/.exec(before)![0] : /\S*$/.exec(before)![0];
  return new monaco.Range(pos.lineNumber, pos.column - run.length, pos.lineNumber, pos.column);
}

async function loadSnippets(exts: ExtInfo[]) {
  const byLang = new Map<string, (Snippet & { from: string })[]>();
  for (const ext of exts) {
    for (const sn of ext.contributes.snippets) {
      try {
        const text = await api.extReadFile(ext.id, resolveRel(sn.path));
        for (const s of parseVsSnippets(text, sn.language ? [sn.language] : [])) {
          for (const lang of s.languages.length ? s.languages : ["*"]) {
            const list = byLang.get(lang) ?? [];
            list.push({ ...s, from: ext.displayName });
            byLang.set(lang, list);
          }
        }
      } catch (e) {
        console.warn(`[extensions] snippets ${sn.path} in ${ext.id}`, e);
      }
    }
  }
  for (const [lang, list] of byLang) {
    disposables.push(
      monaco.languages.registerCompletionItemProvider(lang, {
        provideCompletionItems(model, position) {
          return {
            suggestions: list.flatMap((s) =>
              s.prefix.map((p) => ({
                label: { label: p, description: s.from },
                kind: monaco.languages.CompletionItemKind.Snippet,
                insertText: s.body,
                insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
                detail: s.name,
                documentation: s.description ? { value: s.description + "\n\n```\n" + s.body + "\n```" } : { value: "```\n" + s.body + "\n```" },
                range: snippetRange(model, position, p),
                sortText: "~" + p,
              })),
            ),
          };
        },
      }),
    );
  }
}

function regex(v: unknown): RegExp | undefined {
  try {
    if (typeof v === "string") return new RegExp(v);
    if (v && typeof v === "object" && typeof (v as any).pattern === "string") return new RegExp((v as any).pattern, String((v as any).flags ?? "").replace(/[^gimsuy]/g, ""));
  } catch {
    /* Oniguruma-only syntax: skip */
  }
  return undefined;
}

function pairs(v: unknown): monaco.languages.IAutoClosingPairConditional[] | undefined {
  if (!Array.isArray(v)) return undefined;
  return v
    .map((p: any) => (Array.isArray(p) ? { open: String(p[0]), close: String(p[1]) } : p && typeof p.open === "string" ? { open: p.open, close: String(p.close), notIn: Array.isArray(p.notIn) ? p.notIn : undefined } : null))
    .filter(Boolean) as monaco.languages.IAutoClosingPairConditional[];
}

/** VS Code language-configuration.json -> Monaco LanguageConfiguration. */
export function toLanguageConfiguration(j: any): monaco.languages.LanguageConfiguration {
  const conf: monaco.languages.LanguageConfiguration = {};
  if (j.comments) {
    conf.comments = {};
    if (typeof j.comments.lineComment === "string") conf.comments.lineComment = j.comments.lineComment;
    if (Array.isArray(j.comments.blockComment) && j.comments.blockComment.length === 2) conf.comments.blockComment = [String(j.comments.blockComment[0]), String(j.comments.blockComment[1])];
  }
  if (Array.isArray(j.brackets)) conf.brackets = j.brackets.filter((b: unknown) => Array.isArray(b) && b.length === 2).map((b: string[]) => [String(b[0]), String(b[1])] as monaco.languages.CharacterPair);
  const ac = pairs(j.autoClosingPairs);
  if (ac) conf.autoClosingPairs = ac;
  const sp = pairs(j.surroundingPairs);
  if (sp) conf.surroundingPairs = sp;
  const wp = regex(j.wordPattern);
  if (wp) conf.wordPattern = wp;
  if (j.folding) {
    const start = regex(j.folding.markers?.start);
    const end = regex(j.folding.markers?.end);
    conf.folding = { offSide: !!j.folding.offSide, ...(start && end ? { markers: { start, end } } : {}) };
  }
  if (j.indentationRules) {
    const inc = regex(j.indentationRules.increaseIndentPattern);
    const dec = regex(j.indentationRules.decreaseIndentPattern);
    if (inc && dec) {
      conf.indentationRules = { increaseIndentPattern: inc, decreaseIndentPattern: dec };
      const nl = regex(j.indentationRules.indentNextLinePattern);
      const un = regex(j.indentationRules.unIndentedLinePattern);
      if (nl) conf.indentationRules.indentNextLinePattern = nl;
      if (un) conf.indentationRules.unIndentedLinePattern = un;
    }
  }
  if (Array.isArray(j.onEnterRules)) {
    const actions: Record<string, monaco.languages.IndentAction> = {
      none: monaco.languages.IndentAction.None,
      indent: monaco.languages.IndentAction.Indent,
      indentOutdent: monaco.languages.IndentAction.IndentOutdent,
      outdent: monaco.languages.IndentAction.Outdent,
    };
    conf.onEnterRules = j.onEnterRules
      .map((r: any): monaco.languages.OnEnterRule | null => {
        const beforeText = regex(r?.beforeText);
        if (!beforeText || !r.action) return null;
        const rule: monaco.languages.OnEnterRule = {
          beforeText,
          action: { indentAction: actions[r.action.indent] ?? monaco.languages.IndentAction.None, ...(typeof r.action.appendText === "string" ? { appendText: r.action.appendText } : {}), ...(typeof r.action.removeText === "number" ? { removeText: r.action.removeText } : {}) },
        };
        const after = regex(r.afterText);
        const prev = regex(r.previousLineText);
        if (after) rule.afterText = after;
        if (prev) rule.previousLineText = prev;
        return rule;
      })
      .filter(Boolean) as monaco.languages.OnEnterRule[];
  }
  return conf;
}

/** Run `apply` now and again after Monaco lazily loads its own tokenizer/config for `lang`. */
function applyOverBuiltin(lang: string, apply: () => void) {
  apply();
  if (BUILTIN_LANGUAGES.has(lang)) {
    disposables.push(
      monaco.languages.onLanguageEncountered(lang, () => {
        setTimeout(apply, 400);
        setTimeout(apply, 2000);
      }),
    );
  }
}

async function loadLanguages(exts: ExtInfo[], everywhere: boolean) {
  extensionFileLanguages.clear();
  const grammarSources = new Map<string, GrammarSource>();
  const languageGrammar = new Map<string, string>();
  for (const ext of exts) {
    for (const lang of ext.contributes.languages) {
      monaco.languages.register({ id: lang.id, extensions: lang.extensions, filenames: lang.filenames, aliases: lang.aliases?.length ? lang.aliases : undefined });
      const isNew = !BUILTIN_LANGUAGES.has(lang.id);
      for (const e of lang.extensions ?? []) if (isNew || everywhere) extensionFileLanguages.set(e.toLowerCase(), lang.id);
      for (const f of lang.filenames ?? []) if (isNew || everywhere) extensionFileLanguages.set(f.toLowerCase(), lang.id);
      if (!lang.configuration && isNew) disposables.push(monaco.languages.setLanguageConfiguration(lang.id, DEFAULT_BRACKETS));
      if (lang.configuration && (isNew || everywhere)) {
        try {
          const conf = toLanguageConfiguration(parseJsonc(await api.extReadFile(ext.id, resolveRel(lang.configuration))));
          applyOverBuiltin(lang.id, () => disposables.push(monaco.languages.setLanguageConfiguration(lang.id, conf)));
        } catch (e) {
          console.warn(`[extensions] language configuration ${lang.configuration} in ${ext.id}`, e);
        }
      }
    }
    for (const g of ext.contributes.grammars) {
      const rel = resolveRel(g.path);
      grammarSources.set(g.scopeName, { scopeName: g.scopeName, injectTo: g.injectTo, load: async () => ({ text: await api.extReadFile(ext.id, rel), path: rel }) });
      if (g.language && !languageGrammar.has(g.language)) languageGrammar.set(g.language, g.scopeName);
    }
  }
  if (!grammarSources.size) return;
  const set = new GrammarSet(grammarSources);
  for (const [lang, scope] of languageGrammar) {
    if (lang === "plaintext" || (BUILTIN_LANGUAGES.has(lang) && !everywhere)) continue;
    if (!monaco.languages.getLanguages().some((l) => l.id === lang)) {
      monaco.languages.register({ id: lang });
      disposables.push(monaco.languages.setLanguageConfiguration(lang, DEFAULT_BRACKETS));
    }
    const provider = await set.tokensProvider(scope).catch(() => null);
    if (provider) applyOverBuiltin(lang, () => disposables.push(monaco.languages.setTokensProvider(lang, provider)));
  }
}

function applyKeymapSetting() {
  const s = getState().settings;
  const ext = state.list.find((e) => e.id === s.importedKeymap && e.enabled && e.contributes.keymap);
  if (!ext) {
    setImportedKeymap(null);
    if (s.keymap === "imported" && state.loaded) updateSettings({ keymap: "vscode" });
    return;
  }
  api
    .extReadFile(ext.id, resolveRel(ext.contributes.keymap!))
    .then((text) => setImportedKeymap((JSON.parse(text) as ImportedKeymap).bindings ?? null))
    .catch(() => setImportedKeymap(null));
}

/** Files already open in a plain-text editor get the new language once an extension adds it. */
function relabelOpenModels() {
  for (const m of monaco.editor.getModels()) {
    if (m.getLanguageId() !== "plaintext" || m.uri.scheme !== "file") continue;
    const lang = languageForPath(m.uri.fsPath);
    if (lang !== "plaintext") monaco.editor.setModelLanguage(m, lang);
  }
}

/** (Re)load every installed extension and apply what is enabled. */
export async function loadExtensions(): Promise<void> {
  const my = ++loadSeq;
  const raws = await api.extList().catch(() => [] as InstalledExtRaw[]);
  if (my !== loadSeq) return;
  const list = raws.map(toInfo);
  disposables.forEach((d) => d.dispose());
  disposables = [];
  const enabled = list.filter((e) => e.enabled && !e.error);
  const everywhere = getState().settings.extGrammarsEverywhere;
  const themes = await loadThemes(enabled);
  setExtensionThemes(themes.map((th) => th.id));
  await loadSnippets(enabled);
  await loadLanguages(enabled, everywhere);
  if (my !== loadSeq) return;
  set({ loaded: true, list, themes });
  applyKeymapSetting();
  applyEditorTheme();
  relabelOpenModels();
}

// ---- theme picker --------------------------------------------------------------------------

/** Set the editor's Monaco theme from settings (extension theme if available, else Puirkle's). */
export function applyEditorTheme() {
  const s = getState().settings;
  const th = state.themes.find((x) => x.id === s.editorTheme);
  monaco.editor.setTheme(th ? th.id : s.theme === "dark" ? "puirkle-dark" : "puirkle-light");
}

/** Use an editor theme; the app's light/dark look follows the theme's own type. */
export function chooseEditorTheme(id: string) {
  const th = state.themes.find((x) => x.id === id);
  updateSettings(th ? { editorTheme: id, theme: th.type === "light" ? "light" : "dark" } : { editorTheme: "" });
  applyEditorTheme();
}

export function themeKindLabel(type: VsTheme["type"]): string {
  return type === "light" ? t("ext.theme.kind.light") : type === "hc" ? t("ext.theme.kind.hc") : t("ext.theme.kind.dark");
}

export async function pickColorTheme() {
  if (!state.loaded) await loadExtensions();
  const current = getState().settings.editorTheme;
  const items = [
    { label: t("ext.theme.default"), description: current ? "" : "✓", icon: "color-mode", value: "" },
    ...state.themes.map((th) => ({ label: th.label, description: `${themeKindLabel(th.type)} · ${th.extName}${th.id === current ? " ✓" : ""}`, icon: "symbol-color", value: th.id })),
  ];
  const before = current;
  const pick = await quickPick(t("ext.theme.pick"), items);
  if (pick) chooseEditorTheme(pick.value as string);
  else if (before !== getState().settings.editorTheme) chooseEditorTheme(before);
}

// ---- enable / disable / uninstall ----------------------------------------------------------

export async function setEnabled(ext: ExtInfo, enabled: boolean) {
  const meta = { ...ext.meta, enabled };
  await api.extWriteFile(ext.id, ".puirkle-meta.json", JSON.stringify(meta, null, 2));
  await loadExtensions();
}

export async function uninstall(ext: ExtInfo) {
  setBusy(ext.key ?? ext.id, "uninstall");
  try {
    await api.extUninstall(ext.id);
    const s = getState().settings;
    if (s.importedKeymap === ext.id) updateSettings({ importedKeymap: "", ...(s.keymap === "imported" ? { keymap: "vscode" as const } : {}) });
    if (state.themes.some((th) => th.extId === ext.id && th.id === s.editorTheme)) updateSettings({ editorTheme: "" });
    toast("info", t("ext.uninstall.done", { name: ext.displayName }));
  } catch (e) {
    toast("error", String(e));
  } finally {
    setBusy(ext.key ?? ext.id, null);
    await loadExtensions();
  }
}

// Keep the keymap in step with the settings (status bar toggle, settings page).
let lastKeymap = "";
subscribe(() => {
  const s = getState().settings;
  const k = `${s.keymap}|${s.importedKeymap}`;
  if (k !== lastKeymap && state.loaded) {
    lastKeymap = k;
    applyKeymapSetting();
  }
});
