// Dev-only: lets the UI run in a plain browser (no Tauri) with a fake sample project,
// so the interface can be previewed and tested. Never active inside the desktop app.
const ROOT = "C:\\Demo\\HelloJava";
const mockJdks: { home: string; version: string; major: number; vendor: string }[] = [{ home: "C:\\Program Files\\Eclipse Adoptium\\jdk-25", version: "25.0.4", major: 25, vendor: "Eclipse Adoptium" }];
const files: Record<string, string> = {
  [`${ROOT}\\src\\com\\example\\Main.java`]: `package com.example;

import java.util.ArrayList;
import java.util.List;

/**
 * Entry point. This coment has a speling mistake on purpose.
 */
public class Main {
    private final List<String> names = new ArrayList<>();

    public static void main(String[] args) {
        System.out.println("Hello from HelloJava!");
        int total = 0;
        for (int i = 0; i < 10; i++) {
            total += i;
        }
        System.out.println("Total: " + total);
    }
}
`,
  [`${ROOT}\\src\\com\\example\\Customer.java`]: "package com.example;\n\npublic record Customer(String name, int age) {\n}\n",
  [`${ROOT}\\README.md`]: "# HelloJava\n\nA sample project.\n",
  [`${ROOT}\\.gitignore`]: "out/\n",
};
// A second folder, so a multi-root workspace can be previewed with ?folders=2.
const ROOT2 = "C:\\Demo\\WebShop";
files[`${ROOT2}\\index.html`] = '<!doctype html>\n<title>WebShop</title>\n<script src="app.js"></script>\n';
files[`${ROOT2}\\app.js`] = "const cart = [];\nexport function add(item) {\n  cart.push(item);\n}\n";
files[`${ROOT2}\\package.json`] = '{ "name": "webshop", "scripts": { "start": "vite" } }\n';
const dirs = new Set([ROOT, `${ROOT}\\src`, `${ROOT}\\src\\com`, `${ROOT}\\src\\com\\example`, ROOT2]);

function listDir(path: string) {
  if (path in files) throw new Error(`${path} is not a directory`);
  const out: { name: string; path: string; is_dir: boolean }[] = [];
  const seen = new Set<string>();
  for (const p of [...dirs, ...Object.keys(files)]) {
    if (p === path || !p.startsWith(path + "\\")) continue;
    const rest = p.slice(path.length + 1);
    const name = rest.split("\\")[0];
    if (seen.has(name)) continue;
    seen.add(name);
    const full = `${path}\\${name}`;
    out.push({ name, path: full, is_dir: dirs.has(full) });
  }
  return out.sort((a, b) => Number(b.is_dir) - Number(a.is_dir) || a.name.localeCompare(b.name));
}

const servers = [
  ["jdtls", "Eclipse JDT (Java)", ["java"], false],
  ["rust-analyzer", "rust-analyzer (Rust)", ["rust"], true],
  ["pyright", "Pyright (Python)", ["python"], false],
  ["typescript", "TypeScript / JavaScript", ["typescript", "javascript"], false],
  ["clangd", "clangd (C / C++)", ["c", "cpp"], false],
].map(([id, name, languages, installed]) => ({ id, name, languages, installed, path: null, auto_install: true, install_hint: "", needs: "Node.js" }));

const mockExts: Record<string, { files: Record<string, string> }> = {};
const MOCK_THEME = JSON.stringify({
  type: "dark",
  colors: { "editor.background": "#282828", "editor.foreground": "#ebdbb2" },
  tokenColors: [
    { scope: "comment", settings: { foreground: "#928374", fontStyle: "italic" } },
    { scope: ["keyword", "storage"], settings: { foreground: "#fb4934" } },
    { scope: "string", settings: { foreground: "#b8bb26" } },
    { scope: "constant.numeric", settings: { foreground: "#d3869b" } },
    { scope: ["entity.name.type", "support.class"], settings: { foreground: "#fabd2f" } },
    { scope: "entity.name.function", settings: { foreground: "#8ec07c" } },
  ],
});

const handlers: Record<string, (a: any) => unknown> = {
  startup_path: () => ROOT,
  // ?restore starts with no command-line folders, so the saved workspace is reopened.
  startup_paths: () => {
    const q = new URLSearchParams(location.search);
    // ?open=README.md,.gitignore also passes those files, like `puirkle <folder> <file> <file>`.
    const open = (q.get("open") ?? "").split(",").filter(Boolean).map((f) => `${ROOT}\\${f.replace(/\//g, "\\")}`);
    return q.has("restore") ? [] : [...(q.get("folders") === "2" ? [ROOT, ROOT2] : [ROOT]), ...open];
  },
  watch_folders: () => null,
  list_dir: (a) => listDir(a.path),
  read_file: (a) => files[a.path] ?? "",
  write_file: (a) => { files[a.path] = a.content; },
  create_file: (a) => { files[a.path] = a.content ?? ""; },
  path_exists: (a) => a.path in files || dirs.has(a.path),
  list_files: (a) => Object.keys(files).filter((f) => !a?.root || f.startsWith(a.root + "\\")),
  detect_jdks: () => mockJdks,
  java_versions: () => ({ available: [26, 25, 21, 17, 11, 8], lts: [25, 21, 17, 11, 8], newest_lts: 25 }),
  java_install: (a) => {
    const home = `C:\\Users\\demo\\AppData\\Local\\PuirkleIDE\\runtimes\\jdk-${a.major}`;
    if (!mockJdks.some((j) => j.major === a.major)) mockJdks.push({ home, version: `${a.major}.0.1`, major: a.major, vendor: "Eclipse Adoptium" });
    return home;
  },
  detect_project: (a) => (a?.root === ROOT2 ? { kinds: ["npm"], java_src_dirs: [], maven: null, gradle: null } : { kinds: [], java_src_dirs: ["src"], maven: null, gradle: null }),
  find_java_mains: () => [{ class_name: "com.example.Main", path: `${ROOT}\\src\\com\\example\\Main.java`, line: 12 }],
  lsp_servers: () => servers,
  detect_tools: () => ["java", "javac", "node", "npm", "cargo", "git"].map((name) => ({ name, path: "C:\\bin\\" + name })),
  search_in_files: () => [],
  // Extensions: Open VSX search is real (it allows browser requests); installs are kept in memory
  // with the real package.json and a stand-in theme file (single files can't be fetched from Open VSX).
  ext_root: () => "C:\\Users\\Demo\\AppData\\Local\\PuirkleIDE\\extensions",
  ext_list: () => Object.entries(mockExts).map(([id, e]) => ({ id, path: `C:\\ext\\${id}`, manifest: e.files["package.json"] ?? null, meta: e.files[".puirkle-meta.json"] ?? null })),
  ext_api_get: async (a) => {
    const r = await fetch(a.url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return r.text();
  },
  ext_install: async (a) => {
    const manifest = await fetch(String(a.url).replace(/\/file\/[^/]+\.vsix$/i, "/file/package.json")).then((r) => r.text());
    for (const old of a.replaces ?? []) delete mockExts[old];
    mockExts[a.id] = { files: { "package.json": manifest, ".puirkle-meta.json": a.meta } };
    return a.id;
  },
  ext_uninstall: (a) => { delete mockExts[a.id]; },
  ext_read_file: (a) => {
    const f = mockExts[a.id]?.files[a.rel];
    if (f !== undefined) return f;
    if (/\.json$/i.test(a.rel) && /theme/i.test(a.rel)) return MOCK_THEME;
    throw new Error(`${a.rel}: not available in browser preview`);
  },
  ext_write_file: (a) => { (mockExts[a.id] ??= { files: {} }).files[a.rel] = a.content; },
  ext_read_archive: () => [],
};

export function installDevMock() {
  // Never in the real app: Tauri's WebView2 always exposes chrome.webview, even on a dev reload
  // before __TAURI_INTERNALS__ is visible.
  if ((window as any).__TAURI_INTERNALS__ || (window as any).chrome?.webview) return;
  let cb = 1;
  const callbacks = new Map<number, Function>();
  (window as any).__TAURI_EVENT_PLUGIN_INTERNALS__ = { unregisterListener: () => {} };
  (window as any).__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
    transformCallback: (f: Function) => { const id = cb++; callbacks.set(id, f); return id; },
    unregisterCallback: (id: number) => callbacks.delete(id),
    convertFileSrc: (p: string) => p,
    invoke: async (cmd: string, args: any) => {
      if (cmd.startsWith("plugin:")) return cmd.endsWith("is_maximized") ? false : null;
      const h = handlers[cmd];
      if (h) return h(args ?? {});
      if (cmd.startsWith("lsp_start")) throw new Error("Language servers are not available in browser preview");
      return null;
    },
  };
  console.info("[puirkle] browser preview mode with a sample project");
}
