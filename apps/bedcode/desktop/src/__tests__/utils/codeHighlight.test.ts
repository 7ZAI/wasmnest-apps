/**
 * 源码高亮模块契约：语言映射、降级判据、主题透传与签名
 *
 * shiki 的真实 wasm 初始化由高亮器单例承担；这里桩掉 core，只验证调用参数与
 * early-return 分支，避免单测为一次 oniguruma 编译买单。
 */
import { describe, it, expect, vi } from 'vitest'
import {
  getLangByFilename,
  highlightFileContent,
  highlightSignature,
  MAX_HIGHLIGHT_CHARS,
} from '@/utils/codeHighlight'

const { createHighlighterCoreMock, codeToHtmlMock, loadThemeMock } = vi.hoisted(() => {
  const codeToHtmlMock = vi.fn(() => '<pre class="shiki">highlighted</pre>')
  const loadThemeMock = vi.fn(async () => {})
  const createHighlighterCoreMock = vi.fn(async () => ({
    codeToHtml: codeToHtmlMock,
    loadTheme: loadThemeMock,
  }))
  return { createHighlighterCoreMock, codeToHtmlMock, loadThemeMock }
})

vi.mock('shiki/core', () => ({ createHighlighterCore: createHighlighterCoreMock }))
vi.mock('shiki/engine/oniguruma', () => ({ createOnigurumaEngine: () => ({}) }))
vi.mock('shiki/wasm', () => ({ default: {} }))

describe('getLangByFilename', () => {
  it('按扩展名映射常见语言', () => {
    expect(getLangByFilename('main.rs')).toBe('rust')
    expect(getLangByFilename('App.vue')).toBe('vue')
    expect(getLangByFilename('index.d.ts')).toBe('typescript')
    expect(getLangByFilename('config.yml')).toBe('yaml')
    expect(getLangByFilename('README.md')).toBe('markdown')
  })

  it('无扩展名文件按整名匹配（Dockerfile / Makefile）', () => {
    expect(getLangByFilename('Dockerfile')).toBe('dockerfile')
    expect(getLangByFilename('Makefile')).toBe('makefile')
  })

  it('未知 / 无扩展名返回 null（调用方纯文本渲染）', () => {
    expect(getLangByFilename('LICENSE')).toBeNull()
    expect(getLangByFilename('notes.unknownext')).toBeNull()
  })
})

describe('highlightFileContent 降级判据', () => {
  it('未知语言直接 unsupported，不初始化高亮器', async () => {
    createHighlighterCoreMock.mockClear()
    const result = await highlightFileContent('hello', 'LICENSE')
    expect(result).toMatchObject({ status: 'unsupported' })
    expect(result.signature).toEqual(expect.any(String))
    expect(createHighlighterCoreMock).not.toHaveBeenCalled()
  })

  it('关闭高亮返回 disabled，且不初始化高亮器', async () => {
    createHighlighterCoreMock.mockClear()
    const result = await highlightFileContent('const a = 1', 'main.ts', {
      themeId: 'github',
      highlight: false,
    })
    expect(result).toMatchObject({ status: 'disabled' })
    expect(createHighlighterCoreMock).not.toHaveBeenCalled()
  })

  it('超过上限返回 too-large（大文件不 tokenize）', async () => {
    const content = 'a'.repeat(MAX_HIGHLIGHT_CHARS + 1)
    const result = await highlightFileContent(content, 'main.rs')
    expect(result).toMatchObject({ status: 'too-large' })
  })

  it('显式主题透传给 codeToHtml，并注册到高亮器', async () => {
    const result = await highlightFileContent('const a = 1', 'main.ts', {
      themeId: 'github',
      highlight: true,
    })

    expect(result.status).toBe('highlighted')
    expect(codeToHtmlMock).toHaveBeenCalledWith(
      'const a = 1',
      expect.objectContaining({
        lang: 'typescript',
        themes: { light: 'github-light', dark: 'github-dark' },
        defaultColor: false,
      }),
    )
    expect(loadThemeMock).toHaveBeenCalled()
  })

  it('签名随主题变化，内容相同签名稳定', () => {
    const a = highlightSignature('abc', 'vscode')
    const b = highlightSignature('abc', 'vscode')
    const c = highlightSignature('abc', 'nord')
    const d = highlightSignature('abcd', 'vscode')
    expect(a).toBe(b)
    expect(a).not.toBe(c)
    expect(a).not.toBe(d)
  })
})
