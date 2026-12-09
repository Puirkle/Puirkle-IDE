// Which Monaco theme the editor should use. Kept tiny (no Monaco import) so the editor can ask
// before the extensions have loaded; until then Puirkle's own theme is used.
import type { Settings } from "../store";

const defined = new Set<string>();

export function setExtensionThemes(ids: string[]) {
  defined.clear();
  ids.forEach((id) => defined.add(id));
}

export function editorThemeName(s: Pick<Settings, "theme" | "editorTheme">): string {
  if (s.editorTheme && defined.has(s.editorTheme)) return s.editorTheme;
  return s.theme === "dark" ? "puirkle-dark" : "puirkle-light";
}
