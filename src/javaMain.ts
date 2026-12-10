// Which class a Java file runs as, read from its text. No IDE imports, so it can be tested on its own.
import type { MainClass } from "./ipc";

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/** Blank out comments, strings and char literals (keeping line breaks and offsets) so regexes see only code. */
export function javaCodeOnly(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"""[\s\S]*?"""|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'/g, (m) => m.replace(/[^\n]/g, " "));
}

/**
 * The class a Java file runs as, read from the file's own text: `package` + the class that declares
 * `main` (the file name for Java 25 compact files, or when main sits in the public class).
 * Works for any .java file, also ones outside the project's source folders.
 */
export function javaMainInText(text: string, path: string): MainClass | null {
  const code = javaCodeOnly(text);
  const main = /^[ \t]*(?:(?:public|protected|static|final|synchronized|strictfp)\s+)*void\s+main\s*\(\s*(?:(?:final\s+)?String\s*(?:\[\]|\.\.\.)?\s*\w+\s*(?:\[\])?)?\s*\)/m.exec(code);
  if (!main) return null;
  const stem = baseName(path).replace(/\.java$/i, "");
  let cls = stem;
  // The innermost-open top-level type before main: a non-public `class Other` in this file runs as Other.
  let last: { name: string; at: number } | null = null;
  for (const m of code.slice(0, main.index).matchAll(/\b(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)/g)) last = { name: m[1], at: m.index! };
  if (last && last.name !== stem) {
    const before = code.slice(0, last.at);
    const depth = (before.match(/\{/g)?.length ?? 0) - (before.match(/\}/g)?.length ?? 0);
    if (depth === 0) cls = last.name;
  }
  const pkg = /^\s*package\s+([\w.]+)\s*;/m.exec(code)?.[1];
  const line = code.slice(0, main.index + (main[0].match(/^\s*/)?.[0].length ?? 0)).split("\n").length;
  return { class_name: pkg ? `${pkg}.${cls}` : cls, path, line };
}

