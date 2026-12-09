// Messages for this feature. Keys start with "learn.". English is the source; add the same keys
// to the other locales below (es, pt, fr, de, it, ru, zh, ja, ko, vi, th, id, tr, hi, ar).
const en = {
} as const;

type Msgs = Partial<Record<keyof typeof en, string>>;

export const learning: { en: typeof en } & Record<string, Msgs> = {
  en,
};