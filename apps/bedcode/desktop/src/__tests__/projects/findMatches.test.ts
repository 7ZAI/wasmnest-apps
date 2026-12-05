/**
 * 文件内查找的纯逻辑契约
 *
 * 只断言入参 → 命中集合：大小写、行号与列偏移、重叠命中、空查询、跨行内容。
 * 渲染标记由 `useCodeSearch` 负责，这里只管「查得对不对」。
 */
import { describe, it, expect } from 'vitest'
import { createSearchIndex, findInIndex, lineOfOffset } from '@/utils/projects/findMatches'

function search(content: string, query: string) {
  return findInIndex(createSearchIndex(content), query)
}

describe('行号换算', () => {
  it('每行起始偏移与换行符对齐', () => {
    const index = createSearchIndex('a\nbb\n\nccc')
    expect(index.lineStarts).toEqual([0, 2, 5, 6])
    expect(index.lineCount).toBe(4)
    expect(createSearchIndex('').lineCount).toBe(0)
    expect(createSearchIndex('').lineStarts).toEqual([])
  })

  it('偏移落在哪一行用二分（末行兜底）', () => {
    const starts = [0, 2, 5, 6]
    expect(lineOfOffset(starts, 0)).toBe(1)
    expect(lineOfOffset(starts, 1)).toBe(1)
    expect(lineOfOffset(starts, 2)).toBe(2)
    expect(lineOfOffset(starts, 5)).toBe(3)
    expect(lineOfOffset(starts, 999)).toBe(4)
    expect(lineOfOffset([], 0)).toBe(1)
  })
})

describe('命中集合', () => {
  it('给出行号与该行内的列偏移（左闭右开）', () => {
    const matches = search('const a = 1\nlet b = a', 'a')
    expect(matches).toEqual([
      { line: 1, start: 6, end: 7 },
      { line: 2, start: 8, end: 9 },
    ])
  })

  it('大小写不敏感', () => {
    expect(search('Const A', 'const a')).toEqual([{ line: 1, start: 0, end: 7 }])
  })

  it('允许重叠命中：aaa 里查 aa 得两处', () => {
    const matches = search('aaa', 'aa')
    expect(matches.map((match) => match.start)).toEqual([0, 1])
  })

  it('空白查询与超长查询都是空结果，不报错', () => {
    expect(search('abc', '')).toEqual([])
    expect(search('abc', '   ')).toEqual([])
    expect(search('abc', 'abcd')).toEqual([])
    expect(search('', 'a')).toEqual([])
  })

  it('跨行内容按行归属，不把命中算到相邻行', () => {
    const matches = search('foo\nbar', 'bar')
    expect(matches).toEqual([{ line: 2, start: 0, end: 3 }])
  })
})

describe('2MB 文件的查找成本', () => {
  it('建索引 + 扫描 2MB 文本远低于 100ms 阈值（防止退化成逐行 DOM 扫描）', () => {
    // 约 2MB：40000 行 × 约 50 字节
    const line = 'const someIdentifier = computeSomething(alpha, beta, gamma)'
    const content = Array.from({ length: 40000 }, () => line).join('\n')
    expect(content.length).toBeGreaterThan(2_000_000)

    const started = performance.now()
    const index = createSearchIndex(content)
    const matches = findInIndex(index, 'computeSomething')
    const elapsed = performance.now() - started

    expect(matches.length).toBe(40000)
    // 实测为个位数毫秒；阈值留足余量，只拦「数量级退化」
    expect(elapsed).toBeLessThan(100)
  })
})
