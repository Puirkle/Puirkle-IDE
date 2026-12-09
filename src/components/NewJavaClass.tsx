// Eclipse-style "New Java Class" wizard: one form for source folder, package, name, kind,
// modifiers, superclass, interfaces and method stubs (public static void main, constructor).
import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../i18n";

export type JavaKind = "class" | "interface" | "enum" | "record" | "annotation" | "test";

export interface NewJavaClassResult {
  srcFolder: string;
  pkg: string;
  name: string;
  kind: JavaKind;
  access: "public" | "package";
  isAbstract: boolean;
  isFinal: boolean;
  superclass: string;
  interfaces: string[];
  main: boolean;
  constructor: boolean;
  comments: boolean;
}

export interface NewJavaClassInit {
  srcFolders: { label: string; path: string }[];
  srcFolder: string;
  pkg: string;
  name?: string;
  /** Names already taken in a package folder: returns true when <pkg>/<name>.java exists. */
  exists: (srcFolder: string, pkg: string, name: string) => Promise<boolean>;
  /** Default for the main-method box (on when the project has no main class yet). */
  mainDefault: boolean;
}

const JAVA_KEYWORDS = new Set(
  "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null var record yield sealed permits".split(" "),
);
const IDENT = /^[A-Za-z_$][\w$]*$/;

function checkName(name: string): { error?: string; warning?: string } {
  if (!name) return { error: t("njc.err.nameEmpty") };
  if (name.endsWith(".java")) return { error: t("njc.err.nameDotJava") };
  if (!IDENT.test(name)) return { error: t("njc.err.nameInvalid") };
  if (JAVA_KEYWORDS.has(name)) return { error: t("njc.err.nameKeyword") };
  if (!/^[A-Z]/.test(name)) return { warning: t("njc.warn.nameLower") };
  return {};
}

function checkPackage(pkg: string): { error?: string; warning?: string } {
  if (!pkg) return { warning: t("njc.warn.defaultPackage") };
  const parts = pkg.split(".");
  if (parts.some((p) => !IDENT.test(p) || JAVA_KEYWORDS.has(p))) return { error: t("njc.err.packageInvalid") };
  if (parts.some((p) => /[A-Z]/.test(p))) return { warning: t("njc.warn.packageUpper") };
  return {};
}

const KINDS: { id: JavaKind; icon: string; key: Parameters<typeof t>[0] }[] = [
  { id: "class", icon: "symbol-class", key: "njc.kind.class" },
  { id: "interface", icon: "symbol-interface", key: "njc.kind.interface" },
  { id: "enum", icon: "symbol-enum", key: "njc.kind.enum" },
  { id: "record", icon: "symbol-structure", key: "njc.kind.record" },
  { id: "annotation", icon: "symbol-key", key: "njc.kind.annotation" },
  { id: "test", icon: "beaker", key: "njc.kind.test" },
];

const PREFS = "puirkle.newJavaClass";
function loadPrefs(): Partial<NewJavaClassResult> {
  try {
    return JSON.parse(localStorage.getItem(PREFS) ?? "{}");
  } catch {
    return {};
  }
}

export function NewJavaClassDialog({ init, done }: { init: NewJavaClassInit; done: (v: NewJavaClassResult | null) => void }) {
  const prefs = useMemo(loadPrefs, []);
  const [srcFolder, setSrcFolder] = useState(init.srcFolder);
  const [pkg, setPkg] = useState(init.pkg);
  const [name, setName] = useState(init.name ?? "");
  const [kind, setKind] = useState<JavaKind>("class");
  const [access, setAccess] = useState<"public" | "package">("public");
  const [isAbstract, setAbstract] = useState(false);
  const [isFinal, setFinal] = useState(false);
  const [superclass, setSuperclass] = useState("java.lang.Object");
  const [interfaces, setInterfaces] = useState("");
  const [main, setMain] = useState(prefs.main ?? init.mainDefault);
  const [ctor, setCtor] = useState(prefs.constructor ?? false);
  const [comments, setComments] = useState(prefs.comments ?? false);
  const [taken, setTaken] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    nameRef.current?.focus();
    nameRef.current?.select();
  }, []);
  useEffect(() => {
    let live = true;
    if (!IDENT.test(name)) return setTaken(false);
    void init.exists(srcFolder, pkg, name).then((x) => live && setTaken(x));
    return () => {
      live = false;
    };
  }, [srcFolder, pkg, name]); // eslint-disable-line react-hooks/exhaustive-deps

  const isClass = kind === "class";
  const canMain = kind === "class" || kind === "enum" || kind === "record" || kind === "interface";
  const nameCheck = checkName(name);
  const pkgCheck = checkPackage(pkg);
  const error = nameCheck.error ?? pkgCheck.error ?? (taken ? t("njc.err.exists") : undefined);
  const warning = !error ? nameCheck.warning ?? pkgCheck.warning : undefined;

  const finish = () => {
    if (error) return;
    const result: NewJavaClassResult = {
      srcFolder,
      pkg: pkg.trim(),
      name: name.trim(),
      kind,
      access,
      isAbstract: isClass && isAbstract,
      isFinal: isClass && isFinal && !isAbstract,
      superclass: isClass ? superclass.trim() : "",
      interfaces: interfaces.split(",").map((s) => s.trim()).filter(Boolean),
      main: canMain && main,
      constructor: isClass && ctor,
      comments,
    };
    localStorage.setItem(PREFS, JSON.stringify({ main, constructor: ctor, comments }));
    done(result);
  };

  return (
    <div
      className="overlay-backdrop modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && done(null)}
      onKeyDown={(e) => {
        if (e.key === "Escape") done(null);
        if (e.key === "Enter" && !(e.target instanceof HTMLButtonElement)) {
          e.preventDefault();
          finish();
        }
      }}
    >
      <form className="modal njc" role="dialog" aria-labelledby="njc-title" onSubmit={(e) => (e.preventDefault(), finish())}>
        <header className="njc-head">
          <i className="codicon codicon-symbol-class" />
          <div>
            <h2 id="njc-title">{t("njc.title")}</h2>
            <p className={`njc-status ${error && name.trim() ? "err" : warning ? "warn" : ""}`} role="status">
              {(name.trim() ? error : undefined) ?? warning ?? t("njc.subtitle")}
            </p>
          </div>
        </header>

        <div className="njc-grid">
          <label htmlFor="njc-src">{t("njc.sourceFolder")}</label>
          <select id="njc-src" value={srcFolder} onChange={(e) => setSrcFolder(e.target.value)}>
            {init.srcFolders.map((f) => (
              <option key={f.path} value={f.path}>
                {f.label}
              </option>
            ))}
          </select>

          <label htmlFor="njc-pkg">{t("njc.package")}</label>
          <input id="njc-pkg" value={pkg} spellCheck={false} placeholder={t("njc.defaultPackage")} onChange={(e) => setPkg(e.target.value.trim())} />

          <label htmlFor="njc-name">{t("njc.name")}</label>
          <input id="njc-name" ref={nameRef} value={name} spellCheck={false} placeholder="Customer" onChange={(e) => setName(e.target.value.trim())} />

          <span className="njc-label">{t("njc.kind")}</span>
          <div className="njc-kinds" role="radiogroup" aria-label={t("njc.kind")}>
            {KINDS.map((k) => (
              <button
                type="button"
                key={k.id}
                role="radio"
                aria-checked={kind === k.id}
                className={`njc-kind ${kind === k.id ? "on" : ""}`}
                onClick={() => setKind(k.id)}
              >
                <i className={`codicon codicon-${k.icon}`} />
                {t(k.key)}
              </button>
            ))}
          </div>

          {kind !== "test" && (
            <>
              <span className="njc-label">{t("njc.modifiers")}</span>
              <div className="njc-row">
                <label className="njc-check">
                  <input type="radio" name="njc-access" checked={access === "public"} onChange={() => setAccess("public")} />
                  public
                </label>
                <label className="njc-check">
                  <input type="radio" name="njc-access" checked={access === "package"} onChange={() => setAccess("package")} />
                  package
                </label>
                <span className="njc-sep" />
                <label className={`njc-check ${!isClass ? "off" : ""}`}>
                  <input type="checkbox" disabled={!isClass} checked={isClass && isAbstract} onChange={(e) => (setAbstract(e.target.checked), e.target.checked && setFinal(false))} />
                  abstract
                </label>
                <label className={`njc-check ${!isClass ? "off" : ""}`}>
                  <input type="checkbox" disabled={!isClass} checked={isClass && isFinal} onChange={(e) => (setFinal(e.target.checked), e.target.checked && setAbstract(false))} />
                  final
                </label>
              </div>
            </>
          )}

          {isClass && (
            <>
              <label htmlFor="njc-super">{t("njc.superclass")}</label>
              <input id="njc-super" value={superclass} spellCheck={false} onChange={(e) => setSuperclass(e.target.value)} />
            </>
          )}

          {kind !== "annotation" && kind !== "test" && (
            <>
              <label htmlFor="njc-ifaces">{kind === "interface" ? t("njc.extendsInterfaces") : t("njc.interfaces")}</label>
              <input id="njc-ifaces" value={interfaces} spellCheck={false} placeholder="Comparable<Customer>, java.io.Serializable" onChange={(e) => setInterfaces(e.target.value)} />
            </>
          )}

          <span className="njc-label">{t("njc.stubs")}</span>
          <div className="njc-col">
            <label className={`njc-check ${!canMain ? "off" : ""}`}>
              <input type="checkbox" disabled={!canMain} checked={canMain && main} onChange={(e) => setMain(e.target.checked)} />
              <code>public static void main(String[] args)</code>
            </label>
            <label className={`njc-check ${!isClass ? "off" : ""}`}>
              <input type="checkbox" disabled={!isClass} checked={isClass && ctor} onChange={(e) => setCtor(e.target.checked)} />
              {t("njc.constructor")}
            </label>
            <label className="njc-check">
              <input type="checkbox" checked={comments} onChange={(e) => setComments(e.target.checked)} />
              {t("njc.comments")}
            </label>
          </div>
        </div>

        <div className="modal-buttons">
          <button type="button" className="btn" onClick={() => done(null)}>
            {t("njc.cancel")}
          </button>
          <button type="submit" className="btn primary" disabled={!!error}>
            {t("njc.finish")}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Java source for the wizard's choices. Fully qualified types become imports (java.lang is implicit). */
export function javaSource(r: NewJavaClassResult): { text: string; cursorLine: number } {
  const imports = new Set<string>();
  const simple = (type: string) => {
    const base = type.replace(/<.*$/, "").trim();
    if (base.includes(".")) {
      if (!/^java\.lang\.[A-Z][\w$]*$/.test(base)) imports.add(base);
      return type.slice(base.lastIndexOf(".") + 1);
    }
    return type;
  };
  const ext = r.superclass && r.superclass !== "java.lang.Object" && r.superclass !== "Object" ? simple(r.superclass) : "";
  const ifaces = r.interfaces.map(simple);
  const mods = [r.access === "public" ? "public" : "", r.isAbstract ? "abstract" : "", r.isFinal ? "final" : ""].filter(Boolean).join(" ");
  const pre = mods ? mods + " " : "";
  const doc = (text: string, indent = "") => (r.comments ? `${indent}/**\n${indent} * ${text}\n${indent} */\n` : "");
  const mainStub = `    public static void main(String[] args) {\n        \n    }\n`;
  const body: string[] = [];
  let decl = "";
  switch (r.kind) {
    case "class":
      decl = `${pre}class ${r.name}${ext ? ` extends ${ext}` : ""}${ifaces.length ? ` implements ${ifaces.join(", ")}` : ""}`;
      if (r.constructor) body.push(`${doc(`Creates a new ${r.name}.`, "    ")}    public ${r.name}() {\n${ext ? "        super();\n" : ""}    }\n`);
      if (r.main) body.push(`${doc("Program entry point.", "    ")}${mainStub}`);
      break;
    case "interface":
      decl = `${pre}interface ${r.name}${ifaces.length ? ` extends ${ifaces.join(", ")}` : ""}`;
      if (r.main) body.push(`${doc("Program entry point.", "    ")}${mainStub}`);
      break;
    case "enum":
      decl = `${pre}enum ${r.name}${ifaces.length ? ` implements ${ifaces.join(", ")}` : ""}`;
      body.push("    ;\n");
      if (r.main) body.push(`${doc("Program entry point.", "    ")}${mainStub}`);
      break;
    case "record":
      decl = `${pre}record ${r.name}()${ifaces.length ? ` implements ${ifaces.join(", ")}` : ""}`;
      if (r.main) body.push(`${doc("Program entry point.", "    ")}${mainStub}`);
      break;
    case "annotation":
      decl = `${pre}@interface ${r.name}`;
      break;
    case "test":
      imports.add("org.junit.jupiter.api.Test");
      decl = `class ${r.name}`;
      body.push(`    @Test\n    void test() {\n        \n    }\n`);
      break;
  }
  let text = r.pkg ? `package ${r.pkg};\n\n` : "";
  if (imports.size) text += [...imports].sort().map((i) => `import ${i};`).join("\n") + "\n";
  if (r.kind === "test") text += "\nimport static org.junit.jupiter.api.Assertions.*;\n";
  if (imports.size || r.kind === "test") text += "\n";
  text += doc(r.kind === "test" ? `Tests for ${r.name.replace(/Tests?$/, "")}.` : `${r.name}.`);
  text += `${decl} {\n`;
  text += body.length ? "\n" + body.join("\n") : "\n";
  text += "}\n";
  // Put the cursor inside main (or the test, or the empty body).
  const lines = text.split("\n");
  const target = r.main ? lines.findIndex((l) => l.includes("static void main")) + 1 : r.kind === "test" ? lines.findIndex((l) => l.includes("void test()")) + 1 : lines.findIndex((l) => l.endsWith("{")) + 1;
  return { text, cursorLine: target + 1 };
}
