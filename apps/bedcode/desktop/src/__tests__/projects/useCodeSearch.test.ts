/**
 * 文件内查找的标记与导航（组合层）
 *
 * 在真实 DOM 上验证「命中 → 标记」：当前命中精确到字符（含跨 token）、其余命中
 * 按行弱高亮、关闭后无残留。不测样式数值。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { nextTick, ref } from 'vue'
import { SEARCH_HIT_CLASS, SEARCH_LINE_CLASS, useCodeSearch } from '@/composables/useCodeSearch'

function mountBody(html: string): HTMLElement {
  const body = document.createElement('div')
  body.innerHTML = html
  document.body.appendChild(body)
  return body
}

function lineEl(body: HTMLElement, line: number): HTMLElement {
  return body.querySelector(`[data-line="${line}"]`) as HTMLElement
}

beforeEach(() => {
  document.body.innerHTML = ''
  Element.prototype.scrollIntoView = vi.fn()
})

const TOKEN_HTML =
  '<span data-line="1"><span>const</span> <span>fn</span> <span>main</span></span>' +
  '<span data-line="2">main() {}</span>' +
  '<span data-line="3">const again = main</span>'

describe('查找标记', () => {
  it('当前命中在行内精确到字符，其余命中只按行弱高亮', () => {
    const body = mountBody(TOKEN_HTML)
    const content = ref('const fn main\nmain() {}\nconst again = main')
    const search = useCodeSearch(content, () => body)

    search.setQuery('main')
    expect(search.total.value).toBe(3)
    expect(search.current.value).toBe(1)

    // 第 1 行的 main 由一个独立 token 承载：字符级标记应包住它
    const hit = lineEl(body, 1).querySelector(`mark.${SEARCH_HIT_CLASS}`)
    expect(hit?.textContent).toBe('main')
    expect(lineEl(body, 1).classList.contains(SEARCH_LINE_CLASS)).toBe(true)
    // 其余命中的行只有弱高亮，没有字符级标记
    expect(lineEl(body, 2).classList.contains(SEARCH_LINE_CLASS)).toBe(true)
    expect(lineEl(body, 2).querySelector(`mark.${SEARCH_HIT_CLASS}`)).toBeNull()
  })

  it('跨 token 的命中覆盖整段（按 token 边界切成相邻标记，拼起来是完整命中）', () => {
    const body = mountBody(TOKEN_HTML)
    const content = ref('const fn main\nmain() {}\nconst again = main')
    const search = useCodeSearch(content, () => body)

    search.setQuery('fn main')
    const hits = Array.from(lineEl(body, 1).querySelectorAll(`mark.${SEARCH_HIT_CLASS}`))
    expect(hits.length).toBeGreaterThan(0)
    expect(hits.map((hit) => hit.textContent).join('')).toBe('fn main')
  })

  it('下一个 / 上一个循环移动，且只有一个字符级标记', () => {
    const body = mountBody(TOKEN_HTML)
    const content = ref('const fn main\nmain() {}\nconst again = main')
    const search = useCodeSearch(content, () => body)

    search.setQuery('main')
    search.next()
    expect(search.current.value).toBe(2)
    expect(lineEl(body, 2).querySelector(`mark.${SEARCH_HIT_CLASS}`)?.textContent).toBe('main')
    expect(body.querySelectorAll(`mark.${SEARCH_HIT_CLASS}`).length).toBe(1)

    search.next()
    search.next()
    expect(search.current.value).toBe(1)

    search.prev()
    expect(search.current.value).toBe(3)
  })

  it('关掉查找后没有任何残留标记或行高亮', () => {
    const body = mountBody(TOKEN_HTML)
    const content = ref('const fn main\nmain() {}\nconst again = main')
    const search = useCodeSearch(content, () => body)

    search.setQuery('main')
    expect(body.querySelectorAll(`[class*="${SEARCH_LINE_CLASS}"]`).length).toBeGreaterThan(0)

    search.clear()
    expect(search.query.value).toBe('')
    expect(search.total.value).toBe(0)
    expect(search.current.value).toBe(0)
    expect(body.querySelectorAll(`mark.${SEARCH_HIT_CLASS}`).length).toBe(0)
    expect(body.querySelectorAll(`.${SEARCH_LINE_CLASS}`).length).toBe(0)
    // 文本内容不因标记与反标记而变化
    expect(body.textContent).toBe('const fn mainmain() {}const again = main')
  })

  it('无匹配时游标归零，不保留上一次的当前项', () => {
    const body = mountBody(TOKEN_HTML)
    const content = ref('const fn main\nmain() {}\nconst again = main')
    const search = useCodeSearch(content, () => body)

    search.setQuery('main')
    expect(search.current.value).toBe(1)
    search.setQuery('zzz')
    expect(search.total.value).toBe(0)
    expect(search.current.value).toBe(0)
    expect(body.querySelectorAll(`.${SEARCH_LINE_CLASS}`).length).toBe(0)
  })

  it('正文更新后按新内容重算，旧标记不残留', async () => {
    const body = mountBody(TOKEN_HTML)
    const content = ref('const fn main\nmain() {}\nconst again = main')
    const search = useCodeSearch(content, () => body)

    search.setQuery('main')
    expect(search.total.value).toBe(3)

    // 模拟自动更新：正文重建（DOM 与内容同时换）
    content.value = 'nothing here'
    body.innerHTML = '<span data-line="1">nothing here</span>'
    await nextTick()
    expect(search.total.value).toBe(0)
    expect(body.querySelectorAll(`mark.${SEARCH_HIT_CLASS}`).length).toBe(0)
  })
})
