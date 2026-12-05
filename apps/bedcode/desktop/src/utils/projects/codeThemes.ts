/**
 * 代码高亮主题注册表
 *
 * 所有主题模块静态引入：桌面挂载包是单文件产物，动态 import 会被构建器内联，
 * 不减小体积，只会多出异步与失败分支。运行期按需把主题注册进 shiki 单例，未选中
 * 的主题不参与 tokenize。
 *
 * 三个概念分开：`light` / `dark` 是主题模块（注册用），`names` 是注册名
 * （`codeToHtml` 引用），`colors` 是编辑器背景 / 前景（代码区底色与行号列取色）。
 *
 * 外观（深 / 浅）由用户设置决定，不跟随宿主明暗：代码区是一块自成一体的面板，
 * 默认深色（VS Code 的默认观感），浅色是可选项。每个主题因此保留两套模块与色值，
 * 由 `appearance` 选中其中一套——标签栏、状态栏、行号列都取同一套前景 / 背景，
 * 保证任何外观下前景与底色都成对出现，不会出现「深底配深字」。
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
import themeLightPlus from '@shikijs/themes/light-plus'
import themeDarkPlus from '@shikijs/themes/dark-plus'

type ThemeModule = typeof themeVitesseLight

export type CodeThemeId = 'vscode' | 'vitesse' | 'github' | 'one' | 'solarized' | 'monokai' | 'nord'

/** 代码区外观：与宿主明暗解耦，默认深色 */
export type CodeAppearance = 'dark' | 'light'

export const DEFAULT_CODE_APPEARANCE: CodeAppearance = 'dark'

export interface CodeThemeColors {
  background: string
  foreground: string
}

export interface CodeThemeOption {
  id: CodeThemeId
  labelKey: string
  light: ThemeModule
  dark: ThemeModule
  names: { light: string; dark: string }
  colors: { light: CodeThemeColors; dark: CodeThemeColors }
}

const VSCODE_NAMES = { light: 'light-plus', dark: 'dark-plus' }
const VITESSE_NAMES = { light: 'vitesse-light', dark: 'vitesse-dark' }

function editorColors(theme: ThemeModule, fallback: CodeThemeColors): CodeThemeColors {
  const colors = (theme as { colors?: Record<string, string | undefined> }).colors
  return {
    background: colors?.['editor.background'] ?? fallback.background,
    foreground: colors?.['editor.foreground'] ?? fallback.foreground,
  }
}

function themeColors(
  light: ThemeModule,
  dark: ThemeModule,
  lightFallback: CodeThemeColors,
  darkFallback: CodeThemeColors,
): { light: CodeThemeColors; dark: CodeThemeColors } {
  return {
    light: editorColors(light, lightFallback),
    dark: editorColors(dark, darkFallback),
  }
}

export const CODE_THEME_OPTIONS: readonly CodeThemeOption[] = [
  {
    id: 'vscode',
    labelKey: 'project.codeSettings.themeVscode',
    light: themeLightPlus,
    dark: themeDarkPlus,
    names: VSCODE_NAMES,
    colors: themeColors(
      themeLightPlus,
      themeDarkPlus,
      { background: '#ffffff', foreground: '#000000' },
      { background: '#1e1e1e', foreground: '#d4d4d4' },
    ),
  },
  {
    id: 'vitesse',
    labelKey: 'project.codeSettings.themeVitesse',
    light: themeVitesseLight,
    dark: themeVitesseDark,
    names: VITESSE_NAMES,
    colors: themeColors(
      themeVitesseLight,
      themeVitesseDark,
      { background: '#ffffff', foreground: '#393a34' },
      { background: '#121212', foreground: '#dbd7ca' },
    ),
  },
  {
    id: 'github',
    labelKey: 'project.codeSettings.themeGithub',
    light: themeGithubLight,
    dark: themeGithubDark,
    names: { light: 'github-light', dark: 'github-dark' },
    colors: themeColors(
      themeGithubLight,
      themeGithubDark,
      { background: '#ffffff', foreground: '#24292e' },
      { background: '#0d1117', foreground: '#e1e4e8' },
    ),
  },
  {
    id: 'one',
    labelKey: 'project.codeSettings.themeOne',
    light: themeOneLight,
    dark: themeOneDark,
    names: { light: 'one-light', dark: 'one-dark-pro' },
    colors: themeColors(
      themeOneLight,
      themeOneDark,
      { background: '#fafafa', foreground: '#383a42' },
      { background: '#282c34', foreground: '#abb2bf' },
    ),
  },
  {
    id: 'solarized',
    labelKey: 'project.codeSettings.themeSolarized',
    light: themeSolarizedLight,
    dark: themeSolarizedDark,
    names: { light: 'solarized-light', dark: 'solarized-dark' },
    colors: themeColors(
      themeSolarizedLight,
      themeSolarizedDark,
      { background: '#fdf6e3', foreground: '#657b83' },
      { background: '#002b36', foreground: '#839496' },
    ),
  },
  {
    id: 'monokai',
    labelKey: 'project.codeSettings.themeMonokai',
    light: themeMonokai,
    dark: themeMonokai,
    names: { light: 'monokai', dark: 'monokai' },
    colors: themeColors(
      themeMonokai,
      themeMonokai,
      { background: '#272822', foreground: '#f8f8f2' },
      { background: '#272822', foreground: '#f8f8f2' },
    ),
  },
  {
    id: 'nord',
    labelKey: 'project.codeSettings.themeNord',
    light: themeNord,
    dark: themeNord,
    names: { light: 'nord', dark: 'nord' },
    colors: themeColors(
      themeNord,
      themeNord,
      { background: '#2e3440', foreground: '#d8dee9' },
      { background: '#2e3440', foreground: '#d8dee9' },
    ),
  },
]

const THEME_IDS = new Set<CodeThemeId>(CODE_THEME_OPTIONS.map((option) => option.id))

/** 默认主题（VS Code 深色，与用户对「代码块」的默认预期一致） */
export const DEFAULT_CODE_THEME_ID: CodeThemeId = CODE_THEME_OPTIONS[0].id

export function isCodeThemeId(value: unknown): value is CodeThemeId {
  return typeof value === 'string' && THEME_IDS.has(value as CodeThemeId)
}

export function isCodeAppearance(value: unknown): value is CodeAppearance {
  return value === 'dark' || value === 'light'
}

function findOption(id: CodeThemeId): CodeThemeOption {
  return CODE_THEME_OPTIONS.find((item) => item.id === id) ?? CODE_THEME_OPTIONS[0]
}

/** 主题 id → shiki 注册名；未知 id 回退默认主题 */
export function resolveThemePair(id: CodeThemeId): { light: string; dark: string } {
  return findOption(id).names
}

/** 主题 id → 主题模块对；未知 id 回退默认主题 */
export function resolveThemeModules(id: CodeThemeId): {
  light: ThemeModule
  dark: ThemeModule
} {
  const resolved = findOption(id)
  return { light: resolved.light, dark: resolved.dark }
}

/** 主题 id + 外观 → 编辑器背景 / 前景；未知 id 回退默认主题 */
export function resolveThemeColors(id: CodeThemeId, appearance: CodeAppearance): CodeThemeColors {
  return findOption(id).colors[appearance]
}
