/**
 * 代码高亮主题注册表
 *
 * 所有主题模块静态引入：桌面挂载包是单文件产物，动态 import 会被构建器内联，
 * 不减小体积，只会多出异步与失败分支。运行期按需把主题注册进 shiki 单例，未选中
 * 的主题不参与 tokenize。
 *
 * 三个概念分开：`light` / `dark` 是主题模块（注册用），`names` 是注册名
 * （`codeToHtml` 引用），`preview` 是设置面板的纯展示色块。
 */

import themeVitesseLight from '@shikijs/themes/vitesse-light'
import themeVitesseDark from '@shikijs/themes/vitesse-dark'
import themeGithubLight from '@shikijs/themes/github-light'
import themeGithubDark from '@shikijs/themes/github-dark'
import themeOneLight from '@shikijs/themes/one-light'
import themeOneDark from '@shikijs/themes/one-dark-pro'
import themeSolarizedLight from '@shikijs/themes/solarized-light'
import themeSolarizedDark from '@shikijs/themes/solarized-dark'
import themeMonokai from '@shikijs/themes/monokai'
import themeNord from '@shikijs/themes/nord'

type ThemeModule = typeof themeVitesseLight

export type CodeThemeId = 'auto' | 'vitesse' | 'github' | 'one' | 'solarized' | 'monokai' | 'nord'

export interface CodeThemeOption {
  id: CodeThemeId
  labelKey: string
  light: ThemeModule
  dark: ThemeModule
  names: { light: string; dark: string }
  /** 预览色块：取主题背景色近似值，仅用于设置面板 */
  preview: { light: string; dark: string }
}

const VITESSE_NAMES = { light: 'vitesse-light', dark: 'vitesse-dark' }

export const CODE_THEME_OPTIONS: readonly CodeThemeOption[] = [
  {
    id: 'auto',
    labelKey: 'project.codeSettings.themeAuto',
    light: themeVitesseLight,
    dark: themeVitesseDark,
    names: VITESSE_NAMES,
    preview: { light: '#ffffff', dark: '#121212' },
  },
  {
    id: 'vitesse',
    labelKey: 'project.codeSettings.themeVitesse',
    light: themeVitesseLight,
    dark: themeVitesseDark,
    names: VITESSE_NAMES,
    preview: { light: '#ffffff', dark: '#121212' },
  },
  {
    id: 'github',
    labelKey: 'project.codeSettings.themeGithub',
    light: themeGithubLight,
    dark: themeGithubDark,
    names: { light: 'github-light', dark: 'github-dark' },
    preview: { light: '#ffffff', dark: '#0d1117' },
  },
  {
    id: 'one',
    labelKey: 'project.codeSettings.themeOne',
    light: themeOneLight,
    dark: themeOneDark,
    names: { light: 'one-light', dark: 'one-dark-pro' },
    preview: { light: '#fafafa', dark: '#282c34' },
  },
  {
    id: 'solarized',
    labelKey: 'project.codeSettings.themeSolarized',
    light: themeSolarizedLight,
    dark: themeSolarizedDark,
    names: { light: 'solarized-light', dark: 'solarized-dark' },
    preview: { light: '#fdf6e3', dark: '#002b36' },
  },
  {
    id: 'monokai',
    labelKey: 'project.codeSettings.themeMonokai',
    light: themeMonokai,
    dark: themeMonokai,
    names: { light: 'monokai', dark: 'monokai' },
    preview: { light: '#272822', dark: '#272822' },
  },
  {
    id: 'nord',
    labelKey: 'project.codeSettings.themeNord',
    light: themeNord,
    dark: themeNord,
    names: { light: 'nord', dark: 'nord' },
    preview: { light: '#2e3440', dark: '#2e3440' },
  },
]

const THEME_IDS = new Set<CodeThemeId>(CODE_THEME_OPTIONS.map((option) => option.id))

export function isCodeThemeId(value: unknown): value is CodeThemeId {
  return typeof value === 'string' && THEME_IDS.has(value as CodeThemeId)
}

/** 主题 id → shiki 注册名；未知 id 回退 auto */
export function resolveThemePair(id: CodeThemeId): { light: string; dark: string } {
  const option = CODE_THEME_OPTIONS.find((item) => item.id === id)
  return (option ?? CODE_THEME_OPTIONS[0]).names
}

/** 主题 id → 主题模块对；未知 id 回退 auto */
export function resolveThemeModules(id: CodeThemeId): {
  light: ThemeModule
  dark: ThemeModule
} {
  const option = CODE_THEME_OPTIONS.find((item) => item.id === id)
  const resolved = option ?? CODE_THEME_OPTIONS[0]
  return { light: resolved.light, dark: resolved.dark }
}
