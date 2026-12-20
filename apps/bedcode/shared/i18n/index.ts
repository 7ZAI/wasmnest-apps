/**
 * BedCode 共享 i18n（桌面 / 移动共用）
 *
 * 旧前端使用 vue-i18n 的扁平命名空间键（桌面）与嵌套域对象（移动）；迁移到 NSH
 * 后由本模块提供等价能力：`translate()` 从自持文案表取模板并做 `{param}` 插值，
 * 语言跟随 `HostBridge` 的 locale 事件（`onLocaleChange`）。
 *
 * 文案来源：
 * 1. 桌面 `desktop/src/i18n/{zh-CN,en}.ts` 的扁平表（键为准，优先）；
 * 2. 移动各域 i18n 的嵌套树（展平后补桌面缺失的键，双端同构）。
 */
import zhCN from "./zh-CN";
import en from "./en";
import { agentZh, agentEn } from "./agent-additions";
import { messagesZhCN as appZhCN, messagesEn as appEn } from "./mobile/app";
import { messagesZhCN as fileExplorerZhCN, messagesEn as fileExplorerEn } from "./mobile/fileExplorer";
import { messagesZhCN as hostZhCN, messagesEn as hostEn } from "./mobile/host";
import { messagesZhCN as projectsZhCN, messagesEn as projectsEn } from "./mobile/projects";
import { messagesZhCN as settingsZhCN, messagesEn as settingsEn } from "./mobile/settings";
import { messages as taskMessages } from "./mobile/task";
import { messagesZhCN as terminalZhCN, messagesEn as terminalEn } from "./mobile/terminal";

export type BedcodeLocale = "zh-CN" | "en";
export type Translate = (key: string, params?: Record<string, unknown>) => string;

/** 嵌套文案树 → 点号扁平键（只处理对象/字符串叶子） */
function flatten(tree: unknown, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  if (!tree || typeof tree !== "object") return out;
  for (const [key, value] of Object.entries(tree as Record<string, unknown>)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object") {
      Object.assign(out, flatten(value, path));
    } else if (value !== undefined && value !== null) {
      out[path] = String(value);
    }
  }
  return out;
}

const mobileZh: Record<string, string> = {
  ...flatten(appZhCN),
  ...flatten(fileExplorerZhCN),
  ...flatten(hostZhCN),
  ...flatten(projectsZhCN),
  ...flatten(settingsZhCN),
  ...flatten(taskMessages["zh-CN"] ?? {}),
  ...flatten(terminalZhCN),
};

const mobileEn: Record<string, string> = {
  ...flatten(appEn),
  ...flatten(fileExplorerEn),
  ...flatten(hostEn),
  ...flatten(projectsEn),
  ...flatten(settingsEn),
  ...flatten(taskMessages.en ?? {}),
  ...flatten(terminalEn),
};

export const MESSAGES: Record<BedcodeLocale, Record<string, string>> = {
  "zh-CN": { ...mobileZh, ...zhCN, ...agentZh },
  en: { ...mobileEn, ...en, ...agentEn },
};

export function normalizeLocale(value: string | undefined | null): BedcodeLocale {
  return typeof value === "string" && value.toLowerCase().startsWith("en") ? "en" : "zh-CN";
}

export function translate(
  locale: BedcodeLocale,
  key: string,
  params?: Record<string, unknown>,
): string {
  const table = MESSAGES[locale];
  const template = table[key] ?? key;
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name];
    return value === undefined || value === null ? match : String(value);
  });
}

export function createTranslator(getLocale: () => BedcodeLocale): Translate {
  return (key, params) => translate(getLocale(), key, params);
}

export { zhCN, en };