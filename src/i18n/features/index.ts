// Messages for newer features live in their own files (one per feature) so features can be
// built side by side without editing the same catalog. Each file exports
//   { en: { ...English, the source... }, es: { ... }, de: { ... }, ... }
// and every key must start with the feature's prefix (fix., ext., lang., learn.).
import { autofix } from "./autofix";
import { extensions } from "./extensions";
import { languages } from "./languages";
import { learning } from "./learning";
import { viewers } from "./viewers";
import { setup } from "./setup";
import { ai } from "./ai";

const modules = [autofix, extensions, languages, learning, viewers, setup, ai] as const;

export const featureEn = { ...autofix.en, ...extensions.en, ...languages.en, ...learning.en, ...viewers.en, ...setup.en, ...ai.en };

/** The feature messages for one locale (missing ones fall back to English in i18n.ts). */
export function featureMessages(locale: string): Record<string, string> {
  return Object.assign({}, ...modules.map((m) => (m as Record<string, Record<string, string> | undefined>)[locale] ?? {}));
}
