// Headless check of the SQL, R, Swift, Ruby, XML, Sass, mongosh and pip-name explanation rules: language-server
// messages through explainAll() and program output through parseRunErrors(). Run from the repo root:
//   npx rolldown tests/explain-languages.check.ts --file node_modules/.cache/explain-check.mjs --platform node --format esm && node node_modules/.cache/explain-check.mjs
import { explainAll, explainLang, parseRunErrors } from "../src/explain";

let pass = 0;
let fail = 0;
function ok(cond: boolean, label: string, got?: unknown) {
  if (cond) pass++;
  else {
    fail++;
    console.log(`FAIL ${label}${got !== undefined ? `\n     got: ${JSON.stringify(got)}` : ""}`);
  }
}

// ---- explainLang mapping
const langs: [string, string][] = [
  ["query.sql", "sql"], ["sql", "sql"], ["mysql", "sql"], ["pgsql", "sql"], ["sql-language-server", "sql"],
  ["analysis.R", "r"], ["r", "r"], ["main.swift", "swift"], ["sourcekit-lsp", "swift"], ["app.rb", "ruby"], ["ruby-lsp", "ruby"],
  ["note.xml", "xml"], ["lemminx", "xml"], ["style.sass", "data"], ["style.scss", "data"], ["App.vue", "js"], ["vue", "js"],
  ["shop.mongodb.js", "js"], ["main.py", "python"],
];
for (const [x, want] of langs) ok(explainLang(x) === want, `explainLang(${x}) = ${want}`, explainLang(x));

// ---- language-server / compiler messages: [lang id or file, message, expected fragment of the explanation]
const diag: [string, string, string][] = [
  // SQLite (sqlite3 sqlite3_errmsg texts) and sql-language-server parser
  ["sql", "no such table: Customers", "no table called Customers"],
  ["sql", "no such column: Contry", "no column called Contry"],
  ["sql", 'near "SELEC": syntax error', "near SELEC"],
  ["sql", 'near "AUTO_INCREMENT": syntax error', "INTEGER PRIMARY KEY"],
  ["sql", "table Customers already exists", "DROP TABLE IF EXISTS Customers"],
  ["sql", "UNIQUE constraint failed: Customers.CustomerID", "Customers.CustomerID must be different"],
  ["sql", "NOT NULL constraint failed: Customers.CustomerName", "Customers.CustomerName must have a value"],
  ["sql", "FOREIGN KEY constraint failed", "doesn't exist"],
  ["sql", "incomplete input", "isn't finished"],
  ["sql", "table Customers has 4 columns but 3 values were supplied", "number of values"],
  ["sql", "3 values for 4 columns", "number of values"],
  ["sql", "no such function: NOW", "function called NOW"],
  ["sql", "ambiguous column name: CustomerID", "Orders.CustomerID"],
  ["sql", "unrecognized token: \"'Berlin\"", "closing quote"],
  ["sql", 'Expected "FROM", "WHERE", or end of input but "FORM" found.', "near FORM"],
  // R (Rscript / R parser / lintr via languageserver)
  ["r", "object 'x' not found", "Nothing called x"],
  ["r", 'could not find function "mean2"', "function called mean2"],
  ["r", "unexpected symbol", "didn't expect"],
  ["r", "unexpected '}'", "didn't expect"],
  ["r", "unexpected end of input", "still open"],
  ["r", "non-numeric argument to binary operator", "as.numeric"],
  ["r", "subscript out of bounds", "position doesn't exist"],
  ["r", "there is no package called ‘dplyr’", 'install.packages("dplyr")'],
  ["r", 'argument "y" is missing, with no default', "value for y"],
  ["r", "missing value where TRUE/FALSE needed", "TRUE or FALSE"],
  ["r", "$ operator is invalid for atomic vectors", "plain vector"],
  ["r", "no visible binding for global variable ‘total’", "Nothing called total"],
  ["r", "no visible global function definition for ‘summarise’", "function called summarise"],
  ["r", "local variable ‘tmp’ assigned but may not be used", "tmp is given a value"],
  ["r", "Use <-, not =, for assignment.", "use <-"],
  // Swift (swiftc diagnostics / sourcekit-lsp)
  ["swift", "cannot find 'x' in scope", "Nothing called x"],
  ["swift", "cannot find type 'Strin' in scope", "Nothing called Strin"],
  ["swift", "cannot convert value of type 'String' to specified type 'Int'", "type String, but type Int"],
  ["swift", "cannot convert value of type 'Int' to expected argument type 'String'", "type Int, but the function needs type String"],
  ["swift", "missing argument for parameter 'name' in call", "value for name"],
  ["swift", "missing argument for parameter #1 in call", "value for #1"],
  ["swift", "missing argument label 'name:' in call", "label name:"],
  ["swift", "extraneous argument label 'name:' in call", "Remove the label name:"],
  ["swift", "extra argument in call", "Too many values"],
  ["swift", "value of optional type 'Int?' must be unwrapped to a value of type 'Int'", "optional (Int?)"],
  ["swift", "cannot assign to value: 'total' is a 'let' constant", "total is a let constant"],
  ["swift", "value of type 'String' has no member 'size'", "String has nothing called size"],
  ["swift", "binary operator '+' cannot be applied to operands of type 'String' and 'Int'", "+ can't be used between String and Int"],
  ["swift", "missing return in global function expected to return 'Int'", "return statement"],
  ["swift", "initialization of immutable value 'unused' was never used; consider replacing with assignment to '_' or removing it", "unused is given a value"],
  ["swift", "variable 'count' was never mutated; consider changing to 'let' constant", "count never changes"],
  ["swift", "consecutive statements on a line must be separated by ';'", "Two statements"],
  ["swift", "expected '}' at end of brace statement", "closing brace"],
  ["swift", "Fatal error: Index out of range", "position doesn't exist"],
  ["swift", "Fatal error: Unexpectedly found nil while unwrapping an Optional value", "used ! on a value that was nil"],
  // Ruby (runtime messages without the "(NameError)" class, Prism, RuboCop)
  ["ruby", "undefined local variable or method 'x' for main", "Nothing called x"],
  ["ruby", "undefined local variable or method `x' for main:Object", "Nothing called x"],
  ["ruby", "undefined method 'upcase' for nil", "nil (empty), so it has no upcase"],
  ["ruby", "undefined method `upcase' for nil:NilClass", "nil (empty), so it has no upcase"],
  ["ruby", "undefined method 'lenght' for an instance of String", "String has nothing called lenght"],
  ["ruby", "undefined method 'greet' for main", "Nothing called greet"],
  ["ruby", "syntax error, unexpected end-of-input, expecting 'end'", "An end is missing"],
  ["ruby", "unexpected end-of-input, assuming it is closing the parent top level context", "An end is missing"],
  ["ruby", "expected an `end` to close the `def` statement", "An end is missing"],
  ["ruby", "wrong number of arguments (given 2, expected 1)", "needs 1 values, but got 2"],
  ["ruby", "uninitialized constant Foo", "doesn't know Foo"],
  ["ruby", "String can't be coerced into Integer", ".to_s"],
  ["ruby", "no implicit conversion of Integer into String", ".to_s"],
  ["ruby", "divided by 0", "divided by zero"],
  ["ruby", "cannot load such file -- colorize", "gem install colorize"],
  ["ruby", "Lint/UselessAssignment: Useless assignment to variable - `y`.", "y is given a value"],
  // XML (LemMinX diagnostics = Xerces messages)
  ["xml", 'The element type "to" must be terminated by the matching end-tag "</to>".', "<to> tag is never closed"],
  ["xml", "XML document structures must start and end within the same entity.", "ends before everything is closed"],
  ["xml", "Premature end of file.", "empty or ends too early"],
  ["xml", "The markup in the document following the root element must be well-formed.", "only one root element"],
  ["xml", "Content is not allowed in prolog.", "text before the first tag"],
  ["xml", 'The processing instruction target matching "[xX][mM][lL]" is not allowed.', "very first thing"],
  ["xml", 'Open quote is expected for attribute "id" associated with an  element type  "note".', 'id="value"'],
  ["xml", 'Attribute "id" was already specified for element "note".', "id is written twice"],
  ["xml", 'Attribute name "checked" associated with an element type "input" must be followed by the \' = \' character.', "checked needs ="],
  ["xml", "The content of elements must consist of well-formed character data or markup.", "&lt;"],
  ["xml", "The reference to entity \"b\" must end with the ';' delimiter.", "&amp;"],
  ["xml", "The entity name must immediately follow the '&' in the entity reference.", "&amp;"],
  ["xml", 'The entity "nbsp" was referenced, but not declared.', "&nbsp;"],
  ["xml", 'The end-tag for element type "to" must end with a \'>\' delimiter.', ">"],
  ["xml", 'Element type "note" must be followed by either attribute specifications, ">" or "/>".', "> or />"],
  // Sass (dart-sass messages) through the data rules
  ["style.scss", "Undefined variable.", "variable doesn't exist"],
  ["style.scss", "Undefined mixin.", "mixin doesn't exist"],
  ["style.scss", "Can't find stylesheet to import.", "can't be found"],
  ["style.scss", 'expected ";".', "semicolon"],
  ["style.sass", "Inconsistent indentation, expected 2 spaces.", "indentation"],
  // mongosh
  ["shop.mongodb.js", "MongoNetworkError: connect ECONNREFUSED 127.0.0.1:27017", "couldn't connect to a MongoDB server"],
  ["shop.mongodb.js", "MongoServerSelectionError: Server selection timed out after 2000 ms", "couldn't connect to a MongoDB server"],
  // Python pip names
  ["python", "ModuleNotFoundError: No module named 'sklearn'", "pip install scikit-learn"],
  ["python", "ModuleNotFoundError: No module named 'cv2'", "pip install opencv-python"],
  ["python", "ModuleNotFoundError: No module named 'PIL'", "pip install pillow"],
  ["python", "ModuleNotFoundError: No module named 'django'", "pip install django"],
  ["python", "ModuleNotFoundError: No module named 'numpy'", "pip install numpy"],
  ["python", "ModuleNotFoundError: No module named 'pandas'", "pip install pandas"],
  ["python", "ModuleNotFoundError: No module named 'scipy'", "pip install scipy"],
  ["python", 'Import "sklearn.linear_model" could not be resolved', "pip install scikit-learn"],
  ["python", 'Import "django.db" could not be resolved', "pip install django"],
];
diag.forEach(([l, message, want], i) => {
  const [got] = explainAll(explainLang(l), [{ message, severity: 1, range: { start: { line: i, character: 0 } } }]);
  ok(!!got && got.includes(want), `${l}: ${message}  ->  …${want}…`, got);
});

// ---- program output ("What went wrong")
type RunCase = { name: string; file?: string; out: string; want: { file?: string; line?: number; has: string }[] };
const runs: RunCase[] = [
  {
    name: "sqlite3 3.4x parse + runtime errors",
    file: "C:\\school\\shop.sql",
    out: [
      "Parse error near line 3: no such table: Custmers",
      "  SELECT * FROM Custmers;",
      "                ^--- error here",
      "Runtime error near line 7: UNIQUE constraint failed: Customers.CustomerID (19)",
      "Parse error near line 9: near \"SELEC\": syntax error",
    ].join("\n"),
    want: [
      { file: "C:\\school\\shop.sql", line: 3, has: "no table called Custmers" },
      { file: "C:\\school\\shop.sql", line: 7, has: "must be different" },
      { file: "C:\\school\\shop.sql", line: 9, has: "near SELEC" },
    ],
  },
  {
    name: "older sqlite3: Error: near line N",
    out: "Error: near line 2: table Customers already exists",
    want: [{ line: 2, has: "already exists" }],
  },
  {
    name: "Rscript: object not found",
    file: "C:\\school\\stats.R",
    out: "Error: object 'x' not found\nExecution halted",
    want: [{ file: "C:\\school\\stats.R", has: "Nothing called x" }],
  },
  {
    name: "Rscript: error in call",
    file: "C:\\school\\stats.R",
    out: 'Error in mean2(ages) : could not find function "mean2"\nExecution halted',
    want: [{ has: "function called mean2" }],
  },
  {
    name: "Rscript: wrapped message",
    file: "C:\\school\\stats.R",
    out: 'Error in x + "a" : non-numeric argument to binary operator\nExecution halted',
    want: [{ has: "as.numeric" }],
  },
  {
    name: "Rscript: parse error",
    file: "C:\\school\\stats.R",
    out: 'Error: unexpected symbol in "print(x y"\nExecution halted',
    want: [{ has: "didn't expect" }],
  },
  {
    name: "swift compile error",
    file: "C:\\school\\main.swift",
    out: "C:\\school\\main.swift:3:7: error: cannot find 'nmae' in scope\nprint(nmae)\n      ^~~~",
    want: [{ file: "C:\\school\\main.swift", line: 3, has: "Nothing called nmae" }],
  },
  {
    name: "swift runtime trap in the stdlib",
    file: "C:\\school\\main.swift",
    out: "Swift/ContiguousArrayBuffer.swift:600: Fatal error: Index out of range",
    want: [{ file: "C:\\school\\main.swift", has: "position doesn't exist" }],
  },
  {
    name: "swift runtime trap in own code",
    file: "C:\\school\\main.swift",
    out: "main/main.swift:5: Fatal error: Unexpectedly found nil while unwrapping an Optional value",
    want: [{ file: "C:\\school\\main.swift", line: 5, has: "nil" }],
  },
  {
    name: "ruby 3.4 NameError",
    file: "C:\\school\\app.rb",
    out: "C:/school/app.rb:3:in '<main>': undefined local variable or method 'x' for main (NameError)",
    want: [{ file: "C:\\school\\app.rb", line: 3, has: "Nothing called x" }],
  },
  {
    name: "ruby 3.x NoMethodError on nil",
    out: "app.rb:5:in `<main>': undefined method `upcase' for nil:NilClass (NoMethodError)",
    want: [{ file: "app.rb", line: 5, has: "no upcase" }],
  },
  {
    name: "ruby ArgumentError",
    out: "app.rb:1:in 'greet': wrong number of arguments (given 2, expected 1) (ArgumentError)\n\tfrom app.rb:4:in '<main>'",
    want: [{ file: "app.rb", line: 1, has: "needs 1 values, but got 2" }],
  },
  {
    name: "ruby old parser syntax error",
    out: "app.rb:6: syntax error, unexpected end-of-input, expecting 'end'",
    want: [{ file: "app.rb", line: 6, has: "An end is missing" }],
  },
  {
    name: "ruby Prism syntax error",
    out: [
      "app.rb: --> app.rb",
      "app.rb:5: syntax errors found (SyntaxError)",
      "  3 |   puts \"hi\"",
      "  4 | ",
      "> 5 | ",
      "    | ^ unexpected end-of-input, assuming it is closing the parent top level context",
    ].join("\n"),
    want: [{ file: "app.rb", line: 5, has: "An end is missing" }],
  },
  {
    name: "dart-sass error with location",
    file: "C:\\site\\css\\style.scss",
    out: ["Error: Undefined variable.", "  ╷", "5 │   color: $main-colr;", "  │          ^^^^^^^^^^", "  ╵", "  style.scss 5:10  root stylesheet"].join("\n"),
    want: [{ file: "C:\\site\\css\\style.scss", line: 5, has: "variable doesn't exist" }],
  },
  {
    name: "dart-sass missing semicolon",
    file: "C:\\site\\style.scss",
    out: ['Error: expected ";".', "  ╷", "3 │   color: red", "  │             ^", "  ╵", "  style.scss 3:13  root stylesheet"].join("\n"),
    want: [{ line: 3, has: "semicolon" }],
  },
  {
    name: "mongosh no server",
    file: "C:\\school\\shop.mongodb.js",
    out: "MongoNetworkError: connect ECONNREFUSED 127.0.0.1:27017",
    want: [{ has: "couldn't connect" }],
  },
  {
    name: "python missing package with another pip name",
    out: 'Traceback (most recent call last):\n  File "C:\\school\\ml.py", line 1, in <module>\n    import sklearn\nModuleNotFoundError: No module named \'sklearn\'',
    want: [{ file: "C:\\school\\ml.py", line: 1, has: "pip install scikit-learn" }],
  },
  {
    // Regression: Node errors still go to the JS rules, not R/Sass/SQLite.
    name: "node ReferenceError unchanged",
    file: "C:\\web\\index.js",
    out: "C:\\web\\index.js:2\nconsole.log(y);\n            ^\n\nReferenceError: y is not defined\n    at Object.<anonymous> (C:\\web\\index.js:2:13)",
    want: [{ file: "C:\\web\\index.js", line: 2, has: "Nothing called y" }],
  },
];
for (const c of runs) {
  const got = parseRunErrors(c.out, c.file);
  ok(got.length === c.want.length, `${c.name}: ${c.want.length} error(s)`, got);
  c.want.forEach((w, i) => {
    const g = got[i];
    ok(!!g && g.explain.includes(w.has), `${c.name} #${i + 1}: explains …${w.has}…`, g);
    if (w.file !== undefined) ok(g?.file === w.file, `${c.name} #${i + 1}: file ${w.file}`, g?.file);
    if (w.line !== undefined) ok(g?.line === w.line, `${c.name} #${i + 1}: line ${w.line}`, g?.line);
  });
}

console.log(`\n${pass} passed, ${fail} failed`);
if (fail) process.exit(1);
