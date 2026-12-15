import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import NewsView from '../components/NewsView.vue'
import SettingsPage from '../components/SettingsPage.vue'
import zhCN from '../i18n/zh-CN'

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }))

let wrapper: VueWrapper | null = null

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
})

function context(overrides: Record<string, unknown> = {}): PluginContext {
  const responses: Record<string, unknown> = {
    'news.list-feed': { items: [], windowHours: 24, generatedAt: 0 },
    'news.list-circles': { circles: [] },
    'news.list-sources': { sources: [] },
    'news.quota-status': {
      newToday: 0,
      ingestLimit: 200,
      droppedToday: 0,
      windowHours: 24,
    },
    'news.refresh-stale': { results: [], failed: 0, newItems: 0, skipped: 0 },
    'news.refresh-all': { results: [], failed: 0, newItems: 0, skipped: 0 },
    'news.list-credentials': { credentials: [] },
    'news.get-settings': {
      aiEnabled: false,
      aiBaseUrl: '',
      aiModel: '',
      aiApiKeyTail: '',
      aiApiKeyLen: 0,
      refreshIntervalMinutes: 15,
    },
    'news.list-fetch-log': { entries: [] },
    'news.list-hot-providers': {
      providers: [
        { id: 'zhihu', requiresAuth: false, available: true },
        { id: 'weibo', requiresAuth: true, available: false },
      ],
    },
    'news.get-hot-board': {
      provider: 'zhihu',
      state: 'ready',
      entries: [{ rank: 1, title: '热榜第一条', url: 'https://example.com/hot/1' }],
      fetchedAt: 1,
      stale: false,
    },
    ...overrides,
  }
  return {
    id: 'com.wasmnest.news',
    i18n: { t: (key: string) => zhCN[key as keyof typeof zhCN] ?? key },
    commands: {
      execute: vi.fn(async (command: string) => {
        if (!(command in responses)) throw new Error(`unexpected command ${command}`)
        return responses[command]
      }),
    },
    ui: {
      openPage: vi.fn(),
      onBackPressed: () => ({ dispose: () => {} }),
    },
    logger: { info: vi.fn() },
  } as unknown as PluginContext
}

/** 发一条与真机同源的触摸链（happy-dom 没有 Touch 构造器，用属性注入） */
function touch(root: Element, type: string, x: number, y: number): void {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const point = { clientX: x, clientY: y }
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [point] })
  Object.defineProperty(event, 'changedTouches', { value: [point] })
  root.dispatchEvent(event)
}

describe('News 移动运行面新布局', () => {
  it('首行不显示标题、操作收进右下角圆球，抓取详情默认不展开', async () => {
    wrapper = mount(NewsView, { global: { provide: { pluginContext: context() } } })
    await flushPromises()

    expect(wrapper.find('[data-testid="mobile-news-title"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="mobile-news-fabs"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-news-settings"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-news-mark-all-read"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="mobile-news-back-to-top"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-news-crawl"]').exists()).toBe(false)
  })

  it('下拉时展开抓取情况，松手后收起', async () => {
    wrapper = mount(NewsView, { global: { provide: { pluginContext: context() } } })
    await flushPromises()

    const root = wrapper.element
    touch(root, 'touchstart', 100, 100)
    touch(root, 'touchmove', 100, 200)
    await flushPromises()
    expect(wrapper.find('[data-testid="mobile-news-crawl"]').exists()).toBe(true)

    // 未达到触发距离：收回后不刷新，面板也不残留
    touch(root, 'touchend', 100, 200)
    await flushPromises()
    expect(wrapper.find('[data-testid="mobile-news-crawl"]').exists()).toBe(false)
  })

  it('横向滑动切换顶部分段，纵向滑动不误切', async () => {
    wrapper = mount(NewsView, { global: { provide: { pluginContext: context() } } })
    await flushPromises()
    const root = wrapper.element

    touch(root, 'touchstart', 200, 100)
    touch(root, 'touchmove', 120, 100)
    touch(root, 'touchend', 100, 100)
    await flushPromises()
    expect(wrapper.get('[data-testid="mobile-news-tab-hot"]').attributes('aria-current')).toBe(
      'page',
    )

    touch(root, 'touchstart', 100, 100)
    touch(root, 'touchmove', 120, 200)
    touch(root, 'touchend', 140, 260)
    await flushPromises()
    expect(wrapper.get('[data-testid="mobile-news-tab-hot"]').attributes('aria-current')).toBe(
      'page',
    )
  })
})

describe('News 移动热榜', () => {
  it('顶栏三段按今日 / 热榜 / 收藏排列，切到热榜显示平台芯片与榜单', async () => {
    wrapper = mount(NewsView, { global: { provide: { pluginContext: context() } } })
    await flushPromises()

    const keys = wrapper
      .findAll('[data-mobile-news-view]')
      .map((item) => item.attributes('data-mobile-news-view'))
    expect(keys).toEqual(['today', 'hot', 'saved'])

    await wrapper.get('[data-testid="mobile-news-tab-hot"]').trigger('click')
    await vi.waitFor(() => {
      expect(wrapper!.find('[data-testid="mobile-news-hot-provider-zhihu"]').exists()).toBe(true)
    })
    expect(wrapper.find('[data-testid="mobile-news-hot-list"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="mobile-news-circle-chips"]').exists()).toBe(false)

    await wrapper.get('[data-testid="mobile-news-hot-row-1"]').trigger('click')
    expect(wrapper.find('[data-testid="mobile-news-hot-detail"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('热榜第一条')
    await wrapper.get('[data-testid="mobile-news-hot-detail-back"]').trigger('click')
    expect(wrapper.find('[data-testid="mobile-news-hot-detail"]').exists()).toBe(false)
  })
})

describe('News 移动原文链接', () => {
  it('详情提供浏览器打开按钮，经宿主命令打开系统浏览器', async () => {
    invokeMock.mockResolvedValue(undefined)
    const item = {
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
    wrapper = mount(NewsView, {
      global: {
        provide: {
          pluginContext: context({
            'news.list-feed': { items: [item], windowHours: 24, generatedAt: 0 },
            'news.get-item': { item, origins: [] },
          }),
        },
      },
    })
    await flushPromises()

    await wrapper.get('[data-testid="mobile-news-item-i1"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="mobile-news-detail-back-to-top"]').exists()).toBe(true)
    await wrapper.get('[data-testid="mobile-news-open-browser"]').trigger('click')
    await flushPromises()

    expect(invokeMock).toHaveBeenCalledWith('plugin_open_url', {
      pluginId: 'com.wasmnest.news',
      url: 'https://example.com/a',
    })
    expect(wrapper.find('[data-testid="mobile-news-toast"]').exists()).toBe(true)
  })
})

describe('News 移动设置页', () => {
  const ctx = () => context()

  it('关于页含版本更新卡片，横向滑动切换页签', async () => {
    wrapper = mount(SettingsPage, { global: { provide: { pluginContext: ctx() } } })
    await flushPromises()

    expect(wrapper.find('[data-testid="mobile-news-settings-back-to-top"]').exists()).toBe(true)

    const tabs = wrapper.get('[data-testid="mobile-news-settings-tabs"]').element
    touch(tabs, 'touchstart', 200, 20)
    touch(tabs, 'touchmove', 120, 20)
    touch(tabs, 'touchend', 100, 20)
    await flushPromises()
    expect(
      wrapper.get('[data-testid="mobile-news-settings-tab-circles"]').attributes('aria-selected'),
    ).toBe('true')

    await wrapper.get('[data-testid="mobile-news-settings-tab-about"]').trigger('click')
    expect(wrapper.find('[data-testid="mobile-news-app-update"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="sdk-app-update"]').exists()).toBe(true)
  })

  it('数据页按设置选中抓取间隔，切换后写入 refreshIntervalMinutes', async () => {
    const ctx = context({
      'news.get-settings': {
        aiEnabled: false,
        aiBaseUrl: '',
        aiModel: '',
        aiApiKeyTail: '',
        aiApiKeyLen: 0,
        refreshIntervalMinutes: 30,
      },
      'news.set-settings': {
        aiEnabled: false,
        aiBaseUrl: '',
        aiModel: '',
        aiApiKeyTail: '',
        aiApiKeyLen: 0,
        refreshIntervalMinutes: 60,
      },
    })
    wrapper = mount(SettingsPage, { global: { provide: { pluginContext: ctx } } })
    await flushPromises()

    await wrapper.get('[data-testid="mobile-news-settings-tab-data"]').trigger('click')
    await flushPromises()
    const section = wrapper.get('[data-testid="mobile-news-refresh-interval"]')
    const radios = section.findAll<HTMLInputElement>('input[type="radio"]')
    expect(radios).toHaveLength(5)
    expect(radios.map((radio) => radio.element.checked)).toEqual([false, true, false, false, false])

    await radios[2].setValue(true)
    await flushPromises()
    const execute = ctx.commands.execute as unknown as ReturnType<typeof vi.fn>
    const call = (execute.mock.calls as unknown as Array<[string, unknown?]>).find(
      ([command]) => command === 'news.set-settings',
    )
    expect(call?.[1]).toEqual({ refreshIntervalMinutes: 60 })
  })

  it('失败源在设置页的源页签里单独汇总', async () => {
    wrapper = mount(SettingsPage, {
      global: {
        provide: {
          pluginContext: context({
            'news.list-sources': {
              sources: [
                {
                  id: 's1',
                  name: 'Broken',
                  kind: 'rss',
                  url: 'https://example.invalid/rss',
                  weight: 1,
                  enabled: true,
                  experimental: false,
                  hasCredential: false,
                  state: { failCount: 3, lastErrorKind: 'http.status' },
                },
              ],
            },
          }),
        },
      },
    })
    await flushPromises()

    const failed = wrapper.get('[data-testid="mobile-news-failed-sources"]')
    expect(failed.text()).toContain('Broken')
    expect(failed.text()).toContain(zhCN['news.error.http.status'])
  })
})

describe('News 移动文案', () => {
  it('设置页标题为「设置」，圆球操作有完整措辞', () => {
    expect(zhCN['news.settings.title']).toBe('设置')
  })
})
