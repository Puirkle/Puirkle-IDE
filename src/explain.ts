// Plain-language explanations of compiler, language-server and runtime errors for every language.
// Java has its own detailed rules (javaExplain.ts); this file covers Python, C/C++, JavaScript/
// TypeScript, Rust, Go, C#, PHP, Kotlin, Lua, SQL (SQLite), R, Swift, Ruby and XML, plus a generic fallback, and it pulls errors out of
// program output (tracebacks, compiler lines) for the "What went wrong" box under the output.
import { t } from "./i18n";
import { explainJava } from "./javaExplain";

export type ExplainLang =
  | "java" | "python" | "cpp" | "js" | "rust" | "go" | "csharp" | "php" | "kotlin" | "lua" | "shell"
  | "sql" | "r" | "swift" | "ruby" | "xml" | "data" | "other";

/** Map a Monaco language id, LSP server id or file name to the explainer's language. */
export function explainLang(idOrPath: string): ExplainLang {
  const s = idOrPath.toLowerCase();
  const ext = /\.([a-z0-9]+)$/.exec(s)?.[1] ?? s;
  if (["java", "jdtls"].includes(ext)) return "java";
  if (["python", "py", "pyw", "pyright", "pylance"].includes(ext)) return "python";
  if (["c", "cpp", "cc", "cxx", "h", "hpp", "hh", "hxx", "clangd"].includes(ext)) return "cpp";
  if (["javascript", "typescript", "js", "jsx", "ts", "tsx", "mjs", "cjs", "mts", "cts", "javascriptreact", "typescriptreact", "vue", "mongodb"].includes(ext)) return "js";
  if (["rust", "rs", "rust-analyzer"].includes(ext)) return "rust";
  if (["go", "gopls"].includes(ext)) return "go";
  if (["csharp", "cs"].includes(ext)) return "csharp";
  if (["php"].includes(ext)) return "php";
  if (["kotlin", "kt", "kts"].includes(ext)) return "kotlin";
  if (["lua"].includes(ext)) return "lua";
  if (["sql", "mysql", "pgsql", "sqlite", "sql-language-server"].includes(ext)) return "sql";
  if (["r", "rmd", "rscript", "languageserver"].includes(ext)) return "r";
  if (["swift", "sourcekit-lsp"].includes(ext)) return "swift";
  if (["ruby", "rb", "rake", "gemspec", "ruby-lsp"].includes(ext)) return "ruby";
  if (["xml", "xsd", "xsl", "xslt", "svg", "lemminx"].includes(ext)) return "xml";
  if (["shell", "shellscript", "sh", "bash", "zsh", "bash-language-server", "shellcheck"].includes(ext)) return "shell";
  // Style sheets, data and config files (their servers: css, json, yaml, docker, html).
  if (["css", "scss", "sass", "less", "json", "jsonc", "yaml", "yml", "dockerfile", "docker", "html", "htm"].includes(ext) || /(^|[\\/])dockerfile$/.test(s)) return "data";
  return "other";
}

// ---------------------------------------------------------------- helpers

/** what is null/nil/None/undefined; 
ame is the member that was read, when known. */
const nullMsg = (what: string, name?: string) => (name ? t("ex.nullAccess", { what, name }) : t("ex.nullAccessAny", { what }));

const unq = (s: string) => s.replace(/^["'`‘’]+|["'`‘’]+$/g, "");

/** C++ standard names and the header each one needs. */
const CPP_HEADERS: Record<string, string> = {
  cout: "iostream", cin: "iostream", cerr: "iostream", endl: "iostream", string: "string", getline: "string", to_string: "string",
  vector: "vector", map: "map", unordered_map: "unordered_map", set: "set", unordered_set: "unordered_set", list: "list",
  deque: "deque", queue: "queue", stack: "stack", pair: "utility", array: "array", sort: "algorithm", max: "algorithm",
  min: "algorithm", reverse: "algorithm", find: "algorithm", swap: "utility", sqrt: "cmath", pow: "cmath", abs: "cmath",
  setw: "iomanip", setprecision: "iomanip", fixed: "iomanip", rand: "cstdlib", srand: "cstdlib", time: "ctime",
  printf: "cstdio", scanf: "cstdio", unique_ptr: "memory", shared_ptr: "memory", make_unique: "memory", function: "functional",
  ifstream: "fstream", ofstream: "fstream", stringstream: "sstream", accumulate: "numeric",
};
const STD_NAMES = new Set(Object.keys(CPP_HEADERS));

function cppUndeclared(name: string): string {
  const bare = name.replace(/^std::/, "");
  if (STD_NAMES.has(bare)) return t("ex.cppStd", { name: bare, header: CPP_HEADERS[bare] });
  return t("ex.undefinedName", { name });
}

function notClosed(open: string): string {
  const close = ({ "(": ")", "[": "]", "{": "}" } as Record<string, string>)[open] ?? open;
  return t("ex.notClosed", { open, close });
}

/** "did you mean X?" tails the compilers add themselves. */
function withNear(base: string, msg: string): string {
  const near = /did you mean:? ['"`]?([\w:.]+)['"`]?\??/i.exec(msg)?.[1];
  return near ? `${base} ${t("ex.didYouMean", { suggest: near })}` : base;
}

/** Pyright's literal types read as the plain type a beginner knows: Literal['abc'] → str. */
function pyType(s: string): string {
  const lit = /^Literal\[(.+)\]$/.exec(s)?.[1];
  if (!lit) return s;
  return /^['"]/.test(lit) ? "str" : /^(True|False)$/.test(lit) ? "bool" : /^-?\d+$/.test(lit) ? "int" : /^-?[\d.]+$/.test(lit) ? "float" : s;
}

/** Import names whose pip package is called something else (import cv2 → pip install opencv-python). */
const PIP_NAMES: Record<string, string> = {
  sklearn: "scikit-learn", cv2: "opencv-python", PIL: "pillow", bs4: "beautifulsoup4", yaml: "pyyaml",
  skimage: "scikit-image", dateutil: "python-dateutil", dotenv: "python-dotenv", serial: "pyserial",
  Crypto: "pycryptodome", jwt: "PyJWT", docx: "python-docx", pptx: "python-pptx", fitz: "PyMuPDF",
  win32api: "pywin32", win32con: "pywin32", win32com: "pywin32", MySQLdb: "mysqlclient", psycopg2: "psycopg2-binary",
  telegram: "python-telegram-bot", discord: "discord.py", magic: "python-magic", usb: "pyusb", OpenGL: "PyOpenGL",
  wx: "wxPython", gi: "PyGObject", mpl_toolkits: "matplotlib", attr: "attrs",
  speech_recognition: "SpeechRecognition", Levenshtein: "python-Levenshtein", tensorflow_hub: "tensorflow-hub",
  pymysql: "PyMySQL", mysql: "mysql-connector-python", sqlalchemy: "SQLAlchemy", rest_framework: "djangorestframework",
};

/** "No module named X": the pip command to install it, with the real package name when it differs. */
function pipMissing(module: string): string {
  const name = module.split(".")[0];
  const pkg = PIP_NAMES[name];
  return pkg ? t("lang.missingModulePipAs", { name, pkg }) : t("ex.missingModulePip", { name });
}

type Rule = [RegExp, (m: RegExpExecArray, msg: string, extra: string) => string | undefined];

// ---------------------------------------------------------------- Python (CPython runtime + Pyright/Pylance)

const PYTHON: Rule[] = [
  // Runtime exceptions ("NameError: …") — the type name is part of the message.
  [/^NameError: name '(\w+)' is not defined/, (m, msg) => withNear(t("ex.undefinedName", { name: m[1] }), msg)],
  [/^TypeError: can only concatenate str \(not "(\w+)"\) to str/, () => t("ex.pyStrPlusNum")],
  [/^TypeError: unsupported operand type\(s\) for (\S+): '(\w+)' and '(\w+)'/, (m) => t("ex.operatorTypes", { op: m[1], left: m[2], right: m[3] })],
  [/^TypeError: '(\w+)' object is not callable/, (m) => t("ex.notCallable", { name: m[1] })],
  [/^TypeError: '(\w+)' object is not subscriptable/, (m) => t("ex.notSubscriptable", { type: m[1] })],
  [/^TypeError: object of type '(\w+)' has no len\(\)/, (m) => t("ex.noLen", { type: m[1] })],
  [/^TypeError: (\w+)\(\) missing \d+ required positional arguments?: (.+)/, (m) => t("ex.missingArg", { name: m[1], param: m[2].replace(/'/g, "") })],
  [/^TypeError: (\w+)\(\) takes (\d+) positional arguments? but (\d+) (?:was|were) given/, (m) => t("ex.argCount", { name: m[1], expected: m[2], got: m[3] })],
  [/^AttributeError: 'NoneType' object has no attribute '(\w+)'/, (m) => t("ex.nullAccess", { what: "None", name: m[1] })],
  [/^AttributeError: module '(\w+)' has no attribute '(\w+)'/, (m, msg) => withNear(t("ex.noMember", { type: m[1], name: m[2] }), msg)],
  [/^AttributeError: '(\w+)' object has no attribute '(\w+)'/, (m, msg) => withNear(t("ex.noMember", { type: m[1], name: m[2] }), msg)],
  [/^IndexError: .*index out of range/, () => t("ex.indexRange")],
  [/^KeyError: (.+)/, (m) => t("ex.keyMissing", { name: m[1] })],
  [/^ValueError: invalid literal for (?:int|float)\(\) with base \d+: (.+)/, (m) => t("ex.badNumber", { value: m[1] })],
  [/^ValueError: could not convert string to float: (.+)/, (m) => t("ex.badNumber", { value: m[1] })],
  [/^ZeroDivisionError/, () => t("ex.divZero")],
  [/^(?:ModuleNotFoundError: No module named|ImportError: No module named) '([\w.]+)'/, (m) => pipMissing(m[1])],
  [/^FileNotFoundError: .*No such file or directory: '(.+)'/, (m) => t("ex.fileNotFound", { name: m[1] })],
  [/^EOFError: EOF when reading a line/, () => t("ex.eof")],
  [/^RecursionError/, () => t("ex.recursion")],
  [/^UnboundLocalError: .*'(\w+)'/, (m) => t("ex.pyUnboundLocal", { name: m[1] })],
  [/^IndentationError: expected an indented block/, () => t("ex.pyIndentExpected")],
  [/^IndentationError: unexpected indent/, () => t("ex.pyUnexpectedIndent")],
  [/^(?:IndentationError|TabError): (?:unindent does not match|inconsistent use of tabs)/, () => t("ex.pyUnindent")],
  [/^SyntaxError: expected ':'/, () => t("ex.pyColon")],
  [/^SyntaxError: '([(\[{])' was never closed/, (m) => notClosed(m[1])],
  [/^SyntaxError: unterminated (?:triple-quoted )?string literal/, () => t("jx.unclosedString")],
  [/^SyntaxError: Missing parentheses in call to 'print'/, () => t("ex.pyPrintParens")],
  [/^SyntaxError: '(return|yield)' outside function/, (m) => t("ex.returnOutside", { kw: m[1] })],
  [/^SyntaxError: '(break|continue)' (?:outside loop|not properly in loop)/, (m) => t("ex.breakOutside", { kw: m[1] })],
  [/^SyntaxError: invalid syntax\. Maybe you meant '==' or ':='/, () => t("ex.assignInIf")],
  [/^SyntaxError: cannot assign to/, () => t("ex.cannotAssign")],
  [/^SyntaxError: (?:invalid syntax|invalid character)/, () => t("ex.pySyntax")],
  // Pyright / Pylance wording.
  [/^"(\w+)" is not defined/, (m) => t("ex.undefinedName", { name: m[1] })],
  [/^"(\w+)" is possibly unbound/, (m) => t("ex.possiblyUnbound", { name: m[1] })],
  [/^Import "([\w.]+)" could not be resolved/, (m) => pipMissing(m[1])],
  [/^Cannot access (?:attribute|member) "(\w+)" for class "(.+?)"/, (m, msg) => withNear(t("ex.noMember", { type: pyType(m[2]), name: m[1] }), msg)],
  [/^"(\w+)" is not a known (?:attribute|member) of module "(\w+)"/, (m) => t("ex.noMember", { type: m[2], name: m[1] })],
  [/^"(\w+)" is not a known (?:attribute|member) of "None"|^Object of type "None" is not subscriptable/, (m) => t("ex.nullAccess", { what: "None", name: m[1] ?? "[…]" })],
  [/^Operator "(\S+)" not supported for types "(.+?)" and "(.+?)"/, (m) => t("ex.operatorTypes", { op: m[1], left: m[2].replace(/^Literal\[(.+)\]$/, "$1"), right: m[3].replace(/^Literal\[(.+)\]$/, "$1") })],
  [/^Argument missing for parameters? (.+)/, (m) => t("ex.missingArgAny", { param: m[1].replace(/"/g, "") })],
  [/^Expected (\d+) positional arguments?/, (m) => t("ex.tooManyArgs", { expected: m[1] })],
  [/^Argument of type "(.+?)" cannot be assigned to parameter "(\w+)" of type "(.+?)"/, (m) => t("ex.argType", { param: m[2], from: m[1].replace(/^Literal\[(.+)\]$/, "$1"), to: m[3] })],
  [/^Type "(.+?)" is not assignable to (?:declared|return) type "(.+?)"/, (m) => t("ex.typeMismatch", { from: m[1].replace(/^Literal\[(.+)\]$/, "$1"), to: m[2] })],
  [/^Expected ":"/, () => t("ex.pyColon")],
  [/^Expected indented block/, () => t("ex.pyIndentExpected")],
  [/^Unexpected indentation/, () => t("ex.pyUnexpectedIndent")],
  [/^Unindent not expected|^Unindent amount does not match/, () => t("ex.pyUnindent")],
  [/^"([(\[{])" was not closed/, (m) => notClosed(m[1])],
  [/^String literal is unterminated/, () => t("jx.unclosedString")],
  [/^"(return|yield)" can be used only within a function/, (m) => t("ex.returnOutside", { kw: m[1] })],
  [/^Statements must be separated by newlines or semicolons/, () => t("ex.pyStatements")],
  [/^Expected expression/, () => t("ex.expectedExpr")],
  [/^Code is unreachable/, () => t("jx.unreachable")],
  [/^"(\w+)" is not accessed/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/^Import "([\w.]+)" is not accessed/, () => t("jx.unusedImport")],
];

// ---------------------------------------------------------------- C / C++ (gcc, clang, clangd, MSVC)

const CPP: Rule[] = [
  // clang's parser stumbling after an unknown type name (e.g. std::vector without its header).
  [/^expected '\(' for function-style cast or type construction/, () => t("jx.followOn")],
  [/^use of undeclared identifier '([\w:]+)'/, (m, msg) => withNear(cppUndeclared(m[1]), msg)],
  [/^'([\w:]+)' was not declared in this scope/, (m, msg) => withNear(cppUndeclared(m[1]), msg)],
  [/^unknown type name '([\w:]+)'/, (m, msg) => withNear(cppUndeclared(m[1]), msg)],
  [/^'(\w+)' (?:is not a member of|in namespace) 'std'|^no (?:member|type) named '(\w+)' in namespace 'std'/, (m) => {
    const name = m[1] ?? m[2];
    return CPP_HEADERS[name] ? t("ex.cppInclude", { name, header: CPP_HEADERS[name] }) : t("ex.undefinedName", { name: `std::${name}` });
  }],
  [/^'(.+?)' (?:file not found|: No such file or directory)|^(.+?): No such file or directory/, (m) => t("ex.missingHeader", { name: (m[1] ?? m[2]).replace(/[<>"]/g, "") })],
  [/^no member named '(\w+)' in '(.+?)'/, (m, msg) => withNear(t("ex.noMember", { type: m[2].replace(/std::basic_string<char.*>/, "std::string"), name: m[1] }), msg)],
  [/^'(.+?)' has no member named '(\w+)'/, (m, msg) => withNear(t("ex.noMember", { type: m[1], name: m[2] }), msg)],
  [/^expected ';'/, () => t("jx.missingSemicolon")],
  [/^expected ',' or ';' before/, () => t("jx.missingSemicolon")],
  [/^expected '}'/, () => t("ex.missingBrace")],
  [/^expected '\)'/, () => t("jx.missingParen")],
  [/^missing terminating ['"] character/, () => t("jx.unclosedString")],
  [/^too (few|many) arguments to function(?: call)?(?:, expected (\d+), have (\d+))?(?: '(.+?)')?/, (m) =>
    m[2] ? t("ex.argCountAny", { expected: m[2], got: m[3] }) : t(m[1] === "few" ? "ex.tooFewArgs" : "ex.tooManyArgsAny")],
  [/^no matching (?:function|member function) for call to '([\w:~]+)/, (m) => t("jx.wrongArgsAny", { name: m[1] })],
  [/^cannot initialize a variable of type '(.+?)' with an? (?:lvalue|rvalue) of type '(.+?)'/, (m) => t("ex.typeMismatch", { from: m[2], to: m[1] })],
  [/^invalid conversion from '(.+?)' to '(.+?)'/, (m) => t("ex.typeMismatch", { from: m[1], to: m[2] })],
  [/^cannot convert '(.+?)' to '(.+?)'/, (m) => t("ex.typeMismatch", { from: m[1], to: m[2] })],
  [/^(?:non-void function does not return a value|control reaches end of non-void function)/, () => t("ex.missingReturn")],
  [/^(?:redefinition of|redeclaration of) '(.+?)'/, (m) => t("jx.duplicateVar", { name: m[1].replace(/^\w+ /, "") })],
  [/^conflicting declaration '(.+?)'/, (m) => t("jx.duplicateVar", { name: m[1].replace(/^.*\s/, "") })],
  [/^variable '(\w+)' is uninitialized when used here|^'(\w+)' is used uninitialized/, (m) => t("jx.notInitialized", { name: m[1] ?? m[2] })],
  [/^unused variable '(\w+)'/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/^cannot assign to variable '(\w+)' with const-qualified type|^assignment of read-only variable '(\w+)'/, (m) => t("ex.constAssign", { name: m[1] ?? m[2] })],
  [/^(?:expected expression|expected primary-expression)/, () => t("ex.expectedExpr")],
  [/^expected unqualified-id/, () => t("ex.cppUnqualified")],
  [/^undefined reference to `?([^'`]+)/, (m) => (/^main$|WinMain/.test(m[1]) ? t("ex.noMain") : t("ex.linkMissing", { name: m[1] }))],
  [/^comparison of integers of different signs/, () => t("ex.signCompare")],
  [/^(?:using the result of an assignment as a condition|suggest parentheses around assignment used as truth value)/, () => t("ex.assignInIf")],
  [/^division by zero/, () => t("ex.divZero")],
];

// ---------------------------------------------------------------- JavaScript / TypeScript (tsc, tsserver, Node runtime)

const JS: Rule[] = [
  [/^ReferenceError: (\w+) is not defined/, (m) => t("ex.undefinedName", { name: m[1] })],
  // mongosh couldn't reach a MongoDB server (none is running on this computer).
  [/^Mongo\w*Error: .*(?:ECONNREFUSED|Server selection timed out|connection .* closed)/i, () => t("lang.mongoNoServer")],
  [/^(?:Cannot|Could not) find name '(\w+)'/, (m, msg) => withNear(t("ex.undefinedName", { name: m[1] }), msg)],
  [/^TypeError: Cannot read propert(?:y|ies) of (undefined|null)(?: \(reading '(.+?)'\))?/, (m) => nullMsg(m[1], m[2])],
  [/^TypeError: Cannot set propert(?:y|ies) of (undefined|null)(?: \(setting '(.+?)'\))?/, (m) => nullMsg(m[1], m[2])],
  [/^TypeError: ([\w.$]+) is not a function/, (m) => t("ex.notCallable", { name: m[1] })],
  [/^TypeError: Assignment to constant variable/, () => t("ex.constAssignAny")],
  [/^Cannot assign to '(\w+)' because it is a (?:constant|read-only property)/, (m) => t("ex.constAssign", { name: m[1] })],
  [/^(?:Error: )?Cannot find module '(.+?)'/, (m) => (/^[./]/.test(m[1]) ? t("ex.fileNotFound", { name: m[1] }) : t("ex.missingModuleNpm", { name: m[1] }))],
  [/^SyntaxError: (?:Unexpected token .* in JSON|Expected .* in JSON|.*is not valid JSON)/, () => t("ex.json")],
  [/^SyntaxError: Unexpected end of input/, () => t("ex.missingBrace")],
  [/^SyntaxError: missing \) after argument list/, () => t("jx.missingParen")],
  [/^SyntaxError: Invalid or unexpected token/, () => t("ex.jsToken")],
  [/^SyntaxError: (?:Unexpected (?:token|identifier|number|string)|missing \} after|Unexpected end of input)/, (m) => (/end of input|\}/.test(m[0]) ? t("ex.missingBrace") : t("ex.syntax"))],
  [/^SyntaxError: Identifier '(\w+)' has already been declared/, (m) => t("ex.jsRedeclare", { name: m[1] })],
  [/^RangeError: Maximum call stack size exceeded/, () => t("ex.recursion")],
  [/^Type '(.+?)' is not assignable to type '(.+?)'/, (m) => t("ex.typeMismatch", { from: m[1], to: m[2] })],
  [/^Argument of type '(.+?)' is not assignable to parameter of type '(.+?)'/, (m) => t("ex.argTypeAny", { from: m[1], to: m[2] })],
  [/^Expected (\d+(?:-\d+)?) arguments?, but got (\d+)/, (m) => t("ex.argCountAny", { expected: m[1], got: m[2] })],
  [/^Property '(\w+)' does not exist on type '(.+?)'/, (m, msg) => withNear(t("ex.noMember", { type: m[2].replace(/^".*"$/, "string"), name: m[1] }), msg)],
  [/^Property '(\w+)' is missing in type/, (m) => t("ex.missingProp", { name: m[1] })],
  [/^(?:Object|'(\w+)') is possibly '(undefined|null)'/, (m) => t("ex.possiblyEmpty", { name: m[1] ?? "This value", what: m[2] })],
  [/^Variable '(\w+)' is used before being assigned/, (m) => t("jx.notInitialized", { name: m[1] })],
  [/^Parameter '(\w+)' implicitly has an 'any' type/, (m) => t("ex.implicitAny", { name: m[1] })],
  [/^'(\w+)' is declared but (?:its value is )?never (?:read|used)/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/^Operator '(\S+)' cannot be applied to types '(.+?)' and '(.+?)'/, (m) => t("ex.operatorTypes", { op: m[1], left: m[2], right: m[3] })],
  [/^Cannot redeclare block-scoped variable '(\w+)'/, (m) => t("ex.jsRedeclare", { name: m[1] })],
  [/^Function lacks ending return statement|^Not all code paths return a value/, () => t("ex.missingReturn")],
  [/^Unreachable code detected/, () => t("jx.unreachable")],
  [/^'(.)' expected/, (m) => (m[1] === ";" ? t("jx.missingSemicolon") : m[1] === "}" ? t("ex.missingBrace") : m[1] === ")" ? t("jx.missingParen") : t("ex.missingToken", { token: m[1] }))],
  [/^Unterminated string literal/, () => t("jx.unclosedString")],
  [/^Expression expected/, () => t("ex.expectedExpr")],
];

// ---------------------------------------------------------------- Rust (rustc, rust-analyzer)

const RUST: Rule[] = [
  [/^cannot find (?:value|function|macro|type|struct) `(\w+)` in this scope/, (m, msg) => withNear(t("ex.undefinedName", { name: m[1] }), msg)],
  [/^failed to resolve: use of undeclared (?:type|crate or module) `(\w+)`/, (m) => t("ex.rustUse", { name: m[1] })],
  [/^unresolved import `(.+?)`/, (m) => t("ex.missingModuleCargo", { name: m[1].split("::")[0] })],
  [/^mismatched types/, (_m, msg, extra) => {
    // "expected `i32`, found `&str`" or the two-line form "expected type `i32`\n   found enum `Option<i32>`"
    const d = /expected (?:type )?`(.+?)`,?\s+found (?:\w+ )?(?:`(.+?)`|(\w[\w ]*))/.exec(`${msg}\n${extra}`);
    if (d && /^Option</.test(d[2] ?? "") && !/^Option</.test(d[1])) return t("ex.rustOption");
    return d ? t("ex.typeMismatch", { from: d[2] ?? d[3], to: d[1] }) : t("ex.rustMismatch");
  }],
  [/^this function takes (\d+) arguments? but (\d+) arguments? (?:was|were) supplied/, (m) => t("ex.argCountAny", { expected: m[1], got: m[2] })],
  [/^cannot assign twice to immutable variable `(\w+)`/, (m) => t("ex.rustImmutable", { name: m[1] })],
  [/^cannot borrow `(\w+)` as mutable, as it is not declared as mutable/, (m) => t("ex.rustImmutable", { name: m[1] })],
  [/^(?:borrow|use) of moved value: `(\w+)`/, (m) => t("ex.rustMoved", { name: m[1] })],
  [/^no method named `(\w+)` found for (?:\w+ )?`?(.+?)`? in the current scope/, (m, msg) => withNear(t("ex.noMember", { type: m[2], name: m[1] }), msg)],
  [/^no field `(\w+)` on type `(.+?)`/, (m) => t("ex.noMember", { type: m[2], name: m[1] })],
  [/^expected `;`/, () => t("jx.missingSemicolon")],
  // rust-analyzer's own parser: "Syntax Error: expected SEMICOLON", "expected R_PAREN", …
  [/^Syntax Error: expected (\w+)/, (m) =>
    ({ SEMICOLON: t("jx.missingSemicolon"), R_PAREN: t("jx.missingParen"), R_CURLY: t("ex.missingBrace") } as Record<string, string>)[m[1]] ??
    t("ex.missingToken", { token: ({ R_BRACK: "]", COMMA: ",", L_CURLY: "{", L_PAREN: "(" } as Record<string, string>)[m[1]] ?? m[1].toLowerCase() })],
  [/^`if` may be missing an `else` clause/, () => t("ex.rustIfElse")],
  [/^cannot add `&str` to `&str`|^cannot add `&String` to `&str`/, () => t("ex.rustStrAdd")],
  [/^`(\w+)` does not live long enough/, (m) => t("ex.rustLifetime", { name: m[1] })],
  [/^this file contains an unclosed delimiter/, () => t("ex.missingBrace")],
  [/^unterminated double quote string/, () => t("jx.unclosedString")],
  [/^unused variable: `(\w+)`/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/^unused import/, () => t("jx.unusedImport")],
  [/^used binding `(\w+)` isn't initialized|^used binding `(\w+)` is possibly-uninitialized/, (m) => t("jx.notInitialized", { name: m[1] ?? m[2] })],
  [/^`main` function not found/, () => t("ex.noMain")],
  [/^unreachable (?:statement|expression)/, () => t("jx.unreachable")],
  [/^thread '.*' panicked at .*index out of bounds/, () => t("ex.indexRange")],
  [/called `(?:Option|Result)::unwrap\(\)` on an? `Err` value: Parse(?:Int|Float)Error/, () => t("ex.parseFailed")],
  [/called `(?:Option|Result)::(?:unwrap|expect)\(\)` on an? `(None|Err)/, (m) => t("ex.rustUnwrap", { what: m[1] })],
  [/attempt to divide by zero/, () => t("ex.divZero")],
];

// ---------------------------------------------------------------- Go (go build, gopls)

const GO: Rule[] = [
  [/^undefined: (\w+)/, (m) => t("ex.undefinedName", { name: m[1] })],
  [/^declared and not used: (\w+)|^(\w+) declared (?:and|but) not used/, (m) => t("ex.goUnused", { name: m[1] ?? m[2] })],
  [/^"(.+?)" imported and not used/, (m) => t("ex.goUnusedImport", { name: m[1] })],
  [/^cannot use .+? \((?:untyped )?(\w+) (?:constant|value|variable).*?\) as (\w+) value/, (m) => t("ex.typeMismatch", { from: m[1], to: m[2] })],
  [/^not enough arguments in call to ([\w.]+)/, (m) => t("ex.tooFewArgsName", { name: m[1] })],
  [/^too many arguments in call to ([\w.]+)/, (m) => t("ex.tooManyArgsName", { name: m[1] })],
  [/^missing return/, () => t("ex.missingReturn")],
  [/^too many return values[\s\S]*\twant \(\)/, () => t("ex.goReturnNone")],
  [/^(?:too many|not enough) return values/, () => t("ex.goReturnCount")],
  [/^(\w+) redeclared in this block|^no new variables on left side of :=/, (m) => (m[1] ? t("jx.duplicateVar", { name: m[1] }) : t("ex.goNoNewVars"))],
  [/^(?:[\w.]+)\.(\w+) undefined \(type (.+?) has no field or method/, (m) => t("ex.noMember", { type: m[2], name: m[1] })],
  [/^syntax error: unexpected newline, expected (.+)/, (m) => t("ex.missingToken", { token: m[1] })],
  [/^syntax error/, () => t("ex.syntax")],
  [/^could not import (\S+)|^package (\S+) is not in std/, (m) => t("ex.missingModuleGo", { name: (m[1] ?? m[2]).replace(/"/g, "") })],
  [/^panic: runtime error: index out of range/, () => t("ex.indexRange")],
  [/^panic: runtime error: invalid memory address or nil pointer/, () => nullMsg("nil")],
  [/^panic: runtime error: integer divide by zero/, () => t("ex.divZero")],
  [/^panic: assignment to entry in nil map/, () => t("ex.goNilMap")],
  [/^panic: strconv\.(?:Atoi|Parse\w+): parsing "(.*?)": invalid syntax/, (m) => t("ex.badNumber", { value: m[1] })],
];

// ---------------------------------------------------------------- C# (csc / dotnet, csharp-ls)

const CSHARP: Rule[] = [
  [/^The name '(\w+)' does not exist in the current context/, (m) => t("ex.undefinedName", { name: m[1] })],
  [/^The type or namespace name '(\w+)' could not be found/, (m) => t("ex.csUsing", { name: m[1] })],
  [/^Cannot implicitly convert type '(.+?)' to '(.+?)'/, (m) => t("ex.typeMismatch", { from: m[1], to: m[2] })],
  [/^; expected/, () => t("jx.missingSemicolon")],
  [/^\} expected/, () => t("ex.missingBrace")],
  [/^\) expected/, () => t("jx.missingParen")],
  [/^'(.+?)': not all code paths return a value/, () => t("ex.missingReturn")],
  [/^No overload for method '(\w+)' takes (\d+) arguments/, (m) => t("jx.wrongArgsAny", { name: m[1] })],
  [/^There is no argument given that corresponds to the required parameter '(\w+)'/, (m) => t("ex.missingArgAny", { param: m[1] })],
  [/^Use of unassigned local variable '(\w+)'/, (m) => t("jx.notInitialized", { name: m[1] })],
  [/^'(.+?)' does not contain a definition for '(\w+)'/, (m) => t("ex.noMember", { type: m[1], name: m[2] })],
  [/^A local variable or function named '(\w+)' is already defined/, (m) => t("jx.duplicateVar", { name: m[1] })],
  [/^Newline in constant/, () => t("jx.unclosedString")],
  [/^An object reference is required for the non-static (?:field, method, or property) '(.+?)'/, (m) => t("jx.staticContextNoClass", { name: m[1].replace(/^.*\./, "") })],
  [/^The variable '(\w+)' is (?:declared|assigned) but (?:its value is )?never used/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/^Unreachable code detected/, () => t("jx.unreachable")],
  [/^The left-hand side of an assignment must be a variable/, () => t("ex.csNotAssignable")],
  [/^(?:Converting null literal or possible null value to non-nullable type|Cannot convert null literal to non-nullable reference type|Possible null reference assignment)/, () => t("ex.csNullable")],
  [/^(?:System\.)?NullReferenceException/, () => nullMsg("null")],
  [/^(?:System\.)?(?:IndexOutOfRangeException|ArgumentOutOfRangeException)/, () => t("ex.indexRange")],
  [/^(?:System\.)?FormatException(?:: The input string '(.*?)' was not)?/, (m) => (m[1] ? t("ex.badNumber", { value: m[1] }) : t("ex.parseFailed"))],
  [/^(?:System\.)?DivideByZeroException/, () => t("ex.divZero")],
];

// ---------------------------------------------------------------- PHP, Kotlin, Lua (common cases)

const PHP: Rule[] = [
  [/^Undefined variable '?\$?(\w+)'?/, (m) => t("ex.undefinedName", { name: "$" + m[1] })],
  [/^(?:Call to )?[Uu]ndefined function '?([\w\\]+)'?/, (m) => t("ex.undefinedName", { name: m[1] })],
  [/^Undefined (?:type|class) '?([\w\\]+)'?/, (m) => t("ex.undefinedName", { name: m[1] })],
  [/^Not enough arguments\. Expected (\d+)\. Found (\d+)/, (m) => t("ex.argCountAny", { expected: m[1], got: m[2] })],
  [/^Too many arguments\. Expected (\d+)\. Found (\d+)/, (m) => t("ex.argCountAny", { expected: m[1], got: m[2] })],
  [/^Unexpected '.*?'\. Expected '(.)'/, (m) => (m[1] === ";" ? t("jx.missingSemicolon") : m[1] === "}" ? t("ex.missingBrace") : m[1] === ")" ? t("jx.missingParen") : t("ex.missingToken", { token: m[1] }))],
  [/^Undefined method '(\w+)'/, (m) => t("ex.noMember", { type: "this class", name: m[1] })],
  [/^Syntax error: unexpected token ';'|^Syntax error: unexpected end of file/, () => t("ex.syntax")],
  [/^Syntax error/, () => t("ex.syntax")],
];
const KOTLIN: Rule[] = [
  [/^Unresolved reference:? '?(\w+)'?/, (m) => t("ex.undefinedName", { name: m[1] })],
  [/^Type mismatch: inferred type is (\S+) but (\S+) was expected/, (m) => t("ex.typeMismatch", { from: m[1], to: m[2] })],
  [/^Val cannot be reassigned/, () => t("ex.constAssignAny")],
  [/^Null can not be a value of a non-null type (\S+)/, (m) => t("ex.ktNull", { type: m[1] })],
  [/^(?:Variable|Parameter) '(\w+)' is never used/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/^The value '.*?' assigned to '(?:val|var) (\w+)/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/^Only safe \(\?\.\) or non-null asserted \(!!\.\) calls are allowed/, () => t("ex.possiblyEmpty", { name: "This value", what: "null" })],
  [/^No value passed for parameter '(\w+)'/, (m) => t("ex.missingArgAny", { param: m[1] })],
  [/^Expecting '(.)'/, (m) => (m[1] === "}" ? t("ex.missingBrace") : m[1] === ")" ? t("jx.missingParen") : t("ex.missingToken", { token: m[1] }))],
];
const LUA: Rule[] = [
  [/^Undefined global `(\w+)`/, (m) => t("ex.undefinedName", { name: m[1] })],
  [/attempt to index a nil value(?: \((?:global|local|field) '(\w+)'\))?/, (m) => nullMsg("nil", m[1])],
  [/attempt to call a nil value(?: \((?:global|local|field|method) '(\w+)'\))?/, (m) => t("ex.notCallable", { name: m[1] ?? "This" })],
  [/attempt to perform arithmetic on a (\w+) value/, (m) => t("ex.operatorTypes", { op: "+ - * /", left: m[1], right: "number" })],
  [/'(\w+)' expected(?: \(to close '(\w+)'.*)?/, (m) => (m[1] === "end" ? t("ex.luaEnd") : t("ex.missingToken", { token: m[1] }))],
  [/^Unused local `(\w+)`/, (m) => t("jx.unusedVar", { name: m[1] })],
  // lua-language-server wording
  [/^Miss(?:ed)? (?:corresponding|symbol) `end`/, () => t("ex.luaEnd")],
  [/^Missed symbol `(.+?)`/, (m) => (m[1] === ")" ? t("jx.missingParen") : m[1] === "}" ? t("ex.missingBrace") : t("ex.missingToken", { token: m[1] }))],
  [/expects a maximum of (\d+) argument\(s\) but instead it is receiving (\d+)/, (m) => t("ex.argCountAny", { expected: m[1], got: m[2] })],
  [/requires (\d+) argument\(s\) but instead it is receiving (\d+)/, (m) => t("ex.argCountAny", { expected: m[1], got: m[2] })],
  [/^Undefined field `(\w+)`/, (m) => t("ex.noMember", { type: "this table", name: m[1] })],
];

// ---------------------------------------------------------------- SQL (sqlite3 CLI, sql-language-server)

const SQL: Rule[] = [
  [/^no such table: (?:main\.)?([\w.]+)/i, (m) => t("lang.sqlNoTable", { name: m[1] })],
  [/^no such column: ([\w.]+)/i, (m) => t("lang.sqlNoColumn", { name: m[1] })],
  // MySQL's AUTO_INCREMENT (w3schools' MySQL tutorial) isn't SQLite syntax.
  [/^near "AUTO_INCREMENT": syntax error/i, () => t("lang.sqlAutoIncrement")],
  [/^near "(.+?)": syntax error/, (m) => t("lang.sqlNear", { token: m[1] })],
  [/^table [`"[]?(\w+)[`"\]]? already exists/i, (m) => t("lang.sqlTableExists", { name: m[1] })],
  [/^UNIQUE constraint failed: ([\w., ]+)/, (m) => t("lang.sqlUnique", { name: m[1] })],
  [/^NOT NULL constraint failed: ([\w.]+)/, (m) => t("lang.sqlNotNull", { name: m[1] })],
  [/^FOREIGN KEY constraint failed/, () => t("lang.sqlForeignKey")],
  [/^incomplete input/, () => t("lang.sqlIncomplete")],
  [/^table \S+ has \d+ columns but \d+ values were supplied|^\d+ values for \d+ columns|^all VALUES must have the same number of terms/, () => t("lang.sqlValueCount")],
  [/^no such function: (\w+)/i, (m) => t("lang.sqlNoFunction", { name: m[1] })],
  [/^ambiguous column name: ([\w.]+)/, (m) => t("lang.sqlAmbiguous", { name: m[1] })],
  [/^duplicate column name: /, () => t("ex.duplicateKey")],
  [/^unrecognized token: /, () => t("lang.sqlToken")],
  // sql-language-server's parser: Expected "FROM", … but "FORM" found.
  [/^Expected [\s\S]* but end of input found/, () => t("lang.sqlIncomplete")],
  [/^Expected [\s\S]* but "(.+?)" found/, (m) => t("lang.sqlNear", { token: m[1] })],
];

// ---------------------------------------------------------------- R (Rscript, languageserver + lintr)

const R: Rule[] = [
  [/object '(.+?)' not found/, (m) => t("ex.undefinedName", { name: m[1] })],
  [/could not find function "(.+?)"/, (m) => t("lang.rNoFunction", { name: m[1] })],
  [/there is no package called [‘'](.+?)[’']/, (m) => t("lang.rNoPackage", { name: m[1] })],
  [/non-numeric argument to (?:binary operator|mathematical function)/, () => t("lang.rNonNumeric")],
  [/subscript out of bounds/, () => t("ex.indexRange")],
  [/argument "(\w+)" is missing, with no default/, (m) => t("ex.missingArgAny", { param: m[1] })],
  [/unused arguments? \(/, () => t("ex.tooManyArgsAny")],
  [/missing value where TRUE\/FALSE needed|argument is of length zero/, () => t("lang.rNA")],
  [/\$ operator is invalid for atomic vectors/, () => t("lang.rDollarAtomic")],
  [/cannot open file '(.+?)': No such file/, (m) => t("ex.fileNotFound", { name: m[1] })],
  [/unexpected end of input|INCOMPLETE_STRING/, () => t("lang.rEndOfInput")],
  [/unexpected (?:symbol|string constant|numeric constant|input|'.+?'|[A-Z_]+|[a-z]+)/, () => t("lang.rUnexpected")],
  // lintr, through the R language server
  [/^no visible binding for global variable [‘'`"](.+?)[’'`"]/, (m) => t("ex.undefinedName", { name: m[1] })],
  [/^no visible global function definition for [‘'`"](.+?)[’'`"]/, (m) => t("lang.rNoFunction", { name: m[1] })],
  [/^local variable [‘'`"](.+?)[’'`"] assigned but may not be used/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/^Use <-, not =, for assignment|for assignment, not =/, () => t("lang.rAssign")],
];

// ---------------------------------------------------------------- Swift (swift / swiftc, sourcekit-lsp, runtime traps)

const SWIFT: Rule[] = [
  [/^cannot find (?:type )?'(\w+)' in scope|^use of unresolved identifier '(\w+)'/, (m, msg) => withNear(t("ex.undefinedName", { name: m[1] ?? m[2] }), msg)],
  [/^value of optional type '(.+?)' must be unwrapped/, (m) => t("lang.swiftUnwrap", { type: m[1] })],
  [/^cannot convert value of type '(.+?)' to specified type '(.+?)'/, (m) => t("ex.typeMismatch", { from: m[1], to: m[2] })],
  [/^cannot convert value of type '(.+?)' to expected argument type '(.+?)'/, (m) => t("ex.argTypeAny", { from: m[1], to: m[2] })],
  [/^cannot convert return expression of type '(.+?)' to return type '(.+?)'|^cannot assign value of type '(.+?)' to type '(.+?)'/, (m) =>
    t("ex.typeMismatch", { from: m[1] ?? m[3], to: m[2] ?? m[4] })],
  [/^cannot assign to (?:value|property): '(\w+)' is a 'let' constant/, (m) => t("lang.swiftLet", { name: m[1] })],
  [/^missing arguments? for parameters? (.+?) in call/, (m) => t("ex.missingArgAny", { param: m[1].replace(/'/g, "") })],
  [/^missing argument labels? '(.+?)' in call/, (m) => t("lang.swiftLabel", { label: m[1] })],
  [/^extraneous argument labels? '(.+?)' in call/, (m) => t("lang.swiftExtraLabel", { label: m[1] })],
  [/^extra arguments? (?:at positions? [\d, #]+ )?in call/, () => t("ex.tooManyArgsAny")],
  [/^(?:value of )?type '(.+?)' has no member '(\w+)'/, (m, msg) => withNear(t("ex.noMember", { type: m[1], name: m[2] }), msg)],
  [/^binary operator '(.+?)' cannot be applied to operands of type '(.+?)' and '(.+?)'/, (m) => t("ex.operatorTypes", { op: m[1], left: m[2], right: m[3] })],
  [/^binary operator '(.+?)' cannot be applied to two '(.+?)' operands/, (m) => t("ex.operatorTypes", { op: m[1], left: m[2], right: m[2] })],
  [/^missing return in /, () => t("ex.missingReturn")],
  [/^initialization of (?:immutable value|variable) '(\w+)' was never used|^immutable value '(\w+)' was never used|^variable '(\w+)' was written to, but never read/, (m) =>
    t("jx.unusedVar", { name: m[1] ?? m[2] ?? m[3] })],
  [/^variable '(\w+)' was never mutated/, (m) => t("lang.swiftNeverMutated", { name: m[1] })],
  [/^invalid redeclaration of '(\w+)/, (m) => t("jx.duplicateVar", { name: m[1] })],
  [/^(?:variable|constant) '(\w+)' (?:used|captured by a closure) before being initialized/, (m) => t("jx.notInitialized", { name: m[1] })],
  [/^consecutive statements on a line must be separated by ';'/, () => t("ex.pyStatements")],
  [/^cannot call value of non-function type '(.+?)'/, (m) => t("ex.notCallable", { name: m[1] })],
  [/^unterminated string literal/, () => t("jx.unclosedString")],
  [/^expected expression/, () => t("ex.expectedExpr")],
  [/^expected '(.)'/, (m) => (m[1] === "}" ? t("ex.missingBrace") : m[1] === ")" ? t("jx.missingParen") : t("ex.missingToken", { token: m[1] }))],
  // Runtime traps: "Swift/ContiguousArrayBuffer.swift:600: Fatal error: Index out of range"
  [/^(?:Fatal error: )?(?:Index out of range|Array index is out of range|String index is out of bounds)/, () => t("ex.indexRange")],
  [/^(?:Fatal error: )?Unexpectedly found nil while (?:implicitly )?unwrapping/, () => t("lang.swiftNilUnwrap")],
  [/^(?:Fatal error: )?Division by zero/, () => t("ex.divZero")],
];

// ---------------------------------------------------------------- Ruby (ruby runtime, ruby-lsp / Prism / RuboCop)

/** "nil", "main:Object", "an instance of String", "\"abc\":String" → the receiver's kind. */
function rubyReceiver(s: string): string {
  const r = s.replace(/^an instance of /, "").trim();
  return r.includes(":") ? r.slice(r.lastIndexOf(":") + 1) : r;
}

const RUBY: Rule[] = [
  [/undefined local variable or method [`'‘](\w+[?!]?)['’] for/, (m, msg) => withNear(t("ex.undefinedName", { name: m[1] }), msg)],
  [/undefined method [`'‘](.+?)['’] for (?:nil\b|.+?:NilClass)/, (m) => t("ex.nullAccess", { what: "nil", name: m[1] })],
  [/undefined method [`'‘](.+?)['’] for (.+)$/, (m, msg) => {
    const recv = rubyReceiver(m[2]);
    return recv === "main" || recv === "Object"
      ? withNear(t("ex.undefinedName", { name: m[1] }), msg)
      : withNear(t("ex.noMember", { type: recv, name: m[1] }), msg);
  }],
  [/wrong number of arguments \(given (\d+), expected ([\d.+]+)\)/, (m) => t("ex.argCountAny", { expected: m[2], got: m[1] })],
  [/uninitialized constant ([\w:]+)/, (m) => t("lang.rubyConst", { name: m[1] })],
  [/unexpected end-of-input|expected an `end` to close|expecting (?:'end'|`end'|keyword_end|end-of-input)|missing `end`/, () => t("lang.rubyEnd")],
  [/String can't be coerced into (?:Integer|Float)|no implicit conversion of (?:Integer|Float) into String/, () => t("lang.rubyStrNum")],
  [/divided by 0/, () => t("ex.divZero")],
  [/cannot load such file -- ([\w/.-]+)/, (m) => t("lang.rubyGem", { name: m[1].split("/")[0] })],
  [/stack level too deep/, () => t("ex.recursion")],
  [/invalid value for (?:Integer|Float)\(\): "(.*)"/, (m) => t("ex.badNumber", { value: m[1] })],
  [/unterminated string meets end of file/, () => t("jx.unclosedString")],
  // RuboCop (through ruby-lsp)
  [/Useless assignment to variable - `(\w+)`/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/^syntax errors? found|^syntax error|^unexpected /, () => t("ex.syntax")],
];

// ---------------------------------------------------------------- XML (LemMinX / Xerces well-formedness)

const XML: Rule[] = [
  [/^The element type "(.+?)" must be terminated by the matching end-tag/, (m) => t("lang.xmlEndTag", { name: m[1] })],
  [/^The end-tag for element type "(.+?)" must end with a '>' delimiter/, () => t("ex.missingToken", { token: ">" })],
  [/^Element type "(.+?)" must be followed by either attribute specifications, ">" or "\/>"/, () => t("ex.missingToken", { token: "> or />" })],
  [/^XML document structures must start and end within the same entity/, () => t("lang.xmlUnclosed")],
  [/^Premature end of file|^Root element is missing/, () => t("lang.xmlPremature")],
  [/^The markup in the document following the root element must be well-formed|^Content is not allowed in trailing section/, () => t("lang.xmlOneRoot")],
  [/^Content is not allowed in prolog|^The markup in the document preceding the root element must be well-formed/, () => t("lang.xmlProlog")],
  [/^The processing instruction target matching "\[xX\]\[mM\]\[lL\]" is not allowed/, () => t("lang.xmlDeclFirst")],
  [/^Open quote is expected for attribute "(.+?)"/, (m) => t("lang.xmlQuote", { name: m[1] })],
  [/^Attribute "(.+?)" was already specified for element/, (m) => t("lang.xmlDupAttr", { name: m[1] })],
  [/^Attribute name "(.+?)" associated with an element type ".+?" must be followed by the ' = ' character/, (m) => t("lang.xmlAttrEq", { name: m[1] })],
  [/^The value of attribute ".+?" .*must not contain the '<' character|^The content of elements must consist of well-formed character data or markup/, () => t("lang.xmlLt")],
  [/^The reference to entity ".+?" must end with the ';' delimiter|^The entity name must immediately follow the '&'/, () => t("lang.xmlAmp")],
  [/^The entity "(.+?)" was referenced, but not declared/, (m) => t("lang.xmlEntity", { name: m[1] })],
];

/** Wording shared by many tools, used when the language's own rules have no match. */
const GENERIC: Rule[] = [
  [/^'?(\w+)'? is not defined/, (m) => t("ex.undefinedName", { name: m[1] })],
  [/^(?:undefined|undeclared) (?:variable|identifier|name):? '?(\w+)'?/i, (m) => t("ex.undefinedName", { name: m[1] })],
  [/^(?:missing|expected) ['"`]?;['"`]?/i, () => t("jx.missingSemicolon")],
  [/^unterminated string/i, () => t("jx.unclosedString")],
  [/division by zero|divide by zero/i, () => t("ex.divZero")],
  [/^unused (?:variable|local)[: ]+['"`]?(\w+)/i, (m) => t("jx.unusedVar", { name: m[1] })],
];

// ---------------------------------------------------------------- CSS, JSON, YAML, Dockerfile

// ---------------------------------------------------------------- Shell (ShellCheck via bash-language-server)

const SHELL: Rule[] = [
  [/^Remove spaces around = to assign/, () => t("ex.shSpacesAssign")],
  [/^(\w+) is referenced but not assigned/, (m) => t("ex.shUnset", { name: m[1] })],
  [/^Double quote to prevent globbing and word splitting/, () => t("ex.shQuote")],
  [/^Use \.\/\*glob\* or -- \*glob\*/, () => t("ex.shGlobDash")],
  [/^Use 'cd \.\.\. \|\| exit'/, () => t("ex.shCd")],
  [/^read without -r/, () => t("ex.shReadR")],
  [/^Literal carriage return/, () => t("ex.shCRLF")],
  [/^(\w+) appears unused/, (m) => t("jx.unusedVar", { name: m[1] })],
  [/^Couldn't parse this|^Expected 'fi'|^Couldn't find 'fi'/, () => t("ex.syntax")],
];

const DATA: Rule[] = [
  // CSS (vscode-css-language-server)
  [/^Unknown property: '([\w-]+)'/, (m, msg) => withNear(t("ex.cssUnknownProp", { name: m[1] }), msg)],
  [/^semi-colon expected/, () => t("jx.missingSemicolon")],
  [/^colon expected/, () => t("ex.missingToken", { token: ":" })],
  [/^\} expected/, () => t("ex.missingBrace")],
  [/^\{ expected/, () => t("ex.missingToken", { token: "{" })],
  [/^property value expected/, () => t("ex.cssValue")],
  [/^at-rule or selector expected/, () => t("ex.cssSelector")],
  [/^Unknown at rule @([\w-]+)/, (m) => t("ex.cssUnknownProp", { name: "@" + m[1] })],
  // Sass compiler (dart-sass, run with npx sass)
  [/^Undefined variable/, () => t("lang.sassUndefinedVar")],
  [/^Undefined mixin/, () => t("lang.sassUndefinedMixin")],
  [/^Can't find stylesheet to import/, () => t("lang.sassImport")],
  [/^Inconsistent indentation|^Expected (?:spaces|tabs)|^Nothing may be indented/, () => t("lang.sassIndent")],
  [/^expected "(.)"/, (m) => (m[1] === ";" ? t("jx.missingSemicolon") : m[1] === "}" ? t("ex.missingBrace") : m[1] === ")" ? t("jx.missingParen") : t("ex.missingToken", { token: m[1] }))],
  [/^expected selector|^Expected identifier/, () => t("ex.cssSelector")],
  // JSON (vscode-json-language-server)
  [/^Trailing comma/, () => t("ex.jsonTrailingComma")],
  [/^Property keys must be doublequoted|^Strings must be doublequoted|^Invalid string character/, () => t("ex.jsonQuotes")],
  [/^Expected comma/, () => t("ex.missingToken", { token: "," })],
  [/^Duplicate object key/, () => t("ex.duplicateKey")],
  [/^(?:Value expected|Expected a JSON object, array or literal|End of file expected|Colon expected)/, () => t("ex.json")],
  // YAML (yaml-language-server)
  [/^Map keys must be unique/, () => t("ex.duplicateKey")],
  [/^(?:A block sequence may not be used as an implicit map key|Implicit keys need to be on a single line|Implicit map keys need to be followed by map values|Nested mappings are not allowed in compact mappings|All mapping items must start at the same column|Bad indentation)/, () => t("ex.yamlIndent")],
  [/^Tabs are not allowed|^Plain value cannot start with a tab/i, () => t("ex.yamlIndent")],
  // Dockerfile (dockerfile-language-server)
  [/^(\w+) requires (?:at least|exactly) (\w+) arguments?/, (m) => t("ex.dockerArgs", { cmd: m[1], n: m[2] })],
  [/^Invalid (?:containerPort|port|proto): (.+)/, (m) => t("ex.dockerPort", { value: m[1] })],
  [/^Unknown instruction: (\w+)/, (m) => t("ex.dockerInstruction", { name: m[1] })],
  [/^No source image provided with `FROM`/, () => t("ex.dockerFrom")],
];

const RULES: Record<Exclude<ExplainLang, "java">, Rule[]> = {
  python: PYTHON, cpp: CPP, js: JS, rust: RUST, go: GO, csharp: CSHARP, php: PHP, kotlin: KOTLIN, lua: LUA, shell: SHELL,
  sql: SQL, r: R, swift: SWIFT, ruby: RUBY, xml: XML, data: DATA, other: [],
};

/** A plain-language explanation of an error message, or undefined when there is no rule for it. */
export function explain(lang: ExplainLang, message: string, extra = ""): string | undefined {
  if (lang === "java") return explainJava(message, extra);
  // Strip tool prefixes ("error: ", "error[E0308]: ", "TS2322: ", "Error CS0103: ") and trailing junk.
  const msg = message.trim().replace(/^(?:fatal )?error(?:\[\w+\])?:\s*/i, "").replace(/^(?:TS|CS)\d+:\s*/, "").replace(/\s*\[[\w-]+\]$/, "").replace(/\s*\(fix available\)$/, "").replace(/\.$/, "");
  // clangd capitalises compiler messages ("Use of undeclared identifier"); the rules use compiler spelling.
  const variants = /^[A-Z][a-z]/.test(msg) ? [msg, msg[0].toLowerCase() + msg.slice(1)] : [msg];
  for (const v of variants) {
    for (const [re, fn] of [...RULES[lang], ...GENERIC]) {
      const m = re.exec(v);
      if (m) return fn(m, v, extra);
    }
  }
  return undefined;
}

/** Parser errors that tend to come in clusters on one line (only the first gets a real explanation). */
const SYNTAX = /^(?:Syntax error|expected |Expected |'.' expected|SyntaxError|syntax error)/;

/** A type the compiler doesn't know (usually a missing #include): the rest of that declaration can't be understood. */
const UNKNOWN_TYPE = /^(?:no (?:member|template) named '\w+' in namespace|unknown type name|use of undeclared identifier 'std')/i;
/** Errors that an unknown type earlier on the same line typically drags along (e.g. the variable name in `std::vector<int> v;`). */
const AFTER_UNKNOWN_TYPE = /^(?:use of undeclared identifier|expected )/i;

/** Explain one file's diagnostics together; knock-on errors on an already-explained line are marked follow-on. */
export function explainAll(lang: ExplainLang, diags: { message: string; severity?: number; range: { start: { line: number; character?: number } } }[]): (string | undefined)[] {
  const syntaxLines = new Set<number>();
  // line -> column of the first unknown-type error on it
  const unknownType = new Map<number, number>();
  for (const d of diags) {
    if (!UNKNOWN_TYPE.test(d.message)) continue;
    const { line, character = 0 } = d.range.start;
    unknownType.set(line, Math.min(character, unknownType.get(line) ?? Infinity));
  }
  const followOn = t("jx.followOn");
  const said = new Set<string>(); // "line|explanation" already shown once
  return diags.map((d) => {
    const isSyntax = SYNTAX.test(d.message);
    const line = d.range.start.line;
    const typeCol = unknownType.get(line);
    if (typeCol !== undefined && (d.range.start.character ?? 0) > typeCol && AFTER_UNKNOWN_TYPE.test(d.message)) return followOn;
    if (isSyntax && syntaxLines.has(line)) return followOn;
    if (isSyntax) syntaxLines.add(line);
    const why = explain(lang, d.message);
    // The same explanation twice on one line (two servers, or one mistake reported several ways).
    // Hints (severity 4) only echo a real error (rustc's "value moved here" notes), so they don't count.
    if (why && why !== followOn && d.severity !== 4) {
      if (said.has(`${line}|${why}`)) return followOn;
      said.add(`${line}|${why}`);
    }
    return why;
  });
}

// ---------------------------------------------------------------- program output ("What went wrong")

export interface RunError {
  file?: string;
  line?: number;
  message: string;
  explain: string;
}

const baseName = (p: string) => p.split(/[\\/]/).pop() ?? p;

/**
 * Find compiler errors and uncaught runtime errors in a run's output (javac, gcc/clang, MSVC,
 * rustc, tsc, go, swift, dotnet, Python tracebacks, Node stack traces, sqlite3, Rscript, Ruby,
 * Sass, mongosh) and explain each one. `runFile` is the file that was run: tools that print no
 * file name (sqlite3, Rscript) point at it, and it tells apart output that looks alike.
 */
export function parseRunErrors(text: string, runFile?: string): RunError[] {
  const runExt = /\.([^.\\/]+)$/.exec(runFile ?? "")?.[1]?.toLowerCase() ?? "";
  const hint = runFile ? explainLang(runFile) : "other";
  // Rscript ends every uncaught error with "Execution halted".
  const isR = hint === "r" || /^Execution halted\r?$/m.test(text);
  /** A file name printed by a tool, as the run file's full path when it is the same file. */
  const own = (f: string) => (runFile && baseName(f).toLowerCase() === baseName(runFile).toLowerCase() ? runFile : f);
  const out: RunError[] = [];
  const seen = new Set<string>();
  const add = (lang: ExplainLang, message: string, file?: string, line?: number, extra = "") => {
    const why = explain(lang, message, extra);
    const key = `${file}:${line}:${message}`;
    if (!why || seen.has(key)) return;
    seen.add(key);
    out.push({ file, line, message, explain: why });
  };
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    let m: RegExpExecArray | null;
    // sqlite3: "Parse error near line 3: no such table: users", "Runtime error near line 5: UNIQUE constraint failed: t.id (19)",
    // older versions "Error: near line 3: …".
    if (
      (hint === "sql" || /^(?:(?:Parse|Runtime) error|Error:) near line \d+:/.test(l)) &&
      (m = /^(?:Parse error|Runtime error|Error)(?::? near line (\d+))?: (?:in prepare, )?(?:stepping, )?(.+?)(?: \(\d+\))?$/.exec(l))
    ) {
      add("sql", m[2], hint === "sql" ? runFile : undefined, m[1] ? Number(m[1]) : undefined);
      continue;
    }
    // Rscript: "Error in f(x) : message" or "Error: message"; a long one continues on the next line.
    if (isR && (m = /^Error(?: in .+?)? ?: ?(.*)$/.exec(l))) {
      const msg = m[1].trim() || (lines[i + 1] ?? "").trim();
      add("r", msg, hint === "r" ? runFile : undefined);
      continue;
    }
    // Sass: "Error: Undefined variable." then a code box and "    style.scss 5:10  root stylesheet".
    if ((m = /^Error: (.+)$/.exec(l)) && (runExt === "scss" || runExt === "sass" || /^\s*╷/.test(lines[i + 1] ?? ""))) {
      const loc = lines.slice(i + 1, i + 16).map((x) => /^\s+(\S+\.(?:scss|sass|css))\s+(\d+):\d+\s/.exec(x)).find(Boolean);
      add("data", m[1], loc ? own(loc[1]) : runFile, loc ? Number(loc[2]) : undefined);
      continue;
    }
    // Swift runtime trap: "main/main.swift:5: Fatal error: …" (stdlib frames: "Swift/Array.swift:418: Fatal error: …"),
    // or the older "Fatal error: …: file main.swift, line 5".
    if ((m = /^(?:(.+?\.swift):(\d+): )?Fatal error: (.+?)(?:: file (.+?\.swift), line (\d+))?$/.exec(l))) {
      const f = m[4] ?? m[1];
      const mine = f && !/^Swift\//.test(f);
      add("swift", `Fatal error: ${m[3]}`, mine ? own(f) : hint === "swift" ? runFile : undefined, mine ? Number(m[5] ?? m[2]) : undefined);
      continue;
    }
    // Ruby: "main.rb:3:in '<main>': undefined local variable or method 'x' for main (NameError)"
    if ((m = /^(.+?\.rb):(\d+):in [`'].*?': (.+?)(?: \([A-Z][\w:]*\))?$/.exec(l))) {
      add("ruby", m[3], own(m[1]), Number(m[2]));
      continue;
    }
    // Ruby syntax errors: "main.rb:5: syntax error, unexpected end-of-input, expecting 'end'" (old parser), or
    // Prism's "main.rb:5: syntax errors found (SyntaxError)" followed by "> 5 | …" and "    | ^ message".
    if ((m = /^(.+?\.rb):(\d+): (.+)$/.exec(l))) {
      let msg = m[3];
      let lineNo = Number(m[2]);
      if (/syntax errors? found/.test(msg)) {
        for (let j = i + 1; j < Math.min(lines.length, i + 30); j++) {
          const src = /^>\s*(\d+)\s*\|/.exec(lines[j]);
          if (src) lineNo = Number(src[1]);
          const caret = /^\s*\|\s*\^+\s*(.+)$/.exec(lines[j]);
          if (caret) {
            msg = caret[1];
            break;
          }
        }
      }
      add("ruby", msg.replace(/^syntax error, /, "").replace(/ \(SyntaxError\)$/, ""), own(m[1]), lineNo);
      continue;
    }
    // mongosh: "MongoNetworkError: connect ECONNREFUSED 127.0.0.1:27017"
    if ((m = /^(?:Uncaught )?(Mongo\w*Error: .+)$/.exec(l))) {
      add("js", m[1], hint === "js" ? runFile : undefined);
      continue;
    }
    // javac: File.java:12: error: message (+ detail lines)
    if ((m = /^(.+?\.java):(\d+): error: (.+)$/.exec(l))) {
      let extra = "";
      for (let j = i + 1; j < lines.length && !/^\S.*?:\d+: (?:error|warning):/.test(lines[j]) && !/^\d+ errors?$/.test(lines[j]); j++) extra += lines[j] + "\n";
      add("java", m[3], m[1], Number(m[2]), extra);
      continue;
    }
    // gcc / clang / go / swift: file:line:col: [fatal] error: message   (go has no "error:" word)
    if ((m = /^(.+?\.(?:c|cc|cpp|cxx|h|hpp|hh|go|swift)):(\d+):(?:\d+:)? (?:(?:fatal )?error: )?(.+)$/.exec(l)) && !/^(?:warning|note):|^undefined reference/.test(m[3])) {
      add(explainLang(m[1]), m[3], m[1], Number(m[2]));
      continue;
    }
    // MSVC / tsc / dotnet: file(line,col): error CODE: message
    if ((m = /^(.+?\.(\w+))\((\d+)(?:,\d+)?\): (?:fatal )?error (?:[A-Z]+\d+): (.+?)(?: \[.+\])?$/.exec(l))) {
      add(explainLang(m[1]), m[4], m[1], Number(m[3]));
      continue;
    }
    // linker: undefined reference to `foo'
    if ((m = /undefined reference to `([^']+)'/.exec(l))) {
      add("cpp", `undefined reference to \`${m[1]}'`);
      continue;
    }
    // rustc: error[E0425]: message  /  --> src/main.rs:6:20
    if ((m = /^error(?:\[E\d+\])?: (.+)$/.exec(l)) && !/^aborting due to|^could not compile/.test(m[1])) {
      const loc = /^\s*--> (.+?):(\d+):\d+/.exec(lines[i + 1] ?? "");
      let extra = "";
      for (let j = i + 1; j < lines.length && lines[j].trim() !== ""; j++) extra += `${lines[j]}\n`;
      add("rust", m[1], loc?.[1], loc ? Number(loc[2]) : undefined, extra);
      continue;
    }
    // Java: Exception in thread "main" java.lang.X: message, then "\tat Main.main(Main.java:5)".
    // The first frame without a module prefix ("java.base/…") is the student's own code.
    if ((m = /^Exception in thread "[^"]+" ([\w.$]+(?:Exception|Error))(?:: (.*))?$/.exec(l))) {
      const at = lines.slice(i + 1, i + 40).map((x) => /^\s+at (?![\w.]+\/)[\w.$<>]+\((\w+\.java):(\d+)\)/.exec(x)).find(Boolean);
      add("java", m[2] ? `${m[1]}: ${m[2]}` : m[1], at?.[1], at ? Number(at[2]) : undefined);
      continue;
    }
    if (/^Error: Main method not found in class/.test(l)) {
      add("java", l.trim());
      continue;
    }
    // Rust panic: thread 'main' panicked at src/main.rs:4:5:\nmessage  (newer: thread 'main' (1234) panicked …)
    if ((m = /^thread '[^']*'(?: \(\d+\))? panicked at (.+?):(\d+):\d+:?$/.exec(l))) {
      add("rust", `thread 'main' panicked at ${lines[i + 1] ?? ""}`, m[1], Number(m[2]));
      continue;
    }
    // Go panic
    if ((m = /^panic: (.+)$/.exec(l))) {
      const loc = lines.slice(i + 1).map((x) => /^\s+(.+?\.go):(\d+)/.exec(x)).find(Boolean);
      add("go", `panic: ${m[1]}`, loc?.[1], loc ? Number(loc[2]) : undefined);
      continue;
    }
    // Python traceback: the last "File …, line N" before the final "XError: message" line.
    if (/^Traceback \(most recent call last\):|^\s+File ".+", line \d+/.test(l)) {
      let file: string | undefined;
      let lineNo: number | undefined;
      let j = i;
      for (; j < lines.length; j++) {
        const f = /^\s*File "(.+?)", line (\d+)/.exec(lines[j]);
        if (f && !/[\\/]lib[\\/]|<frozen /.test(f[1])) [file, lineNo] = [f[1], Number(f[2])];
        if (/^[A-Za-z_][\w.]*(?:Error|Exception|Interrupt|Exit)\b/.test(lines[j])) break;
      }
      if (j < lines.length) add("python", lines[j].trim(), file, lineNo);
      i = j;
      continue;
    }
    // Node: "C:\app\x.js:3" + code + caret, then "TypeError: …"; or an error line followed by "    at …(file:line:col)".
    if ((m = /^((?:[A-Za-z]:)?[^:\s][^:]*\.[cm]?[jt]sx?):(\d+)$/.exec(l))) {
      for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
        if (/^(?:\w*Error|Error)\b.*: /.test(lines[j])) {
          add("js", lines[j].trim(), m[1], Number(m[2]));
          i = j;
          break;
        }
      }
      continue;
    }
    if (/^(?:Uncaught )?(?:ReferenceError|TypeError|RangeError|SyntaxError|Error): /.test(l)) {
      const at = lines.slice(i + 1, i + 6).map((x) => /\((.+?\.[cm]?[jt]sx?):(\d+):\d+\)|at ([^\s()]+?\.[cm]?[jt]sx?):(\d+):\d+/.exec(x)).find(Boolean);
      add("js", l.replace(/^Uncaught /, "").trim(), at?.[1] ?? at?.[3], at ? Number(at[2] ?? at[4]) : undefined);
      continue;
    }
    // .NET unhandled exception
    if ((m = /^Unhandled exception\. ([\w.]+Exception): (.+)$/.exec(l))) {
      const at = lines.slice(i + 1, i + 6).map((x) => / in (.+?\.cs):line (\d+)/.exec(x)).find(Boolean);
      add("csharp", `${m[1].replace(/^System\./, "")}: ${m[2]}`, at?.[1], at ? Number(at[2]) : undefined);
    }
  }
  return out;
}
