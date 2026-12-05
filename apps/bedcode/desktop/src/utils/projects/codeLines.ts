/**
 * 代码行的可寻址化（纯函数）
 *
 * 阅读面要把「跳到第 N 行」做成稳定能力，前提是每一行在 DOM 里有稳定标识。做法是
 * 把 shiki 的整块 `<pre><code>` 拆成逐行 `<span class="wb-code-line" data-line="N">`，
 * 行与行之间不再保留换行符，改由 CSS 的 `display: block` 断行——否则 `pre` 里的
 * `\n` 会再顶出一行空行，行号列与代码体立刻错位。
 *
 * 只在字符串层做改造，不引入逐行组件：2MB 文件的 DOM 节点数不变，渲染与滚动没有
 * 可感知退化；着色仍走 shiki 的双主题 token，颜色口径不因本层改动重开。
 */

/** 行标识属性名（DOM 查询与测试都用它，避免两处字面量漂移） */
export const LINE_ATTR = 'data-line'
/** 行元素类名 */
export const LINE_CLASS = 'wb-code-line'
/** 当前跳转目标行的类名（高亮由 JS 在 DOM 上切换，不参与字符串重建） */
export const TARGET_LINE_CLASS = 'wb-code-line--target'

/** 按 `\n` 切行；空内容没有行（与 `lineCount` 同口径：0 行，不是 1 行空行） */
export function splitLines(content: string): string[] {
  if (content === '') return []
  return content.split('\n')
}

/** 行号钳制到 `[1, lineCount]`；空文件恒为 1（跳行不报错，落到唯一有效位置） */
export function clampLine(line: number, lineCount: number): number {
  if (!Number.isFinite(line)) return 1
  const max = Math.max(1, lineCount)
  return Math.min(Math.max(1, Math.trunc(line)), max)
}

/** HTML 转义（纯文本分支要逐行包元素，内容里的 `<` / `&` 不能被当成标签） */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function lineSpan(index: number, inner: string): string {
  return `<span class="${LINE_CLASS}" ${LINE_ATTR}="${index + 1}">${inner}</span>`
}

/**
 * 把 shiki 的 `<pre class="shiki"><code>…</code></pre>` 改写成逐行元素。
 *
 * shiki 的行之间以 `\n` 分隔，行内 token 不会跨行——按 `\n` 切分即得逐行 HTML。
 * 结构不符合预期（找不到 `<code>`）时原样返回：识别不了的输入宁可少一层能力，
 * 也不能把整屏代码拆坏。
 */
export function linkHighlightedLines(html: string): string {
  const open = html.indexOf('<code>')
  const close = html.lastIndexOf('</code>')
  if (open < 0 || close <= open) return html
  const inner = html.slice(open + '<code>'.length, close)
  const shaped = inner
    .split('\n')
    .map((line, index) => lineSpan(index, line))
    .join('')
  return `${html.slice(0, open + '<code>'.length)}${shaped}${html.slice(close)}`
}

/**
 * 纯文本正文 → 逐行元素（与高亮分支保持同一套行结构，跳行/查找在两条分支上同权）。
 *
 * 容器仍是 `<pre class="wb-code-body"><code>`：`pre` 的空白语义与字号设置沿用现有
 * 样式，不给降级分支单开一套外观。
 */
export function plainLinesHtml(content: string): string {
  const lines = splitLines(content)
  const shaped = lines.map((line, index) => lineSpan(index, escapeHtml(line))).join('')
  return `<pre class="wb-code-body"><code>${shaped}</code></pre>`
}

/**
 * 行号列 → 逐行元素。
 *
 * 行号与正文必须**共用同一套行标识**：折叠要同时藏两边的行，否则行号列会比代码
 * 多出被折叠的那些行，两边立刻错位。行号内容由调用方算好（纯数字），这里仍做
 * 转义——它经 `v-html` 注入，不给「以后改成别的东西」留注入面。
 */
export function gutterLinesHtml(lineNumbers: string): string {
  if (lineNumbers === '') return ''
  return lineNumbers
    .split('\n')
    .map((label, index) => lineSpan(index, escapeHtml(label)))
    .join('')
}
