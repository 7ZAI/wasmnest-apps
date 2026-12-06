/**
 * 代码显示设置清洗：缺字段补默认、非法值收敛、版本演进、错误输入
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_CODE_VIEWER_SETTINGS,
  sanitizeCodeViewerSettings,
} from '@/utils/projects/codeViewerSettings'

describe('sanitizeCodeViewerSettings', () => {
  it('合法值原样保留', () => {
    const result = sanitizeCodeViewerSettings({
      schemaVersion: 3,
      appearance: 'light',
      themeId: 'github',
      fontFamily: 'ligatures',
      fontSize: 16,
      tabSize: 8,
      wordWrap: true,
      lineNumbers: false,
      highlight: false,
    })
    expect(result.settings).toEqual({
      schemaVersion: 3,
      appearance: 'light',
      themeId: 'github',
      fontFamily: 'ligatures',
      fontSize: 16,
      tabSize: 8,
      wordWrap: true,
      lineNumbers: false,
      highlight: false,
    })
    expect(result.repaired).toEqual([])
  })

  it('缺字段补默认', () => {
    const result = sanitizeCodeViewerSettings({ themeId: 'nord' })
    expect(result.settings).toEqual({ ...DEFAULT_CODE_VIEWER_SETTINGS, themeId: 'nord' })
    expect(result.repaired).toEqual([])
  })

  it('非法类型与越界值收敛，并记录字段名', () => {
    const result = sanitizeCodeViewerSettings({
      appearance: 'dim',
      themeId: 'unknown',
      fontFamily: 'mono',
      fontSize: 999,
      tabSize: 3,
      wordWrap: 'yes',
      lineNumbers: 1,
      highlight: null,
    })
    expect(result.settings).toEqual({ ...DEFAULT_CODE_VIEWER_SETTINGS })
    expect(result.repaired).toEqual([
      'appearance',
      'themeId',
      'fontFamily',
      'fontSize',
      'tabSize',
      'wordWrap',
      'lineNumbers',
      'highlight',
    ])
  })

  it('旧版「跟随应用深浅色」主题迁移为 VS Code，不算脏值', () => {
    const result = sanitizeCodeViewerSettings({ schemaVersion: 2, themeId: 'auto' })
    expect(result.settings.themeId).toBe('vscode')
    expect(result.repaired).toEqual([])
  })

  it('字号允许边界 10 与 20', () => {
    expect(sanitizeCodeViewerSettings({ fontSize: 10 }).settings.fontSize).toBe(10)
    expect(sanitizeCodeViewerSettings({ fontSize: 20 }).settings.fontSize).toBe(20)
  })

  it('字体族只接受三个预设值', () => {
    expect(sanitizeCodeViewerSettings({ fontFamily: 'vscode' }).settings.fontFamily).toBe('vscode')
    expect(sanitizeCodeViewerSettings({ fontFamily: 'system' }).settings.fontFamily).toBe('system')
    expect(sanitizeCodeViewerSettings({ fontFamily: 'ligatures' }).settings.fontFamily).toBe(
      'ligatures',
    )
  })

  it('KV 里没有记录时静默用默认，不记脏值', () => {
    const result = sanitizeCodeViewerSettings(undefined)
    expect(result.settings).toEqual({ ...DEFAULT_CODE_VIEWER_SETTINGS })
    expect(result.repaired).toEqual([])
  })

  it('非对象 / null / 解析失败的字符串返回全默认', () => {
    for (const raw of [null, 42, [], 'not-json', true]) {
      const result = sanitizeCodeViewerSettings(raw)
      expect(result.settings).toEqual({ ...DEFAULT_CODE_VIEWER_SETTINGS })
      expect(result.repaired).toEqual(['root'])
    }
  })

  it('历史双重编码的 JSON 字符串仍能恢复', () => {
    const payload = JSON.stringify({ themeId: 'one', fontSize: 14 })
    const result = sanitizeCodeViewerSettings(payload)
    expect(result.settings.themeId).toBe('one')
    expect(result.settings.fontSize).toBe(14)
  })

  it('未来版本不猜测语义，整体回默认并记录版本字段', () => {
    const result = sanitizeCodeViewerSettings({
      schemaVersion: 99,
      themeId: 'github',
      fontSize: 18,
    })
    expect(result.settings).toEqual({ ...DEFAULT_CODE_VIEWER_SETTINGS })
    expect(result.repaired).toEqual(['schemaVersion'])
  })

  it('默认设置被冻结，代码区默认深色', () => {
    expect(Object.isFrozen(DEFAULT_CODE_VIEWER_SETTINGS)).toBe(true)
    expect(DEFAULT_CODE_VIEWER_SETTINGS.appearance).toBe('dark')
    expect(DEFAULT_CODE_VIEWER_SETTINGS.themeId).toBe('vscode')
    expect(DEFAULT_CODE_VIEWER_SETTINGS.fontFamily).toBe('vscode')
    expect(DEFAULT_CODE_VIEWER_SETTINGS.fontSize).toBe(13)
    expect(DEFAULT_CODE_VIEWER_SETTINGS.tabSize).toBe(4)
  })
})
