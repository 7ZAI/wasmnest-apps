import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import DetailPage from '../components/DetailPage.vue'
import type { DetailEntry, NewsItem } from '../types'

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

function context(): PluginContext {
  return {
    i18n: { t: (key: string) => key, getI18n: () => ({}) },
    commands: { execute: vi.fn(async () => undefined) },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
    storage: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
      flush: async () => {},
    },
  } as unknown as PluginContext
}

function mountPage(entry: DetailEntry, mode: 'summary' | 'reader' = 'summary') {
  return mount(DetailPage, {
    attachTo: document.body,
    props: { entry, mode, readerEnabled: true, now: 10 },
    global: { provide: { pluginContext: context() } },
  })
}

const ITEM_ENTRY: DetailEntry = { kind: 'item', item: ITEM, origins: [] }
const HOT_ENTRY: DetailEntry = {
  kind: 'hot',
  entry: { rank: 1, title: 'Hot title', url: 'https://example.com/hot', summary: 'Hot summary' },
  providerName: '知乎热榜',
}

describe('DetailPage 二级页外壳', () => {
  it('条目详情是全屏覆盖层：根锚点 / 返回 / 标题在场，无遮罩与抽屉', async () => {
    const wrapper = mountPage(ITEM_ENTRY)
    await flushPromises()
    await nextTick()

    expect(wrapper.find('[data-testid="news-detail"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="news-detail-back"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="news-detail-heading"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('Item title')
    expect(wrapper.text()).toContain('Source')
    expect(wrapper.text()).toContain('Summary text')
    expect(wrapper.find('[data-testid="news-scrim"]').exists()).toBe(false)
    expect(wrapper.find('.news-drawer').exists()).toBe(false)
    expect(document.activeElement).toBe(
      wrapper.get('[data-testid="news-detail-heading"]').element,
    )

    wrapper.unmount()
    document.body.innerHTML = ''
  })

  it('一级返回发出 back 事件（不自行改状态）', async () => {
    const wrapper = mountPage(ITEM_ENTRY)
    await flushPromises()
    await wrapper.get('[data-testid="news-detail-back"]').trigger('click')
    expect(wrapper.emitted('back')).toHaveLength(1)
    wrapper.unmount()
    document.body.innerHTML = ''
  })

  it('热榜详情同形：根锚点与返回锚点独立，内容只给简介与复制', async () => {
    const wrapper = mountPage(HOT_ENTRY)
    await flushPromises()

    expect(wrapper.find('[data-testid="news-hot-detail"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="news-hot-detail-back"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="news-hot-detail-heading"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="news-detail"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Hot title')
    expect(wrapper.text()).toContain('知乎热榜')
    expect(wrapper.find('[data-testid="news-reader-open"]').exists()).toBe(false)

    await wrapper.get('[data-testid="news-hot-copy"]').trigger('click')
    expect(wrapper.emitted('copy')?.[0]).toEqual(['https://example.com/hot'])

    await wrapper.get('[data-testid="news-hot-open-browser"]').trigger('click')
    expect(wrapper.emitted('open-external')?.[0]).toEqual(['https://example.com/hot'])

    wrapper.unmount()
    document.body.innerHTML = ''
  })

  it('阅读态由父组件驱动，返回摘要经内容体上抛', async () => {
    const wrapper = mountPage(ITEM_ENTRY, 'reader')
    await flushPromises()

    expect(wrapper.find('[data-testid="news-reader-back"]').exists()).toBe(true)
    await wrapper.get('[data-testid="news-reader-back"]').trigger('click')
    expect(wrapper.emitted('back-summary')).toHaveLength(1)

    wrapper.unmount()
    document.body.innerHTML = ''
  })
})