import { describe, expect, it, vi } from 'vitest'
import { mountApp, mountPreview, type AppMountEnv, type AppPreviewEnv } from '../entry'
import type { NewsItem } from '../types'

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

function mountEnv(overrides: Partial<AppMountEnv> = {}): AppMountEnv {
  return {
    appId: 'com.wasmnest.news',
    mountContract: '1',
    invoke: vi.fn(async () => undefined) as unknown as AppMountEnv['invoke'],
    appInvoke: vi.fn(async (command: string) => {
      if (command === 'news.list-feed') return { items: [], windowHours: 24, generatedAt: 0 }
      if (command === 'news.list-circles') return { circles: [] }
      if (command === 'news.list-sources') return { sources: [] }
      if (command === 'news.refresh-stale') {
        return { results: [], failed: 0, newItems: 0, skipped: 0 }
      }
      if (command === 'news.list-credentials') return { credentials: [] }
      if (command === 'news.list-fetch-log') return { entries: [] }
      if (command === 'news.list-hot-providers') {
        return {
          providers: [
            { id: 'zhihu', requiresAuth: false, available: true },
            { id: 'v2ex', requiresAuth: false, available: true },
            { id: 'weibo', requiresAuth: true, available: false },
          ],
        }
      }
      if (command === 'news.get-hot-board') {
        return {
          provider: 'zhihu',
          state: 'ready',
          fetchedAt: 1_700_000_000_000,
          stale: false,
          entries: [
            { rank: 1, title: '热榜一', url: 'https://example.com/hot/1', metric: '10 万热度' },
            { rank: 2, title: '热榜二', url: 'https://example.com/hot/2', summary: '热榜摘要' },
          ],
        }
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
      if (command === 'news.reader-stats') {
        return { cachedCount: 0, cachedBytes: 0, archivedCount: 0, archivedBytes: 0 }
      }
      return {}
    }) as unknown as AppMountEnv['appInvoke'],
    appStorageGet: vi.fn(async () => undefined),
    appStorageSet: vi.fn(async () => undefined),
    appStorageDelete: vi.fn(async () => undefined),
    locale: 'zh-CN',
    theme: 'light',
    initialRoute: '/',
    ...overrides,
  }
}

/** 热榜失败分支：其余命令走默认桩，只替换 get-hot-board 的返回。 */
function hotBoardEnv(board: Record<string, unknown>): AppMountEnv {
  const base = mountEnv()
  const baseInvoke = base.appInvoke
  return {
    ...base,
    appInvoke: vi.fn(async (command: string, ...args: unknown[]) => {
      if (command === 'news.get-hot-board') return board
      return baseInvoke(command, ...args)
    }) as unknown as AppMountEnv['appInvoke'],
  }
}

/** 只有 weibo 返回 auth.required，其余平台返回空快照（避免初始平台误导断言）。 */
function authBoardEnv(): AppMountEnv {
  const base = mountEnv()
  const baseInvoke = base.appInvoke
  return {
    ...base,
    appInvoke: vi.fn(async (command: string, ...args: unknown[]) => {
      if (command === 'news.get-hot-board') {
        const payload = args[0] as { provider?: string } | undefined
        if (payload?.provider === 'weibo') {
          return {
            provider: 'weibo',
            state: 'failed',
            entries: [],
            fetchedAt: 0,
            stale: false,
            errorKind: 'auth.required',
            errorDetail: 'add a weibo credential in settings',
          }
        }
        return {
          provider: payload?.provider ?? 'zhihu',
          state: 'ready',
          entries: [],
          fetchedAt: 1,
          stale: false,
        }
      }
      return baseInvoke(command, ...args)
    }) as unknown as AppMountEnv['appInvoke'],
  }
}

function readerEnv(
  options: {
    readerEnabled?: boolean
    getSettingsError?: Error
    setSettingsError?: Error
    items?: NewsItem[]
  } = {},
): AppMountEnv {
  const items = options.items ?? []
  return mountEnv({
    appInvoke: vi.fn(async (command: string) => {
      if (command === 'news.list-feed') return { items, windowHours: 24, generatedAt: 0 }
      if (command === 'news.get-item') return { item: items[0], origins: [] }
      if (command === 'news.get-settings') {
        if (options.getSettingsError) throw options.getSettingsError
        return {
          aiEnabled: false,
          aiBaseUrl: '',
          aiModel: '',
          aiApiKeyTail: '',
          aiApiKeyLen: 0,
          readerEnabled: options.readerEnabled ?? true,
        }
      }
      if (command === 'news.set-settings') {
        if (options.setSettingsError) throw options.setSettingsError
        return {
          aiEnabled: false,
          aiBaseUrl: '',
          aiModel: '',
          aiApiKeyTail: '',
          aiApiKeyLen: 0,
          readerEnabled: false,
        }
      }
      if (command === 'news.list-circles') return { circles: [] }
      if (command === 'news.list-sources') return { sources: [] }
      if (command === 'news.refresh-stale') {
        return { results: [], failed: 0, newItems: 0, skipped: 0 }
      }
      if (command === 'news.list-credentials') return { credentials: [] }
      if (command === 'news.list-fetch-log') return { entries: [] }
      if (command === 'news.reader-stats') {
        return { cachedCount: 0, cachedBytes: 0, archivedCount: 0, archivedBytes: 0 }
      }
      return {}
    }) as unknown as AppMountEnv['appInvoke'],
  })
}

async function openFirstItem(root: HTMLElement): Promise<void> {
  await vi.waitFor(() => {
    expect(root.querySelector('[data-news-item="i1"]')).not.toBeNull()
  })
  root.querySelector<HTMLButtonElement>('[data-news-item="i1"]')!.click()
  await vi.waitFor(() => {
    expect(root.querySelector('[data-testid="news-detail"]')).not.toBeNull()
  })
}

function previewEnv(): AppPreviewEnv {
  return {
    appId: 'com.wasmnest.news',
    appInvoke: vi.fn(async () => ({
      items: [],
      windowHours: 24,
      generatedAt: 0,
    })) as unknown as AppPreviewEnv['appInvoke'],
    appStorageGet: vi.fn(async () => undefined),
    locale: 'zh-CN',
    theme: 'light',
  }
}

describe('mountApp 契约', () => {
  it('挂载后渲染五段入口（含热榜），卸载后清空 DOM', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)

    const handle = await mountApp(root, mountEnv())

    await vi.waitFor(() => {
      expect(root.querySelectorAll('[data-news-view]')).toHaveLength(5)
    })
    expect(root.querySelector('[data-news-view="saved"]')?.textContent).toContain('收藏')
    expect(root.querySelector('[data-news-view="hot"]')?.textContent).toContain('热榜')

    await vi.waitFor(() => {
      expect(root.querySelector('[data-news-empty]')).not.toBeNull()
    })

    await handle.unmount()
    expect(root.innerHTML).toBe('')
    root.remove()
  })

  it('热榜分段：平台芯片、排名列表与详情抽屉可用', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = await mountApp(root, mountEnv())

    root.querySelector<HTMLButtonElement>('[data-news-view="hot"]')!.click()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-testid="news-hot"]')).not.toBeNull()
      expect(root.querySelector('[data-testid="news-hot-list"]')).not.toBeNull()
    })
    expect(root.textContent).toContain('知乎热榜')
    expect(root.textContent).toContain('热榜一')
    expect(root.textContent).toContain('10 万热度')

    root.querySelector<HTMLButtonElement>('[data-news-hot-rank="1"]')!.click()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-testid="news-hot-detail"]')).not.toBeNull()
    })
    expect(root.textContent).toContain('第 1 位')
    expect(root.textContent).toContain('https://example.com/hot/1')

    root.querySelector<HTMLButtonElement>('[data-news-hot-detail-close]')!.click()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-testid="news-hot-detail"]')).toBeNull()
    })

    await handle.unmount()
    root.remove()
  })

  it('未配置登录凭据的平台显示 auth.required 与去设置', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = await mountApp(root, authBoardEnv())

    root.querySelector<HTMLButtonElement>('[data-news-view="hot"]')!.click()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-testid="news-hot-provider-weibo"]')).not.toBeNull()
    })
    root.querySelector<HTMLButtonElement>('[data-testid="news-hot-provider-weibo"]')!.click()
    await vi.waitFor(() => {
      const el = root.querySelector('[data-testid="news-hot-error"]')
      expect(el?.getAttribute('data-news-hot-auth-required')).toBe('true')
    })
    const error = root.querySelector('[data-testid="news-hot-error"]')
    expect(error?.getAttribute('data-news-hot-auth-required')).toBe('true')
    expect(root.querySelector('[data-testid="news-hot-open-settings"]')).not.toBeNull()
    expect(root.textContent).toContain('需要先配置该平台的登录凭据')

    await handle.unmount()
    root.remove()
  })

  it('热榜失败时显示分类与重试，不退化成空榜', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const env = hotBoardEnv({
      provider: 'zhihu',
      state: 'failed',
      entries: [],
      fetchedAt: 0,
      stale: false,
      errorKind: 'net.denied',
      errorDetail: 'denied by user',
    })
    const handle = await mountApp(root, env)

    root.querySelector<HTMLButtonElement>('[data-news-view="hot"]')!.click()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-testid="news-hot-error"]')).not.toBeNull()
    })
    const text = root.textContent ?? ''
    expect(text).toContain('未授权访问该域名')
    expect(text).toContain('重试')
    expect(root.querySelector('[data-testid="news-hot-empty"]')).toBeNull()

    await handle.unmount()
    root.remove()
  })

  it('空态给出「去添加源」入口，而不是只显示一句空话', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)

    const handle = await mountApp(root, mountEnv())
    await vi.waitFor(() => {
      expect(root.querySelector('[data-news-empty-add]')).not.toBeNull()
    })

    await handle.unmount()
    root.remove()
  })

  it('首屏按今日口径请求 list-feed（带显式 nowMs）', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const env = mountEnv()

    const handle = await mountApp(root, env)
    await vi.waitFor(() => {
      expect(env.appInvoke).toHaveBeenCalledWith(
        'news.list-feed',
        expect.objectContaining({ view: 'today', circleId: null }),
      )
    })

    await handle.unmount()
    root.remove()
  })

  it('切换段位会以新 view 重新请求', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const env = mountEnv()

    const handle = await mountApp(root, env)
    await vi.waitFor(() => {
      expect(env.appInvoke).toHaveBeenCalled()
    })

    const realtime = root.querySelector<HTMLButtonElement>('[data-news-view="realtime"]')!
    realtime.click()

    await vi.waitFor(() => {
      expect(env.appInvoke).toHaveBeenCalledWith(
        'news.list-feed',
        expect.objectContaining({ view: 'realtime' }),
      )
    })

    await handle.unmount()
    root.remove()
  })

  it('设置入口可达，且页面可关闭', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)

    const env = mountEnv()
    const handle = await mountApp(root, env)
    await vi.waitFor(() => {
      expect(root.querySelector('[data-news-open-settings]')).not.toBeNull()
    })
    root.querySelector<HTMLButtonElement>('[data-news-open-settings]')!.click()

    await vi.waitFor(() => {
      expect(root.querySelector('[data-news-settings]')).not.toBeNull()
    })
    // 设置页挂载后立即拉清单：等这批异步落地再关闭，避免半途卸载触发无效实例渲染
    await vi.waitFor(() => {
      expect(env.appInvoke).toHaveBeenCalledWith('news.list-sources')
    })
    await new Promise((resolve) => setTimeout(resolve, 0))

    root.querySelector<HTMLButtonElement>('[data-news-settings-close]')!.click()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-news-settings]')).toBeNull()
    })

    await handle.unmount()
    root.remove()
  })

  it('英文 locale 下五段与空态走英文，无中文残留', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)

    const handle = await mountApp(root, mountEnv({ locale: 'en' }))
    await vi.waitFor(() => {
      expect(root.querySelectorAll('[data-news-view]')).toHaveLength(5)
    })
    const text = root.textContent ?? ''
    expect(text).toContain('Today')
    expect(text).toContain('Saved')
    expect(text).toContain('Trending')
    expect(text).not.toContain('收藏')

    await handle.unmount()
    root.remove()
  })

  it('阅读默认开启：打开详情出现入口且不自动抓取正文', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const env = readerEnv({ items: [ITEM] })

    const handle = await mountApp(root, env)
    await openFirstItem(root)

    await vi.waitFor(() => {
      expect(root.querySelector('[data-testid="news-reader-open"]')).not.toBeNull()
    })
    expect(root.querySelector('[data-testid="news-reader"]')).toBeNull()
    const calls = (env.appInvoke as unknown as { mock: { calls: unknown[][] } }).mock.calls
    expect(calls.filter(([command]) => command === 'news.read-item')).toHaveLength(0)

    await handle.unmount()
    root.remove()
  })

  it('显式关闭后详情不渲染阅读入口', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const env = readerEnv({ items: [ITEM], readerEnabled: false })

    const handle = await mountApp(root, env)
    await vi.waitFor(() => {
      const calls = (env.appInvoke as unknown as { mock: { calls: unknown[][] } }).mock.calls
      expect(calls.some(([command]) => command === 'news.get-settings')).toBe(true)
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    await openFirstItem(root)

    expect(root.querySelector('[data-testid="news-reader-open"]')).toBeNull()
    expect(root.querySelector('[data-testid="news-copy"]')).not.toBeNull()

    await handle.unmount()
    root.remove()
  })

  it('设置读取失败：列表仍加载并显示可见提示', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const env = readerEnv({ getSettingsError: new Error('storage.failed: db closed') })

    const handle = await mountApp(root, env)
    await vi.waitFor(() => {
      expect(
        root.querySelector('[data-testid="news-reader-settings-warning"]'),
      ).not.toBeNull()
    })
    await vi.waitFor(() => {
      expect(root.querySelector('[data-news-empty]')).not.toBeNull()
    })

    await handle.unmount()
    root.remove()
  })

  it('设置页阅读开关默认开启，保存失败时回滚', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const env = readerEnv({ setSettingsError: new Error('storage.failed: write denied') })

    const handle = await mountApp(root, env)
    await vi.waitFor(() => {
      expect(root.querySelector('[data-news-open-settings]')).not.toBeNull()
    })
    root.querySelector<HTMLButtonElement>('[data-news-open-settings]')!.click()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-testid="news-settings-tab-data"]')).not.toBeNull()
    })
    root.querySelector<HTMLButtonElement>('[data-testid="news-settings-tab-data"]')!.click()
    await vi.waitFor(() => {
      expect(root.querySelector('[data-testid="news-reader-enabled"]')).not.toBeNull()
    })

    const checkbox = root.querySelector<HTMLInputElement>('[data-testid="news-reader-enabled"]')!
    expect(checkbox.checked).toBe(true)
    checkbox.checked = false
    checkbox.dispatchEvent(new Event('change'))
    await vi.waitFor(() => {
      expect(checkbox.checked).toBe(true)
    })

    await handle.unmount()
    root.remove()
  })
})

describe('mountPreview 契约', () => {
  it('渲染只读预览且不含可聚焦控件', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)

    const handle = await mountPreview(root, previewEnv())

    await vi.waitFor(() => {
      expect(root.querySelector('[data-news-preview]')).not.toBeNull()
    })
    expect(root.querySelectorAll('button, input, select, textarea, a[href]')).toHaveLength(0)

    await handle.unmount()
    root.remove()
  })
})
