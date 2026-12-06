/**
 * 文件内查找的界面状态（匹配导航 + DOM 标记）
 *
 * 分工：匹配与行号来自 [`@/utils/projects/findMatches`] 的纯逻辑；本层只负责
 * 把「当前命中」与「其它命中」画到已经逐行可寻址的正文上，并维护
 * 「第 n / 共 m」的游标。
 *
 * 标记策略：**当前命中**精确到字符（`<mark>` 包住命中的那一段，含跨 token 的
 * 命中），其余命中按行弱高亮。逐字符标记全部命中在 2MB 文件上会造出上万个行内
 * 元素，滚动与输入都会发顿——弱高亮已经足够回答「这行有没有」，精确到字符只对
 * 「我正在读的这一处」有意义。
 *
 * 标记是纯视图态：正文重建（自动更新、换主题、切折行）后由调用方 `refresh()`
 * 重新画一遍，不把标记写进渲染结果。
 */
import { computed, ref, shallowRef, watch, type ComputedRef, type Ref, type ShallowRef } from 'vue'
import {
  createSearchIndex,
  findInIndex,
  type MatchRange,
  type SearchIndex,
} from '@/utils/projects/findMatches'
import { TARGET_LINE_CLASS } from '@/utils/projects/codeLines'

/** 非当前命中所在行的弱高亮类名 */
export const SEARCH_LINE_CLASS = 'wb-code-line--match'
/** 当前命中的字符级标记类名 */
export const SEARCH_HIT_CLASS = 'wb-code-find-hit'

const TEXT_NODE = 3

export interface CodeSearch {
  query: Ref<string>
  matches: ShallowRef<MatchRange[]>
  /** 1 起的当前命中序号；0 = 无当前命中 */
  current: Ref<number>
  total: ComputedRef<number>
  setQuery(value: string): void
  next(): void
  prev(): void
  /** 正文变化后重画（不改变查询，也不改变当前命中在列表中的位置） */
  refresh(): void
  /** 关闭查找：清空查询与全部标记 */
  clear(): void
}

interface Segment {
  node: Text
  start: number
  end: number
}

function collectSegments(root: Node): Segment[] {
  const segments: Segment[] = []
  let offset = 0
  const walk = (node: Node): void => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === TEXT_NODE) {
        const text = child as Text
        segments.push({ node: text, start: offset, end: offset + text.data.length })
        offset += text.data.length
      } else {
        walk(child)
      }
    }
  }
  walk(root)
  return segments
}

/** 在偏移处切开文本节点（边界正好落在节点之间时不动） */
function splitAt(root: HTMLElement, offset: number): void {
  const segment = collectSegments(root).find((item) => offset > item.start && offset < item.end)
  if (segment) segment.node.splitText(offset - segment.start)
}

function wrapRange(root: HTMLElement, start: number, end: number): void {
  if (end <= start) return
  // 先切右边界：切左边界会改变右边界所在节点内的相对位置
  splitAt(root, end)
  splitAt(root, start)
  const created: HTMLElement[] = []
  for (const segment of collectSegments(root)) {
    if (segment.start < start || segment.end > end || segment.end === segment.start) continue
    const mark = document.createElement('mark')
    mark.className = SEARCH_HIT_CLASS
    segment.node.parentNode?.replaceChild(mark, segment.node)
    mark.appendChild(segment.node)
    created.push(mark)
  }
  // 跨 token 的命中会切出多个相邻 mark：合并成一个，视觉上是一整块底色
  for (const mark of created) {
    let next = mark.nextSibling
    while (
      next &&
      next.nodeType === 1 &&
      (next as HTMLElement).classList?.contains(SEARCH_HIT_CLASS)
    ) {
      while (next.firstChild) mark.appendChild(next.firstChild)
      const stale = next
      next = next.nextSibling
      stale.parentNode?.removeChild(stale)
    }
  }
}

export function useCodeSearch(
  content: Ref<string>,
  bodyEl: () => HTMLElement | null,
  /**
   * 定位当前命中**之前**的钩子（给折叠用）：命中可能落在被折叠藏起来的行里，
   * 不先展开就永远滚不过去。传的是命中所在行号。
   */
  beforeLocate?: (line: number) => void,
): CodeSearch {
  const query = ref('')
  const matches = shallowRef<MatchRange[]>([])
  const current = ref(0)

  let index: SearchIndex | null = null
  let paintedLines: HTMLElement[] = []
  let paintedTarget: HTMLElement | null = null

  const total = computed(() => matches.value.length)

  function clearPaint(): void {
    const root = bodyEl()
    if (!root) {
      paintedLines = []
      paintedTarget = null
      return
    }
    for (const element of paintedLines) element.classList.remove(SEARCH_LINE_CLASS)
    paintedLines = []
    if (paintedTarget) {
      paintedTarget.classList.remove(TARGET_LINE_CLASS)
      paintedTarget = null
    }
    for (const mark of Array.from(root.querySelectorAll<HTMLElement>(`mark.${SEARCH_HIT_CLASS}`))) {
      const parent = mark.parentNode
      if (!parent) continue
      parent.replaceChild(document.createTextNode(mark.textContent ?? ''), mark)
      parent.normalize()
    }
  }

  function paint(): void {
    const root = bodyEl()
    clearPaint()
    if (!root || matches.value.length === 0) return

    // 行元素索引只建一次：逐条 querySelector 在 2MB 文件上会变成上万次全树查找
    const lineElements = new Map<string, HTMLElement>()
    for (const element of Array.from(root.querySelectorAll<HTMLElement>('[data-line]'))) {
      lineElements.set(element.dataset.line ?? '', element)
    }

    const seen = new Set<number>()
    for (const match of matches.value) {
      if (seen.has(match.line)) continue
      seen.add(match.line)
      const element = lineElements.get(String(match.line))
      if (!element) continue
      element.classList.add(SEARCH_LINE_CLASS)
      paintedLines.push(element)
    }

    const active = matches.value[current.value - 1]
    if (!active) return
    const element = lineElements.get(String(active.line))
    if (!element) return
    beforeLocate?.(active.line)
    element.classList.add(TARGET_LINE_CLASS)
    paintedTarget = element
    wrapRange(element, active.start, active.end)
    if (typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ block: 'center', inline: 'nearest' })
    }
  }

  function ensureIndex(): SearchIndex {
    if (!index || index.content !== content.value) index = createSearchIndex(content.value)
    return index
  }

  function recompute(keepPosition = true): void {
    const previous = keepPosition ? current.value : 1
    matches.value = query.value.trim() === '' ? [] : findInIndex(ensureIndex(), query.value)
    if (matches.value.length === 0) {
      current.value = 0
    } else {
      current.value = Math.min(Math.max(1, previous), matches.value.length)
    }
    paint()
  }

  function setQuery(value: string): void {
    query.value = value
    recompute(false)
  }

  function next(): void {
    if (matches.value.length === 0) return
    current.value = current.value >= matches.value.length ? 1 : current.value + 1
    paint()
  }

  function prev(): void {
    if (matches.value.length === 0) return
    current.value = current.value <= 1 ? matches.value.length : current.value - 1
    paint()
  }

  function refresh(): void {
    if (query.value.trim() === '') return
    recompute()
  }

  function clear(): void {
    query.value = ''
    matches.value = []
    current.value = 0
    clearPaint()
  }

  // flush: 'post' —— 正文重建完成后再画标记，否则会标在即将被替换的旧节点上
  watch(
    content,
    () => {
      if (query.value.trim() === '') return
      recompute()
    },
    { flush: 'post' },
  )

  return { query, matches, current, total, setQuery, next, prev, refresh, clear }
}
