/** Minimal i18n helpers for the NSH app (zh-CN / en). */
import zhCN from "./zh-CN";
import en from "./en";

export type FileTransferLocale = "zh-CN" | "en";
export type Translate = (key: string, params?: Record<string, unknown>) => string;

const catalogs: Record<FileTransferLocale, Record<string, string>> = {
  "zh-CN": zhCN,
  en,
};

export function normalizeLocale(locale: string | null | undefined): FileTransferLocale {
  return typeof locale === "string" && locale.toLowerCase().startsWith("en") ? "en" : "zh-CN";
}

export function translate(
  locale: FileTransferLocale,
  key: string,
  params?: Record<string, unknown>,
): string {
  const template = catalogs[locale][key] ?? catalogs["zh-CN"][key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, name: string) =>
    params[name] === undefined ? `{${name}}` : String(params[name]),
  );
}
