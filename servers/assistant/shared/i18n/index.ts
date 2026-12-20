import en from './en'
import zhCN, { type MessageSchema } from './zh-CN'

export type AssistantLocale = 'zh-CN' | 'en'
export type { MessageSchema }

export const MESSAGES: Record<AssistantLocale, MessageSchema> = {
  'zh-CN': zhCN,
  en,
}

export function normalizeLocale(raw: string | undefined | null): AssistantLocale {
  return typeof raw === 'string' && raw.toLowerCase().startsWith('en') ? 'en' : 'zh-CN'
}

export type Translate = (key: string, params?: Record<string, unknown>) => string

export function translate(
  locale: AssistantLocale,
  key: string,
  params?: Record<string, unknown>,
): string {
  const catalog = MESSAGES[locale] as Record<string, string>
  const template = catalog[key] ?? key
  if (!params) return template
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined || value === null ? match : String(value)
  })
}

export function createTranslator(getLocale: () => AssistantLocale): Translate {
  return (key, params) => translate(getLocale(), key, params)
}
