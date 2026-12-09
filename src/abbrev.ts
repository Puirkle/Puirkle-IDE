// Shorthand expansion: type an abbreviation in any style and get the full code.
//   sysoutpl  /  sys.out.pl  /  sys>out>pl  /  s.o.pl   →  System.out.println();
// Each typed chunk must match the start of the next word of the target (the rest of the
// chunk may skip letters, e.g. "pl" → "PrintLn"). Works in every language, with or without
// a language server running.
import { monaco } from "./monacoSetup";

interface Target {
  /** dotted/segmented name used for matching, e.g. "System.out.println" */
  name: string;
  /** snippet inserted */
  body: string;
  detail?: string;
  /** extra words that count as segments for matching only, e.g. Integer.parseInt → int */
  alias?: string[];
}

const J = (name: string, args = "$1", end = ";"): Target => ({ name, body: `${name}(${args})${end}$0` });

const TARGETS: Record<string, Target[]> = {
  java: [
    J("System.out.println"), J("System.out.print"), J("System.out.printf", '"${1:%s}%n", $2'),
    J("System.err.println"), J("System.err.print"), J("System.exit", "${1:0}"),
    J("System.currentTimeMillis", "", ""), J("System.nanoTime", "", ""), J("System.lineSeparator", "", ""),
    J("String.format", '"${1:%s}", $2', ""), J("String.valueOf", "$1", ""), J("String.join", '"${1:, }", $2', ""),
    J("Integer.parseInt", "$1", ""), J("Integer.valueOf", "$1", ""), J("Integer.toString", "$1", ""),
    J("Double.parseDouble", "$1", ""), J("Long.parseLong", "$1", ""), J("Boolean.parseBoolean", "$1", ""),
    J("Math.max", "$1, $2", ""), J("Math.min", "$1, $2", ""), J("Math.abs", "$1", ""), J("Math.pow", "$1, $2", ""),
    J("Math.sqrt", "$1", ""), J("Math.random", "", ""), J("Math.round", "$1", ""), J("Math.floor", "$1", ""), J("Math.ceil", "$1", ""),
    J("Arrays.toString", "$1", ""), J("Arrays.sort", "$1"), J("Arrays.asList", "$1", ""), J("Arrays.fill", "$1, $2"), J("Arrays.stream", "$1", ""),
    J("Collections.sort", "$1"), J("Collections.reverse", "$1"), J("Collections.max", "$1", ""), J("Collections.min", "$1", ""),
    J("List.of", "$1", ""), J("Map.of", "$1", ""), J("Set.of", "$1", ""), J("Objects.equals", "$1, $2", ""),
    J("Objects.requireNonNull", "$1", ""), J("Thread.sleep", "${1:1000}"), J("Optional.ofNullable", "$1", ""),
    J("Collectors.toList", "", ""), J("Collectors.joining", '"${1:, }"', ""), J("Collectors.groupingBy", "$1", ""),
    { name: "Scanner.nextLine", body: "new Scanner(System.in).nextLine()$0", detail: "read a line from the keyboard" },
    { name: "new.Scanner", body: "Scanner ${1:sc} = new Scanner(System.in);$0", detail: "keyboard input" },
    { name: "new.ArrayList", body: "List<${1:String}> ${2:list} = new ArrayList<>();$0" },
    { name: "new.HashMap", body: "Map<${1:String}, ${2:Integer}> ${3:map} = new HashMap<>();$0" },
    { name: "public.static.void.main", body: "public static void main(String[] args) {\n\t$0\n}", detail: "main method" },
    { name: "private.static.final", body: "private static final ${1:int} ${2:NAME} = $3;$0" },
    { name: "for.int.i", body: "for (int ${1:i} = 0; $1 < ${2:n}; $1++) {\n\t$0\n}" },
  ],
  kotlin: [J("println", "$1", ""), J("print", "$1", ""), J("readLine", "", "")],
  python: [
    J("print", "$1", ""), J("input", '"${1}"', ""), J("len", "$1", ""), J("range", "$1", ""),
    J("os.path.join", "$1", ""), J("os.path.exists", "$1", ""), J("os.listdir", "$1", ""), J("os.getcwd", "", ""),
    J("sys.exit", "${1:0}", ""), J("json.dumps", "$1", ""), J("json.loads", "$1", ""), J("time.sleep", "${1:1}", ""),
    J("random.randint", "${1:1}, ${2:10}", ""), J("random.choice", "$1", ""), J("math.sqrt", "$1", ""),
    J("datetime.datetime.now", "", ""), J("re.findall", 'r"$1", $2', ""), J("re.sub", 'r"$1", "$2", $3', ""),
    { name: "if.name.main", body: 'if __name__ == "__main__":\n\t${1:main()}$0', detail: "entry point" },
    { name: "with.open", body: 'with open(${1:"file.txt"}, "${2:r}", encoding="utf-8") as ${3:f}:\n\t$0' },
  ],
  javascript: [
    J("console.log"), J("console.error"), J("console.warn"), J("console.table"),
    J("JSON.stringify", "$1", ""), J("JSON.parse", "$1", ""), J("Object.keys", "$1", ""), J("Object.entries", "$1", ""),
    J("Object.assign", "$1", ""), J("Array.from", "$1", ""), J("Array.isArray", "$1", ""), J("Math.floor", "$1", ""),
    J("Math.random", "", ""), J("Math.max", "$1", ""), J("Math.min", "$1", ""), J("Number.parseInt", "$1", ""),
    J("Promise.all", "[$1]", ""), J("setTimeout", "() => {\n\t$1\n}, ${2:1000}"), J("setInterval", "() => {\n\t$1\n}, ${2:1000}"),
    J("document.querySelector", '"$1"', ""), J("document.getElementById", '"$1"', ""), J("document.createElement", '"${1:div}"', ""),
    J("addEventListener", '"${1:click}", (${2:e}) => {\n\t$3\n}'), J("localStorage.getItem", '"$1"', ""), J("localStorage.setItem", '"$1", $2'),
    J("fetch", '"$1"', ""), J("process.exit", "${1:0}"),
  ],
  csharp: [
    J("Console.WriteLine"), J("Console.Write"), J("Console.ReadLine", "", ""), J("Console.ReadKey", "", ""),
    J("int.Parse", "$1", ""), J("string.Format", '"$1", $2', ""), J("string.Join", '", ", $1', ""), J("Math.Max", "$1, $2", ""),
    J("Math.Min", "$1, $2", ""), J("Thread.Sleep", "${1:1000}"), J("Task.Delay", "${1:1000}", ""), J("File.ReadAllText", "$1", ""),
    J("File.WriteAllText", "$1, $2"), J("Debug.WriteLine"),
  ],
  go: [
    J("fmt.Println", "$1", ""), J("fmt.Printf", '"$1\\n", $2', ""), J("fmt.Sprintf", '"$1", $2', ""), J("fmt.Errorf", '"$1", $2', ""),
    J("strings.Split", "$1, $2", ""), J("strings.Join", "$1, $2", ""), J("strings.Contains", "$1, $2", ""), J("strconv.Itoa", "$1", ""),
    J("strconv.Atoi", "$1", ""), J("os.Exit", "${1:0}", ""), J("time.Sleep", "${1:time.Second}", ""), J("log.Fatal", "$1", ""),
    J("errors.New", '"$1"', ""), J("os.ReadFile", "$1", ""),
  ],
  rust: [
    { name: "println", body: 'println!("${1:{}}", $2);$0', detail: "println!" },
    { name: "print", body: 'print!("${1:{}}", $2);$0', detail: "print!" },
    { name: "eprintln", body: 'eprintln!("${1:{}}", $2);$0', detail: "eprintln!" },
    { name: "format", body: 'format!("${1:{}}", $2)$0', detail: "format!" },
    { name: "vec", body: "vec![$1]$0", detail: "vec!" },
    { name: "String.from", body: 'String::from("$1")$0' }, { name: "Vec.new", body: "Vec::new()$0" },
    { name: "HashMap.new", body: "HashMap::new()$0" }, { name: "std.io.stdin", body: "std::io::stdin().read_line(&mut ${1:input}).unwrap();$0" },
    { name: "Box.new", body: "Box::new($1)$0" }, { name: "Some", body: "Some($1)$0" }, { name: "unwrap.or.default", body: ".unwrap_or_default()$0" },
  ],
  c: [J("printf", '"${1:%d}\\n", $2'), J("scanf", '"${1:%d}", &$2'), J("malloc", "sizeof(${1:int}) * ${2:n}", ""), J("strlen", "$1", ""), J("strcmp", "$1, $2", ""), J("memset", "$1, 0, sizeof($1)")],
  cpp: [
    { name: "std.cout", body: "std::cout << $1 << std::endl;$0", detail: "std::cout << … << std::endl" },
    { name: "std.cin", body: "std::cin >> $1;$0" }, { name: "std.endl", body: "std::endl" },
    { name: "std.vector", body: "std::vector<${1:int}> ${2:v};$0" }, { name: "std.string", body: "std::string ${1:s};$0" },
    { name: "std.sort", body: "std::sort(${1:v}.begin(), $1.end());$0" }, { name: "std.make.unique", body: "std::make_unique<$1>($2)$0" },
    J("printf", '"${1:%d}\\n", $2'),
  ],
  php: [J("echo", "$1"), J("var_dump"), J("print_r"), J("array_push", "$1, $2"), J("count", "$1", ""), J("json_encode", "$1", ""), J("str_replace", "$1, $2, $3", "")],
};
TARGETS.typescript = TARGETS.javascript;

/** Split "System.out.println" / "parseInt" / "make_unique" into lower-case words. */
function words(name: string): string[] {
  return name
    .split(/[.\s_:>-]+/)
    .flatMap((part) => part.split(/(?=[A-Z][a-z])|(?<=[a-z])(?=[A-Z])/))
    .filter(Boolean)
    .map((w) => w.toLowerCase());
}

/** Can `chunk` (non-empty) abbreviate word `w`? First letter must match; the rest is an in-order subsequence. */
function chunkFits(chunk: string, w: string): boolean {
  if (!chunk || chunk[0] !== w[0]) return false;
  let j = 1;
  for (let i = 1; i < chunk.length; i++) {
    while (j < w.length && w[j] !== chunk[i]) j++;
    if (j >= w.length) return false;
    j++;
  }
  return true;
}

/**
 * Score how well the typed abbreviation matches target words. Returns -1 for no match.
 * `parts` come from explicit separators (sys.out.pl); a part may also span several words (sysout).
 */
function matchScore(typed: string, target: string[], order = 0): number {
  const parts = typed.toLowerCase().split(/[.>:,\-\s/\\]+/).filter(Boolean);
  if (!parts.length) return -1;
  // DP over (part index, char offset within part, word index): consume all typed text using
  // consecutive target words, each word taking a non-empty chunk. Words may be skipped only at the end.
  const memo = new Map<string, number>();
  const go = (pi: number, off: number, wi: number): number => {
    if (pi === parts.length) return wi; // number of words used
    if (wi >= target.length) return -1;
    const key = `${pi}|${off}|${wi}`;
    if (memo.has(key)) return memo.get(key)!;
    const part = parts[pi];
    let best = -1;
    for (let end = part.length; end > off; end--) {
      const chunk = part.slice(off, end);
      if (!chunkFits(chunk, target[wi])) continue;
      const r = end === part.length ? go(pi + 1, 0, wi + 1) : go(pi, end, wi + 1);
      if (r > best) best = r;
      if (best === target.length) break;
    }
    memo.set(key, best);
    return best;
  };
  const used = go(0, 0, 0);
  if (used < 0) return -1;
  // Prefer matches that use every word, then fewer leftover words, then shorter targets.
  return 1000 - (target.length - used) * 100 - order * 0.5;
}

/** Text before the cursor that looks like a shorthand: letters plus separators . > : - */
const SHORTHAND = /[A-Za-z_][A-Za-z0-9_]*(?:[.>:\-][A-Za-z_]*)*$/;

export function registerAbbreviations() {
  for (const lang of Object.keys(TARGETS)) {
    const list = TARGETS[lang].map((t, order) => ({ t, order, w: [...words(t.name), ...(t.alias ?? [])] }));
    monaco.languages.registerCompletionItemProvider(lang, {
      triggerCharacters: [".", ">", ":", "-"],
      provideCompletionItems(model, position) {
        const line = model.getLineContent(position.lineNumber);
        const before = line.slice(0, position.column - 1);
        // Don't expand inside strings or comments.
        const trimmed = before.trimStart();
        if (/^(\/\/|#|\*|\/\*)/.test(trimmed) || (before.split('"').length - 1) % 2 === 1) return { suggestions: [] };
        const m = SHORTHAND.exec(before);
        if (!m) return { suggestions: [] };
        const typed = m[0];
        // "obj.method" on a real variable is normal member access — leave it to the language server,
        // unless the first part is itself a shorthand of a known target's first word.
        const hasSep = /[.>:\-]/.test(typed);
        const letters = typed.replace(/[^A-Za-z]/g, "");
        if (letters.length < 3) return { suggestions: [] };
        const scored = list
          .map(({ t, w, order }) => ({ t, s: matchScore(typed, w, order), wordsCount: w.length }))
          .filter((x) => x.s >= 0 && (hasSep || x.wordsCount > 1 || x.t.name.length > typed.length))
          .sort((a, b) => b.s - a.s)
          .slice(0, 8);
        if (!scored.length) return { suggestions: [] };
        // An exact identifier the user is clearly typing (e.g. "print") is handled by normal completion.
        if (!hasSep && scored.every((x) => x.t.name.toLowerCase() === typed.toLowerCase())) return { suggestions: [] };
        const startCol = position.column - typed.length;
        // Don't double the semicolon if the line already ends with one.
        const after = line.slice(position.column - 1);
        const range = new monaco.Range(position.lineNumber, startCol, position.lineNumber, position.column);
        return {
          incomplete: true,
          suggestions: scored.map(({ t }, i) => {
            let body = t.body;
            if (/^\s*;/.test(after)) body = body.replace(/;\$0$/, "$0");
            return {
              label: { label: t.name.replace(/\./g, lang === "rust" || lang === "cpp" ? "::" : "."), description: `shorthand: ${typed}` },
              kind: monaco.languages.CompletionItemKind.Snippet,
              detail: t.detail ?? "expand shorthand",
              documentation: { value: "```" + lang + "\n" + body.replace(/\$\{\d+:([^}]*)\}/g, "$1").replace(/\$\d/g, "") + "\n```" },
              insertText: body,
              insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
              filterText: typed,
              sortText: "!" + String(i).padStart(2, "0"),
              preselect: i === 0,
              range,
            };
          }),
        };
      },
    });
  }
}

// Exposed for tests.
export const __test = { words, matchScore };
