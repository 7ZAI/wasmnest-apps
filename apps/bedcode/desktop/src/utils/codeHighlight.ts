/**
 * 只读源码查看器的语法高亮（shiki）
 *
 * 语言/主题表与移动端 `mobile/src/fileExplorer/composables/useCodeHighlight.ts` 同源：
 * 两端看同一个文件的着色结果一致。差异只在消费方式——桌面端已有独立行号列，
 * 这里只产出 shiki 的 `<pre class="shiki">` 片段，行号仍由查看器自己渲染。
 *
 * 构建约束（桌面挂载包 = 单文件 `dist/index.js`）：
 * - oniguruma 引擎用 `shiki/wasm` 的**内联**变体（base64 wasm 编进 bundle），
 *   不产出额外资产文件，符合 `inlineDynamicImports` 单产物契约；
 * - 高亮器惰性初始化：只有真正打开文件时才付出 wasm 编译与语言注册的成本，
 *   不拖慢 app 启动。
 *
 * 双主题（`defaultColor: false`）：HTML 里每个 token 同时带 `--shiki-light` /
 * `--shiki-dark`，由查看器的 CSS 按代码区外观（深 / 浅）取值，切换外观不需要
 * 重新 tokenize，也不需要 JS 观察宿主主题变化。
 *
 * 版本钉死 4.5.0（package.json 精确版本）：4.6 起 `wasm-inlined` 改为
 * `Blob.stream() + DecompressionStream + Response.bytes()` 加载 wasm，这些 API
 * 在较旧 WebKitGTK 上缺失（实测 happy-dom / 老引擎直接抛 `.stream is not a
 * function`）。4.5.0 是 `atob` + `WebAssembly.instantiate`，兼容面与移动端一致。
 * 升级 shiki 前先确认目标宿主 WebView 支持上述 API。
 */
import { createHighlighterCore } from 'shiki/core'
import { createOnigurumaEngine } from 'shiki/engine/oniguruma'
import type { HighlighterCore } from 'shiki/core'
import { getLangByFilename } from './projects/fileKinds'

// 语言映射与文件树图标共用一份注册表（见 `projects/fileKinds.ts`）。这里保留
// 同名导出，调用方无需感知映射表的落点。
export { getLangByFilename }

// ==================== 静态语言 / 主题模块 ====================
// 用静态 import 而不是动态拼路径：Vite 需要在构建期就能解析到模块
// （移动端同款约束：Tauri WebView 里没有 node 解析器）。

import langRust from '@shikijs/langs/rust'
import langTypescript from '@shikijs/langs/typescript'
import langTsx from '@shikijs/langs/tsx'
import langJavascript from '@shikijs/langs/javascript'
import langJsx from '@shikijs/langs/jsx'
import langPython from '@shikijs/langs/python'
import langJava from '@shikijs/langs/java'
import langGo from '@shikijs/langs/go'
import langC from '@shikijs/langs/c'
import langCpp from '@shikijs/langs/cpp'
import langCsharp from '@shikijs/langs/csharp'
import langRuby from '@shikijs/langs/ruby'
import langPhp from '@shikijs/langs/php'
import langSwift from '@shikijs/langs/swift'
import langKotlin from '@shikijs/langs/kotlin'
import langScala from '@shikijs/langs/scala'
import langDart from '@shikijs/langs/dart'
import langLua from '@shikijs/langs/lua'
import langR from '@shikijs/langs/r'
import langVue from '@shikijs/langs/vue'
import langCss from '@shikijs/langs/css'
import langScss from '@shikijs/langs/scss'
import langHtml from '@shikijs/langs/html'
import langJson from '@shikijs/langs/json'
import langToml from '@shikijs/langs/toml'
import langYaml from '@shikijs/langs/yaml'
import langXml from '@shikijs/langs/xml'
import langIni from '@shikijs/langs/ini'
import langShellscript from '@shikijs/langs/shellscript'
import langPowershell from '@shikijs/langs/powershell'
import langMarkdown from '@shikijs/langs/markdown'
import langMdx from '@shikijs/langs/mdx'
import langSql from '@shikijs/langs/sql'
import langGraphql from '@shikijs/langs/graphql'
import langDockerfile from '@shikijs/langs/dockerfile'
import langMakefile from '@shikijs/langs/makefile'
import langCmake from '@shikijs/langs/cmake'
import langNix from '@shikijs/langs/nix'
import langZig from '@shikijs/langs/zig'
import langAsm from '@shikijs/langs/asm'
import langElixir from '@shikijs/langs/elixir'
import langHaskell from '@shikijs/langs/haskell'
import langErlang from '@shikijs/langs/erlang'
import langClojure from '@shikijs/langs/clojure'
import langSvelte from '@shikijs/langs/svelte'
import langLess from '@shikijs/langs/less'
import {
  DEFAULT_CODE_THEME_ID,
  isCodeThemeId,
  resolveThemeModules,
  resolveThemePair,
  type CodeThemeId,
} from './projects/codeThemes'

/** shiki 语言模块（`{ default: LanguageRegistration[] }`，展开后交给 core） */
const LANG_MODULES = [
  langRust, langTypescript, langTsx, langJavascript, langJsx,
  langPython, langJava, langGo, langC, langCpp,
  langCsharp, langRuby, langPhp, langSwift, langKotlin,
  langScala, langDart, langLua, langR,
  langVue, langCss, langScss, langHtml, langSvelte, langLess,
  langJson, langToml, langYaml, langXml, langIni,
  langShellscript, langPowershell,
  langMarkdown, langMdx, langSql,
  langGraphql, langDockerfile, langMakefile, langCmake, langNix,
  langZig, langAsm, langElixir, langHaskell, langErlang, langClojure,
]

// ==================== 高亮器单例 ====================

let highlighterPromise: Promise<HighlighterCore> | null = null
/** 已注册进单例的主题选项；默认主题在创建时注册 */
const loadedThemeOptions = new Set<CodeThemeId>([DEFAULT_CODE_THEME_ID])

function ensureHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    const defaultThemes = resolveThemeModules(DEFAULT_CODE_THEME_ID)
    highlighterPromise = createHighlighterCore({
      themes: [defaultThemes.light, defaultThemes.dark],
      langs: LANG_MODULES.map((mod: any) => mod.default ?? mod),
      engine: createOnigurumaEngine(import('shiki/wasm')),
    })
  }
  return highlighterPromise
}

/** 按需把显式主题注册进单例；注册失败上抛由调用方降级 */
async function ensureTheme(highlighter: HighlighterCore, themeId: CodeThemeId): Promise<void> {
  if (loadedThemeOptions.has(themeId)) return
  const modules = resolveThemeModules(themeId)
  const themes = modules.light === modules.dark ? [modules.light] : [modules.light, modules.dark]
  await highlighter.loadTheme(...themes)
  loadedThemeOptions.add(themeId)
}

// ==================== 对外接口 ====================

/**
 * 高亮上限（字符数）。后端读取上限是 2MB，但 shiki 对这种量级的文件要
 * 编译语法 + 逐行 tokenize，会让弹窗卡住数秒；超过阈值直接纯文本降级，
 * 由查看器显性提示（不静默假装已高亮）。
 */
export const MAX_HIGHLIGHT_CHARS = 200_000

export interface HighlightOptions {
  themeId: CodeThemeId
  highlight: boolean
  maxChars?: number
}

export type HighlightResult =
  | { status: 'highlighted'; html: string; signature: string }
  | { status: 'too-large'; signature: string }
  | { status: 'unsupported'; signature: string }
  | { status: 'disabled'; signature: string }
  | { status: 'failed'; signature: string }

/** 稳定的 32 位内容哈希（FNV-1a），只用于判断缓存是否可复用 */
function hashContent(content: string): number {
  let hash = 0x811c9dc5
  for (let index = 0; index < content.length; index += 1) {
    hash ^= content.charCodeAt(index)
    hash = Math.imul(hash, 0x01000193)
  }
  return hash >>> 0
}

/** 高亮结果签名：主题、内容长度与内容哈希同时变化才算失效 */
export function highlightSignature(content: string, themeId: CodeThemeId): string {
  const pair = resolveThemePair(themeId)
  return `${themeId}|${pair.light}>${pair.dark}|${content.length}|${hashContent(content)}`
}

/**
 * 把文件内容渲染成 shiki HTML（双主题 token）。
 *
 * 失败一律降级为 `failed`，由调用方显示纯文本——高亮是增强项，不能因为着色
 * 失败让文件变得不可读。关闭高亮时直接返回 `disabled`，不初始化高亮器。
 */
export async function highlightFileContent(
  content: string,
  filename: string,
  options: Partial<HighlightOptions> = {},
): Promise<HighlightResult> {
  const themeId = isCodeThemeId(options.themeId) ? options.themeId : DEFAULT_CODE_THEME_ID
  const maxChars = options.maxChars ?? MAX_HIGHLIGHT_CHARS
  const signature = highlightSignature(content, themeId)

  const lang = getLangByFilename(filename)
  if (!lang) return { status: 'unsupported', signature }
  if (options.highlight === false) return { status: 'disabled', signature }
  if (content.length > maxChars) return { status: 'too-large', signature }

  try {
    const highlighter = await ensureHighlighter()
    await ensureTheme(highlighter, themeId)
    const html = highlighter.codeToHtml(content, {
      lang,
      themes: resolveThemePair(themeId),
      // 输出 --shiki-light / --shiki-dark 两套 CSS 变量，深浅色由 CSS 切换
      defaultColor: false,
    })
    return { status: 'highlighted', html, signature }
  } catch {
    return { status: 'failed', signature }
  }
}
