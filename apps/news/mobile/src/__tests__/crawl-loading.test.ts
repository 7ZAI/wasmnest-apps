import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import NewsView from '../components/NewsView.vue'
import CrawlLoadingOverlay from '../components/CrawlLoadingOverlay.vue'
import zhCN from '../i18n/zh-CN'

const { invokeMock } = vi.hoisted(() => ({ invokeMock: vi.fn() }))
vi.mock('@tauri-apps/api/core', () => ({ invoke: invokeMock }))

const SURFACE_ACTIVE_KEY = Symbol.for('wasmnest.shell.surface-active')

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

function context(
  handler: (command: string, args?: Record<string, unknown>) => unknown = () => ({}),
  overrides: Record<string, unknown> = {},
): PluginContext {
  return {
    id: 'com.wasmnest.news',
    i18n: { t: (key: string) => zhCN[key as keyof typeof zhCN] ?? key },
    commands: {
      execute: vi.fn(async (command: string, args?: Record<string, unknown>) => {
        if (command in overrides) return overrides[command]
        if (command === 'news.list-feed') return { items: [], windowHours: 24, generatedAt: 0 }
        if (command === 'news.list-circles') return { circles: [] }
        if (command === 'news.list-sources') return { sources: [] }
        if (command === 'news.quota-status') {
          return { newToday: 0, ingestLimit: 200, droppedToday: 0, windowHours: 24 }
        }
        if (command === 'news.refresh-stale') {
          return { results: [], failed: 0, newItems: 0, skipped: 0 }
        }
        return handler(command, args)
      }),
    },
    ui: {
      openPage: vi.fn(),
      onBackPressed: () => ({ dispose: () => {} }),
    },
    logger: { info: vi.fn() },
  } as unknown as PluginContext
}

function touch(root: Element, type: string, x: number, y: number): void {
  const event = new Event(type, { bubbles: true, cancelable: true })
  const point = { clientX: x, clientY: y }
  Object.defineProperty(event, 'touches', { value: type === 'touchend' ? [] : [point] })
  Object.defineProperty(event, 'changedTouches', { value: [point] })
  root.dispatchEvent(event)
}

let wrapper: VueWrapper | null = null
const visibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  if (visibilityDescriptor) Object.defineProperty(document, 'visibilityState', visibilityDescriptor)
  vi.useRealTimers()
})

function overlay(): HTMLElement | null {
  return document.querySelector('[data-testid="mobile-news-crawl-loading"]')
}

describe('CrawlLoadingOverlay', () => {
  it('延迟显示以避免短请求闪烁，卸载时立即移除', async () => {
    vi.useFakeTimers()
    wrapper = mount(CrawlLoadingOverlay, {
      props: { label: '正在爬取数据网站', hint: '请稍候' },
    })

    await vi.advanceTimersByTimeAsync(179)
    expect(overlay()).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    expect(overlay()?.textContent).toContain('正在爬取数据网站')
    expect(overlay()?.getAttribute('aria-busy')).toBe('true')

    wrapper.unmount()
    wrapper = null
    expect(overlay()).toBeNull()
  })

  it('显示延迟结束前卸载不会留下弹窗', async () => {
    vi.useFakeTimers()
    wrapper = mount(CrawlLoadingOverlay, {
      props: { label: '正在爬取数据网站', hint: '请稍候' },
    })

    await vi.advanceTimersByTimeAsync(100)
    wrapper.unmount()
    wrapper = null
    await vi.advanceTimersByTimeAsync(1000)
    expect(overlay()).toBeNull()
  })
})

describe('News 移动运行面爬取弹窗', () => {
  it('下拉刷新时展示，应用切后台或文档隐藏时立即移除', async () => {
    const pending = deferred<Record<string, unknown>>()
    const surfaceActive = ref(true)
    wrapper = mount(NewsView, {
      global: {
        provide: {
          pluginContext: context((command) => {
            if (command === 'news.refresh-all') return pending.promise
            return {}
          }),
          [SURFACE_ACTIVE_KEY]: surfaceActive,
        },
      },
    })
    await flushPromises()

    const root = wrapper.get('[data-testid="mobile-news-root"]').element
    touch(root, 'touchstart', 100, 100)
    touch(root, 'touchmove', 100, 220)
    touch(root, 'touchend', 100, 220)
    await vi.waitFor(() => expect(overlay()).not.toBeNull())
    expect(root.getAttribute('aria-busy')).toBe('true')
    expect(root.hasAttribute('inert')).toBe(true)

    surfaceActive.value = false
    await flushPromises()
    expect(overlay()).toBeNull()
    expect(root.hasAttribute('inert')).toBe(false)

    surfaceActive.value = true
    await vi.waitFor(() => expect(overlay()).not.toBeNull())
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await flushPromises()
    expect(overlay()).toBeNull()

    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(overlay()).not.toBeNull())
    pending.resolve({ results: [], failed: 0, newItems: 0, skipped: 0 })
    await vi.waitFor(() => expect(overlay()).toBeNull())
    expect(root.hasAttribute('inert')).toBe(false)
  })

  it('刷新失败时移除弹窗并暴露错误', async () => {
    const pending = deferred<Record<string, unknown>>()
    wrapper = mount(NewsView, {
      global: {
        provide: {
          pluginContext: context((command) => {
            if (command === 'news.refresh-all') return pending.promise
            return {}
          }),
        },
      },
    })
    await flushPromises()

    const root = wrapper.get('[data-testid="mobile-news-root"]').element
    touch(root, 'touchstart', 100, 100)
    touch(root, 'touchmove', 100, 220)
    touch(root, 'touchend', 100, 220)
    await vi.waitFor(() => expect(overlay()).not.toBeNull())

    pending.reject(new Error('net.failed: request timed out'))
    await vi.waitFor(() => expect(overlay()).toBeNull())
    expect(root.hasAttribute('inert')).toBe(false)
    expect(root.querySelector('[data-testid="mobile-news-error"]')?.textContent).toContain(
      '读取列表失败',
    )
  })

  it('首次进入自动补抓时展示爬取弹窗，抓取完成后移除', async () => {
    const pending = deferred<Record<string, unknown>>()
    wrapper = mount(NewsView, {
      global: {
        provide: {
          pluginContext: context(() => ({}), { 'news.refresh-stale': pending.promise }),
        },
      },
    })
    await flushPromises()
    await vi.waitFor(() => expect(overlay()).not.toBeNull())

    const root = wrapper.get('[data-testid="mobile-news-root"]').element
    expect(root.getAttribute('aria-busy')).toBe('true')
    expect(root.hasAttribute('inert')).toBe(true)

    pending.resolve({ results: [], failed: 0, newItems: 0, skipped: 0 })
    await vi.waitFor(() => expect(overlay()).toBeNull())
    expect(root.hasAttribute('inert')).toBe(false)
  })

  it('列表读取期间不显示「正在刷新」占位文案', async () => {
    const listPending = deferred<Record<string, unknown>>()
    wrapper = mount(NewsView, {
      global: {
        provide: {
          pluginContext: context(() => ({}), { 'news.list-feed': listPending.promise }),
        },
      },
    })
    await flushPromises()

    expect(wrapper.text()).not.toContain('正在刷新')

    listPending.resolve({ items: [], windowHours: 24, generatedAt: 0 })
    await flushPromises()
    expect(overlay()).toBeNull()
  })

  it('普通列表读取不展示爬取弹窗', async () => {
    const listPending = deferred<Record<string, unknown>>()
    wrapper = mount(NewsView, {
      global: {
        provide: {
          pluginContext: context((command) => {
            if (command === 'news.list-feed') return listPending.promise
            return {}
          }),
        },
      },
    })
    await flushPromises()
    expect(overlay()).toBeNull()

    listPending.resolve({ items: [], windowHours: 24, generatedAt: 0 })
    await flushPromises()
    expect(overlay()).toBeNull()
  })
})
