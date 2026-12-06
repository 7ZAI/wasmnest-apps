/**
 * 代码高亮主题注册表：id 合法性、解析回退、双主题语义、外观取色、文案键存在
 */
import { describe, it, expect } from 'vitest'
import zhCN from '@/i18n/zh-CN'
import {
  CODE_THEME_OPTIONS,
  DEFAULT_CODE_THEME_ID,
  isCodeAppearance,
  isCodeThemeId,
  resolveThemeColors,
  resolveThemeModules,
  resolveThemePair,
} from '@/utils/projects/codeThemes'

describe('codeThemes', () => {
  it('VS Code 打头，共 7 组主题', () => {
    expect(CODE_THEME_OPTIONS.map((option) => option.id)).toEqual([
      'vscode',
      'vitesse',
      'github',
      'one',
      'solarized',
      'monokai',
      'nord',
    ])
    expect(DEFAULT_CODE_THEME_ID).toBe('vscode')
  })

  it('vscode 解析为 VS Code 双主题', () => {
    expect(resolveThemePair('vscode')).toEqual({
      light: 'light-plus',
      dark: 'dark-plus',
    })
    expect(resolveThemePair('vitesse')).toEqual({
      light: 'vitesse-light',
      dark: 'vitesse-dark',
    })
  })

  it('单主题选项浅深模块相同，显式主题不随外观切换', () => {
    const monokai = resolveThemeModules('monokai')
    expect(monokai.light).toBe(monokai.dark)
    expect(resolveThemePair('monokai')).toEqual({ light: 'monokai', dark: 'monokai' })
    const nord = resolveThemeModules('nord')
    expect(nord.light).toBe(nord.dark)
  })

  it('未知 id 回退默认主题', () => {
    expect(resolveThemePair('unknown' as never)).toEqual(resolveThemePair('vscode'))
    expect(resolveThemeColors('unknown' as never, 'dark')).toEqual(
      resolveThemeColors(DEFAULT_CODE_THEME_ID, 'dark'),
    )
    expect(isCodeThemeId('unknown')).toBe(false)
    expect(isCodeThemeId('vscode')).toBe(true)
    expect(isCodeThemeId('github')).toBe(true)
    // 旧版本的「跟随应用深浅色」不再是合法主题
    expect(isCodeThemeId('auto')).toBe(false)
  })

  it('外观只接受深色 / 浅色，取色按外观选对应的那一套', () => {
    expect(isCodeAppearance('dark')).toBe(true)
    expect(isCodeAppearance('light')).toBe(true)
    expect(isCodeAppearance('auto')).toBe(false)

    const dark = resolveThemeColors('vscode', 'dark')
    const light = resolveThemeColors('vscode', 'light')
    expect(dark).toEqual({ background: '#1E1E1E', foreground: '#D4D4D4' })
    expect(light).toEqual({ background: '#FFFFFF', foreground: '#000000' })
  })

  it('每个选项的文案键都在中文语言表中，预览色为合法色值', () => {
    for (const option of CODE_THEME_OPTIONS) {
      expect(zhCN[option.labelKey as keyof typeof zhCN], option.labelKey).toBeTruthy()
      for (const colors of [option.colors.light, option.colors.dark]) {
        expect(colors.background).toMatch(/^#[0-9a-fA-F]{3,6}$/)
        expect(colors.foreground).toMatch(/^#[0-9a-fA-F]{3,8}$/)
      }
      expect(option.names.light.length).toBeGreaterThan(0)
      expect(option.names.dark.length).toBeGreaterThan(0)
    }
  })
})
