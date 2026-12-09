// "Import from another IDE": colour themes, keymaps and snippets from JetBrains IDEs,
// Sublime Text, TextMate and VS Code. Imported items are saved in the extensions folder.
import { open } from "@tauri-apps/plugin-dialog";
import { api, basename, extname } from "../ipc";
import { toast, updateSettings } from "../store";
import { quickPick } from "../dialogs";
import { t } from "../i18n";
import { monaco } from "../monacoSetup";
import { convertThemeFile, detectThemeFormat, vsThemeToJson, type ThemeFormat } from "./themes";
import { isJetBrainsKeymap, parseKeymapFile } from "./keymaps";
import { parseSublimeSnippet, parseVsSnippets, snippetsToVsJson, type Snippet } from "./snippetFiles";
import { getExtState, loadExtensions } from "./manager";
import { keymapReport } from "./ExtDialogs";
import { offerThemes, saveImported } from "./install";

const FORMAT_SOURCE: Record<ThemeFormat, string> = { jetbrains: "JetBrains", sublime: "Sublime Text", tmTheme: "TextMate", vscode: "VS Code" };

export async function importFromIde() {
  const pick = await quickPick(t("ext.import.pick"), [
    { label: t("ext.import.theme"), description: t("ext.import.theme.desc"), icon: "symbol-color", value: "theme" },
    { label: t("ext.import.keymap"), description: t("ext.import.keymap.desc"), icon: "keyboard", value: "keymap" },
    { label: t("ext.import.snippets"), description: t("ext.import.snippets.desc"), icon: "symbol-snippet", value: "snippets" },
  ]);
  if (!pick) return;
  if (pick.value === "theme") await importTheme();
  else if (pick.value === "keymap") await importKeymap();
  else await importSnippets();
}

async function pickFile(title: string, extensions: string[]): Promise<string | null> {
  const r = await open({ multiple: false, directory: false, title, filters: [{ name: title, extensions }, { name: "*", extensions: ["*"] }] });
  return typeof r === "string" ? r : null;
}

const isArchive = (p: string) => ["zip", "jar"].includes(extname(p));

/** Files inside an exported settings archive that pass `want`; asks which one if there are several. */
async function pickFromArchive(path: string, want: (name: string, text: string) => boolean, label: (name: string, text: string) => string): Promise<{ name: string; text: string } | null> {
  const entries = (await api.extReadArchive(path)).filter((e) => want(e.name, e.text));
  if (!entries.length) {
    toast("warning", t("ext.import.noneInArchive"));
    return null;
  }
  if (entries.length === 1) return entries[0];
  const pick = await quickPick(t("ext.import.pickScheme"), entries.map((e) => ({ label: label(e.name, e.text), description: e.name, icon: "file", value: e })));
  return (pick?.value as { name: string; text: string }) ?? null;
}

const schemeName = (name: string, text: string) => /<scheme[^>]*\bname="([^"]+)"/.exec(text)?.[1] ?? basename(name);
const keymapName = (name: string, text: string) => /<keymap[^>]*\bname="([^"]+)"/.exec(text)?.[1] ?? basename(name);

export async function importTheme() {
  const path = await pickFile(t("ext.import.dialogTheme"), ["icls", "xml", "zip", "jar", "sublime-color-scheme", "tmTheme", "json", "jsonc"]);
  if (!path) return;
  try {
    let file: { name: string; text: string } | null;
    if (isArchive(path)) file = await pickFromArchive(path, (n, text) => detectThemeFormat(n, text) === "jetbrains", schemeName);
    else file = { name: basename(path), text: await api.readFile(path) };
    if (!file) return;
    const format = detectThemeFormat(file.name, file.text);
    const theme = convertThemeFile(file.name, file.text);
    const source = format ? FORMAT_SOURCE[format] : "";
    const id = await saveImported("theme", theme.name, source, { "theme.json": vsThemeToJson(theme) }, {
      themes: [{ label: theme.name, uiTheme: theme.type === "light" ? "vs" : theme.type === "hc" ? "hc-black" : "vs-dark", path: "./theme.json" }],
    });
    await loadExtensions();
    toast("info", t("ext.import.themeDone", { name: theme.name }));
    await offerThemes(getExtState().themes.filter((th) => th.extId === id));
  } catch (e) {
    toast("error", t("ext.import.failed", { file: basename(path), error: e instanceof Error ? e.message : String(e) }));
  }
}

export async function importKeymap() {
  const path = await pickFile(t("ext.import.dialogKeymap"), ["xml", "sublime-keymap", "json", "jsonc", "zip", "jar"]);
  if (!path) return;
  try {
    let file: { name: string; text: string } | null;
    if (isArchive(path)) file = await pickFromArchive(path, (_n, text) => isJetBrainsKeymap(text), keymapName);
    else file = { name: basename(path), text: await api.readFile(path) };
    if (!file) return;
    const km = parseKeymapFile(file.name, file.text);
    if (!km.imported.length) {
      toast("warning", t("ext.import.noKeys"));
      return;
    }
    const name = km.name && km.name !== "keybindings" ? km.name : `${km.source}`;
    km.name = name;
    const id = await saveImported("keymap", name, km.source, { "keymap.json": JSON.stringify(km, null, 2) }, { puirkleKeymap: "./keymap.json" });
    await loadExtensions();
    if (await keymapReport(km)) {
      updateSettings({ keymap: "imported", importedKeymap: id });
      toast("info", t("ext.keymap.on", { name }));
    }
  } catch (e) {
    toast("error", t("ext.import.failed", { file: basename(path), error: e instanceof Error ? e.message : String(e) }));
  }
}

const KNOWN_LANGS = () => new Set(monaco.languages.getLanguages().map((l) => l.id));

export async function importSnippets() {
  const r = await open({ multiple: true, directory: false, title: t("ext.import.dialogSnippets"), filters: [{ name: t("ext.import.snippets"), extensions: ["json", "code-snippets", "sublime-snippet"] }] });
  const paths = Array.isArray(r) ? r : typeof r === "string" ? [r] : [];
  if (!paths.length) return;
  const all: Snippet[] = [];
  const sources = new Set<string>();
  for (const p of paths) {
    try {
      const text = await api.readFile(p);
      if (extname(p) === "sublime-snippet") {
        all.push(parseSublimeSnippet(text, p));
        sources.add("Sublime Text");
      } else {
        // VS Code language snippet files are named after the language ("python.json").
        const base = basename(p).replace(/\.[^.]+$/, "").toLowerCase();
        const langs = extname(p) === "json" && KNOWN_LANGS().has(base) ? [base] : [];
        all.push(...parseVsSnippets(text, langs));
        sources.add("VS Code");
      }
    } catch (e) {
      toast("error", t("ext.import.failed", { file: basename(p), error: e instanceof Error ? e.message : String(e) }));
    }
  }
  if (!all.length) {
    toast("warning", t("ext.import.noSnippets"));
    return;
  }
  const name = paths.length === 1 ? basename(paths[0]).replace(/\.[^.]+$/, "") : `${[...sources].join(" + ")} snippets`;
  await saveImported("snippets", name, [...sources].join(", "), { "snippets.code-snippets": snippetsToVsJson(all) }, { snippets: [{ path: "./snippets.code-snippets" }] });
  await loadExtensions();
  toast("info", t("ext.import.snippetsDone", { count: all.length }));
}
