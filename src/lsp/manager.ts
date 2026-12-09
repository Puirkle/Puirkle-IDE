// Starts the right language server for each language, installs missing ones,
// keeps documents in sync, and implements auto-fix / format on save.
import { monaco, lspLanguageId } from "../monacoSetup";
import { api, on, basename, dirname, type ServerInfo } from "../ipc";
import { getState, setState, toast, dismissToast, logServer, javaHome, type Diag } from "../store";
import { LspClient } from "./client";
import { docUri, fromRange, pathToUri, rememberVirtual, toRange, toSeverity, uriToPathOrId } from "./convert";
import { applyEditsToModel, applyWorkspaceEdit } from "./edits";
import { registerFeatures } from "./features";
import { editsForModel, safeOnSave } from "../fixAnalysis";

const LANG_NAMES: Record<string, string> = { java: "Java", python: "Python", javascript: "JavaScript", typescript: "TypeScript", rust: "Rust", c: "C", cpp: "C++", csharp: "C#", go: "Go", kotlin: "Kotlin",
  sql: "SQL", mysql: "MySQL", pgsql: "PostgreSQL", r: "R", swift: "Swift", xml: "XML", ruby: "Ruby", vue: "Vue" };
import { initOptions, serverSettings, lookupSection } from "./serverConfig";
import { t as tr } from "../i18n";
import { explainAll, explainLang } from "../explain";

const SEMANTIC_TYPES = [
  "namespace", "type", "class", "enum", "interface", "struct", "typeParameter", "parameter", "variable", "property",
  "enumMember", "event", "function", "method", "macro", "keyword", "modifier", "comment", "string", "number",
  "regexp", "operator", "decorator", "annotation", "record", "recordComponent",
];
const SEMANTIC_MODS = [
  "declaration", "definition", "readonly", "static", "deprecated", "abstract", "async", "modification",
  "documentation", "defaultLibrary", "public", "private", "protected", "native", "generic", "typeArgument",
  "importDeclaration", "constructor",
];

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);

/** Every open workspace folder (the server's own root first), as LSP WorkspaceFolder objects. */
function workspaceFolders(root: string) {
  const all = getState().folders.length ? getState().folders : [root];
  const ordered = [root, ...all.filter((f) => f.toLowerCase() !== root.toLowerCase())];
  return ordered.map((p) => ({ uri: pathToUri(p), name: basename(p) }));
}

class Manager {
  private clients = new Map<string, LspClient>(); // serverId -> client
  private starting = new Map<string, Promise<LspClient | null>>();
  private features = new Map<string, monaco.IDisposable[]>();
  private declined = new Set<string>();
  private installing = new Set<string>();
  /** raw LSP diagnostics per uri (for code-action context) */
  readonly rawDiags = new Map<string, any[]>();
  /** Document version each uri's diagnostics were computed for, when the server says (LSP `version`). */
  readonly diagVersions = new Map<string, number | undefined>();
  private diagListeners = new Set<(uri: string) => void>();
  private listening = false;

  /** Called with Monaco's uri string whenever a file's diagnostics arrive. Returns an unsubscribe function. */
  onDiagnosticsChanged(cb: (uri: string) => void): () => void {
    this.diagListeners.add(cb);
    return () => this.diagListeners.delete(cb);
  }

  async init() {
    if (this.listening) return;
    this.listening = true;
    await on<{ key: string; msg: string }>("lsp-msg", ({ key, msg }) => {
      for (const c of this.clients.values()) if (c.key === key) c.receive(msg);
    });
    await on<{ key: string; msg: string }>("lsp-log", ({ key, msg }) => logServer(`[${key.split("|")[0]}] ${msg}`));
    await on<{ key: string }>("lsp-exit", ({ key }) => {
      for (const [id, c] of this.clients) {
        if (c.key === key && !c.disposed) {
          this.teardown(id);
          this.setServerState(id, "error", "stopped unexpectedly");
          toast("warning", tr("toast.server.stopped", { name: this.info(id)?.name ?? id }), [
            { label: tr("toast.restart"), run: () => this.restart(id) },
          ]);
        }
      }
    });
    await on<{ id: string; line: string; done: boolean; ok: boolean }>("lsp-install", (e) => {
      logServer(`[install ${e.id}] ${e.line}`);
    });
    await this.refreshServers();
  }

  async refreshServers() {
    const servers = await api.lspServers();
    setState({ servers });
    return servers;
  }

  info(id: string): ServerInfo | undefined {
    return getState().servers.find((s) => s.id === id);
  }

  serverForLanguage(lang: string): ServerInfo | undefined {
    return getState().servers.find((s) => s.languages.includes(lang));
  }

  clientForModel(model: monaco.editor.ITextModel): LspClient | null {
    const s = this.serverForLanguage(model.getLanguageId());
    if (!s) return null;
    const c = this.clients.get(s.id);
    return c && !c.disposed ? c : null;
  }

  clientById(id: string) {
    return this.clients.get(id) ?? null;
  }

  private setServerState(id: string, state: "stopped" | "installing" | "starting" | "ready" | "error", message?: string) {
    setState((s) => ({ serverState: { ...s.serverState, [id]: { state, message } } }));
  }

  private rootFor(model?: monaco.editor.ITextModel): string | null {
    const root = getState().root;
    if (root) return root;
    if (model && model.uri.scheme === "file") return dirname(model.uri.fsPath);
    return null;
  }

  /** Install a server (with progress toast), then start it for open documents. */
  async install(id: string): Promise<boolean> {
    if (this.installing.has(id)) return false;
    const info = this.info(id);
    if (!info) return false;
    if (!info.auto_install) {
      toast("warning", `${info.name} can't be installed automatically: ${info.needs ? `requires ${info.needs}. ` : ""}${info.install_hint}`);
      return false;
    }
    this.installing.add(id);
    this.setServerState(id, "installing");
    const tid = toast("info", tr("toast.server.installing", { name: info.name }), undefined, { progress: true });
    const ok = await new Promise<boolean>((resolve) => {
      let un: (() => void) | undefined;
      on<{ id: string; done: boolean; ok: boolean }>("lsp-install", (e) => {
        if (e.id === id && e.done) {
          un?.();
          resolve(e.ok);
        }
      }).then((u) => {
        un = u;
        api.lspInstall(id).catch(() => resolve(false));
      });
    });
    dismissToast(tid);
    this.installing.delete(id);
    await this.refreshServers();
    if (ok) {
      toast("info", tr("toast.server.installed", { name: info.name }));
      this.setServerState(id, "stopped");
      this.openAllFor(id);
    } else {
      this.setServerState(id, "error", "install failed");
      toast("error", tr("toast.server.installFailed", { name: info.name }), [
        { label: tr("toast.showLog"), run: () => setState({ panelOpen: true, panel: "servers" }) },
      ]);
    }
    return ok;
  }

  private openAllFor(id: string) {
    const info = this.info(id);
    if (!info) return;
    for (const m of monaco.editor.getModels()) {
      if (m.uri.scheme === "file" && info.languages.includes(m.getLanguageId())) this.didOpen(m);
    }
  }

  private async ensure(lang: string, model?: monaco.editor.ITextModel): Promise<LspClient | null> {
    const info = this.serverForLanguage(lang);
    if (!info) return null;
    // While a server is starting, wait for "initialized" before handing it out: start() registers
    // the client early, and a didOpen sent before "initialized" makes strict servers (rust-analyzer) quit.
    if (this.starting.has(info.id)) return this.starting.get(info.id)!;
    const existing = this.clients.get(info.id);
    if (existing && !existing.disposed) return existing;
    if (!info.installed) {
      if (this.declined.has(info.id) || this.installing.has(info.id)) return null;
      if (getState().settings.autoInstallServers && info.auto_install) {
        void this.install(info.id);
        return null;
      }
      this.declined.add(info.id); // ask once per session
      toast(
        "info",
        info.auto_install
          ? tr("toast.server.needed", { language: LANG_NAMES[lang] ?? lang, name: info.name })
          : `${info.name} isn't installed. ${info.install_hint}`,
        info.auto_install
          ? [
              { label: tr("toast.install"), run: () => this.install(info.id) },
              { label: tr("toast.alwaysAutoInstall"), run: () => { setState((s) => ({ settings: { ...s.settings, autoInstallServers: true } })); this.install(info.id); } },
            ]
          : undefined,
      );
      return null;
    }
    const root = this.rootFor(model);
    if (!root) return null;
    const p = this.start(info, root);
    this.starting.set(info.id, p);
    try {
      return await p;
    } finally {
      this.starting.delete(info.id);
    }
  }

  private pickJavaHome(): string | undefined {
    const preferred = javaHome();
    const jdks = getState().jdks;
    const pj = jdks.find((j) => j.home === preferred);
    if (pj && pj.major >= 21) return pj.home;
    return jdks.find((j) => j.major >= 21)?.home ?? preferred;
  }

  private async start(info: ServerInfo, root: string): Promise<LspClient | null> {
    this.setServerState(info.id, "starting");
    let key: string;
    const jh = info.id === "jdtls" ? this.pickJavaHome() : javaHome();
    if (info.id === "jdtls" && !getState().jdks.some((j) => j.major >= 21)) {
      this.setServerState(info.id, "error", "needs JDK 21+");
      toast("error", tr("toast.javaNeedsJdk21"), [
        { label: tr("toast.installJdk21"), run: () => import("../setup").then((m) => m.installTool("java")) },
      ]);
      return null;
    }
    try {
      key = await api.lspStart(info.id, root, jh);
    } catch (e) {
      this.setServerState(info.id, "error", String(e));
      toast("error", String(e));
      return null;
    }
    const client = new LspClient(key, info.id, root, info.languages);
    this.clients.set(info.id, client);
    this.wire(client);
    const rootUri = pathToUri(root);
    const result = await client.request("initialize", {
      processId: null,
      clientInfo: { name: "Puirkle IDE", version: "0.1.0" },
      locale: "en",
      rootPath: root,
      rootUri,
      workspaceFolders: workspaceFolders(root),
      initializationOptions: initOptions(info.id, root),
      capabilities: {
        workspace: {
          applyEdit: true,
          workspaceEdit: { documentChanges: true, resourceOperations: ["create", "rename", "delete"], failureHandling: "textOnlyTransactional" },
          configuration: true,
          workspaceFolders: true,
          didChangeConfiguration: { dynamicRegistration: true },
          didChangeWatchedFiles: { dynamicRegistration: true },
          symbol: { symbolKind: { valueSet: range(26) } },
          executeCommand: {},
          inlayHint: { refreshSupport: false },
          semanticTokens: { refreshSupport: false },
        },
        textDocument: {
          synchronization: { didSave: true, willSave: false, willSaveWaitUntil: false },
          completion: {
            completionItem: {
              snippetSupport: true, commitCharactersSupport: true, documentationFormat: ["markdown", "plaintext"],
              deprecatedSupport: true, preselectSupport: true, insertReplaceSupport: true, labelDetailsSupport: true,
              resolveSupport: { properties: ["documentation", "detail", "additionalTextEdits"] }, tagSupport: { valueSet: [1] },
            },
            completionItemKind: { valueSet: range(25) },
            contextSupport: true,
          },
          hover: { contentFormat: ["markdown", "plaintext"] },
          signatureHelp: {
            signatureInformation: { documentationFormat: ["markdown", "plaintext"], parameterInformation: { labelOffsetSupport: true }, activeParameterSupport: true },
            contextSupport: true,
          },
          definition: { linkSupport: true },
          declaration: { linkSupport: true },
          typeDefinition: { linkSupport: true },
          implementation: { linkSupport: true },
          references: {},
          documentHighlight: {},
          documentSymbol: { hierarchicalDocumentSymbolSupport: true, symbolKind: { valueSet: range(26) } },
          codeAction: {
            codeActionLiteralSupport: {
              codeActionKind: { valueSet: ["", "quickfix", "refactor", "refactor.extract", "refactor.inline", "refactor.rewrite", "source", "source.organizeImports", "source.fixAll"] },
            },
            isPreferredSupport: true, disabledSupport: true, dataSupport: true, resolveSupport: { properties: ["edit"] },
          },
          formatting: {},
          rangeFormatting: {},
          rename: { prepareSupport: true },
          publishDiagnostics: { relatedInformation: true, tagSupport: { valueSet: [1, 2] }, codeDescriptionSupport: true },
          foldingRange: { lineFoldingOnly: true },
          selectionRange: {},
          callHierarchy: {},
          typeHierarchy: {},
          inlayHint: {},
          semanticTokens: {
            requests: { full: true, range: false },
            tokenTypes: SEMANTIC_TYPES, tokenModifiers: SEMANTIC_MODS, formats: ["relative"],
            multilineTokenSupport: false, overlappingTokenSupport: false,
          },
        },
        window: { workDoneProgress: true, showMessage: {}, showDocument: { support: true } },
        general: { positionEncodings: ["utf-16"] },
      },
    }, undefined, info.id === "jdtls" ? 180000 : 60000).catch((e) => {
      logServer(`[${info.id}] initialize failed: ${e}`);
      return null;
    });
    if (!result) {
      this.teardown(info.id);
      api.lspStop(key);
      this.setServerState(info.id, "error", "failed to initialize");
      toast("error", tr("toast.server.startFailed", { name: info.name }), [
        { label: tr("toast.showLog"), run: () => setState({ panelOpen: true, panel: "servers" }) },
      ]);
      return null;
    }
    client.caps = result.capabilities ?? {};
    client.notify("initialized", {});
    const settings = serverSettings(info.id);
    if (settings) client.notify("workspace/didChangeConfiguration", { settings });
    this.features.set(info.id, registerFeatures(client));
    if (info.id !== "jdtls") this.setServerState(info.id, "ready");
    this.openAllFor(info.id);
    return client;
  }

  private wire(c: LspClient) {
    c.onNotification("textDocument/publishDiagnostics", (p) => this.onDiagnostics(c, p));
    c.onNotification("window/logMessage", (p) => logServer(`[${c.serverId}] ${p.message}`));
    c.onNotification("window/showMessage", (p) => {
      if (p.type <= 2) toast(p.type === 1 ? "error" : "warning", `${this.info(c.serverId)?.name}: ${p.message}`);
      else logServer(`[${c.serverId}] ${p.message}`);
    });
    c.onNotification("language/status", (p) => {
      // jdtls: Starting → Started / Error; ServiceReady
      if (p.type === "Started" || p.type === "ServiceReady") this.setServerState(c.serverId, "ready", p.message);
      else if (p.type === "Error") this.setServerState(c.serverId, "error", p.message);
      else if (getState().serverState[c.serverId]?.state !== "ready") this.setServerState(c.serverId, "starting", p.message);
    });
    c.onNotification("$/progress", (p) => {
      const v = p.value;
      if (!v) return;
      if (v.kind === "begin" || v.kind === "report") {
        const msg = [v.title, v.message, v.percentage != null ? `${v.percentage}%` : ""].filter(Boolean).join(" ");
        if (getState().serverState[c.serverId]?.state !== "ready" || msg) {
          setState((s) => ({ serverState: { ...s.serverState, [c.serverId]: { state: s.serverState[c.serverId]?.state ?? "starting", message: msg } } }));
        }
      } else if (v.kind === "end") {
        setState((s) => ({ serverState: { ...s.serverState, [c.serverId]: { state: s.serverState[c.serverId]?.state === "starting" && c.serverId !== "jdtls" ? "ready" : s.serverState[c.serverId]?.state ?? "ready", message: undefined } } }));
      }
    });
    c.onNotification("language/progressReport", (p) => {
      setState((s) => ({ serverState: { ...s.serverState, [c.serverId]: { state: s.serverState[c.serverId]?.state ?? "starting", message: p.complete ? undefined : `${p.task ?? ""} ${p.status ?? ""}`.trim() } } }));
    });
    c.onRequest("workspace/configuration", (p) => (p.items ?? []).map((i: any) => lookupSection(serverSettings(c.serverId), i.section)));
    c.onRequest("client/registerCapability", () => null);
    c.onRequest("client/unregisterCapability", () => null);
    c.onRequest("window/workDoneProgress/create", () => null);
    c.onRequest("workspace/workspaceFolders", () => workspaceFolders(c.root));
    c.onRequest("workspace/applyEdit", async (p) => ({ applied: await applyWorkspaceEdit(p.edit) }));
    c.onRequest("window/showMessageRequest", async (p) => {
      return new Promise((resolve) => {
        const actions = (p.actions ?? []).map((a: any) => ({ label: a.title, run: () => resolve(a) }));
        toast(p.type === 1 ? "error" : "info", p.message, actions.length ? actions : undefined);
        if (!actions.length) resolve(null);
      });
    });
    c.onRequest("window/showDocument", async (p) => {
      const { openFile } = await import("../workspace");
      const r = p.selection;
      await openFile(uriToPathOrId(p.uri), r ? { line: r.start.line + 1, col: r.start.character + 1 } : {});
      return { success: true };
    });
    c.onRequest("workspace/semanticTokens/refresh", () => null);
    c.onRequest("workspace/inlayHint/refresh", () => null);
  }

  private onDiagnostics(c: LspClient, p: { uri: string; version?: number; diagnostics: any[] }) {
    // In plain .js files tsserver reports a misspelled name ("Could not find name 'totl'. Did you
    // mean 'total'?") only as a hint; for a beginner that is a real bug, so show it as a warning.
    p = { ...p, diagnostics: p.diagnostics.map((d) => (d.severity === 4 && d.source === "typescript" && [2552, 2570, 2304].includes(Number(d.code)) ? { ...d, severity: 2 } : d)) };
    // Key by Monaco's spelling of the URI (file:///c%3A/…), not the server's (file:///C:/…): code
    // actions and fix-all look diagnostics up by model.uri, and a miss sends jdtls no diagnostics,
    // so it answers with generic assists instead of fixes for the actual error.
    this.rawDiags.set(monaco.Uri.parse(p.uri).toString(), p.diagnostics);
    const model = monaco.editor.getModel(monaco.Uri.parse(p.uri));
    if (model) this.applyMarkers(c.serverId, model, p.diagnostics);
    const path = uriToPathOrId(p.uri);
    // Plain-language explanations, by the file's language (falls back to the server's).
    const lang = explainLang(model?.getLanguageId() ?? path);
    const plain = explainAll(lang === "other" ? explainLang(c.serverId) : lang, p.diagnostics);
    const diags: Diag[] = p.diagnostics.map((d, i) => ({
      severity: (d.severity ?? 1) as Diag["severity"],
      message: d.message,
      explain: plain[i],
      source: d.source,
      code: d.code != null ? String(typeof d.code === "object" ? d.code.value : d.code) : undefined,
      line: d.range.start.line + 1,
      col: d.range.start.character + 1,
      endLine: d.range.end.line + 1,
      endCol: d.range.end.character + 1,
    }))
      // Hints stay in the editor (faded code, notes like rustc's "value moved here") but are not
      // problems to fix, so they don't get rows or counts in the Problems panel.
      .filter((d) => d.severity !== 4);
    setState((s) => {
      const next = { ...s.diagnostics };
      if (diags.length) next[p.uri] = { path, diags };
      else delete next[p.uri];
      return { diagnostics: next };
    });
    const key = monaco.Uri.parse(p.uri).toString();
    this.diagVersions.set(key, typeof p.version === "number" ? p.version : undefined);
    for (const l of this.diagListeners) {
      try {
        l(key);
      } catch (e) {
        console.warn("diagnostics listener failed", e);
      }
    }
  }

  private applyMarkers(serverId: string, model: monaco.editor.ITextModel, diagnostics: any[]) {
    const lang = explainLang(model.getLanguageId());
    const plain = explainAll(lang === "other" ? explainLang(serverId) : lang, diagnostics);
    monaco.editor.setModelMarkers(
      model,
      "lsp:" + serverId,
      diagnostics.map((d, i) => {
        const r = toRange(d.range);
        const why = plain[i];
        return {
          severity: toSeverity(d.severity),
          // Java: the plain-language explanation first, the compiler's own words underneath.
          message: why ? `${why}

${d.message}` : d.message,
          source: d.source,
          code: d.code != null ? (typeof d.code === "object" ? { value: String(d.code.value), target: monaco.Uri.parse(d.code.target) } : String(d.code)) : undefined,
          startLineNumber: r.startLineNumber,
          startColumn: r.startColumn,
          endLineNumber: r.endLineNumber,
          endColumn: Math.max(r.endColumn, r.startLineNumber === r.endLineNumber ? r.startColumn + (r.endColumn === r.startColumn ? 1 : 0) : r.endColumn),
          tags: (d.tags ?? []).map((t: number) => (t === 1 ? monaco.MarkerTag.Unnecessary : monaco.MarkerTag.Deprecated)),
          relatedInformation: (d.relatedInformation ?? []).map((ri: any) => ({
            resource: monaco.Uri.parse(ri.location.uri),
            message: ri.message,
            ...toRange(ri.location.range),
          })),
        };
      }),
    );
  }

  // ---- document sync ----
  didOpen(model: monaco.editor.ITextModel) {
    if (model.uri.scheme !== "file") return;
    void this.ensure(model.getLanguageId(), model).then((c) => {
      if (!c || model.isDisposed()) return;
      const uri = model.uri.toString();
      if (c.open.has(uri)) return;
      const version = model.getVersionId();
      c.open.set(uri, version);
      c.notify("textDocument/didOpen", {
        textDocument: { uri: docUri(model), languageId: lspLanguageId(model.getLanguageId(), model.uri.fsPath), version, text: model.getValue() },
      });
      const raw = this.rawDiags.get(uri);
      if (raw) this.applyMarkers(c.serverId, model, raw);
    });
  }

  didChange(model: monaco.editor.ITextModel, _e: monaco.editor.IModelContentChangedEvent) {
    const c = this.clientForModel(model);
    const uri = model.uri.toString();
    if (!c || !c.open.has(uri)) return;
    const version = model.getVersionId();
    c.open.set(uri, version);
    c.notify("textDocument/didChange", { textDocument: { uri: docUri(model), version }, contentChanges: [{ text: model.getValue() }] });
  }

  didSave(model: monaco.editor.ITextModel) {
    const c = this.clientForModel(model);
    const uri = model.uri.toString();
    if (!c || !c.open.has(uri)) return;
    const inc = c.caps?.textDocumentSync?.save?.includeText;
    c.notify("textDocument/didSave", { textDocument: { uri: docUri(model) }, ...(inc ? { text: model.getValue() } : {}) });
  }

  didClose(model: monaco.editor.ITextModel) {
    const c = this.clientForModel(model);
    const uri = model.uri.toString();
    if (!c || !c.open.has(uri)) return;
    c.open.delete(uri);
    c.notify("textDocument/didClose", { textDocument: { uri: docUri(model) } });
  }

  onActiveChanged(model: monaco.editor.ITextModel) {
    if (model.uri.scheme === "file" && !this.clientForModel(model)) this.didOpen(model);
  }

  /** Tell servers about files created/changed/deleted on disk. */
  filesChanged(paths: string[], kind: string) {
    const type = kind.startsWith("Create") ? 1 : kind.startsWith("Remove") ? 3 : 2;
    const changes = paths.map((p) => ({ uri: pathToUri(p), type }));
    for (const c of this.clients.values()) if (!c.disposed) c.notify("workspace/didChangeWatchedFiles", { changes });
  }

  async fetchVirtual(uri: string): Promise<string | null> {
    const c = this.clients.get("jdtls");
    if (!c) return null;
    rememberVirtual(uri);
    return c.request<string>("java/classFileContents", { uri });
  }

  // ---- auto-fix / format ----
  private async codeActionsFor(c: LspClient, model: monaco.editor.ITextModel, only: string[], r?: monaco.IRange, diagnostics: any[] = []) {
    const uri = docUri(model);
    const res: any[] =
      (await c.request("textDocument/codeAction", {
        textDocument: { uri },
        range: fromRange(r ?? model.getFullModelRange()),
        context: { diagnostics, only, triggerKind: 1 },
      }, undefined, 8000).catch(() => null)) ?? [];
    return res;
  }

  /** Apply an LSP CodeAction or Command (resolving and executing as needed). */
  async applyAction(c: LspClient, action: any) {
    if (!action) return;
    if (!("kind" in action || "edit" in action || "diagnostics" in action || "isPreferred" in action) && typeof action.command === "string") {
      return this.executeCommand(c, action.command, action.arguments);
    }
    if (!action.edit && action.data != null && c.caps?.codeActionProvider?.resolveProvider) {
      action = (await c.request("codeAction/resolve", action, undefined, 10000).catch(() => null)) ?? action;
    }
    if (action.edit) await applyWorkspaceEdit(action.edit);
    if (action.command) {
      const cmd = action.command;
      await this.executeCommand(c, cmd.command, cmd.arguments);
    }
  }

  async executeCommand(c: LspClient, command: string, args: any[] = []) {
    const { getEditor } = await import("../workspace");
    const ed = getEditor();
    switch (command) {
      case "java.apply.workspaceEdit":
        for (const a of args) await applyWorkspaceEdit(a);
        return;
      case "java.action.rename":
      case "editor.action.rename":
        ed?.trigger("lsp", "editor.action.rename", null);
        return;
      case "editor.action.triggerSuggest":
      case "editor.action.triggerParameterHints":
        ed?.trigger("lsp", command, null);
        return;
      case "java.show.references":
      case "editor.action.showReferences":
        ed?.trigger("lsp", "editor.action.referenceSearch.trigger", null);
        return;
    }
    const supported: string[] = c.caps?.executeCommandProvider?.commands ?? [];
    if (supported.length && !supported.includes(command)) {
      logServer(`[${c.serverId}] client command not supported: ${command}`);
      return;
    }
    const result = await c.request("workspace/executeCommand", { command, arguments: args }, undefined, 30000).catch(() => null);
    if (result && typeof result === "object" && ("changes" in result || "documentChanges" in result)) await applyWorkspaceEdit(result);
  }

  /**
   * Save actions. Organizing imports only ever adds, sorts or drops import lines. The server's
   * "fix all" can delete whole statements (csharp-ls removed 7 lines of a student's code), so it only
   * runs when the student chose "fix small mistakes automatically", and even then never when it
   * would remove a line of code. Anything we can't look at first (a bare command) is skipped.
   */
  async fixOnSave(model: monaco.editor.ITextModel) {
    const c = this.clientForModel(model);
    if (!c || !c.caps?.codeActionProvider) return;
    const kinds: string[] = c.caps.codeActionProvider?.codeActionKinds ?? [];
    const can = (k: string) => !kinds.length || kinds.some((x) => x === k || x.startsWith(k + ".") || k.startsWith(x + ".") || x === "source");
    const wanted = ["source.organizeImports"];
    if (getState().settings.smallFixes === "auto") wanted.push("source.fixAll");
    for (const kind of wanted.filter(can)) {
      const actions = await this.codeActionsFor(c, model, [kind]);
      let a = actions.find((x) => (x.kind ?? "").startsWith(kind));
      if (!a) continue;
      a = await this.resolveAction(c, a);
      const importsOnly = kind === "source.organizeImports";
      if (!a.edit) {
        // jdtls may answer with a command that organizes imports on the server side: trusted for imports only.
        if (importsOnly && a.command) await this.applyAction(c, a);
        continue;
      }
      const { edits, elsewhere } = editsForModel(model, a.edit);
      if (elsewhere || a.command || !safeOnSave(model, edits, importsOnly)) {
        logServer(`[${c.serverId}] skipped ${kind} on save: it would remove or rewrite code`);
        continue;
      }
      await this.applyAction(c, a);
    }
  }

  /** Fill in a code action's edit when the server sends it lazily (codeAction/resolve). */
  async resolveAction(c: LspClient, action: any): Promise<any> {
    if (!action || typeof action.command === "string") return action;
    if (!action.edit && action.data != null && c.caps?.codeActionProvider?.resolveProvider) {
      return (await c.request("codeAction/resolve", action, undefined, 10000).catch(() => null)) ?? action;
    }
    return action;
  }

  /**
   * The server's quick fixes for one diagnostic (raw LSP form), each with its edit resolved so it
   * can be previewed. Disabled fixes and Java suggestions pointing into JDK internals are left out.
   */
  async quickFixesFor(model: monaco.editor.ITextModel, diag: any): Promise<{ client: LspClient; action: any }[]> {
    const c = this.clientForModel(model);
    if (!c?.caps?.codeActionProvider || !c.open.has(model.uri.toString())) return [];
    const internal = /\((?:com\.sun|sun|jdk)\.[\w.]*\)\s*$/;
    const java = model.getLanguageId() === "java";
    const list = (await this.codeActionsFor(c, model, ["quickfix"], toRange(diag.range), [diag])).filter(
      (a) => a && !a.disabled && !(java && internal.test(a.title ?? "")) && (typeof a.command === "string" || !a.kind || String(a.kind).startsWith("quickfix")),
    );
    const resolved = await Promise.all(list.map((a) => this.resolveAction(c, a)));
    return resolved.map((action) => ({ client: c, action }));
  }

  async organizeImports(model: monaco.editor.ITextModel) {
    const c = this.clientForModel(model);
    if (!c) return toast("info", tr("toast.server.none"));
    const actions = await this.codeActionsFor(c, model, ["source.organizeImports"]);
    const a = actions.find((x) => (x.kind ?? "").startsWith("source.organizeImports"));
    if (a) await this.applyAction(c, a);
  }

  async formatDocument(model: monaco.editor.ITextModel) {
    const c = this.clientForModel(model);
    if (!c?.caps?.documentFormattingProvider) return;
    const edits = await c.request("textDocument/formatting", {
      textDocument: { uri: docUri(model) },
      options: { tabSize: model.getOptions().tabSize, insertSpaces: model.getOptions().insertSpaces, trimTrailingWhitespace: true, insertFinalNewline: true },
    }, undefined, 8000).catch(() => null);
    if (edits?.length) applyEditsToModel(model, edits);
  }

  // "Fix N" in the toolbar no longer applies everything blindly: it opens the Fix list
  // (src/components/FixList.tsx), where each fix is previewed and ticked first.

  private teardown(id: string) {
    const c = this.clients.get(id);
    if (c) c.dispose();
    this.clients.delete(id);
    this.features.get(id)?.forEach((d) => d.dispose());
    this.features.delete(id);
    for (const m of monaco.editor.getModels()) monaco.editor.setModelMarkers(m, "lsp:" + id, []);
    setState((s) => {
      const next = { ...s.diagnostics };
      for (const [uri, v] of Object.entries(next)) if (c && v && this.serverForLanguage(monaco.editor.getModel(monaco.Uri.parse(uri))?.getLanguageId() ?? "")?.id === id) delete next[uri];
      return { diagnostics: next };
    });
  }

  async stop(id: string) {
    const c = this.clients.get(id);
    if (!c) return;
    await c.request("shutdown", null, undefined, 3000).catch(() => null);
    c.notify("exit", null);
    const key = c.key;
    this.teardown(id);
    setTimeout(() => api.lspStop(key), 500);
    this.setServerState(id, "stopped");
  }

  async restart(id: string) {
    await this.stop(id);
    this.declined.delete(id);
    this.openAllFor(id);
  }

  /** Tell running servers that workspace folders were added or removed (multi-root workspaces). */
  foldersChanged(added: string[], removed: string[]) {
    const f = (p: string) => ({ uri: pathToUri(p), name: basename(p) });
    for (const c of this.clients.values()) {
      c.notify("workspace/didChangeWorkspaceFolders", { event: { added: added.map(f), removed: removed.map(f) } });
    }
  }

  async stopAll() {
    await Promise.all([...this.clients.keys()].map((id) => this.stop(id)));
    this.rawDiags.clear();
    setState({ diagnostics: {} });
  }

  /** Start servers that match the project up-front so Java/Rust/etc. import starts immediately. */
  async warmUp(kinds: string[]) {
    const byKind: Record<string, string> = { maven: "java", gradle: "java", cargo: "rust", npm: "typescript", go: "go", python: "python" };
    for (const k of kinds) {
      const lang = byKind[k];
      if (lang) void this.ensure(lang);
    }
  }

  runningServers() {
    return [...this.clients.values()].filter((c) => !c.disposed);
  }
}

export const lsp = new Manager();
