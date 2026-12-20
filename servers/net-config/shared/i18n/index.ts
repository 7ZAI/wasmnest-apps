import en from "./en";
import type { MessageSchema } from "./messages";
import zhCN from "./zh-CN";

export type NetConfigLocale = "zh-CN" | "en";

export const MESSAGES: Record<NetConfigLocale, MessageSchema> = {
  "zh-CN": zhCN,
  en,
};

export function normalizeLocale(raw: string | undefined | null): NetConfigLocale {
  return typeof raw === "string" && raw.toLowerCase().startsWith("en") ? "en" : "zh-CN";
}

export type Translate = (key: string, params?: Record<string, unknown>) => string;

export function translate(
  locale: NetConfigLocale,
  key: string,
  params?: Record<string, unknown>,
): string {
  const catalog = MESSAGES[locale] as Record<string, string>;
  const template = catalog[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

/** Translator that follows the current locale signal when read inside a binding. */
export function createTranslator(getLocale: () => NetConfigLocale): Translate {
  return (key, params) => translate(getLocale(), key, params);
}
