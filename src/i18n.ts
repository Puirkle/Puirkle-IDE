// Message catalog for shell strings (Spaces, belts, menus, status bar, settings, toasts).
// English (src/i18n/en.ts) is the source; each other locale in src/i18n/ is a Partial of it.
// The locale is read once at start (localStorage "puirkle.locale", else the OS language);
// changing it takes effect after a reload.
import { en } from "./i18n/en";
import { es } from "./i18n/es";
import { pt } from "./i18n/pt";
import { fr } from "./i18n/fr";
import { de } from "./i18n/de";
import { it } from "./i18n/it";
import { ru } from "./i18n/ru";
import { zh } from "./i18n/zh";
import { ja } from "./i18n/ja";
import { ko } from "./i18n/ko";
import { vi } from "./i18n/vi";
import { th } from "./i18n/th";
import { id } from "./i18n/id";
import { tr } from "./i18n/tr";
import { hi } from "./i18n/hi";
import { ar } from "./i18n/ar";
import { featureEn, featureMessages } from "./i18n/features";

export type MessageKey = keyof typeof en | keyof typeof featureEn;
type Catalog = Partial<Record<MessageKey, string>>;

const base: Record<string, Catalog> = { en, es, pt, fr, de, it, ru, zh, ja, ko, vi, th, id, tr, hi, ar };
const english: Record<MessageKey, string> = { ...en, ...featureEn };
const catalogs: Record<string, Catalog> = Object.fromEntries(
  Object.entries(base).map(([code, cat]) => [code, { ...cat, ...(code === "en" ? featureEn : featureMessages(code)) }]),
);

/** Languages offered in Settings, each named in its own language. */
export const LANGUAGES: { code: string; name: string }[] = [
  { code: "en", name: "English" },
  { code: "es", name: "Español" },
  { code: "pt", name: "Português (Brasil)" },
  { code: "fr", name: "Français" },
  { code: "de", name: "Deutsch" },
  { code: "it", name: "Italiano" },
  { code: "ru", name: "Русский" },
  { code: "zh", name: "简体中文" },
  { code: "ja", name: "日本語" },
  { code: "ko", name: "한국어" },
  { code: "vi", name: "Tiếng Việt" },
  { code: "th", name: "ไทย" },
  { code: "id", name: "Bahasa Indonesia" },
  { code: "tr", name: "Türkçe" },
  { code: "hi", name: "हिन्दी" },
  { code: "ar", name: "العربية" },
];

export const LOCALE_KEY = "puirkle.locale";

function pickLocale(): string {
  let want = "en";
  try {
    want = (localStorage.getItem(LOCALE_KEY) || navigator.language || "en").toLowerCase();
  } catch {
    /* storage unavailable */
  }
  if (catalogs[want]) return want;
  const base = want.split("-")[0];
  return catalogs[base] ? base : "en";
}

/** The active locale code ("en", "fr", "zh", ...). */
export const locale = pickLocale();
const active: Catalog = catalogs[locale];

if (typeof document !== "undefined") {
  document.documentElement.lang = locale === "zh" ? "zh-CN" : locale === "pt" ? "pt-BR" : locale;
  document.documentElement.dir = locale === "ar" ? "rtl" : "ltr";
}

/** Translate a shell string; falls back to English. `{name}` placeholders are filled from vars. */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const s: string = active[key] ?? english[key];
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}
