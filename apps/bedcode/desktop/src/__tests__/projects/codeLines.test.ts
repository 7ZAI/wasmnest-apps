/**
 * 行可寻址化的纯函数契约
 *
 * 只断言外部可观察行为：切行结果、行标识、跳行钳制、转义。着色由 shiki 负责，
 * 这里只管「把整块 HTML 拆成逐行元素」这一层形态。
 */
import { describe, it, expect } from 'vitest'
import {
  clampLine,
  escapeHtml,
  linkHighlightedLines,
  plainLinesHtml,
  splitLines,
  LINE_ATTR,
  LINE_CLASS,
  TARGET_LINE_CLASS,
} from '@/utils/projects/codeLines'

const SHIKI_HTML =
  '<pre class="shiki shiki-themes github-light github-dark" style="color:#24292e">' +
  '<code><span class="line"><span style="color:#D73A49">const</span> a = 1</span>\n' +
  '<span class="line"></span>\n' +
  '<span class="line"><span style="color:#6F42C1">return</span> a</span></code></pre>'

function lineElements(html: string): string[] {
  return [
    ...html.matchAll(new RegExp(`<span class="${LINE_CLASS}" ${LINE_ATTR}="(\\d+)"`, 'g')),
  ].map((match) => match[1])
}

describe('切行与钳制', () => {
  it('空内容没有行，末尾换行不额外造行', () => {
    expect(splitLines('')).toEqual([])
    expect(splitLines('a')).toEqual(['a'])
    expect(splitLines('a\nb')).toEqual(['a', 'b'])
    expect(splitLines('a\n')).toEqual(['a', ''])
  })

  it('行号钳制到有效范围，非法输入落到首行', () => {
    expect(clampLine(0, 5)).toBe(1)
    expect(clampLine(-3, 5)).toBe(1)
    expect(clampLine(12, 5)).toBe(5)
    expect(clampLine(3.9, 5)).toBe(3)
    expect(clampLine(Number.NaN, 5)).toBe(1)
    expect(clampLine(5, 0)).toBe(1)
  })

  it('纯文本逐行转义，不把内容当标签', () => {
    expect(escapeHtml('<b>&"')).toBe('&lt;b&gt;&amp;&quot;')
  })
})

describe('高亮 HTML 逐行化', () => {
  it('每个 shiki 行变成一个带行标识的块级元素，且不保留行间换行符', () => {
    const html = linkHighlightedLines(SHIKI_HTML)
    expect(lineElements(html)).toEqual(['1', '2', '3'])
    expect(html).toContain('<pre class="shiki shiki-themes github-light github-dark"')
    // 行间不再有 \n（否则 pre 里会再顶出一行空行，行号列立刻错位）
    expect(html.slice(html.indexOf('<code>'), html.indexOf('</code>'))).not.toContain('\n')
    // token 的着色变量原样保留（双主题口径不变）
    expect(html).toContain('color:#D73A49')
  })

  it('结构不符预期时原样返回，不把整屏代码拆坏', () => {
    expect(linkHighlightedLines('')).toBe('')
    expect(linkHighlightedLines('<div>plain</div>')).toBe('<div>plain</div>')
  })

  it('纯文本分支与高亮分支共用同一套行标识', () => {
    const html = plainLinesHtml('a\n\nc')
    expect(lineElements(html)).toEqual(['1', '2', '3'])
    expect(html).toContain('<pre class="wb-code-body"><code>')
    expect(TARGET_LINE_CLASS).toBe('wb-code-line--target')
  })

  it('行号按逻辑行写入 data-line-label，关闭行号时整行不带标签', () => {
    const withLabels = plainLinesHtml('a\nb', '1\n2')
    expect(withLabels).toContain('data-line-label="1"')
    expect(withLabels).toContain('data-line-label="2"')

    const withoutLabels = plainLinesHtml('a\nb')
    expect(withoutLabels).not.toContain('data-line-label')
  })

  it('高亮分支同样承接行号标签，内容包进可折行容器', () => {
    const html = linkHighlightedLines(SHIKI_HTML, '1\n2\n3')
    expect(html).toContain('data-line-label="3"')
    expect(html).toContain('wb-code-line-content')
  })
})
