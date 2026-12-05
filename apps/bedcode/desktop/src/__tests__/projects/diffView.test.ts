/**
 * diff 展示模型的纯函数契约
 *
 * 断言结构化行 → HTML 的形态（类型、双侧行号、转义）与四种「为什么没有内容」的
 * 判定。样式取值与着色不在单测范围。
 */
import { describe, it, expect } from 'vitest'
import {
  clampDiffLines,
  diffLinesHtml,
  diffNotice,
  type DiffLine,
  type FileDiff,
} from '@/utils/projects/diffView'

const LINES: DiffLine[] = [
  { type: 'context', content: 'const a = 1', oldLineNo: 1, newLineNo: 1 },
  { type: 'removed', content: 'const b = 2', oldLineNo: 2, newLineNo: null },
  { type: 'added', content: 'const b = 3', oldLineNo: null, newLineNo: 2 },
  { type: 'added', content: 'if (a < b) {', oldLineNo: null, newLineNo: 3 },
]

function makeDiff(overrides: Partial<FileDiff> = {}): FileDiff {
  return {
    isGitRepo: true,
    fileName: 'a.ts',
    binary: false,
    empty: false,
    truncated: false,
    lines: LINES,
    ...overrides,
  }
}

describe('diff 行渲染', () => {
  it('每行带类型与双侧行号，缺的一侧留空列', () => {
    const html = diffLinesHtml(LINES)
    expect(html.match(/data-type="context"/g)?.length).toBe(1)
    expect(html.match(/data-type="removed"/g)?.length).toBe(1)
    expect(html.match(/data-type="added"/g)?.length).toBe(2)

    expect(html).toContain('<div class="wb-diff-line" data-type="context">')
    // 上下文行两侧都有行号；删除行只有旧行号；新增行只有新行号
    expect(html).toContain(
      '<span class="wb-diff-no">1</span><span class="wb-diff-no">1</span><span class="wb-diff-sign"> </span>',
    )
    expect(html).toContain(
      '<span class="wb-diff-no">2</span><span class="wb-diff-no"></span><span class="wb-diff-sign">-</span>',
    )
    expect(html).toContain(
      '<span class="wb-diff-no"></span><span class="wb-diff-no">2</span><span class="wb-diff-sign">+</span>',
    )
  })

  it('内容按文本转义，代码里的尖括号不会被当成标签', () => {
    const html = diffLinesHtml(LINES)
    expect(html).toContain('if (a &lt; b) {')
    expect(html).not.toContain('<b>')
  })

  it('超过渲染上限时只保留前 N 行', () => {
    const many: DiffLine[] = Array.from({ length: 20_050 }, (_, index) => ({
      type: 'context' as const,
      content: `line ${index}`,
      oldLineNo: index + 1,
      newLineNo: index + 1,
    }))
    expect(clampDiffLines(many).length).toBe(20_000)
    expect(clampDiffLines(LINES).length).toBe(LINES.length)
  })
})

describe('「为什么没有内容」的判定', () => {
  it('正常 / 非仓库 / 二进制 / 空 diff / 截断各有明确状态', () => {
    expect(diffNotice(makeDiff())).toBe(null)
    expect(diffNotice(null)).toBe(null)
    expect(diffNotice(makeDiff({ isGitRepo: false }))).toBe('not-repo')
    expect(diffNotice(makeDiff({ binary: true, lines: [] }))).toBe('binary')
    expect(diffNotice(makeDiff({ empty: true, lines: [] }))).toBe('empty')
    expect(diffNotice(makeDiff({ truncated: true }))).toBe('truncated')
  })

  it('非仓库优先于其它原因：没有基线时不该说「没有改动」', () => {
    expect(diffNotice(makeDiff({ isGitRepo: false, empty: true, lines: [] }))).toBe('not-repo')
  })
})
