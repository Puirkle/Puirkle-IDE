// Check real, unpacked Open VSX extensions against the converters and the TextMate tokenizer.
// Unpack some .vsix files first (cargo test -- --ignored real_vsix), then:
//   npm run test:ext-real -- <folder with unpacked extensions>
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { createRequire } from "node:module";
import { INITIAL, Registry, parseRawGrammar } from "vscode-textmate";
import { createOnigScanner, createOnigString, loadWASM } from "vscode-oniguruma";
import { finishVsTheme, mergeThemes, tmThemeToVs, vsToMonaco } from "../src/extensions/themes";
import { parseVsSnippets } from "../src/extensions/snippetFiles";
import { parseJsonc } from "../src/extensions/xml";
import { pickScope } from "../src/extensions/scopes";

const root = process.argv[2];
if (!root || !existsSync(root)) {
  console.error("Usage: ext-real-test <folder with unpacked extensions>");
  process.exit(2);
}
const require = createRequire(import.meta.url);
let failures = 0;
const fail = (msg: string) => {
  failures++;
  console.error("  FAIL " + msg);
};

function readTheme(dir: string, rel: string, depth = 0): any {
  const text = readFileSync(join(dir, rel), "utf8");
  if (/\.tmtheme$/i.test(rel)) return tmThemeToVs(text, rel);
  const raw = parseJsonc(text);
  let parent = {};
  if (typeof raw.include === "string" && depth < 5) parent = readTheme(dir, join(dirname(rel), raw.include), depth + 1);
  return mergeThemes(parent, { ...raw, colors: raw.colors ?? {}, tokenColors: Array.isArray(raw.tokenColors) ? raw.tokenColors : [] });
}

async function main() {
  await loadWASM(readFileSync(require.resolve("vscode-oniguruma/release/onig.wasm")).buffer);
  const onigLib = Promise.resolve({ createOnigScanner: (p: string[]) => createOnigScanner(p), createOnigString: (s: string) => createOnigString(s) });
  for (const name of readdirSync(root)) {
    const dir = join(root, name);
    if (!existsSync(join(dir, "package.json"))) continue;
    const pkg = parseJsonc(readFileSync(join(dir, "package.json"), "utf8"));
    const c = pkg.contributes ?? {};
    console.log(`${name}: themes=${c.themes?.length ?? 0} snippets=${c.snippets?.length ?? 0} languages=${c.languages?.length ?? 0} grammars=${c.grammars?.length ?? 0} code=${!!(pkg.main || pkg.browser)}`);
    for (const th of c.themes ?? []) {
      try {
        const vs = finishVsTheme(readTheme(dir, th.path), th.label, th.uiTheme);
        const m = vsToMonaco(vs);
        const kw = m.rules.find((r) => r.token === "keyword");
        if (!m.colors["editor.background"]) fail(`${th.label}: no background`);
        if (!kw?.foreground) fail(`${th.label}: no keyword colour`);
        console.log(`  theme "${th.label}" ${vs.type} bg=${m.colors["editor.background"]} rules=${m.rules.length} keyword=${kw?.foreground}`);
      } catch (e) {
        fail(`theme ${th.path}: ${e}`);
      }
    }
    for (const sn of c.snippets ?? []) {
      try {
        const list = parseVsSnippets(readFileSync(join(dir, sn.path), "utf8"), sn.language ? [sn.language] : []);
        if (!list.length) fail(`snippets ${sn.path}: none parsed`);
        console.log(`  snippets ${sn.language}: ${list.length} (e.g. ${list[0]?.prefix[0]} -> ${JSON.stringify(list[0]?.body.slice(0, 40))})`);
      } catch (e) {
        fail(`snippets ${sn.path}: ${e}`);
      }
    }
    for (const lang of c.languages ?? []) {
      if (!lang.configuration) continue;
      try {
        const conf = parseJsonc(readFileSync(join(dir, lang.configuration), "utf8"));
        console.log(`  language ${lang.id} ${JSON.stringify(lang.extensions ?? [])} comments=${JSON.stringify(conf.comments)}`);
      } catch (e) {
        fail(`language configuration ${lang.configuration}: ${e}`);
      }
    }
    const grammars = new Map<string, string>((c.grammars ?? []).map((g: any) => [g.scopeName, g.path]));
    const registry = new Registry({
      onigLib,
      loadGrammar: async (scope) => {
        const p = grammars.get(scope);
        return p ? parseRawGrammar(readFileSync(join(dir, p), "utf8"), p) : null;
      },
    });
    const samples: Record<string, string> = {
      "source.haskell": 'main :: IO ()\nmain = putStrLn "hello" -- greet\nx = 42',
      "source.zig": 'const std = @import("std");\npub fn main() void { // hi\n    const x: u32 = 42;\n}',
    };
    for (const g of c.grammars ?? []) {
      const sample = samples[g.scopeName];
      if (!sample) continue;
      try {
        const grammar = await registry.loadGrammar(g.scopeName);
        if (!grammar) {
          fail(`grammar ${g.scopeName}: did not load`);
          continue;
        }
        let state = INITIAL;
        const seen = new Set<string>();
        for (const line of sample.split("\n")) {
          const r = grammar.tokenizeLine(line, state);
          state = r.ruleStack;
          for (const t of r.tokens) seen.add(`${line.slice(t.startIndex, t.endIndex).trim()}=${pickScope(t.scopes)}`);
        }
        const all = [...seen].filter((s) => !s.startsWith("="));
        const want = ["string", "comment", "constant.numeric", "keyword"];
        for (const w of want) if (!all.some((s) => s.split("=")[1].startsWith(w))) fail(`${g.scopeName}: no ${w} token in ${JSON.stringify(all)}`);
        console.log(`  grammar ${g.scopeName}: ${all.slice(0, 10).join("  ")}`);
      } catch (e) {
        fail(`grammar ${g.scopeName}: ${e}`);
      }
    }
  }
  if (failures) {
    console.error(`${failures} problem(s).`);
    process.exit(1);
  }
  console.log("Real extensions OK.");
}

void main();
