import { monaco } from "../monacoSetup";
import { api, basename } from "../ipc";
import { editFile, onRenamed } from "../workspace";
import { toast } from "../store";
import { toRange, uriToPathOrId, type LTextEdit } from "./convert";
import { t as tr } from "../i18n";

export function applyEditsToModel(model: monaco.editor.ITextModel, edits: LTextEdit[]) {
  if (!edits?.length) return;
  model.pushStackElement();
  model.pushEditOperations(
    [],
    edits.map((e) => ({ range: toRange(e.range), text: e.newText, forceMoveMarkers: true })),
    () => null,
  );
  model.pushStackElement();
}

async function applyToUri(uri: string, edits: LTextEdit[]) {
  const path = uriToPathOrId(uri);
  if (path.includes("://")) return; // read-only virtual doc
  await editFile(path, (model) => applyEditsToModel(model, edits));
}

/** Apply an LSP WorkspaceEdit across open and unopened files. */
export async function applyWorkspaceEdit(edit: any): Promise<boolean> {
  if (!edit) return false;
  try {
    if (Array.isArray(edit.documentChanges)) {
      for (const ch of edit.documentChanges) {
        if (ch.kind === "create") {
          const p = uriToPathOrId(ch.uri);
          if (!(await api.pathExists(p)) || ch.options?.overwrite) await api.writeFile(p, "");
        } else if (ch.kind === "rename") {
          const from = uriToPathOrId(ch.oldUri);
          const to = uriToPathOrId(ch.newUri);
          await api.renamePath(from, to);
          await onRenamed(from, to);
        } else if (ch.kind === "delete") {
          await api.deletePath(uriToPathOrId(ch.uri));
        } else if (ch.textDocument) {
          await applyToUri(ch.textDocument.uri, ch.edits.map((e: any) => ("newText" in e ? e : e)));
        }
      }
    } else if (edit.changes) {
      for (const [uri, edits] of Object.entries(edit.changes)) await applyToUri(uri, edits as LTextEdit[]);
    }
    return true;
  } catch (e) {
    toast("error", tr("toast.editFailed", { error: String(e) }));
    return false;
  }
}

export function describeEditFiles(edit: any): string {
  const uris = new Set<string>();
  for (const ch of edit?.documentChanges ?? []) uris.add(ch.textDocument?.uri ?? ch.uri ?? ch.newUri);
  for (const u of Object.keys(edit?.changes ?? {})) uris.add(u);
  return [...uris].filter(Boolean).map((u) => basename(uriToPathOrId(u))).join(", ");
}
