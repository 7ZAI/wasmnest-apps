/**
 * 代码查看器外观：默认深色、外观切换取色、换行开关的布局契约
 *
 * 只断言结构与内联变量（真实配色由 CSS 变量在宿主里解析）：外观是「代码区自成
 * 一体」的入口，换行是曾被同名规则覆盖过的开关，两者都值得钉住。
 */
import { describe, it, expect } from 'vitest'
import { mount } from '@vue/test-utils'
import ProjectFileContent from '@/components/projects/ProjectFileContent.vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: (key: string) => key, getI18n: () => ({}) },
    commands: { execute: async () => undefined },
    storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  } as unknown as PluginContext
}

function mountContent(overrides: Record<string, unknown> = {}) {
  return mount(ProjectFileContent, {
    props: {
      isLoading: false,
      hasError: false,
      errorText: '',
      content: 'const a = 1',
      highlightedHtml: '',
      lineNumbers: '1',
      gutterWidth: '3ch',
      ...overrides,
    },
    global: { provide: { pluginContext: makeContext() } },
  })
}

describe('ProjectFileContent 外观与换行', () => {
  it('默认深色：外观类 + 深色主题的底色 / 前景，并声明 color-scheme', () => {
    const wrapper = mountContent()
    const el = wrapper.element as HTMLElement

    expect(el.classList.contains('wb-code-surface--dark')).toBe(true)
    expect(el.style.getPropertyValue('--code-bg')).toBe('#1E1E1E')
    expect(el.style.getPropertyValue('--code-fg')).toBe('#D4D4D4')
    expect(el.style.getPropertyValue('color-scheme')).toBe('dark')
  })

  it('切浅色：取同一主题的浅色那一套，不再依赖宿主明暗', () => {
    const wrapper = mountContent({ appearance: 'light' })
    const el = wrapper.element as HTMLElement

    expect(el.classList.contains('wb-code-surface--light')).toBe(true)
    expect(el.style.getPropertyValue('--code-bg')).toBe('#FFFFFF')
    expect(el.style.getPropertyValue('color-scheme')).toBe('light')
  })

  it('换行关闭：行宽取 max-content，代码列不参与收缩', () => {
    const wrapper = mountContent()
    const row = wrapper.get('[data-testid="project-file-viewer-content"] > div').element

    expect(row.classList.contains('min-w-max')).toBe(true)
    expect(row.classList.contains('w-full')).toBe(false)
    expect(wrapper.find('.wb-code--wrap').exists()).toBe(false)
  })

  it('换行开启：行宽改为容器宽，代码列可收缩并标记换行', () => {
    const wrapper = mountContent({ wordWrap: true })
    const row = wrapper.get('[data-testid="project-file-viewer-content"] > div').element
    const body = wrapper.get('.wb-code-lines')

    expect(row.classList.contains('w-full')).toBe(true)
    expect(row.classList.contains('min-w-max')).toBe(false)
    expect(body.classes()).toContain('wb-code--wrap')
    expect(body.classes()).toContain('min-w-0')
  })

  it('行号列按开关渲染', () => {
    const withNumbers = mountContent()
    expect(withNumbers.get('.wb-code-lines').classes()).toContain('wb-code--gutter')
    expect(withNumbers.get('.wb-code-line').attributes('data-line-label')).toBe('1')

    const withoutNumbers = mountContent({ showLineNumbers: false })
    expect(withoutNumbers.get('.wb-code-lines').classes()).not.toContain('wb-code--gutter')
    expect(withoutNumbers.get('.wb-code-line').attributes('data-line-label')).toBeUndefined()
  })

  it('自动换行开启时行号开关仍然独立生效，不再被换行强制隐藏', () => {
    const wrapper = mountContent({ wordWrap: true, showLineNumbers: true })
    const body = wrapper.get('.wb-code-lines')

    expect(body.classes()).toContain('wb-code--wrap')
    expect(body.classes()).toContain('wb-code--gutter')
    expect(wrapper.get('.wb-code-line').attributes('data-line-label')).toBe('1')
  })
})
