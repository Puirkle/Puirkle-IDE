// Installing from Open VSX, and saving items imported from other IDEs as local "extensions"
// (a folder with a package.json, so they load through the same path and persist).
import { api } from "../ipc";
import { toast } from "../store";
import { quickPick } from "../dialogs";
import { t } from "../i18n";
import { formatBytes, openVsxDetails, openVsxManifest, type OvsxSummary } from "./openvsx";
import { getExtState, loadExtensions, manifestHasCode, readContributions, setBusy, usableSummary, chooseEditorTheme, type ExtMeta, type ThemeEntry } from "./manager";
import { askYesNo, confirmInstall } from "./ExtDialogs";

export const extKey = (namespace: string, name: string) => `${namespace}.${name}`.toLowerCase();

/** Ask to switch to a newly added theme (one: yes/no; several: pick one). */
export async function offerThemes(themes: ThemeEntry[]) {
  if (!themes.length) return;
  if (themes.length === 1) {
    if (await askYesNo(t("ext.theme.useNow", { name: themes[0].label }), "", t("ext.theme.use"), t("ext.theme.notNow"))) chooseEditorTheme(themes[0].id);
    return;
  }
  const pick = await quickPick(t("ext.theme.pick"), themes.map((th) => ({ label: th.label, description: th.extName, icon: "symbol-color", value: th.id })));
  if (pick) chooseEditorTheme(pick.value as string);
}

export async function installFromOpenVsx(s: OvsxSummary) {
  const key = extKey(s.namespace, s.name);
  const name = s.displayName || s.name;
  setBusy(key, "install");
  try {
    const d = await openVsxDetails(s.namespace, s.name);
    const manifest = await openVsxManifest(d);
    const adds = manifest ? usableSummary(readContributions(manifest)).map((x) => t(x.key, { count: x.count })) : [t("ext.install.unknown")];
    setBusy(key, null);
    const ok = await confirmInstall({ name, size: formatBytes(d.size), adds, hasCode: manifest ? manifestHasCode(manifest) : false });
    if (!ok) return;
    setBusy(key, "install");
    const id = `${d.namespace}.${d.name}-${d.version}`.replace(/[^A-Za-z0-9._+-]/g, "_");
    const replaces = getExtState().list.filter((e) => e.key === key && e.id !== id).map((e) => e.id);
    const meta: ExtMeta = {
      kind: "openvsx",
      namespace: d.namespace,
      name: d.name,
      version: d.version,
      displayName: d.displayName,
      description: d.description,
      publisher: d.publisher,
      iconUrl: d.iconUrl,
      enabled: true,
      installedAt: new Date().toISOString(),
    };
    await api.extInstall(id, d.downloadUrl, d.sha256Url, replaces, JSON.stringify(meta, null, 2));
    await loadExtensions();
    toast("info", t("ext.install.done", { name }));
    await offerThemes(getExtState().themes.filter((th) => th.extId === id));
  } catch (e) {
    toast("error", t("ext.install.failed", { name, error: String(e instanceof Error ? e.message : e) }));
  } finally {
    setBusy(key, null);
  }
}

function slug(s: string): string {
  return (
    s
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "item"
  );
}

/** Save an imported item as a local extension folder. Returns its id. Re-importing the same
 *  name replaces the earlier copy. */
export async function saveImported(kind: "theme" | "keymap" | "snippets", name: string, source: string, files: Record<string, string>, contributes: Record<string, unknown>): Promise<string> {
  const id = `imported-${kind}-${slug(name)}`;
  const manifest = { name: id, displayName: name, version: "1.0.0", publisher: source, contributes };
  for (const [rel, content] of Object.entries(files)) await api.extWriteFile(id, rel, content);
  await api.extWriteFile(id, "package.json", JSON.stringify(manifest, null, 2));
  const meta: ExtMeta = { kind: "imported", displayName: name, source, publisher: source, enabled: true, installedAt: new Date().toISOString() };
  await api.extWriteFile(id, ".puirkle-meta.json", JSON.stringify(meta, null, 2));
  return id;
}
