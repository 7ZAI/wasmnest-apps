import en from "./en";
import type { MessageSchema } from "./messages";
import zhCN from "./zh-CN";

export type { MessageSchema };
export type AppLocale = "zh-CN" | "en";

export const MESSAGES: Record<AppLocale, MessageSchema> = {
  "zh-CN": zhCN,
  en,
};

export function normalizeLocale(value: string | undefined | null): AppLocale {
  return typeof value === "string" && value.toLowerCase().startsWith("en") ? "en" : "zh-CN";
}

export function translate(locale: AppLocale, key: string, params?: Record<string, unknown>): string {
  const catalog = MESSAGES[locale] as unknown as Record<string, string>;
  const template = catalog[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

export type Translate = (key: string, params?: Record<string, unknown>) => string;

export function createTranslator(getLocale: () => AppLocale): Translate {
  return (key, params) => translate(getLocale(), key, params);
}
