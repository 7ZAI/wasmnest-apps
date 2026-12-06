/**
 * 代码区的行可寻址行为
 *
 * 断言外部可观察结果：逐行 DOM、跳行后的高亮类与滚动、越界钳制、清除高亮无残留。
 * 不测私有实现，也不测行高之类的样式数值。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount } from '@vue/test-utils'
import ProjectFileContent from '@/components/projects/ProjectFileContent.vue'
import { TARGET_LINE_CLASS } from '@/utils/projects/codeLines'

function makeContext() {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: (key: string) => key, getI18n: () => ({ global: { t: (k: string) => k } }) },
    commands: { execute: vi.fn() },
    storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  }
}

function mountContent(overrides: Record<string, unknown> = {}) {
  return mount(ProjectFileContent, {
    props: {
      isLoading: false,
      hasError: false,
      errorText: '',
      content: 'a\nb\nc\nd',
      highlightedHtml: '',
      lineNumbers: '1\n2\n3\n4',
      gutterWidth: '3ch',
      ...overrides,
    },
    global: { provide: { pluginContext: makeContext() } },
  })
}

beforeEach(() => {
  // happy-dom 没有真实布局：把 scrollIntoView 换成可断言的桩
  Element.prototype.scrollIntoView = vi.fn()
})

describe('逐行渲染', () => {
  it('纯文本正文按行切成可寻址元素', () => {
    const wrapper = mountContent()
    const lines = wrapper.findAll('.wb-code-lines [data-line]')
    expect(lines.map((line) => line.attributes('data-line'))).toEqual(['1', '2', '3', '4'])
    expect(lines[0].text()).toBe('a')
  })

  it('高亮正文同样逐行可寻址，且保留 shiki 的着色结构', () => {
    const wrapper = mountContent({
      highlightedHtml:
        '<pre class="shiki"><code><span class="line">one</span>\n<span class="line">two</span></code></pre>',
    })
    expect(wrapper.findAll('.wb-code-lines [data-line]').map((line) => line.attributes('data-line'))).toEqual([
      '1',
      '2',
    ])
    expect(wrapper.find('[data-testid="project-file-viewer-highlighted"]').exists()).toBe(true)
  })
})

describe('跳行', () => {
  it('跳到指定行：滚动到该行并高亮，返回值是真正落到的行号', () => {
    const wrapper = mountContent()
    const reached = (wrapper.vm as any).gotoLine(3)
    expect(reached).toBe(3)
    const target = wrapper.find('.wb-code-lines [data-line="3"]')
    expect(target.classes()).toContain(TARGET_LINE_CLASS)
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()
  })

  it('越界钳制到有效范围，不报错', () => {
    const wrapper = mountContent()
    expect((wrapper.vm as any).gotoLine(999)).toBe(4)
    expect((wrapper.vm as any).gotoLine(0)).toBe(1)
  })

  it('再次跳行与清除都不留残留高亮', () => {
    const wrapper = mountContent()
    ;(wrapper.vm as any).gotoLine(1)
    ;(wrapper.vm as any).gotoLine(4)
    expect(wrapper.findAll(`.${TARGET_LINE_CLASS}`).length).toBe(1)
    expect(wrapper.find('.wb-code-lines [data-line="4"]').classes()).toContain(TARGET_LINE_CLASS)

    ;(wrapper.vm as any).clearTarget()
    expect(wrapper.findAll(`.${TARGET_LINE_CLASS}`).length).toBe(0)
  })

  it('空文件跳行不炸：落到唯一有效位置', () => {
    const wrapper = mountContent({ content: '', highlightedHtml: '', lineNumbers: '' })
    expect((wrapper.vm as any).gotoLine(7)).toBe(1)
  })
})
