// Instant completion templates + keywords (works before/without a language server).
// Typing "sy" offers sysout → System.out.println(); "im" offers import; classes auto-import.
import { monaco } from "./monacoSetup";
import { lsp } from "./lsp/manager";

interface Tpl {
  label: string;
  body: string;
  detail: string;
  kind?: "snippet" | "keyword" | "class";
  filter?: string;
  import?: string; // fully-qualified class to auto-import (Java)
}

const kw = (words: string[]): Tpl[] => words.map((w) => ({ label: w, body: w, detail: "keyword", kind: "keyword" }));

const JAVA_TEMPLATES: Tpl[] = [
  { label: "sysout", body: "System.out.println(${1});$0", detail: "System.out.println()", filter: "sysout System.out.println" },
  { label: "System.out.println(…)", body: "System.out.println(${1});$0", detail: "print a line to standard out", filter: "System.out.println sysout system" },
  { label: "syserr", body: "System.err.println(${1});$0", detail: "System.err.println()", filter: "syserr System.err.println" },
  { label: "System.err.println(…)", body: "System.err.println(${1});$0", detail: "print a line to standard error", filter: "System.err.println syserr system" },
  { label: "sysoutf", body: "System.out.printf(\"${1:%s}%n\", ${2});$0", detail: "System.out.printf()", filter: "sysoutf printf System.out.printf" },
  { label: "printf", body: "System.out.printf(\"${1:%s}%n\", ${2});$0", detail: "System.out.printf()" },
  { label: "systrace", body: "System.out.println(\"${TM_FILENAME_BASE}.${1:method}()\");$0", detail: "print current method name" },
  { label: "main", body: "public static void main(String[] args) {\n\t$0\n}", detail: "public static void main(String[] args)" },
  { label: "psvm", body: "public static void main(String[] args) {\n\t$0\n}", detail: "public static void main(String[] args)" },
  { label: "fori", body: "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}", detail: "for loop with index" },
  { label: "foreach", body: "for (${1:var} ${2:item} : ${3:items}) {\n\t$0\n}", detail: "enhanced for loop" },
  { label: "while", body: "while (${1:condition}) {\n\t$0\n}", detail: "while loop" },
  { label: "dowhile", body: "do {\n\t$0\n} while (${1:condition});", detail: "do-while loop" },
  { label: "if", body: "if (${1:condition}) {\n\t$0\n}", detail: "if statement" },
  { label: "ifelse", body: "if (${1:condition}) {\n\t$2\n} else {\n\t$0\n}", detail: "if-else statement" },
  { label: "else", body: "else {\n\t$0\n}", detail: "else block" },
  { label: "switch", body: "switch (${1:key}) {\n\tcase ${2:value} -> $3;\n\tdefault -> $0;\n}", detail: "switch (arrow form)" },
  { label: "switchcase", body: "switch (${1:key}) {\n\tcase ${2:value}:\n\t\t$3\n\t\tbreak;\n\tdefault:\n\t\t$0\n\t\tbreak;\n}", detail: "switch (classic form)" },
  { label: "try", body: "try {\n\t${1}\n} catch (${2:Exception} ${3:e}) {\n\t${0:e.printStackTrace();}\n}", detail: "try/catch block" },
  { label: "tryf", body: "try {\n\t${1}\n} catch (${2:Exception} ${3:e}) {\n\t${4:e.printStackTrace();}\n} finally {\n\t$0\n}", detail: "try/catch/finally block" },
  { label: "trywr", body: "try (${1:var} ${2:resource} = ${3:open()}) {\n\t$0\n} catch (${4:Exception} ${5:e}) {\n\t${5:e}.printStackTrace();\n}", detail: "try-with-resources" },
  { label: "new", body: "${1:Type} ${2:name} = new ${1:Type}(${3});$0", detail: "create a new object" },
  { label: "instanceof", body: "if (${1:obj} instanceof ${2:Type} ${3:t}) {\n\t$0\n}", detail: "instanceof pattern match" },
  { label: "test", body: "@Test\nvoid ${1:testName}() {\n\t$0\n}", detail: "JUnit 5 test method", filter: "test junit" },
  { label: "ctor", body: "public ${1:${TM_FILENAME_BASE}}(${2}) {\n\t$0\n}", detail: "constructor" },
  { label: "getter", body: "public ${1:String} get${2:Name}() {\n\treturn ${3:name};\n}$0", detail: "getter method" },
  { label: "setter", body: "public void set${1:Name}(${2:String} ${3:name}) {\n\tthis.${3:name} = ${3:name};\n}$0", detail: "setter method" },
  { label: "toString", body: "@Override\npublic String toString() {\n\treturn \"${TM_FILENAME_BASE}[${1}]\";\n}$0", detail: "override toString()" },
  { label: "record", body: "public record ${1:Name}(${2}) {\n\t$0\n}", detail: "record declaration", kind: "snippet" },
  { label: "enum", body: "public enum ${1:Name} {\n\t${0:A, B, C}\n}", detail: "enum declaration", kind: "snippet" },
  { label: "interface", body: "public interface ${1:Name} {\n\t$0\n}", detail: "interface declaration", kind: "snippet" },
  { label: "class", body: "public class ${1:${TM_FILENAME_BASE}} {\n\t$0\n}", detail: "class declaration", kind: "snippet" },
  { label: "lambda", body: "(${1:x}) -> ${0:x}", detail: "lambda expression" },
  { label: "stream", body: "${1:list}.stream()\n\t.filter(${2:x} -> ${3:true})\n\t.map(${2:x} -> ${4:x})\n\t.toList();$0", detail: "stream filter/map/toList" },
  { label: "collect", body: ".collect(Collectors.${1|toList,toSet,joining(\", \"),groupingBy()|})$0", detail: "collect with Collectors", import: "java.util.stream.Collectors" },
  { label: "scanner", body: "Scanner ${1:sc} = new Scanner(System.in);$0", detail: "read input from keyboard", import: "java.util.Scanner" },
  { label: "readline", body: "String ${1:line} = ${2:sc}.nextLine();$0", detail: "read a line from Scanner" },
];

const JAVA_KEYWORDS = [
  "package", "public", "private", "protected", "static", "final", "abstract", "class", "interface", "enum", "record",
  "extends", "implements", "return", "throw", "throws", "new", "this", "super", "void", "int", "long", "double", "float",
  "boolean", "char", "byte", "short", "var", "null", "true", "false", "if", "else", "for", "while", "do", "switch", "case",
  "default", "break", "continue", "try", "catch", "finally", "synchronized", "volatile", "transient", "native",
  "instanceof", "assert", "sealed", "permits", "yield", "non-sealed", "strictfp",
];

const JAVA_IMPORT_CLASSES: Record<string, string> = {
  Scanner: "java.util", ArrayList: "java.util", List: "java.util", HashMap: "java.util", Map: "java.util",
  HashSet: "java.util", Set: "java.util", LinkedList: "java.util", ArrayDeque: "java.util", Deque: "java.util",
  Queue: "java.util", PriorityQueue: "java.util", TreeMap: "java.util", LinkedHashMap: "java.util", Arrays: "java.util",
  Collections: "java.util", Random: "java.util", Optional: "java.util", Objects: "java.util", Iterator: "java.util",
  UUID: "java.util", Collectors: "java.util.stream", Stream: "java.util.stream", IntStream: "java.util.stream",
  LocalDate: "java.time", LocalDateTime: "java.time", Duration: "java.time", Files: "java.nio.file", Path: "java.nio.file",
  Paths: "java.nio.file", File: "java.io", IOException: "java.io", BufferedReader: "java.io", InputStreamReader: "java.io",
  Function: "java.util.function", Supplier: "java.util.function", Consumer: "java.util.function", Predicate: "java.util.function",
  BigDecimal: "java.math", BigInteger: "java.math", ExecutorService: "java.util.concurrent", Executors: "java.util.concurrent",
  CompletableFuture: "java.util.concurrent", AtomicInteger: "java.util.concurrent.atomic", Pattern: "java.util.regex",
  Matcher: "java.util.regex",
};
const JAVA_LANG_CLASSES = ["String", "System", "Math", "StringBuilder", "Integer", "Long", "Double", "Boolean", "Character", "Thread", "Runnable", "Exception", "RuntimeException", "IllegalArgumentException", "IllegalStateException", "Object", "Override"];

const JAVA: Tpl[] = [
  { label: "import", body: "import ${1:java.util.}$0;", detail: "import a class or package", kind: "keyword" },
  ...JAVA_TEMPLATES,
  ...kw(JAVA_KEYWORDS),
  ...Object.entries(JAVA_IMPORT_CLASSES).map(([c, pkg]) => ({ label: c, body: c, detail: `${pkg}.${c} (auto-import)`, kind: "class" as const, import: `${pkg}.${c}` })),
  ...JAVA_LANG_CLASSES.map((c) => ({ label: c, body: c, detail: `java.lang.${c}`, kind: "class" as const })),
];

const PYTHON: Tpl[] = [
  { label: "pr", body: "print(${1})$0", detail: "print()", filter: "pr print" },
  { label: "print", body: "print(${1})$0", detail: "print()" },
  { label: "def", body: "def ${1:name}(${2}):\n\t${0:pass}", detail: "function" },
  { label: "class", body: "class ${1:Name}:\n\tdef __init__(self${2}):\n\t\t${0:pass}", detail: "class with __init__" },
  { label: "ifmain", body: "if __name__ == \"__main__\":\n\t${0:main()}", detail: "if __name__ == \"__main__\"", filter: "ifmain main __name__" },
  { label: "for", body: "for ${1:i} in range(${2:10}):\n\t${0:pass}", detail: "for loop over range" },
  { label: "forin", body: "for ${1:item} in ${2:items}:\n\t${0:pass}", detail: "for loop over items" },
  { label: "with", body: "with open(${1:\"file.txt\"}, \"${2:r}\", encoding=\"utf-8\") as ${3:f}:\n\t${0:data = f.read()}", detail: "with open(...)" },
  { label: "try", body: "try:\n\t${1:pass}\nexcept ${2:Exception} as ${3:e}:\n\t${0:print(e)}", detail: "try/except" },
  { label: "lc", body: "[${1:x} for ${1:x} in ${2:items}${3: if ${4:cond}}]$0", detail: "list comprehension" },
  { label: "input", body: "${1:value} = input(\"${2:Enter: }\")$0", detail: "read keyboard input" },
  ...kw(["import", "from", "return", "yield", "lambda", "None", "True", "False", "and", "or", "not", "is", "in", "while", "elif", "else", "pass", "break", "continue", "raise", "global", "nonlocal", "async", "await", "assert", "del", "match", "case"]),
];

const JS: Tpl[] = [
  { label: "log", body: "console.log(${1});$0", detail: "console.log()", filter: "log console.log" },
  { label: "console.log(…)", body: "console.log(${1});$0", detail: "console.log()", filter: "console.log clg" },
  { label: "fn", body: "function ${1:name}(${2}) {\n\t$0\n}", detail: "function" },
  { label: "afn", body: "async function ${1:name}(${2}) {\n\t$0\n}", detail: "async function" },
  { label: "arrow", body: "const ${1:name} = (${2}) => {\n\t$0\n};", detail: "arrow function" },
  { label: "forof", body: "for (const ${1:item} of ${2:items}) {\n\t$0\n}", detail: "for...of loop" },
  { label: "fori", body: "for (let ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}", detail: "for loop with index" },
  { label: "imp", body: "import { ${2} } from \"${1:module}\";$0", detail: "import statement" },
  { label: "class", body: "class ${1:Name} {\n\tconstructor(${2}) {\n\t\t$0\n\t}\n}", detail: "class" },
  { label: "try", body: "try {\n\t${1}\n} catch (${2:err}) {\n\t${0:console.error(err);}\n}", detail: "try/catch" },
  ...kw(["import", "export", "const", "let", "var", "function", "return", "async", "await", "class", "extends", "new", "this", "if", "else", "for", "while", "switch", "case", "default", "break", "continue", "try", "catch", "finally", "throw", "typeof", "instanceof", "null", "undefined", "true", "false"]),
];
const TS: Tpl[] = [...JS, ...kw(["interface", "type", "enum", "implements", "readonly", "private", "public", "protected", "keyof", "as", "satisfies", "string", "number", "boolean", "unknown", "never"])];

const C: Tpl[] = [
  { label: "printf", body: "printf(\"${1:%d}\\n\", ${2});$0", detail: "printf()" },
  { label: "main", body: "int main(void) {\n\t$0\n\treturn 0;\n}", detail: "int main(void)" },
  { label: "incstdio", body: "#include <stdio.h>\n$0", detail: "#include <stdio.h>", filter: "include stdio" },
  { label: "for", body: "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}", detail: "for loop" },
  { label: "struct", body: "typedef struct {\n\t$0\n} ${1:Name};", detail: "typedef struct" },
  ...kw(["include", "return", "if", "else", "while", "for", "switch", "case", "break", "continue", "struct", "typedef", "const", "static", "unsigned", "sizeof", "void", "int", "char", "double", "float", "long"]),
];
const CPP: Tpl[] = [
  { label: "cout", body: "std::cout << ${1} << std::endl;$0", detail: "std::cout" },
  { label: "main", body: "int main() {\n\t$0\n\treturn 0;\n}", detail: "int main()" },
  { label: "inciostream", body: "#include <iostream>\n$0", detail: "#include <iostream>", filter: "include iostream" },
  { label: "for", body: "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n\t$0\n}", detail: "for loop" },
  { label: "forr", body: "for (auto& ${1:item} : ${2:items}) {\n\t$0\n}", detail: "range-based for" },
  { label: "class", body: "class ${1:Name} {\npublic:\n\t${1:Name}();\n\t$0\n};", detail: "class" },
  ...kw(["include", "return", "auto", "class", "struct", "public", "private", "protected", "namespace", "using", "template", "typename", "const", "static", "virtual", "override", "nullptr", "new", "delete", "std"]),
];
const RUST: Tpl[] = [
  { label: "println", body: "println!(\"${1:{\\}}\", ${2});$0", detail: "println!()" },
  { label: "main", body: "fn main() {\n\t$0\n}", detail: "fn main()" },
  { label: "fn", body: "fn ${1:name}(${2}) ${3:-> ${4:()} }{\n\t$0\n}", detail: "function" },
  { label: "match", body: "match ${1:value} {\n\t${2:_} => ${0:todo!()},\n}", detail: "match" },
  { label: "impl", body: "impl ${1:Type} {\n\t$0\n}", detail: "impl block" },
  { label: "struct", body: "struct ${1:Name} {\n\t$0\n}", detail: "struct" },
  { label: "for", body: "for ${1:item} in ${2:iter} {\n\t$0\n}", detail: "for loop" },
  { label: "letm", body: "let mut ${1:name} = ${0};", detail: "let mut" },
  ...kw(["let", "mut", "fn", "pub", "use", "mod", "struct", "enum", "impl", "trait", "match", "if", "else", "loop", "while", "for", "return", "self", "Self", "crate", "async", "await", "move", "ref", "where"]),
];
const GO: Tpl[] = [
  { label: "pl", body: "fmt.Println(${1})$0", detail: "fmt.Println()", filter: "pl println fmt.Println" },
  { label: "main", body: "func main() {\n\t$0\n}", detail: "func main()" },
  { label: "iferr", body: "if err != nil {\n\t${0:return err}\n}", detail: "if err != nil" },
  { label: "forr", body: "for ${1:_}, ${2:v} := range ${3:items} {\n\t$0\n}", detail: "for range" },
  { label: "func", body: "func ${1:name}(${2}) ${3:error} {\n\t$0\n}", detail: "function" },
  ...kw(["package", "import", "func", "return", "var", "const", "type", "struct", "interface", "map", "chan", "go", "defer", "select", "range", "if", "else", "for", "switch", "case", "default", "nil"]),
];
const CSHARP: Tpl[] = [
  { label: "cw", body: "Console.WriteLine(${1});$0", detail: "Console.WriteLine()" },
  { label: "main", body: "static void Main(string[] args)\n{\n\t$0\n}", detail: "static void Main" },
  { label: "prop", body: "public ${1:int} ${2:Name} { get; set; }$0", detail: "auto property" },
  { label: "foreach", body: "foreach (var ${1:item} in ${2:items})\n{\n\t$0\n}", detail: "foreach loop" },
  ...kw(["using", "namespace", "class", "public", "private", "static", "void", "var", "new", "return", "async", "await", "string", "int", "bool"]),
];
const KOTLIN: Tpl[] = [
  { label: "println", body: "println(${1})$0", detail: "println()" },
  { label: "main", body: "fun main() {\n\t$0\n}", detail: "fun main()" },
  { label: "fun", body: "fun ${1:name}(${2}): ${3:Unit} {\n\t$0\n}", detail: "function" },
  ...kw(["fun", "val", "var", "class", "object", "data", "when", "if", "else", "for", "while", "return", "import", "package"]),
];
const PHP: Tpl[] = [
  { label: "echo", body: "echo ${1};$0", detail: "echo" },
  { label: "function", body: "function ${1:name}(${2}) {\n\t$0\n}", detail: "function" },
  { label: "foreach", body: "foreach (\\$${1:items} as \\$${2:item}) {\n\t$0\n}", detail: "foreach" },
];
const HTML: Tpl[] = [
  {
    label: "!",
    body: "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n\t<meta charset=\"UTF-8\">\n\t<meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\">\n\t<title>${1:Document}</title>\n</head>\n<body>\n\t$0\n</body>\n</html>",
    detail: "HTML5 boilerplate",
    filter: "! html5 doctype",
  },
  { label: "html5", body: "<!DOCTYPE html>\n<html lang=\"en\">\n<head>\n\t<meta charset=\"UTF-8\">\n\t<title>${1:Document}</title>\n</head>\n<body>\n\t$0\n</body>\n</html>", detail: "HTML5 boilerplate" },
];
const SHELL: Tpl[] = [
  { label: "shebang", body: "#!/usr/bin/env bash\nset -euo pipefail\n$0", detail: "bash shebang" },
  { label: "if", body: "if [[ ${1:condition} ]]; then\n\t$0\nfi", detail: "if" },
  { label: "for", body: "for ${1:f} in ${2:*}; do\n\t$0\ndone", detail: "for loop" },
];

const TEMPLATES: Record<string, Tpl[]> = {
  java: JAVA, python: PYTHON, javascript: JS, typescript: TS, c: C, cpp: CPP, rust: RUST, go: GO,
  csharp: CSHARP, kotlin: KOTLIN, php: PHP, html: HTML, shell: SHELL,
};

/** Text edit adding `import fqcn;` to a Java file if it isn't imported yet. */
function javaImportEdit(model: monaco.editor.ITextModel, fqcn: string): monaco.languages.TextEdit[] | undefined {
  const text = model.getValue();
  const pkg = fqcn.slice(0, fqcn.lastIndexOf("."));
  const esc = (s: string) => s.replace(/\./g, "\\.");
  if (new RegExp(`^\\s*import\\s+(${esc(fqcn)}|${esc(pkg)}\\.\\*)\\s*;`, "m").test(text)) return undefined;
  const pkgMatch = /^\s*package\s+([\w.]+)\s*;/m.exec(text);
  if (pkgMatch && pkgMatch[1] === pkg) return undefined;
  const lines = text.split("\n");
  let lastImport = -1;
  let pkgLine = -1;
  for (let i = 0; i < Math.min(lines.length, 400); i++) {
    if (/^\s*import\s/.test(lines[i])) lastImport = i;
    else if (/^\s*package\s/.test(lines[i])) pkgLine = i;
  }
  let line: number;
  let insert: string;
  if (lastImport >= 0) {
    line = lastImport + 2;
    insert = `import ${fqcn};\n`;
  } else if (pkgLine >= 0) {
    line = pkgLine + 2;
    insert = `\nimport ${fqcn};\n`;
  } else {
    line = 1;
    insert = `import ${fqcn};\n\n`;
  }
  return [{ range: new monaco.Range(line, 1, line, 1), text: insert }];
}

function previewOf(t: Tpl): string {
  return t.body
    .replace(/\$\{\d+\|([^,|}]*)[^}]*\|\}/g, "$1")
    .replace(/\$\{\d+:([^}]*)\}/g, (_m, d) => d.replace(/\$\{TM_FILENAME_BASE\}/g, "Main"))
    .replace(/\$\{TM_FILENAME_BASE\}/g, "Main")
    .replace(/\$\d+/g, "")
    .replace(/\\\$/g, "$")
    .replace(/\t/g, "    ");
}

let registered = false;

const FAVORITES = new Set(["sysout", "main", "psvm", "fori", "foreach", "print", "pr", "log", "println", "cw", "fmt"]);

export function registerSnippets() {
  if (registered) return;
  registered = true;
  for (const [lang, list] of Object.entries(TEMPLATES)) {
    monaco.languages.registerCompletionItemProvider(lang, {
      provideCompletionItems(model, position) {
        const word = model.getWordUntilPosition(position);
        const line = model.getLineContent(position.lineNumber);
        const before = line.slice(0, word.startColumn - 1);
        // The HTML "!" template has no word chars; allow it right after "!".
        const bang = lang === "html" && before.endsWith("!");
        if (!word.word && !bang) return { suggestions: [] };
        const server = lsp.clientForModel(model);
        if (server && lang === "java") return { suggestions: [] };
        const range = new monaco.Range(position.lineNumber, bang ? word.startColumn - 1 : word.startColumn, position.lineNumber, position.column);
        const K = monaco.languages.CompletionItemKind;
        const items = list.filter((t) => (bang ? t.label === "!" : t.label !== "!") && (!server || (t.kind ?? "snippet") === "snippet"));
        return {
          suggestions: items.map((t) => {
            const kind = t.kind ?? "snippet";
            const isSnippet = kind === "snippet" || t.body.includes("$");
            return {
              label: t.label,
              kind: kind === "keyword" ? K.Keyword : kind === "class" ? K.Class : K.Snippet,
              detail: t.detail,
              documentation: isSnippet || t.import ? { value: "```" + lang + "\n" + (t.import ? `import ${t.import};\n` : "") + previewOf(t) + "\n```" } : undefined,
              insertText: t.body,
              insertTextRules: isSnippet ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
              filterText: t.filter,
              // Templates above plain keywords, like Eclipse.
              // Most-used templates first (sysout before syserr, like Eclipse).
              sortText: (FAVORITES.has(t.label) ? "0" : kind === "snippet" ? "1" : kind === "keyword" ? "2" : "3") + t.label.toLowerCase(),
              range,
              additionalTextEdits: lang === "java" && t.import ? javaImportEdit(model, t.import) : undefined,
            };
          }),
        };
      },
    });
  }
}
