/**
 * 代码显示设置的 schema 与清洗
 *
 * KV 里的历史值可能是旧版本、被手工改坏或双重 JSON 编码。读取一律经过这里：
 * 合法字段保留，非法字段收敛到默认值并只记录字段名（不记值），保证界面不会因为
 * 一条脏数据而崩溃或显示异常字号。
 */

import {
  DEFAULT_CODE_APPEARANCE,
  DEFAULT_CODE_THEME_ID,
  isCodeAppearance,
  isCodeThemeId,
  type CodeAppearance,
  type CodeThemeId,
} from './codeThemes'

export const CODE_SETTINGS_KEY = 'project.codeViewer.settings'
export const CODE_SETTINGS_SCHEMA_VERSION = 3
export const FONT_SIZE_MIN = 10
export const FONT_SIZE_MAX = 20
export const TAB_SIZE_CHOICES = [2, 4, 8] as const
export const FONT_FAMILY_CHOICES = ['vscode', 'system', 'ligatures'] as const

export type TabSize = (typeof TAB_SIZE_CHOICES)[number]
export type CodeFontFamily = (typeof FONT_FAMILY_CHOICES)[number]

export interface CodeViewerSettings {
  schemaVersion: typeof CODE_SETTINGS_SCHEMA_VERSION
  /** 代码区外观：深色（默认）/ 浅色，与宿主明暗无关 */
  appearance: CodeAppearance
  themeId: CodeThemeId
  fontFamily: CodeFontFamily
  fontSize: number
  tabSize: TabSize
  wordWrap: boolean
  lineNumbers: boolean
  highlight: boolean
}

export const DEFAULT_CODE_VIEWER_SETTINGS: CodeViewerSettings = Object.freeze({
  schemaVersion: CODE_SETTINGS_SCHEMA_VERSION,
  appearance: DEFAULT_CODE_APPEARANCE,
  themeId: DEFAULT_CODE_THEME_ID,
  fontFamily: 'vscode',
  fontSize: 13,
  tabSize: 4,
  wordWrap: false,
  lineNumbers: true,
  highlight: true,
})

/** 旧版本里「跟随应用深浅色」的取值：等价于 VS Code 主题，迁移时不记修复 */
const LEGACY_AUTO_THEME = 'auto'

export interface SanitizeResult {
  settings: CodeViewerSettings
  /** 被补默认或收敛的字段名，仅用于日志 */
  repaired: readonly string[]
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseRaw(raw: unknown): Record<string, unknown> | null {
  let candidate = raw
  if (typeof candidate === 'string') {
    try {
      candidate = JSON.parse(candidate)
    } catch {
      return null
    }
  }
  return isPlainObject(candidate) ? candidate : null
}

function isCodeFontFamily(value: unknown): value is CodeFontFamily {
  return typeof value === 'string' && (FONT_FAMILY_CHOICES as readonly string[]).includes(value)
}

/** 清洗任意来源的设置值；非对象 / 解析失败返回全默认 */
export function sanitizeCodeViewerSettings(raw: unknown): SanitizeResult {
  // KV 里没有这条记录是正常首启，不是脏数据：静默用默认值
  if (raw === undefined) {
    return { settings: { ...DEFAULT_CODE_VIEWER_SETTINGS }, repaired: [] }
  }

  const record = parseRaw(raw)
  if (!record) {
    return { settings: { ...DEFAULT_CODE_VIEWER_SETTINGS }, repaired: ['root'] }
  }

  const repaired: string[] = []
  const version = record.schemaVersion
  if (typeof version === 'number' && version > CODE_SETTINGS_SCHEMA_VERSION) {
    return { settings: { ...DEFAULT_CODE_VIEWER_SETTINGS }, repaired: ['schemaVersion'] }
  }

  const settings: CodeViewerSettings = { ...DEFAULT_CODE_VIEWER_SETTINGS }

  if (isCodeAppearance(record.appearance)) {
    settings.appearance = record.appearance
  } else if (record.appearance !== undefined) {
    repaired.push('appearance')
  }

  if (isCodeThemeId(record.themeId)) {
    settings.themeId = record.themeId
  } else if (record.themeId === LEGACY_AUTO_THEME) {
    settings.themeId = DEFAULT_CODE_THEME_ID
  } else if (record.themeId !== undefined) {
    repaired.push('themeId')
  }

  if (isCodeFontFamily(record.fontFamily)) {
    settings.fontFamily = record.fontFamily
  } else if (record.fontFamily !== undefined) {
    repaired.push('fontFamily')
  }

  const fontSize = record.fontSize
  if (
    typeof fontSize === 'number' &&
    Number.isInteger(fontSize) &&
    fontSize >= FONT_SIZE_MIN &&
    fontSize <= FONT_SIZE_MAX
  ) {
    settings.fontSize = fontSize
  } else if (fontSize !== undefined) {
    repaired.push('fontSize')
  }

  const tabSize = record.tabSize
  if (tabSize === 2 || tabSize === 4 || tabSize === 8) {
    settings.tabSize = tabSize
  } else if (tabSize !== undefined) {
    repaired.push('tabSize')
  }

  for (const key of ['wordWrap', 'lineNumbers', 'highlight'] as const) {
    const value = record[key]
    if (typeof value === 'boolean') {
      settings[key] = value
    } else if (value !== undefined) {
      repaired.push(key)
    }
  }

  return { settings, repaired }
}
