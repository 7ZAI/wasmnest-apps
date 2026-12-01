import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { mountApp, type AppMountEnv, type AppMountHandle } from '../entry'
import CrawlLoadingOverlay from '../components/CrawlLoadingOverlay.vue'

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  let reject: (reason: unknown) => void = () => {}
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

function mountEnv(
  handler: (command: string, args?: Record<string, unknown>) => unknown = () => ({}),
): AppMountEnv {
  return {
    appId: 'com.wasmnest.news',
    mountContract: '1',
    invoke: vi.fn(async () => undefined) as unknown as AppMountEnv['invoke'],
    appInvoke: vi.fn(async (command: string, args?: Record<string, unknown>) => {
      if (command === 'news.list-feed') return { items: [], windowHours: 24, generatedAt: 0 }
      if (command === 'news.list-circles') return { circles: [] }
      if (command === 'news.list-sources') return { sources: [] }
      if (command === 'news.quota-status') {
        return { newToday: 0, ingestLimit: 200, droppedToday: 0, windowHours: 24 }
      }
      if (command === 'news.refresh-stale') {
        return { results: [], failed: 0, newItems: 0, skipped: 0 }
      }
      if (command === 'news.get-settings') {
        return {
          aiEnabled: false,
          aiBaseUrl: '',
          aiModel: '',
          aiApiKeyTail: '',
          aiApiKeyLen: 0,
          readerEnabled: true,
        }
      }
      if (command === 'news.list-hot-providers') {
        return { providers: [{ id: 'zhihu', requiresAuth: false, available: true }] }
      }
      return handler(command, args)
    }) as unknown as AppMountEnv['appInvoke'],
    appStorageGet: vi.fn(async () => undefined),
    appStorageSet: vi.fn(async () => undefined),
    appStorageDelete: vi.fn(async () => undefined),
    locale: 'zh-CN',
    theme: 'light',
    initialRoute: '/',
  }
}

const mounted: Array<{ root: HTMLElement; handle: AppMountHandle }> = []
let wrapper: VueWrapper | null = null
const visibilityDescriptor = Object.getOwnPropertyDescriptor(document, 'visibilityState')

afterEach(async () => {
  wrapper?.unmount()
  wrapper = null
  for (const { root, handle } of mounted.splice(0)) {
    await handle.unmount()
    root.remove()
  }
  if (visibilityDescriptor) Object.defineProperty(document, 'visibilityState', visibilityDescriptor)
  vi.useRealTimers()
})

async function openNews(env: AppMountEnv): Promise<HTMLElement> {
  const root = document.createElement('div')
  document.body.appendChild(root)
  const handle = await mountApp(root, env)
  mounted.push({ root, handle })
  await vi.waitFor(() => expect(root.querySelector('[data-testid="news-empty"]')).not.toBeNull())
  return root.querySelector<HTMLElement>('[data-testid="news-view"]')!
}

function overlay(): HTMLElement | null {
  return document.querySelector('[data-testid="news-crawl-loading"]')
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

describe('News 前台爬取弹窗', () => {
  it('刷新新闻时展示，切到后台立即隐藏，回到前台继续展示', async () => {
    const pending = deferred<Record<string, unknown>>()
    const env = mountEnv((command) => {
      if (command === 'news.refresh-all') return pending.promise
      return {}
    })
    const root = await openNews(env)
    const handle = mounted[0].handle

    root.querySelector<HTMLButtonElement>('[data-testid="news-refresh"]')!.click()
    await vi.waitFor(() => expect(overlay()).not.toBeNull())
    expect(root.getAttribute('aria-busy')).toBe('true')
    expect(root.hasAttribute('inert')).toBe(true)

    handle.setActive!(false)
    await flushPromises()
    expect(overlay()).toBeNull()
    expect(root.hasAttribute('inert')).toBe(false)

    handle.setActive!(true)
    await vi.waitFor(() => expect(overlay()).not.toBeNull())
    pending.resolve({ results: [], failed: 0, newItems: 0, skipped: 0 })
    await vi.waitFor(() => expect(overlay()).toBeNull())
    expect(root.hasAttribute('inert')).toBe(false)
  })

  it('文档进入后台时隐藏弹窗，回到前台后恢复', async () => {
    const pending = deferred<Record<string, unknown>>()
    const env = mountEnv((command) => {
      if (command === 'news.refresh-all') return pending.promise
      return {}
    })
    const root = await openNews(env)
    root.querySelector<HTMLButtonElement>('[data-testid="news-refresh"]')!.click()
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
  })

  it('刷新失败时移除弹窗并暴露错误', async () => {
    const pending = deferred<Record<string, unknown>>()
    const env = mountEnv((command) => {
      if (command === 'news.refresh-all') return pending.promise
      return {}
    })
    const root = await openNews(env)
    root.querySelector<HTMLButtonElement>('[data-testid="news-refresh"]')!.click()
    await vi.waitFor(() => expect(overlay()).not.toBeNull())

    pending.reject(new Error('net.failed: request timed out'))
    await vi.waitFor(() => expect(overlay()).toBeNull())
    expect(root.hasAttribute('inert')).toBe(false)
    expect(root.querySelector('[data-testid="news-error"]')?.textContent).toContain('网络不可达')
  })

  it('热榜首次加载与强制刷新都展示同一爬取弹窗', async () => {
    let pending = deferred<Record<string, unknown>>()
    const env = mountEnv((command) => {
      if (command === 'news.get-hot-board') return pending.promise
      return {}
    })
    const root = await openNews(env)

    root.querySelector<HTMLButtonElement>('[data-testid="news-view-hot"]')!.click()
    await vi.waitFor(() => expect(overlay()).not.toBeNull())
    pending.resolve({
      provider: 'zhihu',
      state: 'ready',
      entries: [],
      fetchedAt: 1,
      stale: false,
    })
    await vi.waitFor(() => expect(overlay()).toBeNull())

    pending = deferred<Record<string, unknown>>()
    root.querySelector<HTMLButtonElement>('[data-testid="news-hot-refresh"]')!.click()
    await vi.waitFor(() => expect(overlay()).not.toBeNull())
    pending.resolve({
      provider: 'zhihu',
      state: 'ready',
      entries: [],
      fetchedAt: 2,
      stale: false,
    })
    await vi.waitFor(() => expect(overlay()).toBeNull())
  })
})
