// Code-aware spell checker: checks comments and strings, and splits identifiers
// (camelCase / PascalCase / snake_case) into words. Typos get an Info squiggle;
// Ctrl+. offers corrections and "Add to dictionary".
import { monaco } from "./monacoSetup";
import { getState, subscribe } from "./store";
import type NSpell from "nspell";

const OWNER = "spell";
const MAX_LINES = 5000;

// Common developer words the English dictionary doesn't know.
const DEV_WORDS = `
println printf sysout syserr systrace args argv argc util utils impl init config configs async await json yaml toml xml html css scss
http https url urls uri uris api apis enum enums bool boolean stdout stdin stderr regex regexp lambda lambdas javadoc jdk jre jvm junit
maven gradle todo fixme dto dtos uuid kotlin typescript javascript npm npx pnpm src lib libs dir dirs tmp temp param params func funcs std
iostream struct structs tuple tuples namespace namespaces const enum metadata middleware runtime runtimes localhost hostname username
usernames filename filenames filepath pathname dirname basename readonly getter getters setter setters webview websocket websockets
frontend backend fullstack refactor refactoring refactored repo repos github gitlab git commit commits rebase dockerfile docker kubernetes
kubectl deps dev devs auth oauth jwt cors csrf sql nosql postgres postgresql mysql sqlite mongodb redis graphql grpc protobuf rpc ipc tcp
lang href src rel alt utf ifndef endif pragma iostream cout cin endl stdio printf scanf pipefail setlocal cfg udp dns cdn ssl tls ssh scp ftp smtp cpu gpu ram ssd os linux unix macos ios android jsx tsx vite webpack rollup babel eslint prettier
nodejs deno bun rustc cargo clippy rustup crate crates gopls golang dotnet csharp clangd cmake makefile stdlib malloc calloc realloc
sizeof typedef typeof instanceof nullable nonnull nullptr noexcept constexpr inline mutex mutexes semaphore async iterator iterators
iterable iterables enumerable hashmap hashset treemap arraylist linkedlist deque deques bytecode classpath classloader jar jars javac
javafx swing awt servlet servlets spring springboot hibernate lombok mockito jackson gson slf4j logback log4j assertj hamcrest testng
stacktrace stacktraces stringbuilder tostring hashcode equals println arraycopy varargs autoboxing unboxing generics subclass subclasses
superclass superclasses subtype subtypes supertype polymorphism encapsulation inheritance instantiate instantiation deserialize
deserialization serializer deserializer serializable unmarshal marshal mutable immutable mutability idempotent boilerplate codebase
callback callbacks closure closures coroutine coroutines goroutine goroutines threadpool multithreaded multithreading concurrency
async sync syncing unsync tokenizer tokenize tokenized lexer parser parsers ast bytecodes checksum checksums hash hashes hashing
utf ascii unicode charset encoding decoding base64 hex endian bitwise bitmask bitset boolean booleans int ints uint float floats
double doubles char chars varchar str strs arr obj objs elem elems idx len max min avg sqrt abs pow rand ctx req res resp cfg env envs
prev next curr cur temp val vals var vars ptr ptrs ref refs addr buf bufs msg msgs err errs exc ex num nums cnt fn fns cb cbs
txt csv tsv pdf png jpg jpeg svg gif ico webp mp3 mp4 wav exe dll lib vm vms vscode intellij eclipse netbeans ide ides cli gui ui ux
dropdown dropdowns checkbox checkboxes textarea tooltip tooltips navbar sidebar sidebars toolbar toolbars statusbar titlebar
viewport viewports minimap codicon codicons monaco tauri xterm pty conpty lsp jdtls pyright workspace workspaces gitignore localstorage
sessionstorage indexeddb fetch axios cors href src alt rel noopener noreferrer onclick onload stylesheet stylesheets keyframes
puirkle unindent dedent indent indents whitespace linter linters lint linting formatter formatters autocomplete autocompletion
autosave autoformat autofix codelens codelenses breakpoint breakpoints debugger debuggers subprocess subprocesses stdio`;

let spell: NSpell | null = null;
let loading: Promise<NSpell> | null = null;
const devWords = new Set(DEV_WORDS.split(/\s+/).filter(Boolean).map((w) => w.toLowerCase()));
const userWords = new Set<string>(loadUserWords());
const cache = new Map<string, boolean>();
const watched = new Set<monaco.editor.ITextModel>();
const timers = new WeakMap<monaco.editor.ITextModel, number>();

function loadUserWords(): string[] {
  try {
    return JSON.parse(localStorage.getItem("puirkle.words") || "[]");
  } catch {
    return [];
  }
}

function loadDictionary(): Promise<NSpell> {
  if (spell) return Promise.resolve(spell);
  if (!loading) {
    loading = Promise.all([
      import("nspell"),
      import("dictionary-en/index.aff?raw"),
      import("dictionary-en/index.dic?raw"),
    ]).then(([ns, aff, dic]) => {
      const factory = (ns as any).default ?? ns;
      spell = factory(aff.default, dic.default) as NSpell;
      return spell;
    });
  }
  return loading;
}

function isKnown(word: string): boolean {
  const lower = word.toLowerCase();
  const hit = cache.get(lower);
  if (hit !== undefined) return hit;
  const ok = devWords.has(lower) || userWords.has(lower) || !!spell?.correct(word) || !!spell?.correct(lower);
  cache.set(lower, ok);
  return ok;
}

/** Split "getUserName_v2" / "HTTPServer" / "snake_case" into words with their offsets. */
function splitIdentifier(text: string, base: number, out: { word: string; start: number }[]) {
  const re = /[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push({ word: m[0], start: base + m.index });
}

/** Words from free text (comments, strings), skipping URLs, paths, hex and tokens with digits. */
function splitText(text: string, base: number, out: { word: string; start: number }[]) {
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const tok = m[0];
    if (/^[a-z]+:\/\//i.test(tok) || /[\\/]/.test(tok) && /\w[\\/]\w/.test(tok) || /\w\.\w+\.\w/.test(tok) && /[a-z]\.[a-z]/.test(tok) && tok.includes("@")) continue;
    if (/^(0x)?[0-9a-f]{6,}$/i.test(tok)) continue;
    const parts = /[A-Za-z0-9_']+/g;
    let p: RegExpExecArray | null;
    while ((p = parts.exec(tok))) {
      if (/\d/.test(p[0])) continue;
      splitIdentifier(p[0].replace(/'s$/, "").replace(/'/g, ""), base + m.index + p.index, out);
    }
  }
}

function checkModel(model: monaco.editor.ITextModel) {
  if (model.isDisposed()) return;
  if (!getState().settings.spellCheck || !spell) {
    monaco.editor.setModelMarkers(model, OWNER, []);
    return;
  }
  const lang = model.getLanguageId();
  const lineCount = Math.min(model.getLineCount(), MAX_LINES);
  const text = model.getValueInRange(new monaco.Range(1, 1, lineCount, model.getLineMaxColumn(lineCount)));
  const proseOnly = lang === "plaintext" || lang === "markdown";
  const tokenLines = proseOnly ? null : monaco.editor.tokenize(text, lang);
  const lines = text.split("\n");
  const markers: monaco.editor.IMarkerData[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const words: { word: string; start: number }[] = [];
    if (proseOnly) {
      splitText(line, 0, words);
    } else {
      const toks = tokenLines![i] ?? [];
      for (let t = 0; t < toks.length; t++) {
        const start = toks[t].offset;
        const end = t + 1 < toks.length ? toks[t + 1].offset : line.length;
        const type = toks[t].type;
        const seg = line.slice(start, end);
        if (!seg.trim()) continue;
        if (type.includes("comment") || type.includes("string")) splitText(seg, start, words);
        else if ((type.includes("identifier") || type.startsWith("type") || type === "" || type.startsWith("variable") || type.startsWith("tag") || type.startsWith("attribute")) && !type.includes("keyword")) splitIdentifier(seg, start, words);
      }
    }
    for (const { word, start } of words) {
      if (word.length < 4) continue;
      if (word === word.toUpperCase()) continue; // acronyms
      if (isKnown(word)) continue;
      markers.push({
        severity: monaco.MarkerSeverity.Info,
        message: `"${word}" is not in the dictionary`,
        source: "Spell",
        startLineNumber: i + 1,
        startColumn: start + 1,
        endLineNumber: i + 1,
        endColumn: start + 1 + word.length,
      });
      if (markers.length > 1000) break;
    }
    if (markers.length > 1000) break;
  }
  monaco.editor.setModelMarkers(model, OWNER, markers);
}

function schedule(model: monaco.editor.ITextModel, delay: number) {
  clearTimeout(timers.get(model));
  timers.set(
    model,
    window.setTimeout(() => {
      if (!getState().settings.spellCheck) return checkModel(model);
      void loadDictionary().then(() => checkModel(model));
    }, delay),
  );
}

/** Start spell-checking a model (first check right away, then 600 ms after edits). */
export function watchSpelling(model: monaco.editor.ITextModel) {
  if (watched.has(model)) return;
  watched.add(model);
  const sub = model.onDidChangeContent(() => schedule(model, 600));
  model.onWillDispose(() => {
    sub.dispose();
    clearTimeout(timers.get(model));
    watched.delete(model);
  });
  schedule(model, 50);
}

export function respellAll() {
  for (const m of watched) schedule(m, 0);
}

export function addWord(word: string) {
  const w = word.toLowerCase();
  userWords.add(w);
  cache.set(w, true);
  try {
    localStorage.setItem("puirkle.words", JSON.stringify([...userWords].sort()));
  } catch { /* ignore */ }
  respellAll();
}

function matchCase(original: string, suggestion: string): string {
  if (original === original.toUpperCase()) return suggestion.toUpperCase();
  if (original[0] === original[0].toUpperCase()) return suggestion[0].toUpperCase() + suggestion.slice(1);
  return suggestion;
}

let actionsRegistered = false;
let lastSpellCheck = getState().settings.spellCheck;

/** Ctrl+. quick fixes for spelling markers, plus re-checking when the setting toggles. */
export function registerSpellActions() {
  if (actionsRegistered) return;
  actionsRegistered = true;
  monaco.editor.registerCommand("puirkle.spell.addWord", (_accessor, word: string) => addWord(word));
  monaco.languages.registerCodeActionProvider("*", {
    provideCodeActions(model, range) {
      const markers = monaco.editor
        .getModelMarkers({ resource: model.uri, owner: OWNER })
        .filter((m) => monaco.Range.areIntersectingOrTouching(range, m));
      const actions: monaco.languages.CodeAction[] = [];
      for (const m of markers.slice(0, 3)) {
        const word = model.getValueInRange(m);
        const suggestions = spell ? spell.suggest(word).slice(0, 5) : [];
        suggestions.forEach((s, i) => {
          const text = matchCase(word, s);
          actions.push({
            title: `Change "${word}" to "${text}"`,
            kind: "quickfix",
            isPreferred: i === 0,
            diagnostics: [m],
            edit: { edits: [{ resource: model.uri, versionId: model.getVersionId(), textEdit: { range: m, text } }] },
          });
        });
        actions.push({
          title: `Add "${word}" to dictionary`,
          kind: "quickfix",
          diagnostics: [m],
          command: { id: "puirkle.spell.addWord", title: "Add to dictionary", arguments: [word] },
        });
      }
      return { actions, dispose() {} };
    },
  });
  subscribe(() => {
    const now = getState().settings.spellCheck;
    if (now !== lastSpellCheck) {
      lastSpellCheck = now;
      respellAll();
    }
  });
}
