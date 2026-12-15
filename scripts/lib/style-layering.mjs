/**
 * 宿主 ↔ 应用样式层级契约（应用侧唯一真源）
 *
 * 桌面应用与宿主共用同一个文档：应用 CSS 由挂载包在装载时注入 `<head>`，排在宿主样式表
 * 之后；同特异性下后出现者胜，所以应用产物里任何一条能命中宿主元素的规则都会改掉宿主
 * 界面。移动端应用 CSS 同样以全局 `<style>` 注入宿主文档，Tailwind 工具类则由宿主按
 * 同一份配置编译。
 *
 * 本模块把「宿主与应用样式不打架」拆成三条可机器判的约束：
 *
 * 1. 同名工具类同值：宿主 Tailwind 主题定义过的名字（颜色别名 / 字号 / 字体 / 圆角 /
 *    阴影），应用主题只能取逐字相同的值 —— 见 `HOST_TAILWIND_THEME`。
 * 2. 文档根只读：应用 CSS 的 `:root` / `html` / `body` / `*` 等文档根选择器不得声明
 *    标准属性；只允许发布带应用命名空间的自定义属性（名字以应用前缀开头）。
 * 3. 关键帧命名空间：`@keyframes` 名是文档级的（与选择器作用域无关），应用自己写的
 *    关键帧必须带应用前缀；Tailwind 默认名（spin / ping / pulse / bounce）不得被应用
 *    主题覆盖。
 *
 * 宿主主题真源在平台仓 `wasmnest-desktop/tailwind.config.js`；这里的快照由
 * `scripts/__tests__/style-layering.test.mjs` 与真源比对，漂移即红。
 */

/**
 * 桌面宿主 Tailwind 主题快照 = 宿主 `tailwind.config.js` 的 `theme.extend`。
 *
 * 这些名字在宿主样式表里已经生成工具类；应用若用不同取值再生成一遍，后注入的那份会
 * 覆盖宿主（同级选择器、后者胜），表现为挂载任一应用后宿主壳的字号 / 字体 / 圆角 /
 * 阴影被改掉，且应用卸载后不会恢复（注入的 `<style>` 不随卸载摘除）。
 *
 * 字号是 [size, { lineHeight }] 元组：Tailwind v4 会给覆盖过的字号补默认相对行高，
 * 不显式钉住就与 v3 的「只设字号、行高继承 :root 1.5」不同；需要别的行高时用 `leading-*`。
 */
export const HOST_TAILWIND_THEME = deepFreeze({
  colors: {
    primary: {
      50: '#f0f9ff',
      100: '#e0f2fe',
      200: '#bae6fd',
      300: '#7dd3fc',
      400: '#38bdf8',
      500: '#0ea5e9',
      600: '#3B82F6',
      700: '#0369a1',
      800: '#075985',
      900: '#0c4a6e',
      950: '#082f49',
    },
    dark: {
      50: '#f8fafc',
      100: '#f1f5f9',
      200: '#e2e8f0',
      300: '#cbd5e1',
      400: '#94a3b8',
      500: '#64748b',
      600: '#475569',
      650: '#3d4f63',
      700: '#334155',
      750: '#2d3a4f',
      800: '#1e293b',
      850: '#172033',
      900: '#0f172a',
      950: '#020617',
    },
    page: 'var(--bg-page)',
    card: 'var(--bg-card)',
    sidebar: 'var(--bg-sidebar)',
    brand: {
      DEFAULT: 'var(--color-primary)',
      light: 'var(--color-primary-light)',
    },
  },
  fontSize: {
    xs: ['calc(12px * var(--ui-scale))', { lineHeight: '1.5' }],
    sm: ['calc(14px * var(--ui-scale))', { lineHeight: '1.5' }],
    base: ['calc(16px * var(--ui-scale))', { lineHeight: '1.5' }],
    lg: ['calc(18px * var(--ui-scale))', { lineHeight: '1.5' }],
    xl: ['calc(20px * var(--ui-scale))', { lineHeight: '1.5' }],
    '2xl': ['calc(24px * var(--ui-scale))', { lineHeight: '1.5' }],
    '3xl': ['calc(30px * var(--ui-scale))', { lineHeight: '1.5' }],
  },
  fontFamily: {
    sans: ['Inter', 'system-ui', 'sans-serif'],
    mono: ['Consolas', 'Monaco', 'monospace'],
  },
  borderRadius: {
    card: 'var(--radius-card)',
    btn: 'var(--radius-button)',
    input: 'var(--radius-input)',
    tag: 'var(--radius-tag)',
    nav: 'var(--radius-nav)',
  },
  boxShadow: {
    xs: '0 1px 2px 0 rgb(0 0 0 / 0.04)',
    card: 'var(--shadow-card)',
    'card-hover': 'var(--shadow-card-hover)',
    'input-focus': 'var(--shadow-input-focus)',
  },
})

/**
 * Tailwind preflight 里由主题取值、且落在文档根 / 全部元素上的声明。
 *
 * 应用只要改了其中任何一个的取值，它那份 preflight 就会在整篇文档上盖过宿主的同名
 * 声明（`html` 的字体族、`code / pre` 的等宽族、`*` 的默认边框色、`::placeholder`
 * 的颜色）。宿主没定义的名字（`borderColor.DEFAULT`、`colors.gray.400`）应用也不许定义。
 */
export const PREFLIGHT_THEME_PATHS = [
  'borderColor.DEFAULT',
  'fontFamily.sans',
  'fontFamily.mono',
  'colors.gray.400',
]

/**
 * 各 slug 在默认前缀（`<slug>-` / `--<slug>-`）之外已登记的命名空间别名。
 *
 * 只登记源码里真实在用的短前缀；新增别名时同步这里，扫描器据此判定「带前缀」。
 */
export const STYLE_NAMESPACE_ALIASES = {
  bedcode: { tokens: ['--ah-', '--bc-'], keyframes: ['ah-', 'bc-', 'att-'] },
  'file-transfer': { keyframes: ['ft-', 'fv2-'] },
  monitor: { keyframes: ['mn-', 'mnm-'] },
  news: { keyframes: ['news-', 'hot-'] },
  assistant: { keyframes: ['nest-', 'mascot-'] },
}

/** 某 slug 允许的命名空间前缀（自定义属性名 / 关键帧名） */
export function projectNamespaces(slug) {
  const alias = STYLE_NAMESPACE_ALIASES[slug] ?? {}
  return {
    tokens: [`--${slug}-`, ...(alias.tokens ?? [])],
    keyframes: [`${slug}-`, ...(alias.keyframes ?? [])],
  }
}

/** 给应用 Tailwind 配置用：宿主主题的一份独立副本（改它不影响快照） */
export function hostTailwindTheme() {
  return structuredClone(HOST_TAILWIND_THEME)
}

// ---------------------------------------------------------------------------
// Tailwind 主题比对
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 主题对象的叶子路径 → 取值（数组按叶子处理，如 fontFamily.sans） */
export function flattenThemePaths(theme, prefix = '', out = new Map()) {
  for (const [key, value] of Object.entries(theme ?? {})) {
    const path = prefix ? `${prefix}.${key}` : key
    if (isPlainObject(value)) flattenThemePaths(value, path, out)
    else out.set(path, value)
  }
  return out
}

/** 应用配置对某条路径的覆盖值：`theme.extend` 优先于 `theme`（Tailwind 的合并顺序） */
export function resolveThemeOverride(config, path) {
  const keys = path.split('.')
  for (const root of [config?.theme?.extend, config?.theme]) {
    if (!isPlainObject(root)) continue
    let node = root
    for (const key of keys) {
      if (!isPlainObject(node) || !(key in node)) {
        node = undefined
        break
      }
      node = node[key]
    }
    if (node !== undefined) return node
  }
  return undefined
}

function sameValue(a, b) {
  if (a === b) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, i) => sameValue(item, b[i]))
  }
  // 主题里的对象叶子（Tailwind v4 的 `[size, { lineHeight }]` 元组、CSS 对象写法）逐键比，
  // 否则形状相同的两个值会被当成不同值（宿主快照在应用仓、取值在宿主仓，对象引用永远不等）。
  if (isPlainObject(a) && isPlainObject(b)) {
    const keys = Object.keys(a)
    if (keys.length !== Object.keys(b).length) return false
    return keys.every((key) => key in b && sameValue(a[key], b[key]))
  }
  return false
}

/**
 * 应用 Tailwind 配置相对宿主契约的偏差。
 *
 * 返回 `{ path, expected, actual }[]`：`actual === undefined` 表示应用没定义这个名字
 * （于是取 Tailwind 默认值，与宿主不同值）；值不同同理。空数组 = 全部同名同值。
 */
export function findHostThemeMismatches(config, hostTheme = HOST_TAILWIND_THEME) {
  const hostPaths = flattenThemePaths(hostTheme)
  const mismatches = []
  for (const [path, expected] of hostPaths) {
    const actual = resolveThemeOverride(config, path)
    if (actual === undefined || !sameValue(actual, expected)) {
      mismatches.push({ path, expected, actual })
    }
  }
  // preflight 取值点：宿主没定义的名字，应用也不许定义（否则整篇文档的 preflight 被改）
  for (const path of PREFLIGHT_THEME_PATHS) {
    if (hostPaths.has(path)) continue
    const actual = resolveThemeOverride(config, path)
    if (actual !== undefined) mismatches.push({ path, expected: undefined, actual })
  }
  return mismatches
}

/**
 * 应用 Tailwind 主题里「自己定义的关键帧名」中不带应用前缀的。
 *
 * Tailwind 默认关键帧（spin / ping / pulse / bounce）只在被 `animate-*` 用到时随工具类
 * 一起产出，取值与宿主逐字相同；应用一旦在 `theme.keyframes` / `theme.extend.keyframes`
 * 里重定义同名关键帧，就会连宿主那份一起换掉。自定义关键帧请用带前缀的名字。
 */
export function findUnprefixedThemeKeyframes(config, keyframePrefixes) {
  const names = new Set([
    ...Object.keys(config?.theme?.keyframes ?? {}),
    ...Object.keys(config?.theme?.extend?.keyframes ?? {}),
  ])
  return [...names].filter((name) => !keyframePrefixes.some((prefix) => name.startsWith(prefix)))
}

// ---------------------------------------------------------------------------
// CSS 源码扫描
// ---------------------------------------------------------------------------

/** 去掉注释但保留换行数（扫描结果要报真实行号） */
function stripComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '))
}

/**
 * 遍历样式表里的规则块（含 `@media` / `@supports` / `@layer` / `@container` 内的嵌套规则）。
 *
 * 返回 `{ prelude, body, line, atContext }[]`：`prelude` 是选择器或 at-rule 前缀，
 * `atContext` 是外层 at-rule 链（顶层规则为空串）。`@keyframes` / `@font-face` /
 * `@import` / `@tailwind` 等不作为规则返回。
 */
export function eachRuleBlock(css, options = {}) {
  const { atContext = '', lineOffset = 0, blocks = [] } = options
  const source = stripComments(css)
  const lineAt = (index) => lineOffset + source.slice(0, index).split('\n').length
  let buf = ''
  let bufStart = 0
  let i = 0
  while (i < source.length) {
    const ch = source[i]
    if (ch === '"' || ch === "'") {
      const end = skipString(source, i)
      buf += source.slice(i, end)
      i = end
      continue
    }
    if (ch === '{') {
      const prelude = buf.trim()
      const bodyStart = i + 1
      const bodyEnd = matchBrace(source, i)
      const body = source.slice(bodyStart, bodyEnd)
      if (/^@(media|supports|layer|container|document)\b/i.test(prelude)) {
        eachRuleBlock(body, {
          atContext: atContext ? `${atContext} | ${prelude}` : prelude,
          lineOffset: lineAt(bodyStart) - 1,
          blocks,
        })
      } else if (!prelude.startsWith('@')) {
        // 报选择器所在行（块前可能有空行 / 注释，prelude 缓冲区从上一块末尾算起）
        const indent = buf.length - buf.trimStart().length
        blocks.push({ prelude, body, line: lineAt(bufStart + indent), atContext })
      }
      buf = ''
      i = bodyEnd + 1
      bufStart = i
      continue
    }
    if (ch === ';') {
      // 无块的 at-rule 语句（`@import` / `@tailwind` / `@layer a, b;`）
      buf = ''
      bufStart = i + 1
      i += 1
      continue
    }
    buf += ch
    i += 1
  }
  return blocks
}

/** 字符串字面量结束后的下标（`source[index]` 是引号） */
function skipString(source, index) {
  const quote = source[index]
  let i = index + 1
  while (i < source.length) {
    if (source[i] === '\\') {
      i += 2
      continue
    }
    if (source[i] === quote) return i + 1
    i += 1
  }
  return source.length
}

/** 与 `source[openIndex]`（`{`）配对的 `}` 下标；不配对时返回末尾 */
function matchBrace(source, openIndex) {
  let depth = 0
  let i = openIndex
  while (i < source.length) {
    const ch = source[i]
    if (ch === '"' || ch === "'") {
      i = skipString(source, i)
      continue
    }
    if (ch === '{') depth += 1
    else if (ch === '}') {
      depth -= 1
      if (depth === 0) return i
    }
    i += 1
  }
  return source.length
}

/** 按顶层逗号切分选择器列表（括号与字符串内的逗号不算） */
export function splitSelectors(selectorList) {
  const out = []
  let depth = 0
  let current = ''
  let inString = null
  for (const ch of selectorList) {
    if (inString) {
      current += ch
      if (ch === inString) inString = null
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = ch
      current += ch
      continue
    }
    if (ch === '(' || ch === '[') depth += 1
    if (ch === ')' || ch === ']') depth -= 1
    if (ch === ',' && depth === 0) {
      out.push(current.trim())
      current = ''
      continue
    }
    current += ch
  }
  if (current.trim()) out.push(current.trim())
  return out
}

/** 声明列表 → `{ prop, value }[]`（按顶层分号切分；嵌套规则块里的内容不算声明） */
export function parseDeclarations(body) {
  const out = []
  let braceDepth = 0
  let parenDepth = 0
  let current = ''
  let inString = null
  const flush = () => {
    const text = current.trim()
    current = ''
    if (!text) return
    const idx = text.indexOf(':')
    if (idx <= 0) return
    out.push({ prop: text.slice(0, idx).trim(), value: text.slice(idx + 1).trim() })
  }
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]
    if (inString) {
      current += ch
      if (ch === '\\' && i + 1 < body.length) {
        current += body[i + 1]
        i += 1
      } else if (ch === inString) {
        inString = null
      }
      continue
    }
    if (ch === '"' || ch === "'") {
      inString = ch
      current += ch
      continue
    }
    // 原生 CSS 嵌套：内层规则块整体跳过，只取本层的声明
    if (ch === '{') {
      braceDepth += 1
      flush()
      continue
    }
    if (ch === '}') {
      braceDepth -= 1
      current = ''
      continue
    }
    if (braceDepth > 0) continue
    if (ch === '(') parenDepth += 1
    if (ch === ')') parenDepth -= 1
    if (ch === ';' && parenDepth === 0) {
      flush()
      continue
    }
    current += ch
  }
  flush()
  return out
}

const ROOT_HEAD_RE = /^(?::root|html|body|\*|:host)(?![\w-])/
// 宿主挂在文档根上的状态类 / 属性：`.dark`、`[data-theme]`、`[data-palette]`、`.theme-base`
const HOST_STATE_RE =
  /^(?:\.dark|:not\(\.dark\)|\[data-theme(?:=[^\]]*)?\]|\[data-palette(?:=[^\]]*)?\]|\.theme-base)(?![\w-])/
const PSEUDO_ONLY_RE = /^(?::+[\w-]+(?:\([^()]*\))?)+$/

/**
 * 选择器是否落在文档根上（会命中宿主元素）。
 *
 * 判定口径：去掉开头的 `:root` / `html` / `body` / `*` / `:host` 与宿主状态类之后，
 * 剩下的部分不含任何类 / id / 属性锚点 —— 即整条规则的作用域是整篇文档，而不是应用
 * 自己的某个容器。`html:not(.dark) .ft-app` 这类带应用锚点的不算。
 */
export function isDocumentRootSelector(selector) {
  const head = ROOT_HEAD_RE.exec(selector)
  if (head) {
    let rest = selector.slice(head[0].length).trim()
    for (;;) {
      const state = HOST_STATE_RE.exec(rest)
      if (!state) break
      rest = rest.slice(state[0].length).trim()
    }
    return rest === '' || PSEUDO_ONLY_RE.test(rest)
  }
  // 裸伪元素（`::-webkit-scrollbar` / `::selection` / `::backdrop`）同样是文档级
  return PSEUDO_ONLY_RE.test(selector) && selector.startsWith('::')
}

/**
 * 文档根选择器上的违规声明。
 *
 * 返回 `{ selector, line, prop, value, kind }[]`，kind 为：
 * - `standard-property`：在文档根上声明了标准属性（会改宿主）；
 * - `unnamespaced-token`：自定义属性名不在应用命名空间内（会与宿主 / 其他应用的 token 撞名）。
 */
export function findRootSelectorViolations(css, { tokenPrefixes }) {
  const violations = []
  for (const block of eachRuleBlock(css)) {
    for (const selector of splitSelectors(block.prelude)) {
      if (!isDocumentRootSelector(selector)) continue
      for (const { prop, value } of parseDeclarations(block.body)) {
        if (prop.startsWith('--')) {
          if (tokenPrefixes.some((prefix) => prop.startsWith(prefix))) continue
          violations.push({ selector, line: block.line, prop, value, kind: 'unnamespaced-token' })
        } else {
          violations.push({ selector, line: block.line, prop, value, kind: 'standard-property' })
        }
      }
    }
  }
  return violations
}

/** 样式表里定义的全部关键帧 `{ name, line }[]`（含 `@-webkit-keyframes`） */
export function collectKeyframes(css) {
  const source = stripComments(css)
  const out = []
  const re = /@(?:-webkit-)?keyframes\s+([\w-]+)\s*\{/g
  let match = re.exec(source)
  while (match) {
    out.push({ name: match[1], line: source.slice(0, match.index).split('\n').length })
    match = re.exec(source)
  }
  return out
}

/** 关键帧名不带应用前缀的定义 `{ name, line }[]` */
export function findKeyframesViolations(css, { keyframePrefixes }) {
  return collectKeyframes(css).filter(
    ({ name }) => !keyframePrefixes.some((prefix) => name.startsWith(prefix)),
  )
}

/**
 * Vue SFC 的 `<style>` 块 `{ attrs, css, line, scoped }[]`。
 *
 * `scoped` 块由编译器把选择器与关键帧名都加上作用域哈希（产物里是 `name-<hash>`），
 * 不会外泄；非 `scoped` 块等同全局 CSS，按全局样式扫描。
 */
export function vueStyleBlocks(source) {
  const out = []
  const re = /<style\b([^>]*)>([\s\S]*?)<\/style>/g
  let match = re.exec(source)
  while (match) {
    out.push({
      attrs: match[1].trim(),
      css: match[2],
      line: source.slice(0, match.index).split('\n').length,
      scoped: /\bscoped\b/.test(match[1]),
    })
    match = re.exec(source)
  }
  return out
}

function deepFreeze(value) {
  if (isPlainObject(value)) {
    for (const child of Object.values(value)) deepFreeze(child)
    Object.freeze(value)
  }
  return value
}
