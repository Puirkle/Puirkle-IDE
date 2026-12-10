// Per-server settings: sensible defaults so every language works with zero configuration.
import { getState } from "../store";

/** The Python the Pyright language server should use (the project's .venv when it has one). */
let lspPythonPath: string | undefined;
export function setLspPythonPath(p: string | undefined) {
  const changed = p !== lspPythonPath;
  lspPythonPath = p;
  return changed;
}

export function serverSettings(id: string): any {
  const st = getState();
  const s = st.settings;
  switch (id) {
    case "jdtls":
      return {
        java: {
          home: null,
          autobuild: { enabled: true },
          maxConcurrentBuilds: 2,
          import: { maven: { enabled: true }, gradle: { enabled: true, wrapper: { enabled: true } }, exclusions: ["**/node_modules/**", "**/.metadata/**", "**/archetype-resources/**", "**/META-INF/maven/**"] },
          configuration: {
            updateBuildConfiguration: "automatic",
            runtimes: st.jdks.map((j, i) => ({
              name: `JavaSE-${j.major <= 8 ? "1." + j.major : j.major}`,
              path: j.home,
              default: s.javaHome ? j.home === s.javaHome : i === 0,
            })).filter((r, i, arr) => arr.findIndex((x) => x.name === r.name) === i),
          },
          format: { enabled: true, onType: { enabled: true }, insertSpaces: true, tabSize: s.tabSize },
          saveActions: { organizeImports: false },
          cleanup: { actionsOnSave: [] },
          completion: {
            enabled: true,
            guessMethodArguments: "insertBestGuessedArguments",
            favoriteStaticMembers: [
              "org.junit.jupiter.api.Assertions.*", "org.junit.Assert.*", "org.mockito.Mockito.*",
              "java.util.Objects.requireNonNull", "java.util.Objects.requireNonNullElse",
            ],
            importOrder: ["#", "java", "javax", "org", "com", ""],
            postfix: { enabled: true },
            chain: { enabled: true },
          },
          signatureHelp: { enabled: true, description: { enabled: true } },
          contentProvider: { preferred: "fernflower" },
          inlayHints: { parameterNames: { enabled: s.inlayHints ? "literals" : "none" } },
          referencesCodeLens: { enabled: false },
          implementationsCodeLens: { enabled: false },
          sources: { organizeImports: { starThreshold: 99, staticStarThreshold: 99 } },
          codeGeneration: { generateComments: false, useBlocks: true, toString: { codeStyle: "STRING_CONCATENATION" } },
          errors: { incompleteClasspath: { severity: "warning" } },
          compile: { nullAnalysis: { mode: "automatic" } },
          eclipse: { downloadSources: true },
          maven: { downloadSources: true },
          symbols: { includeSourceMethodDeclarations: true },
          ...javaProjectSettings(),
        },
      };
    case "pyright":
      return { python: { ...(lspPythonPath ? { pythonPath: lspPythonPath } : {}), analysis: { autoImportCompletions: true, typeCheckingMode: "basic", autoSearchPaths: true, useLibraryCodeForTypes: true, diagnosticMode: "openFilesOnly" } } };
    case "rust-analyzer":
      return { "rust-analyzer": { checkOnSave: true, check: { command: "check" }, inlayHints: { enable: s.inlayHints } } };
    case "json":
      return { json: { validate: { enable: true }, format: { enable: true } } };
    case "html":
      return { html: { format: { enable: true } } };
    case "css":
      return { css: { validate: true }, scss: { validate: true }, less: { validate: true } };
    case "yaml":
      return { yaml: { validate: true, hover: true, completion: true, format: { enable: true }, schemaStore: { enable: true } } };
    case "typescript":
      return {
        typescript: { inlayHints: { parameterNames: { enabled: s.inlayHints ? "literals" : "none" } } },
        javascript: { inlayHints: { parameterNames: { enabled: s.inlayHints ? "literals" : "none" } } },
      };
    default:
      return {};
  }
}

/**
 * Classpath for folders jdtls can't import by itself (no Maven/Gradle/Eclipse files): source folders and
 * jars detected here or imported from IntelliJ / NetBeans / VS Code / BlueJ project files. Eclipse projects
 * are left alone because jdtls reads .project/.classpath natively.
 */
function javaProjectSettings(): any {
  const p = getState().project;
  if (!p) return {};
  const managed = p.kinds.some((k) => k === "maven" || k === "gradle") || (p.imported_from ?? []).includes("Eclipse");
  if (managed) return {};
  const imp = p.imported;
  const sourcePaths = p.java_src_dirs.filter((d) => d && d !== ".");
  const project: any = {
    referencedLibraries: [...new Set(["lib/**/*.jar", ...(p.libraries ?? []).map((l) => l.replace(/\\/g, "/"))])],
  };
  if (sourcePaths.length) project.sourcePaths = sourcePaths;
  if (imp?.output_dir) project.outputPath = imp.output_dir;
  return { project };
}

export function initOptions(id: string, _root: string): any {
  switch (id) {
    case "jdtls":
      return {
        settings: serverSettings("jdtls"),
        bundles: [],
        extendedClientCapabilities: {
          classFileContentsSupport: true,
          progressReportProvider: true,
          overrideMethodsPromptSupport: false,
          hashCodeEqualsPromptSupport: false,
          advancedOrganizeImportsSupport: false,
          generateToStringPromptSupport: false,
          advancedGenerateAccessorsSupport: false,
          generateConstructorsPromptSupport: false,
          generateDelegateMethodsPromptSupport: false,
          advancedExtractRefactoringSupport: false,
          moveRefactoringSupport: false,
          clientHoverProvider: false,
          clientDocumentSymbolProvider: false,
          gradleChecksumWrapperPromptSupport: false,
          resolveAdditionalTextEditsSupport: true,
          advancedIntroduceParameterRefactoringSupport: false,
          actionableRuntimeNotificationSupport: false,
          onCompletionItemSelectedCommand: "editor.action.triggerParameterHints",
          extractInterfaceSupport: false,
        },
      };
    case "html":
    case "css":
    case "json":
      return { provideFormatter: true };
    case "rust-analyzer":
      return serverSettings("rust-analyzer")["rust-analyzer"];
    case "typescript":
      return { preferences: { includeInlayParameterNameHints: "literals", includeCompletionsForModuleExports: true, includeCompletionsWithInsertText: true } };
    case "vue":
      // @vue/language-server 2.x on its own (no VS Code TypeScript plugin): it needs TypeScript's lib folder.
      return { typescript: { tsdk: vueTsdk(_root) }, vue: { hybridMode: false } };
    default:
      return serverSettings(id);
  }
}

/**
 * TypeScript for the Vue server: the copy installed next to it in the IDE's private npm folder
 * (…/npm/node_modules/.bin/vue-language-server.cmd → …/npm/node_modules/typescript/lib), else the project's own.
 */
function vueTsdk(root: string): string {
  const bin = getState().servers.find((s) => s.id === "vue")?.path ?? "";
  const i = bin.toLowerCase().lastIndexOf("node_modules");
  const sep = bin.includes("\\") || !bin ? "\\" : "/";
  if (i >= 0) return `${bin.slice(0, i)}node_modules${sep}typescript${sep}lib`;
  return `${root}${sep}node_modules${sep}typescript${sep}lib`;
}

export function lookupSection(settings: any, section?: string): any {
  if (!section) return settings ?? null;
  let cur = settings;
  for (const part of section.split(".")) {
    if (cur == null || typeof cur !== "object") return null;
    cur = cur[part];
  }
  return cur ?? null;
}
