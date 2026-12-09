// Snippet converters: VS Code snippet JSON (.json / .code-snippets) and Sublime .sublime-snippet.
// Both use TextMate snippet syntax ($1, ${1:name}, $0), which Monaco understands as-is.
import { findFirst, parseJsonc, parseXml } from "./xml";

export interface Snippet {
  name: string;
  prefix: string[];
  body: string;
  description?: string;
  /** Language ids the snippet is for; empty = the file's language (or all languages). */
  languages: string[];
}

/** Sublime/TextMate scope -> Monaco language id. */
const SCOPE_LANG: Record<string, string> = {
  "source.python": "python", "source.js": "javascript", "source.jsx": "javascript", "source.ts": "typescript", "source.tsx": "typescript",
  "source.java": "java", "source.c": "c", "source.c++": "cpp", "source.cpp": "cpp", "source.cs": "csharp", "source.rust": "rust",
  "source.go": "go", "source.css": "css", "source.scss": "scss", "source.less": "less", "source.json": "json", "source.shell": "shell",
  "source.shell.bash": "shell", "source.php": "php", "embedding.php": "php", "source.ruby": "ruby", "source.lua": "lua",
  "source.kotlin": "kotlin", "source.swift": "swift", "source.sql": "sql", "source.yaml": "yaml", "source.dart": "dart",
  "text.html": "html", "text.html.basic": "html", "text.html.markdown": "markdown", "text.xml": "xml", "source.r": "r",
  "source.scala": "scala", "source.perl": "perl", "source.powershell": "powershell", "source.dockerfile": "dockerfile",
};

export function scopeToLanguages(scope: string | undefined): string[] {
  if (!scope) return [];
  const out = new Set<string>();
  for (const part of scope.split(/[,|]/)) {
    // "source.python - comment" -> "source.python"; "text.html source.js" -> "source.js"
    const sel = part.split(/\s+-\s+/)[0].trim().split(/\s+/).pop() ?? "";
    let s = sel;
    while (s) {
      if (SCOPE_LANG[s]) {
        out.add(SCOPE_LANG[s]);
        break;
      }
      const i = s.lastIndexOf(".");
      if (i < 0) break;
      s = s.slice(0, i);
    }
  }
  return [...out];
}

/** VS Code snippet file. `languages` is the language the file is for (package.json or the file name). */
export function parseVsSnippets(text: string, languages: string[] = []): Snippet[] {
  const j = parseJsonc(text);
  const out: Snippet[] = [];
  if (!j || typeof j !== "object") return out;
  for (const [name, v] of Object.entries<any>(j)) {
    if (!v || typeof v !== "object" || v.body === undefined) continue;
    const prefix = (Array.isArray(v.prefix) ? v.prefix : [v.prefix ?? name]).filter((p: unknown) => typeof p === "string" && p);
    if (!prefix.length) continue;
    const body = Array.isArray(v.body) ? v.body.join("\n") : String(v.body);
    const scoped = typeof v.scope === "string" && v.scope.trim() ? v.scope.split(",").map((s: string) => s.trim()).filter(Boolean) : languages;
    out.push({ name, prefix, body, description: typeof v.description === "string" ? v.description : Array.isArray(v.description) ? v.description.join("\n") : undefined, languages: scoped });
  }
  return out;
}

/** Sublime Text .sublime-snippet (XML). */
export function parseSublimeSnippet(text: string, fileName = "snippet"): Snippet {
  const doc = parseXml(text);
  const snip = findFirst(doc, "snippet");
  if (!snip) throw new Error("No <snippet> element: this is not a Sublime snippet.");
  const get = (n: string) => snip.children.find((c) => c.name === n)?.text ?? "";
  const body = get("content").replace(/^\r?\n/, "").replace(/\r?\n\s*$/, "");
  const trigger = get("tabTrigger").trim();
  const name = fileName.replace(/^.*[\\/]/, "").replace(/\.sublime-snippet$/i, "");
  return {
    name,
    prefix: [trigger || name],
    body,
    description: get("description").trim() || undefined,
    languages: scopeToLanguages(get("scope")),
  };
}

/** Back to VS Code snippet JSON (how imported snippets are saved). */
export function snippetsToVsJson(snippets: Snippet[]): string {
  const o: Record<string, unknown> = {};
  for (const s of snippets) {
    let key = s.name;
    for (let n = 2; key in o; n++) key = `${s.name} (${n})`;
    o[key] = { prefix: s.prefix, body: s.body.split("\n"), ...(s.description ? { description: s.description } : {}), ...(s.languages.length ? { scope: s.languages.join(",") } : {}) };
  }
  return JSON.stringify(o, null, 2);
}
