import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import NewsDetail from '../components/NewsDetail.vue'
import type { DetailMode, NewsItem, PageSnapshotView, ReaderView } from '../types'

const ITEM: NewsItem = {
  id: 'i1',
  title: 'Item title',
  url: 'https://example.com/a',
  summary: 'Summary text',
  publishedAt: 1,
  firstSeenAt: 1,
  sourceId: 's1',
  sourceName: 'Source',
  circleName: '未分组',
  read: false,
  favorite: false,
  originCount: 1,
  score: 1,
}

const READY: ReaderView = {
  itemId: 'i1',
  state: 'ready',
  blocks: [{ kind: 'paragraph', text: 'Reader body' }],
  textLength: 11,
  truncated: false,
  stale: false,
  archived: false,
  fetchedAt: 1,
  lastAttemptAt: 1,
  errorKind: null,
  errorDetail: null,
}

const SNAPSHOT: PageSnapshotView = {
  itemId: 'i1',
  state: 'ready',
  image: 'data:image/jpeg;base64,AAAA',
  width: 1200,
  height: 900,
  truncated: false,
  finalUrl: 'https://example.com/a',
  capturedAt: 1,
  errorKind: null,
  errorDetail: null,
}

function context(
  execute: (command: string, args?: Record<string, unknown>) => unknown,
): PluginContext {
  return {
    i18n: { t: (key: string) => key, getI18n: () => ({}) },
    commands: { execute: vi.fn(execute) },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
    storage: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
      flush: async () => {},
    },
  } as unknown as PluginContext
}

function mountDetail(
  mode: DetailMode,
  readerEnabled: boolean,
  execute: (command: string, args?: Record<string, unknown>) => unknown = () => READY,
  item: NewsItem = ITEM,
): ReturnType<typeof mount> {
  return mount(NewsDetail, {
    props: { item, origins: [], mode, readerEnabled },
    global: { provide: { pluginContext: context(execute) } },
  })
}

describe('NewsDetail reader entry', () => {
  it('开关关闭时不渲染阅读入口', () => {
    const wrapper = mountDetail('summary', false)
    expect(wrapper.find('[data-testid="news-reader-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="news-copy"]').exists()).toBe(true)
  })

  it('开关开启时点阅读全文请求父组件切态并加载正文', async () => {
    const execute = vi.fn(async (_command: string, _args?: Record<string, unknown>) => READY)
    const wrapper = mountDetail('summary', true, execute)
    const button = wrapper.get('[data-testid="news-reader-open"]')
    expect(execute.mock.calls.some(([command]) => command === 'news.read-item')).toBe(false)

    await button.trigger('click')
    await flushPromises()

    expect(wrapper.emitted('enter-reader')).toHaveLength(1)
    expect(execute.mock.calls.some(([command]) => command === 'news.read-item')).toBe(true)
    // mode 由父组件控制：父组件回写前内容体仍停在摘要态。
    expect(wrapper.find('[data-testid="news-reader"]').exists()).toBe(false)

    await wrapper.setProps({ mode: 'reader' })
    await flushPromises()
    expect(wrapper.find('[data-testid="news-reader"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Reader body')
  })

  it('RSS 条目打开后自动请求阅读态并读缓存', async () => {
    const execute = vi.fn(async (_command: string, _args?: Record<string, unknown>) => READY)
    const wrapper = mountDetail('summary', true, execute, { ...ITEM, sourceKind: 'rss' })
    await flushPromises()

    expect(wrapper.emitted('enter-reader')).toHaveLength(1)
    expect(execute.mock.calls.some(([command]) => command === 'news.read-item')).toBe(true)

    await wrapper.setProps({ mode: 'reader' })
    await flushPromises()
    expect(wrapper.find('[data-testid="news-reader"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Reader body')
  })

  it('读开关关闭时 RSS 条目仍停在摘要态', async () => {
    const execute = vi.fn(async (_command: string, _args?: Record<string, unknown>) => READY)
    const wrapper = mountDetail('summary', false, execute, { ...ITEM, sourceKind: 'rss' })
    await flushPromises()

    expect(wrapper.emitted('enter-reader')).toBeUndefined()
    expect(execute.mock.calls.some(([command]) => command === 'news.read-item')).toBe(false)
    expect(wrapper.find('[data-testid="news-reader"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="news-copy"]').exists()).toBe(true)
  })

  it('授权失败时转发去设置事件', async () => {
    const execute = vi.fn(async (command: string) => {
      if (command === 'news.read-item') {
        return {
          ...READY,
          state: 'failed',
          blocks: [],
          errorKind: 'net.denied',
          errorDetail: 'denied',
        }
      }
      return READY
    })
    const wrapper = mountDetail('summary', true, execute)
    await wrapper.get('[data-testid="news-reader-open"]').trigger('click')
    await flushPromises()
    await wrapper.setProps({ mode: 'reader' })
    await flushPromises()
    await wrapper.get('[data-testid="news-reader-open-settings"]').trigger('click')
    expect(wrapper.emitted('open-settings')).toHaveLength(1)
  })

  it('阅读态返回摘要由父组件回写，返回后摘要可见', async () => {
    const wrapper = mountDetail('reader', true)
    await flushPromises()
    await wrapper.get('[data-testid="news-reader-back"]').trigger('click')
    expect(wrapper.emitted('back-summary')).toHaveLength(1)

    await wrapper.setProps({ mode: 'summary' })
    await flushPromises()
    expect(wrapper.find('[data-testid="news-reader"]').exists()).toBe(false)
    expect(wrapper.get('[data-news-detail-summary]').text()).toContain('Summary text')
  })

  it('关闭阅读开关时从阅读态退回摘要', async () => {
    const wrapper = mountDetail('reader', true)
    await flushPromises()
    await wrapper.setProps({ readerEnabled: false })
    await flushPromises()
    expect(wrapper.emitted('back-summary')).toHaveLength(1)
  })

  it('摘要态与阅读态都提供浏览器打开入口，并上抛原文 URL', async () => {
    const wrapper = mountDetail('summary', true)
    await flushPromises()

    await wrapper.get('[data-testid="news-open-browser"]').trigger('click')
    expect(wrapper.emitted('open-external')?.[0]).toEqual(['https://example.com/a'])

    await wrapper.setProps({ mode: 'reader' })
    await flushPromises()
    await wrapper.get('[data-testid="news-reader-open-browser"]').trigger('click')
    expect(wrapper.emitted('open-external')?.[1]).toEqual(['https://example.com/a'])
  })

  it('切到原文按需抓取快照，显示整页图片并可切回文字', async () => {
    const execute = vi.fn(async (command: string) =>
      command === 'news.capture-page' ? SNAPSHOT : READY,
    )
    const wrapper = mountDetail('summary', true, execute)
    await wrapper.get('[data-testid="news-reader-open"]').trigger('click')
    await flushPromises()
    await wrapper.setProps({ mode: 'reader' })
    await flushPromises()
    expect(
      execute.mock.calls.some(([command]) => command === 'news.capture-page'),
    ).toBe(false)

    await wrapper.get('[data-testid="news-reader-mode-original"]').trigger('click')
    await flushPromises()

    const call = execute.mock.calls.find(([command]) => command === 'news.capture-page')
    expect(call).toBeTruthy()
    expect(call?.[1]).toMatchObject({ itemId: 'i1' })
    expect(
      wrapper.get('[data-testid="news-reader-snapshot-image"]').attributes('src'),
    ).toBe('data:image/jpeg;base64,AAAA')
    expect(wrapper.find('[data-testid="news-reader"]').exists()).toBe(false)

    await wrapper.get('[data-testid="news-reader-mode-text"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="news-reader"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Reader body')
  })

  it('原文失败显示分类错误并可重试', async () => {
    let captures = 0
    const execute = vi.fn(async (command: string) => {
      if (command === 'news.capture-page') {
        captures += 1
        return {
          ...SNAPSHOT,
          state: 'failed',
          image: null,
          errorKind: 'reader.snapshot_unsupported',
          errorDetail: 'desktop only',
        }
      }
      return READY
    })
    const wrapper = mountDetail('reader', true, execute)
    await flushPromises()

    await wrapper.get('[data-testid="news-reader-mode-original"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="news-reader-snapshot-error"]').text()).toContain(
      'news.error.reader.snapshot_unsupported',
    )
    expect(captures).toBe(1)

    await wrapper.get('[data-testid="news-reader-snapshot-retry"]').trigger('click')
    await flushPromises()
    expect(captures).toBe(2)
  })
})