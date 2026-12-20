import en from "./en";
import zhCN from "./zh-CN";

export type NewsLocale = "zh-CN" | "en";

export type MessageKey = keyof typeof zhCN;

export const MESSAGES = {
  "zh-CN": zhCN,
  en,
} as const;

export function normalizeLocale(value: string | undefined | null): NewsLocale {
  return typeof value === "string" && value.toLowerCase().startsWith("en") ? "en" : "zh-CN";
}

export type Translate = (key: string, params?: Record<string, unknown>) => string;

export function translate(
  locale: NewsLocale,
  key: string,
  params?: Record<string, unknown>,
): string {
  const table = MESSAGES[locale] as unknown as Record<string, string>;
  const template = table[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

export function createTranslator(getLocale: () => NewsLocale): Translate {
  return (key, params) => translate(getLocale(), key, params);
}

export { zhCN, en };
