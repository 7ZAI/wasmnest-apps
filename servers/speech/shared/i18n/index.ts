import en from "./en";
import type { MessageSchema } from "./zh-CN";
import zhCN from "./zh-CN";

export type SpeechLocale = "zh-CN" | "en";
export type { MessageSchema };

export const MESSAGES: Record<SpeechLocale, MessageSchema> = {
  "zh-CN": zhCN,
  en,
};

export function normalizeLocale(raw: string | undefined | null): SpeechLocale {
  return typeof raw === "string" && raw.toLowerCase().startsWith("en") ? "en" : "zh-CN";
}

export type Translate = (key: string, params?: Record<string, unknown>) => string;

export function translate(locale: SpeechLocale, key: string, params?: Record<string, unknown>): string {
  const catalog = MESSAGES[locale] as Record<string, string>;
  const template = catalog[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

export function createTranslator(getLocale: () => SpeechLocale): Translate {
  return (key, params) => translate(getLocale(), key, params);
}
