/**
 * 文件内查找的纯逻辑（匹配、行号换算）
 *
 * 匹配在**源文本**上做，不在 DOM 上做：一次 `indexOf` 扫描 2MB 字符串是毫秒级，
 * 而逐行读 DOM 会随文件行数线性变慢。命中的行号由行起始偏移二分得出，再把列偏移
 * 交给渲染层去标记——计数与界面上的高亮永远来自同一份结果，不会出现「显示 3 / 7
 * 但只标出 5 处」。
 */

/** 一处命中：`line` 从 1 开始，`start` / `end` 是该行内的字符偏移（左闭右开） */
export interface MatchRange {
  line: number
  start: number
  end: number
}

/** 查找索引：内容、小写副本与每行起始偏移（同一份内容只算一次） */
export interface SearchIndex {
  content: string
  lower: string
  /** 第 i 个元素 = 第 i+1 行的起始偏移 */
  lineStarts: number[]
  /** 行总数（空内容为 0） */
  lineCount: number
}

/** 建索引：小写副本与行偏移各扫一遍，之后每次输入只做 `indexOf` */
export function createSearchIndex(content: string): SearchIndex {
  const lineStarts = content === '' ? [] : [0]
  for (let i = 0; i < content.length; i += 1) {
    if (content.charCodeAt(i) === 10) lineStarts.push(i + 1)
  }
  return {
    content,
    lower: content.toLowerCase(),
    lineStarts,
    lineCount: lineStarts.length,
  }
}

/** 偏移落在第几行（1 起，二分；`offset` 超过末尾时给最后一行） */
export function lineOfOffset(lineStarts: number[], offset: number): number {
  if (lineStarts.length === 0) return 1
  let low = 0
  let high = lineStarts.length - 1
  while (low < high) {
    const mid = (low + high + 1) >> 1
    if (lineStarts[mid] <= offset) low = mid
    else high = mid - 1
  }
  return low + 1
}

/**
 * 在索引里查一处 query：大小写不敏感、允许重叠命中（`aa` 在 `aaa` 里有 2 处）。
 *
 * 空白查询返回空结果（高亮空串没有意义）；查询长度超过内容时同样是空结果。
 */
export function findInIndex(index: SearchIndex, rawQuery: string): MatchRange[] {
  const query = rawQuery.toLowerCase()
  if (query === '' || index.lower === '') return []
  const matches: MatchRange[] = []
  let from = 0
  while (from <= index.lower.length - query.length) {
    const offset = index.lower.indexOf(query, from)
    if (offset < 0) break
    const line = lineOfOffset(index.lineStarts, offset)
    const lineStart = index.lineStarts[line - 1] ?? 0
    matches.push({ line, start: offset - lineStart, end: offset - lineStart + query.length })
    // 步进 1 允许重叠命中：查 `aa` 时不该漏掉第二个 `a` 起头的那一处
    from = offset + 1
  }
  return matches
}
