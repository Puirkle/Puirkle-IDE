// Plain-language explanations for Java compiler errors (Eclipse JDT / jdtls and javac wording).
// Each rule turns a terse compiler message into one or two sentences a beginner can act on.
// The original message is always kept next to the explanation, so nothing is hidden from pros.
import { t } from "./i18n";

/** Common JDK types that need an import, by simple name. */
const IMPORTS: Record<string, string> = {
  Scanner: "java.util", List: "java.util", ArrayList: "java.util", LinkedList: "java.util", Map: "java.util", HashMap: "java.util",
  TreeMap: "java.util", LinkedHashMap: "java.util", Set: "java.util", HashSet: "java.util", TreeSet: "java.util", Random: "java.util",
  Arrays: "java.util", Collections: "java.util", Iterator: "java.util", Optional: "java.util", Queue: "java.util", Deque: "java.util",
  ArrayDeque: "java.util", Stack: "java.util", Objects: "java.util", PriorityQueue: "java.util",
  LocalDate: "java.time", LocalTime: "java.time", LocalDateTime: "java.time", Duration: "java.time",
  File: "java.io", IOException: "java.io", FileNotFoundException: "java.io", FileReader: "java.io", FileWriter: "java.io",
  BufferedReader: "java.io", InputStreamReader: "java.io", PrintWriter: "java.io",
  Files: "java.nio.file", Path: "java.nio.file", Paths: "java.nio.file",
  BigDecimal: "java.math", BigInteger: "java.math", Collectors: "java.util.stream", Stream: "java.util.stream", IntStream: "java.util.stream",
  Function: "java.util.function", Supplier: "java.util.function", Consumer: "java.util.function", Predicate: "java.util.function",
};
const COMMON_TYPES = [
  "String", "Integer", "Double", "Boolean", "Character", "Long", "Float", "Short", "Byte", "Object", "System", "Math",
  "StringBuilder", "Exception", "RuntimeException", "Thread", "Override", ...Object.keys(IMPORTS),
];
const COMMON_METHODS = [
  "length", "charAt", "substring", "equals", "equalsIgnoreCase", "indexOf", "toUpperCase", "toLowerCase", "trim", "split",
  "contains", "replace", "isEmpty", "startsWith", "endsWith", "println", "print", "printf", "add", "get", "set", "size",
  "remove", "put", "containsKey", "nextInt", "nextLine", "next", "nextDouble", "parseInt", "valueOf", "toString", "compareTo",
  "append", "format", "max", "min", "abs", "sqrt", "pow", "random", "sort",
];
const NUMBER_PARSE: Record<string, string> = {
  int: "Integer.parseInt", long: "Long.parseLong", double: "Double.parseDouble", float: "Float.parseFloat",
  short: "Short.parseShort", byte: "Byte.parseByte", Integer: "Integer.parseInt", Double: "Double.parseDouble", Long: "Long.parseLong",
};
const NUMERIC = new Set(["int", "long", "double", "float", "short", "byte", "char", "Integer", "Long", "Double", "Float"]);

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** The closest known name (same letters in another case, or one or two typos away). */
export function closestName(name: string, known: string[]): string | undefined {
  const lower = name.toLowerCase();
  const sameCase = known.find((k) => k.toLowerCase() === lower && k !== name);
  if (sameCase) return sameCase;
  if (name.length < 3) return undefined;
  let best: string | undefined;
  let bestD = name.length > 5 ? 3 : 2;
  for (const k of known) {
    const dist = editDistance(lower, k.toLowerCase());
    if (dist < bestD) [best, bestD] = [k, dist];
  }
  return best;
}

const simple = (type: string) => type.replace(/^.*\./, "");

function typeMismatch(from: string, to: string): string {
  if (from === "String" && NUMBER_PARSE[to]) return t("jx.stringToNumber", { to, parse: NUMBER_PARSE[to] });
  if (to === "String" && NUMERIC.has(from)) return t("jx.numberToString", { from });
  if (to === "boolean" && from !== "boolean") return t("jx.assignInIf");
  if ((from === "double" || from === "float" || from === "long") && (to === "int" || to === "long" || to === "short" || to === "byte"))
    return t("jx.lossy", { from, to });
  return t("jx.typeMismatch", { from, to });
}

function unknownType(name: string): string {
  const pkg = IMPORTS[name];
  if (pkg) return t("jx.needImport", { name, pkg });
  const near = closestName(name, COMMON_TYPES);
  if (near && near.toLowerCase() === name.toLowerCase()) return t("jx.wrongCase", { name, suggest: near });
  if (near) return t("jx.didYouMean", { name, suggest: near });
  return t("jx.unknownType", { name });
}

function unknownMethod(name: string, type: string): string {
  if (name === "length" && /\[\]$/.test(type)) return t("jx.arrayLength");
  const near = closestName(name, COMMON_METHODS);
  if (near) return t("jx.unknownMethodNear", { name, type, suggest: near });
  return t("jx.unknownMethod", { name, type });
}

type Rule = [RegExp, (m: RegExpExecArray, extra: string) => string | undefined];

const RULES: Rule[] = [
  // ---- Runtime exceptions (the first line of "Exception in thread "main" …") ----
  [/^java\.lang\.NullPointerException(?:: Cannot invoke "(?:[\w.$<>\[\]]+\.)?(\w+)\(.*?\)"| Cannot (?:read|assign) field "(\w+)"| Cannot load from|: Cannot read the array length)?/, (m) =>
    t("ex.nullAccess", { what: "null", name: m[1] ? `${m[1]}()` : m[2] ?? "…" })],
  [/^java\.lang\.StringIndexOutOfBoundsException/, () => t("ex.strIndexRange")],
  [/^java\.lang\.(?:ArrayIndexOutOfBounds|IndexOutOfBounds)Exception/, () => t("ex.indexRange")],
  [/^java\.lang\.NumberFormatException: For input string: "(.*)"/, (m) => t("ex.badNumber", { value: `"${m[1]}"` })],
  [/^java\.lang\.NumberFormatException/, () => t("ex.parseFailed")],
  [/^java\.lang\.ArithmeticException: \/ by zero/, () => t("ex.divZero")],
  [/^java\.util\.InputMismatchException/, () => t("ex.javaInput")],
  [/^java\.util\.NoSuchElementException/, () => t("ex.noInput")],
  [/^java\.lang\.ClassCastException: class ([\w.$]+) cannot be cast to class ([\w.$]+)/, (m) =>
    t("ex.javaCast", { from: m[1].replace(/^java\.lang\./, ""), to: m[2].replace(/^java\.lang\./, "") })],
  [/^java\.lang\.StackOverflowError/, () => t("ex.recursion")],
  [/^java\.io\.FileNotFoundException: (.+?)(?: \(.*\))?$/, (m) => t("ex.fileNotFound", { name: m[1] })],
  [/^Error: Main method not found in class ([\w.$]+)/, (m) => t("jx.noMainJava", { name: m[1] })],
  // jdtls: the package line doesn't match the folder the file is in.
  [/^The declared package "([\w.]*)" does not match the expected package "([\w.]*)"/, (m) =>
    m[2] ? t("jx.packageMismatch", { declared: m[1] || "(none)", expected: m[2] }) : t("jx.packageNone", { declared: m[1] })],
  // ---- Eclipse JDT (jdtls) wording ----
  [/Syntax error on token "\.", @ expected after this token|to complete MethodHeaderName|to complete ClassBodyDeclarations/, () => t("jx.outsideMethod")],
  [/Syntax error, insert ";" to complete/, () => t("jx.missingSemicolon")],
  [/Syntax error, insert "}" to complete/, () => t("jx.missingBrace")],
  [/Syntax error, insert "\)" to complete/, () => t("jx.missingParen")],
  // Grammar names such as "SimpleName" or "Identifier (" mean nothing to a learner: say it plainly.
  [/Syntax error, insert "([^"]+)" to complete/, (m) => (/^[A-Z][A-Za-z]+/.test(m[1]) ? t("jx.syntax") : t("jx.missingToken", { token: m[1] }))],
  [/Syntax error on token "([^"]+)", delete this token/, (m) => t("jx.extraToken", { token: m[1] })],
  [/^Syntax error/, () => t("jx.syntax")],
  [/Type mismatch: cannot convert from (\S+) to (\S+)/, (m) => typeMismatch(simple(m[1]), simple(m[2]))],
  [/^(\w+) cannot be resolved to a variable/, (m) => t("jx.unknownVariable", { name: m[1] })],
  [/^(\w+) cannot be resolved$/, (m) => t("jx.unknownVariable", { name: m[1] })],
  [/The method (\w+)\(([^)]*)\) in the type (\S+) is not applicable for the arguments \(([^)]*)\)/, (m) => t("jx.wrongArgs", { name: m[1], params: m[2], args: m[4] })],
  [/The method (\w+)\([^)]*\) is undefined for the type (\S+)/, (m) => unknownMethod(m[1], m[2])],
  [/Cannot invoke length\(\) on the array type/, () => t("jx.arrayLength")],
  [/^(\w+) cannot be resolved to a type/, (m) => unknownType(m[1])],
  [/This method must return a result of type (\S+)/, (m) => t("jx.missingReturn", { type: m[1] })],
  [/Cannot make a static reference to the non-static (?:method|field) (\w+)(?:\([^)]*\))? from the type (\w+)/, (m) => t("jx.staticContext", { name: m[1], cls: m[2] })],
  [/String literal is not properly closed/, () => t("jx.unclosedString")],
  [/The local variable (\w+) may not have been initialized/, (m) => t("jx.notInitialized", { name: m[1] })],
  [/^Unreachable code/, () => t("jx.unreachable")],
  [/Unhandled exception type (\S+)/, (m) => t("jx.unhandled", { type: simple(m[1]) })],
  [/The final (?:field|local variable) (?:\w+\.)?(\w+) cannot be assigned/, (m) => t("jx.finalAssign", { name: m[1] })],
  [/Duplicate (?:local variable|field|parameter) (?:\w+\.)?(\w+)/, (m) => t("jx.duplicateVar", { name: m[1] })],
  [/The public type (\w+) must be defined in its own file/, (m) => t("jx.publicFile", { name: m[1] })],
  [/The value of the local variable (\w+) is not used/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/The import (\S+) is never used/, () => t("jx.unusedImport")],
  [/Resource leak: '(\w+)' is never closed/, (m) => t("jx.resourceLeak", { name: m[1] })],
  [/Dead code/, () => t("jx.deadCode")],
  [/Comparing identical expressions/, () => t("jx.identical")],
  // ---- javac wording ----
  [/^<identifier> expected|^illegal start of type|^class, interface, enum, or record expected/, () => t("jx.outsideMethod")],
  [/^';' expected/, () => t("jx.missingSemicolon")],
  [/^'\)' expected/, () => t("jx.missingParen")],
  [/^'(.+)' expected/, (m) => t("jx.missingToken", { token: m[1] })],
  [/^reached end of file while parsing/, () => t("jx.missingBrace")],
  [/^unclosed string literal/, () => t("jx.unclosedString")],
  [/^class (\w+) is public, should be declared in a file named/, (m) => t("jx.publicFile", { name: m[1] })],
  [/^incompatible types: possible lossy conversion from (\w+) to (\w+)/, (m) => t("jx.lossy", { from: m[1], to: m[2] })],
  [/^incompatible types: (\S+) cannot be converted to (\S+)/, (m) => typeMismatch(simple(m[1]), simple(m[2]))],
  [/^cannot find symbol/, (_m, extra) => {
    const sym = /symbol:\s+(variable|method|class)\s+(\w+)/.exec(extra);
    const loc = /location:\s+(?:class|variable \w+ of type)\s+(\S+)/.exec(extra);
    if (!sym) return t("jx.cannotFind");
    if (sym[1] === "variable") return t("jx.unknownVariable", { name: sym[2] });
    if (sym[1] === "class") return unknownType(sym[2]);
    return unknownMethod(sym[2], loc ? simple(loc[1]) : "this class");
  }],
  [/^non-static (?:method|variable) (\w+)(?:\([^)]*\))? cannot be referenced from a static context/, (m) => t("jx.staticContextNoClass", { name: m[1] })],
  [/^missing return statement/, () => t("jx.missingReturnAny")],
  [/^variable (\w+) might not have been initialized/, (m) => t("jx.notInitialized", { name: m[1] })],
  [/^unreachable statement/, () => t("jx.unreachable")],
  [/^unreported exception (\S+); must be caught or declared to be thrown/, (m) => t("jx.unhandled", { type: simple(m[1]) })],
  [/^method (\w+) in class \S+ cannot be applied to given types/, (m, extra) => {
    const req = /required:\s*(.*)/.exec(extra)?.[1]?.trim();
    const found = /found:\s*(.*)/.exec(extra)?.[1]?.trim();
    if (req != null && found != null) return t("jx.wrongArgs", { name: m[1], params: req === "no arguments" ? "" : req, args: found === "no arguments" ? "" : found });
    return t("jx.wrongArgsAny", { name: m[1] });
  }],
  [/^cannot assign a value to final variable (\w+)/, (m) => t("jx.finalAssign", { name: m[1] })],
  [/^variable (\w+) is already defined in/, (m) => t("jx.duplicateVar", { name: m[1] })],
];

/**
 * A plain-language explanation of a Java compiler message, or undefined when there's no rule for it.
 * `extra` holds any lines javac prints under the message (symbol:, location:, required:, found:).
 */
export function explainJava(message: string, extra = ""): string | undefined {
  const msg = message.trim();
  for (const [re, fn] of RULES) {
    const m = re.exec(msg);
    if (m) return fn(m, extra);
  }
  return undefined;
}

export interface JavacError {
  file: string;
  line: number;
  message: string;
  explain?: string;
}

/** Pull `File.java:12: error: message` entries (plus their detail lines) out of javac output. */
export function parseJavacErrors(text: string): JavacError[] {
  const out: JavacError[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const m = /^(.+?\.java):(\d+): error: (.+)$/.exec(lines[i]);
    if (!m) continue;
    let extra = "";
    for (let j = i + 1; j < lines.length && !/^.+?\.java:\d+: (error|warning):/.test(lines[j]) && !/^\d+ errors?$/.test(lines[j]); j++) extra += lines[j] + "\n";
    out.push({ file: m[1], line: Number(m[2]), message: m[3], explain: explainJava(m[3], extra) });
  }
  return out;
}

/**
 * Explain a file's diagnostics together. One typo often makes the parser report 3–4 syntax errors on
 * the same line; only the first gets a real explanation, the rest are marked as follow-on errors.
 */
export function explainAllJava(diags: { message: string; range: { start: { line: number } } }[]): (string | undefined)[] {
  const syntaxLines = new Set<number>();
  return diags.map((d) => {
    const isSyntax = /^Syntax error/.test(d.message);
    const line = d.range.start.line;
    if (isSyntax && syntaxLines.has(line)) return t("jx.followOn");
    if (isSyntax) syntaxLines.add(line);
    return explainJava(d.message);
  });
}
