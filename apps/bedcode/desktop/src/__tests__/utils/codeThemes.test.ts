/**
 * 代码高亮主题注册表：id 合法性、解析回退、双主题语义、文案键存在
 */
import { describe, it, expect } from 'vitest'
import zhCN from '@/i18n/zh-CN'
import {
  CODE_THEME_OPTIONS,
  isCodeThemeId,
  resolveThemeColors,
  resolveThemeModules,
  resolveThemePair,
} from '@/utils/projects/codeThemes'

describe('codeThemes', () => {
  it('包含 auto、VS Code 与 6 组可选主题', () => {
    expect(CODE_THEME_OPTIONS.map((option) => option.id)).toEqual([
      'auto',
      'vscode',
      'vitesse',
      'github',
      'one',
      'solarized',
      'monokai',
      'nord',
    ])
  })

  it('auto 与 vscode 都解析为 VS Code 双主题', () => {
    expect(resolveThemePair('auto')).toEqual({
      light: 'light-plus',
      dark: 'dark-plus',
    })
    expect(resolveThemePair('vscode')).toEqual(resolveThemePair('auto'))
    expect(resolveThemePair('vitesse')).toEqual({
      light: 'vitesse-light',
      dark: 'vitesse-dark',
    })
  })

  it('单主题选项浅深模块相同，显式主题不随宿主切换', () => {
    const monokai = resolveThemeModules('monokai')
    expect(monokai.light).toBe(monokai.dark)
    expect(resolveThemePair('monokai')).toEqual({ light: 'monokai', dark: 'monokai' })
    const nord = resolveThemeModules('nord')
    expect(nord.light).toBe(nord.dark)
  })

  it('未知 id 回退 auto', () => {
    expect(resolveThemePair('unknown' as never)).toEqual(resolveThemePair('auto'))
    expect(resolveThemeColors('unknown' as never)).toEqual(resolveThemeColors('auto'))
    expect(isCodeThemeId('unknown')).toBe(false)
    expect(isCodeThemeId('vscode')).toBe(true)
    expect(isCodeThemeId('github')).toBe(true)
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
