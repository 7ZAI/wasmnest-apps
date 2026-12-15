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
 *   不拖慢 app 启动；
 * - 语言模块用动态 import：单文件产物里它们仍被内联（体积不减），但运行期只把
 *   当前文件对应的语言注册进语法表。静态 import 会让第一次打开文件时把全部 46
 *   份语法一次性注册，等待以秒计；按需注册只付当前语言（及其内嵌依赖）的成本。
 *   每个语言模块顶层还要界定一份语法 JSON，单文件内联可能让这份求值仍在首次
 *   打开时发生，但它远小于语法注册的开销。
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
import type { HighlighterCore, LanguageInput } from 'shiki/core'
import { getLangByFilename } from './projects/fileKinds'
import {
  DEFAULT_CODE_THEME_ID,
  isCodeThemeId,
  resolveThemeModules,
  resolveThemePair,
  type CodeThemeId,
} from './projects/codeThemes'

// 语言映射与文件树图标共用一份注册表（见 `projects/fileKinds.ts`）。这里保留
// 同名导出，调用方无需感知映射表的落点。
export { getLangByFilename }

// ==================== 语言模块（按需） ====================

type LanguageModule = { readonly default: LanguageInput | LanguageInput[] }

/** shiki 语言 id → 模块加载器。动态 import 的路径必须写字面量，构建期才能解析 */
const LANG_LOADERS: Record<string, () => Promise<LanguageModule>> = {
  rust: () => import('@shikijs/langs/rust'),
  typescript: () => import('@shikijs/langs/typescript'),
  tsx: () => import('@shikijs/langs/tsx'),
  javascript: () => import('@shikijs/langs/javascript'),
  jsx: () => import('@shikijs/langs/jsx'),
  python: () => import('@shikijs/langs/python'),
  java: () => import('@shikijs/langs/java'),
  go: () => import('@shikijs/langs/go'),
  c: () => import('@shikijs/langs/c'),
  cpp: () => import('@shikijs/langs/cpp'),
  csharp: () => import('@shikijs/langs/csharp'),
  ruby: () => import('@shikijs/langs/ruby'),
  php: () => import('@shikijs/langs/php'),
  swift: () => import('@shikijs/langs/swift'),
  kotlin: () => import('@shikijs/langs/kotlin'),
  scala: () => import('@shikijs/langs/scala'),
  dart: () => import('@shikijs/langs/dart'),
  lua: () => import('@shikijs/langs/lua'),
  r: () => import('@shikijs/langs/r'),
  vue: () => import('@shikijs/langs/vue'),
  css: () => import('@shikijs/langs/css'),
  scss: () => import('@shikijs/langs/scss'),
  html: () => import('@shikijs/langs/html'),
  svelte: () => import('@shikijs/langs/svelte'),
  less: () => import('@shikijs/langs/less'),
  json: () => import('@shikijs/langs/json'),
  toml: () => import('@shikijs/langs/toml'),
  yaml: () => import('@shikijs/langs/yaml'),
  xml: () => import('@shikijs/langs/xml'),
  ini: () => import('@shikijs/langs/ini'),
  shellscript: () => import('@shikijs/langs/shellscript'),
  powershell: () => import('@shikijs/langs/powershell'),
  markdown: () => import('@shikijs/langs/markdown'),
  mdx: () => import('@shikijs/langs/mdx'),
  sql: () => import('@shikijs/langs/sql'),
  graphql: () => import('@shikijs/langs/graphql'),
  dockerfile: () => import('@shikijs/langs/dockerfile'),
  makefile: () => import('@shikijs/langs/makefile'),
  cmake: () => import('@shikijs/langs/cmake'),
  nix: () => import('@shikijs/langs/nix'),
  zig: () => import('@shikijs/langs/zig'),
  asm: () => import('@shikijs/langs/asm'),
  elixir: () => import('@shikijs/langs/elixir'),
  haskell: () => import('@shikijs/langs/haskell'),
  erlang: () => import('@shikijs/langs/erlang'),
  clojure: () => import('@shikijs/langs/clojure'),
}

// ==================== 高亮器单例 ====================

let highlighterPromise: Promise<HighlighterCore> | null = null
/** 已注册进单例的语言 / 主题；并发加载共用同一个 Promise，失败不写标记 */
const loadedLanguages = new Set<string>()
const languagePromises = new Map<string, Promise<void>>()
const loadedThemeOptions = new Set<CodeThemeId>([DEFAULT_CODE_THEME_ID])
/** 语言注册串行队列；单项失败不能卡住后续语言 */
let languageQueue: Promise<void> = Promise.resolve()

function ensureHighlighter(): Promise<HighlighterCore> {
  if (!highlighterPromise) {
    const defaultThemes = resolveThemeModules(DEFAULT_CODE_THEME_ID)
    highlighterPromise = createHighlighterCore({
      themes: [defaultThemes.light, defaultThemes.dark],
      // 语言全部按需加载：创建时只付 wasm 编译与默认主题的成本
      langs: [],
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

/**
 * 按需把文件语言注册进单例。
 *
 * 串行执行：shiki 的语法注册表不保证并发装载的顺序，两个标签同时打开不同语言时
 * 交错 loadLanguage 可能打乱内嵌语言的依赖。排队只影响首次打开一种新语言的那一次，
 * 命中已加载集合（含以依赖身份注册的语言）后立即返回。
 */
function ensureLanguage(highlighter: HighlighterCore, lang: string): Promise<void> {
  if (loadedLanguages.has(lang)) return Promise.resolve()
  if (highlighter.getLoadedLanguages().includes(lang)) {
    loadedLanguages.add(lang)
    return Promise.resolve()
  }
  const pending = languagePromises.get(lang)
  if (pending) return pending

  const task = languageQueue.then(async () => {
    if (loadedLanguages.has(lang)) return
    const load = LANG_LOADERS[lang]
    if (!load) throw new Error(`unsupported language: ${lang}`)
    const module = await load()
    await highlighter.loadLanguage(module.default)
    loadedLanguages.add(lang)
  })
  const tracked = task.then(
    () => {
      languagePromises.delete(lang)
    },
    (error) => {
      languagePromises.delete(lang)
      throw error
    },
  )
  languageQueue = tracked.catch(() => {})
  languagePromises.set(lang, tracked)
  return tracked
}

// ==================== 对外接口 ====================

/**
 * 高亮上限（字符数）。后端读取上限是 2MB，但 shiki 对这种量级的文件要
 * 编译语法 + 逐行 tokenize，会卡住主线程数秒；超过阈值直接纯文本降级，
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
 * 让当前帧先把纯文本画出来，再开始编译语法 / tokenize。
 *
 * `v-html` 写入纯文本正文后，高亮调用紧跟在同一任务里；动态 import 的模块在
 * 单文件产物中会被内联，`await import()` 不再保证让出渲染帧。显式等一次 rAF
 * （后台窗口 rAF 暂停时用 250ms 兜底）才能让用户先看到可读的内容，而不是
 * 一段空白加载态。
 */
function yieldForPaint(): Promise<void> {
  return new Promise((resolve) => {
    let settled = false
    const finish = (): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve()
    }
    const timer = setTimeout(finish, 250)
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(finish, 0))
    } else {
      setTimeout(finish, 0)
    }
  })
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
  if (!lang || !LANG_LOADERS[lang]) return { status: 'unsupported', signature }
  if (options.highlight === false) return { status: 'disabled', signature }
  if (content.length > maxChars) return { status: 'too-large', signature }

  try {
    await yieldForPaint()
    const highlighter = await ensureHighlighter()
    await ensureTheme(highlighter, themeId)
    await ensureLanguage(highlighter, lang)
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
