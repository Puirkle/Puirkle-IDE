// Bridges LSP capabilities to Monaco language providers.
import { monaco } from "../monacoSetup";
import type { LspClient } from "./client";
import {
  docUri, fromPos, fromRange, toCompletionKind, toLocations, toMarkdown, docToMarkdown, toRange, toSymbolKind, rememberVirtual,
} from "./convert";
import { lsp } from "./manager";

const ACTION_CMD = "puirkle.lsp.applyAction";
let actionCmdRegistered = false;
const actionStore = new Map<number, { client: LspClient; action: any }>();
let actionSeq = 1;

function ensureActionCommand() {
  if (actionCmdRegistered) return;
  actionCmdRegistered = true;
  monaco.editor.registerCommand(ACTION_CMD, (_accessor, id: number) => {
    const entry = actionStore.get(id);
    if (entry) void lsp.applyAction(entry.client, entry.action);
  });
}

function isActive(c: LspClient, model: monaco.editor.ITextModel) {
  if (c.disposed) return false;
  if (model.uri.scheme !== "file") return c.serverId === "jdtls" && model.uri.scheme === "jdt";
  return c.open.has(model.uri.toString());
}

function tdp(model: monaco.editor.ITextModel, position: monaco.IPosition) {
  return { textDocument: { uri: docUri(model) }, position: fromPos(position) };
}

/** Make sure a jdt:// (or other virtual) target has a model so peek/goto can show it. */
async function prepareLocations(c: LspClient, res: unknown): Promise<monaco.languages.Location[]> {
  const locs = toLocations(res);
  const out: monaco.languages.Location[] = [];
  for (const l of locs) {
    if (!l?.uri) continue;
    if (l.uri.startsWith("jdt:")) {
      const uri = monaco.Uri.parse(l.uri);
      if (!monaco.editor.getModel(uri)) {
        rememberVirtual(l.uri);
        const text = await c.request<string>("java/classFileContents", { uri: l.uri });
        if (text == null) continue;
        const { ensureVirtualDoc } = await import("../workspace");
        ensureVirtualDoc(l.uri, text, "java");
      }
    }
    out.push({ uri: monaco.Uri.parse(l.uri), range: toRange(l.range) });
  }
  return out;
}

function workspaceEditToMonaco(edit: any): monaco.languages.WorkspaceEdit {
  const edits: monaco.languages.IWorkspaceTextEdit[] = [];
  const push = (uri: string, list: any[]) => {
    for (const e of list) edits.push({ resource: monaco.Uri.parse(uri), versionId: undefined, textEdit: { range: toRange(e.range), text: e.newText } });
  };
  for (const ch of edit?.documentChanges ?? []) if (ch.textDocument) push(ch.textDocument.uri, ch.edits);
  for (const [u, l] of Object.entries(edit?.changes ?? {})) push(u, l as any[]);
  return { edits };
}

export function registerFeatures(c: LspClient): monaco.IDisposable[] {
  ensureActionCommand();
  const caps = c.caps ?? {};
  const d: monaco.IDisposable[] = [];
  const langs = c.languages;

  for (const lang of langs) {
    if (caps.completionProvider) {
      const triggers: string[] = caps.completionProvider.triggerCharacters ?? ["."];
      d.push(
        monaco.languages.registerCompletionItemProvider(lang, {
          triggerCharacters: triggers,
          async provideCompletionItems(model, position, context, token) {
            if (!isActive(c, model)) return null;
            const res: any = await c.request("textDocument/completion", {
              ...tdp(model, position),
              context: { triggerKind: context.triggerKind === monaco.languages.CompletionTriggerKind.TriggerCharacter ? 2 : context.triggerKind === monaco.languages.CompletionTriggerKind.TriggerForIncompleteCompletions ? 3 : 1, triggerCharacter: context.triggerCharacter },
            }, token);
            if (!res) return null;
            const items: any[] = Array.isArray(res) ? res : res.items ?? [];
            const word = model.getWordUntilPosition(position);
            const defRange = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, position.column);
            const defaults = res.itemDefaults ?? {};
            return {
              incomplete: !!res.isIncomplete,
              suggestions: items.map((it) => {
                const te = it.textEdit ?? (defaults.editRange ? { range: defaults.editRange, newText: it.textEditText ?? it.insertText ?? it.label } : null);
                let range: monaco.IRange | { insert: monaco.IRange; replace: monaco.IRange } = defRange;
                if (te?.range) range = toRange(te.range);
                else if (te?.insert) range = { insert: toRange(te.insert), replace: toRange(te.replace) };
                else if (defaults.editRange?.insert) range = { insert: toRange(defaults.editRange.insert), replace: toRange(defaults.editRange.replace) };
                const fmt = it.insertTextFormat ?? defaults.insertTextFormat;
                let insertText: string = te?.newText ?? it.insertText ?? it.label;
                let asSnippet = fmt === 2;
                // Functions and methods come with () and the cursor inside, like VS Code.
                if (addCallParens(it.kind, insertText, model, position, word.startColumn)) {
                  insertText = (asSnippet ? insertText : insertText.replace(/[$}\\]/g, "\\$&")) + "($0)";
                  asSnippet = true;
                }
                const label = it.labelDetails ? { label: it.label, detail: it.labelDetails.detail, description: it.labelDetails.description } : it.label;
                const s: monaco.languages.CompletionItem & { __lsp?: any } = {
                  label,
                  kind: toCompletionKind(it.kind),
                  detail: it.detail,
                  documentation: docToMarkdown(it.documentation),
                  sortText: it.sortText,
                  filterText: it.filterText,
                  preselect: it.preselect,
                  insertText,
                  insertTextRules: asSnippet ? monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
                  range,
                  commitCharacters: it.commitCharacters ?? defaults.commitCharacters,
                  tags: it.deprecated || it.tags?.includes(1) ? [monaco.languages.CompletionItemTag.Deprecated] : undefined,
                  additionalTextEdits: it.additionalTextEdits?.map((e: any) => ({ range: toRange(e.range), text: e.newText })),
                  command: it.command && ["editor.action.triggerParameterHints", "editor.action.triggerSuggest"].includes(it.command.command)
                    ? { id: it.command.command, title: it.command.title }
                    : insertText.endsWith("($0)")
                      ? { id: "editor.action.triggerParameterHints", title: "" }
                      : undefined,
                };
                s.__lsp = it;
                return s;
              }),
            };
          },
          resolveCompletionItem: caps.completionProvider.resolveProvider
            ? async (item: monaco.languages.CompletionItem & { __lsp?: any }, token) => {
                const orig = item.__lsp;
                if (!orig) return item;
                const r: any = await c.request("completionItem/resolve", orig, token);
                if (!r) return item;
                item.documentation = docToMarkdown(r.documentation) ?? item.documentation;
                item.detail = r.detail ?? item.detail;
                if (r.additionalTextEdits) item.additionalTextEdits = r.additionalTextEdits.map((e: any) => ({ range: toRange(e.range), text: e.newText }));
                return item;
              }
            : undefined,
        }),
      );
    }

    if (caps.hoverProvider) {
      d.push(
        monaco.languages.registerHoverProvider(lang, {
          async provideHover(model, position, token) {
            if (!isActive(c, model)) return null;
            const r: any = await c.request("textDocument/hover", tdp(model, position), token);
            if (!r) return null;
            const contents = toMarkdown(r.contents);
            if (!contents.length) return null;
            return { contents, range: r.range ? toRange(r.range) : undefined };
          },
        }),
      );
    }

    if (caps.signatureHelpProvider) {
      d.push(
        monaco.languages.registerSignatureHelpProvider(lang, {
          signatureHelpTriggerCharacters: caps.signatureHelpProvider.triggerCharacters ?? ["(", ","],
          signatureHelpRetriggerCharacters: caps.signatureHelpProvider.retriggerCharacters ?? [","],
          async provideSignatureHelp(model, position, token) {
            if (!isActive(c, model)) return null;
            const r: any = await c.request("textDocument/signatureHelp", tdp(model, position), token);
            if (!r?.signatures?.length) return null;
            return {
              value: {
                activeSignature: r.activeSignature ?? 0,
                activeParameter: r.activeParameter ?? 0,
                signatures: r.signatures.map((s: any) => ({
                  label: s.label,
                  documentation: docToMarkdown(s.documentation),
                  activeParameter: s.activeParameter,
                  parameters: (s.parameters ?? []).map((p: any) => ({ label: p.label, documentation: docToMarkdown(p.documentation) })),
                })),
              },
              dispose() {},
            };
          },
        }),
      );
    }

    const locProvider = (method: string) => async (model: monaco.editor.ITextModel, position: monaco.Position, token: monaco.CancellationToken) => {
      if (!isActive(c, model)) return null;
      const r = await c.request(method, tdp(model, position), token);
      return prepareLocations(c, r);
    };
    if (caps.definitionProvider) d.push(monaco.languages.registerDefinitionProvider(lang, { provideDefinition: locProvider("textDocument/definition") }));
    if (caps.typeDefinitionProvider) d.push(monaco.languages.registerTypeDefinitionProvider(lang, { provideTypeDefinition: locProvider("textDocument/typeDefinition") }));
    if (caps.implementationProvider) d.push(monaco.languages.registerImplementationProvider(lang, { provideImplementation: locProvider("textDocument/implementation") }));
    if (caps.declarationProvider) d.push(monaco.languages.registerDeclarationProvider(lang, { provideDeclaration: locProvider("textDocument/declaration") }));

    if (caps.referencesProvider) {
      d.push(
        monaco.languages.registerReferenceProvider(lang, {
          async provideReferences(model, position, context, token) {
            if (!isActive(c, model)) return null;
            const r = await c.request("textDocument/references", { ...tdp(model, position), context: { includeDeclaration: context.includeDeclaration } }, token);
            return prepareLocations(c, r);
          },
        }),
      );
    }

    if (caps.documentHighlightProvider) {
      d.push(
        monaco.languages.registerDocumentHighlightProvider(lang, {
          async provideDocumentHighlights(model, position, token) {
            if (!isActive(c, model)) return null;
            const r: any[] = await c.request("textDocument/documentHighlight", tdp(model, position), token);
            return (r ?? []).map((h) => ({ range: toRange(h.range), kind: (h.kind ?? 1) - 1 }));
          },
        }),
      );
    }

    if (caps.documentSymbolProvider) {
      d.push(
        monaco.languages.registerDocumentSymbolProvider(lang, {
          displayName: c.serverId,
          async provideDocumentSymbols(model, token) {
            if (!isActive(c, model)) return null;
            const r: any[] = await c.request("textDocument/documentSymbol", { textDocument: { uri: docUri(model) } }, token);
            const conv = (s: any): monaco.languages.DocumentSymbol => ({
              name: s.name,
              detail: s.detail ?? "",
              kind: toSymbolKind(s.kind),
              tags: s.deprecated || s.tags?.includes(1) ? [monaco.languages.SymbolTag.Deprecated] : [],
              range: toRange(s.range ?? s.location.range),
              selectionRange: toRange(s.selectionRange ?? s.location.range),
              children: (s.children ?? []).map(conv),
            });
            return (r ?? []).map(conv);
          },
        }),
      );
    }

    if (caps.renameProvider) {
      const prepare = typeof caps.renameProvider === "object" && caps.renameProvider.prepareProvider;
      d.push(
        monaco.languages.registerRenameProvider(lang, {
          async provideRenameEdits(model, position, newName, token) {
            if (!isActive(c, model)) return null;
            const r: any = await c.request("textDocument/rename", { ...tdp(model, position), newName }, token);
            if (!r) return { edits: [], rejectReason: "Rename not possible here" };
            return workspaceEditToMonaco(r);
          },
          resolveRenameLocation: prepare
            ? async (model, position, token) => {
                const r: any = await c.request("textDocument/prepareRename", tdp(model, position), token);
                if (!r) return { range: new monaco.Range(1, 1, 1, 1), text: "", rejectReason: "This element can't be renamed." };
                if (r.range) return { range: toRange(r.range), text: r.placeholder ?? model.getValueInRange(toRange(r.range)) };
                if (r.start) return { range: toRange(r), text: model.getValueInRange(toRange(r)) };
                const w = model.getWordAtPosition(position);
                return { range: new monaco.Range(position.lineNumber, w?.startColumn ?? position.column, position.lineNumber, w?.endColumn ?? position.column), text: w?.word ?? "" };
              }
            : undefined,
        }),
      );
    }

    if (caps.documentFormattingProvider) {
      d.push(
        monaco.languages.registerDocumentFormattingEditProvider(lang, {
          displayName: c.serverId,
          async provideDocumentFormattingEdits(model, options, token) {
            if (!isActive(c, model)) return null;
            const r: any[] = await c.request("textDocument/formatting", { textDocument: { uri: docUri(model) }, options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces } }, token);
            return (r ?? []).map((e) => ({ range: toRange(e.range), text: e.newText }));
          },
        }),
      );
    }
    if (caps.documentRangeFormattingProvider) {
      d.push(
        monaco.languages.registerDocumentRangeFormattingEditProvider(lang, {
          displayName: c.serverId,
          async provideDocumentRangeFormattingEdits(model, range, options, token) {
            if (!isActive(c, model)) return null;
            const r: any[] = await c.request("textDocument/rangeFormatting", { textDocument: { uri: docUri(model) }, range: fromRange(range), options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces } }, token);
            return (r ?? []).map((e) => ({ range: toRange(e.range), text: e.newText }));
          },
        }),
      );
    }

    if (caps.codeActionProvider) {
      d.push(
        monaco.languages.registerCodeActionProvider(
          lang,
          {
            async provideCodeActions(model, range, context, token) {
              if (!isActive(c, model)) return { actions: [], dispose() {} };
              const raw = lsp.rawDiags.get(model.uri.toString()) ?? [];
              const overlapping = raw.filter((dg) => monaco.Range.areIntersectingOrTouching(toRange(dg.range), range));
              const r: any[] = await c.request("textDocument/codeAction", {
                textDocument: { uri: docUri(model) },
                range: fromRange(range),
                context: { diagnostics: overlapping, only: context.only ? [context.only] : undefined, triggerKind: context.trigger === monaco.languages.CodeActionTriggerType.Invoke ? 1 : 2 },
              }, token);
              // Java: hide suggestions that point into JDK internals (com.sun.*, sun.*, jdk.*), which
              // are never what a learner wants and bury the right import (e.g. Scanner from java.util).
              const internal = /\((?:com\.sun|sun|jdk)\.[\w.]*\)\s*$/;
              const shown = lang === "java" ? (r ?? []).filter((a) => !internal.test(a.title ?? "")) : (r ?? []);
              const actions: monaco.languages.CodeAction[] = shown.map((a) => {
                const id = actionSeq++;
                actionStore.set(id, { client: c, action: a });
                const isCommand = typeof a.command === "string";
                return {
                  title: a.title,
                  kind: isCommand ? "quickfix" : a.kind,
                  isPreferred: a.isPreferred,
                  disabled: a.disabled?.reason,
                  diagnostics: (a.diagnostics ?? []).map((dg: any) => ({ ...toRange(dg.range), message: dg.message, severity: 8 })),
                  command: { id: ACTION_CMD, title: a.title, arguments: [id] },
                };
              });
              // Keep the action store small.
              if (actionStore.size > 2000) for (const k of [...actionStore.keys()].slice(0, 1000)) actionStore.delete(k);
              return { actions, dispose() {} };
            },
          },
          { providedCodeActionKinds: caps.codeActionProvider.codeActionKinds },
        ),
      );
    }

    if (caps.foldingRangeProvider) {
      d.push(
        monaco.languages.registerFoldingRangeProvider(lang, {
          async provideFoldingRanges(model, _ctx, token) {
            if (!isActive(c, model)) return null;
            const r: any[] = await c.request("textDocument/foldingRange", { textDocument: { uri: docUri(model) } }, token);
            return (r ?? []).map((f) => ({
              start: f.startLine + 1,
              end: f.endLine + 1,
              kind: f.kind === "comment" ? monaco.languages.FoldingRangeKind.Comment : f.kind === "imports" ? monaco.languages.FoldingRangeKind.Imports : f.kind === "region" ? monaco.languages.FoldingRangeKind.Region : undefined,
            }));
          },
        }),
      );
    }

    if (caps.selectionRangeProvider) {
      d.push(
        monaco.languages.registerSelectionRangeProvider(lang, {
          async provideSelectionRanges(model, positions, token) {
            if (!isActive(c, model)) return null;
            const r: any[] = await c.request("textDocument/selectionRange", { textDocument: { uri: docUri(model) }, positions: positions.map(fromPos) }, token);
            return (r ?? []).map((sr) => {
              const out: monaco.languages.SelectionRange[] = [];
              for (let cur = sr; cur; cur = cur.parent) out.push({ range: toRange(cur.range) });
              return out;
            });
          },
        }),
      );
    }

    if (caps.inlayHintProvider) {
      d.push(
        monaco.languages.registerInlayHintsProvider(lang, {
          async provideInlayHints(model, range, token) {
            if (!isActive(c, model)) return null;
            const { getState } = await import("../store");
            if (!getState().settings.inlayHints) return { hints: [], dispose() {} };
            const r: any[] = await c.request("textDocument/inlayHint", { textDocument: { uri: docUri(model) }, range: fromRange(range) }, token);
            return {
              hints: (r ?? []).map((h) => ({
                label: typeof h.label === "string" ? h.label : h.label.map((p: any) => p.value).join(""),
                position: { lineNumber: h.position.line + 1, column: h.position.character + 1 },
                kind: h.kind === 1 ? monaco.languages.InlayHintKind.Type : monaco.languages.InlayHintKind.Parameter,
                paddingLeft: h.paddingLeft,
                paddingRight: h.paddingRight,
              })),
              dispose() {},
            };
          },
        }),
      );
    }

    if (caps.semanticTokensProvider?.full) {
      const legend = caps.semanticTokensProvider.legend;
      d.push(
        monaco.languages.registerDocumentSemanticTokensProvider(lang, {
          getLegend: () => legend,
          async provideDocumentSemanticTokens(model, _lastId, token) {
            if (!isActive(c, model)) return null;
            const r: any = await c.request("textDocument/semanticTokens/full", { textDocument: { uri: docUri(model) } }, token);
            if (!r?.data) return null;
            return { resultId: r.resultId, data: new Uint32Array(r.data) };
          },
          releaseDocumentSemanticTokens() {},
        }),
      );
    }
  }
  return d;
}

/** LSP Method (2), Function (3) and Constructor (4) completions get "()" unless the text already
 *  has a call, the next character is "(", or it's an import or a Java method reference (a::b). */
function addCallParens(kind: number | undefined, text: string, model: monaco.editor.ITextModel, position: monaco.Position, wordStart: number): boolean {
  if (kind !== 2 && kind !== 3 && kind !== 4) return false;
  if (/[(\s]/.test(text) || text.includes("$")) return false;
  const line = model.getLineContent(position.lineNumber);
  const after = line.slice(position.column - 1).trimStart();
  if (after.startsWith("(")) return false;
  const before = line.slice(0, wordStart - 1);
  if (/::\s*$/.test(before)) return false;
  if (/^\s*(import|from|using|#include|require|use|export\s*\{|package)\b/.test(line)) return false;
  if (/\b(def|function|fn|func|fun|void|sub)\s+$/.test(before)) return false; // declaring, not calling
  return true;
}