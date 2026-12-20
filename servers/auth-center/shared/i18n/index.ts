import en from "./en";
import zhCN from "./zh-CN";

export type AuthLocale = "zh-CN" | "en";

export const MESSAGES: Record<AuthLocale, Record<string, string>> = {
  "zh-CN": zhCN,
  en,
};

export function normalizeLocale(raw: string | undefined | null): AuthLocale {
  return typeof raw === "string" && raw.toLowerCase().startsWith("en") ? "en" : "zh-CN";
}

export type Translate = (key: string, params?: Record<string, unknown>) => string;

export function translate(
  locale: AuthLocale,
  key: string,
  params?: Record<string, unknown>,
): string {
  const template = MESSAGES[locale][key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

export function createTranslator(getLocale: () => AuthLocale): Translate {
  return (key, params) => translate(getLocale(), key, params);
}
