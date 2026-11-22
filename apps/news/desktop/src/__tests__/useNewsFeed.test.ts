import { describe, expect, it, vi } from 'vitest'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { useNewsFeed } from '../composables/useNewsFeed'
import type { NewsItem } from '../types'

function item(overrides: Partial<NewsItem> = {}): NewsItem {
  return {
    id: 'i1',
    title: 'Title',
    url: 'https://example.com/a',
    publishedAt: 1,
    firstSeenAt: 1,
    sourceId: 's1',
    sourceName: 'Source',
    circleName: '未分组',
    read: false,
    favorite: false,
    originCount: 1,
    score: 1,
    ...overrides,
  }
}

function context(handler: (command: string, args?: Record<string, unknown>) => unknown): {
  context: PluginContext
  calls: Array<{ command: string; args?: Record<string, unknown> }>
} {
  const calls: Array<{ command: string; args?: Record<string, unknown> }> = []
  const context = {
    i18n: { t: (key: string) => key, getI18n: () => ({}), },
    commands: {
      execute: vi.fn(async (command: string, args?: Record<string, unknown>) => {
        calls.push({ command, args })
        return handler(command, args)
      }),
    },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
    storage: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
      flush: async () => {},
    },
  } as unknown as PluginContext
  return { context, calls }
}

describe('useNewsFeed', () => {
  it('load 拉取条目与窗口信息', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.list-feed') {
        return { items: [item()], windowHours: 24, generatedAt: 123 }
      }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()
    expect(controller.items.value).toHaveLength(1)
    expect(controller.windowHours.value).toBe(24)
    expect(controller.generatedAt.value).toBe(123)
    expect(controller.error.value).toBeNull()
  })

  it('load 失败时保留分类码，不静默清空错误', async () => {
    const { context: ctx } = context(() => {
      throw new Error('storage.failed: db is locked')
    })
    const controller = useNewsFeed(ctx)
    await controller.load()
    expect(controller.items.value).toEqual([])
    expect(controller.error.value).toContain('storage.failed')
  })

  it('打开条目即标记已读并取回来源归属', async () => {
    const { context: ctx, calls } = context((command) => {
      if (command === 'news.list-feed') return { items: [item()], windowHours: 24, generatedAt: 1 }
      if (command === 'news.get-item') {
        return {
          item: item({ read: true, originCount: 2 }),
          origins: [
            { sourceId: 's1', sourceName: 'A', rawUrl: 'https://a/1' },
            { sourceId: 's2', sourceName: 'B', rawUrl: 'https://b/1' },
          ],
        }
      }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()
    await controller.openItem(controller.items.value[0])

    expect(controller.items.value[0].read).toBe(true)
    const entry = controller.detail.value.entry
    expect(entry?.kind).toBe('item')
    expect(entry?.kind === 'item' ? entry.origins : []).toHaveLength(2)
    expect(calls.some((call) => call.command === 'news.mark-read')).toBe(true)
  })

  it('收藏切换写入后端并同步列表', async () => {
    const { context: ctx, calls } = context((command) => {
      if (command === 'news.list-feed') return { items: [item()], windowHours: 24, generatedAt: 1 }
      if (command === 'news.get-item') return { item: item(), origins: [] }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()
    await controller.openItem(controller.items.value[0])
    await controller.toggleFavorite()

    expect(controller.detail.value.entry?.kind === 'item').toBe(true)
    const entry = controller.detail.value.entry
    expect(entry?.kind === 'item' ? entry.item.favorite : null).toBe(true)
    expect(controller.items.value[0].favorite).toBe(true)
    const call = calls.find((entry) => entry.command === 'news.set-favorite')
    expect(call?.args).toMatchObject({ itemId: 'i1', favorite: true })
  })

  it('复制链接：后端不支持时回退浏览器剪贴板', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.copy-link') throw new Error('port.unsupported: clipboard.write')
      return {}
    })
    const writeText = vi.fn(async () => {})
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    const controller = useNewsFeed(ctx)
    const result = await controller.copyLink('https://example.com/a')
    expect(result).toBe('copied')
    expect(writeText).toHaveBeenCalledWith('https://example.com/a')
  })

  it('复制链接：两条通道都失败时返回回退结果', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.copy-link') throw new Error('port.unsupported: clipboard.write')
      return {}
    })
    Object.defineProperty(navigator, 'clipboard', {
      value: {
        writeText: async () => {
          throw new Error('denied')
        },
      },
      configurable: true,
    })
    const controller = useNewsFeed(ctx)
    expect(await controller.copyLink('https://example.com/a')).toBe('fallback')
  })

  it('全部已读后列表条目标记为已读', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.list-feed') return { items: [item(), item({ id: 'i2' })], windowHours: 24, generatedAt: 1 }
      if (command === 'news.mark-all-read') return { count: 2 }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()
    expect(controller.canMarkAllRead.value).toBe(true)
    const count = await controller.markAllRead()
    expect(count).toBe(2)
    expect(controller.items.value.every((entry) => entry.read)).toBe(true)
  })

  it('刷新被防抖拦截时把 blocked 透出给界面', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.list-feed') return { items: [], windowHours: 24, generatedAt: 1 }
      if (command === 'news.refresh-all') {
        return { results: [], failed: 0, newItems: 0, skipped: 1, blocked: 'refresh.debounced' }
      }
      return {}
    })
    const controller = useNewsFeed(ctx)
    const outcome = await controller.refresh()
    expect(outcome?.blocked).toBe('refresh.debounced')
  })

  it('失败源汇总只含真正失败的源', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.list-feed') return { items: [], windowHours: 24, generatedAt: 1 }
      if (command === 'news.refresh-all') {
        return {
          results: [
            {
              sourceId: 's1',
              sourceName: 'A',
              ok: false,
              newItems: 0,
              parsedItems: 0,
              durationMs: 10,
              errorKind: 'net.failed',
            },
            {
              sourceId: 's2',
              sourceName: 'B',
              ok: false,
              newItems: 0,
              parsedItems: 0,
              durationMs: 0,
              skipped: 'not-due',
            },
          ],
          failed: 1,
          newItems: 0,
          skipped: 1,
        }
      }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.refresh()
    expect(controller.failedSources.value).toHaveLength(1)
    expect(controller.failedSources.value[0].sourceId).toBe('s1')
  })

  it('阅读设置初值为开启，但入口在读取完成前保持门控', () => {
    const { context: ctx } = context(() => ({}))
    const controller = useNewsFeed(ctx)
    expect(controller.readerEnabled.value).toBe(true)
    expect(controller.readerSettingsReady.value).toBe(false)
    expect(controller.lastKnownReaderEnabled.value).toBeNull()
  })

  it('openDetail 记录滚动位置与返回焦点，关闭只收本地状态', async () => {
    const { context: ctx, calls } = context((command) => {
      if (command === 'news.list-feed') return { items: [item()], windowHours: 24, generatedAt: 1 }
      if (command === 'news.get-item') return { item: item(), origins: [] }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()
    const feedCallsBefore = calls.filter((call) => call.command === 'news.list-feed').length

    await controller.openDetail(
      { kind: 'item', item: controller.items.value[0], origins: [] },
      { savedScrollTop: 480, returnFocus: { kind: 'item', itemId: 'i1' } },
    )
    expect(controller.detail.value.entry?.kind).toBe('item')
    expect(controller.detail.value.mode).toBe('summary')
    expect(controller.detail.value.savedScrollTop).toBe(480)
    expect(controller.detail.value.returnFocus).toEqual({ kind: 'item', itemId: 'i1' })

    controller.closeDetail()
    expect(controller.detail.value.entry).toBeNull()
    expect(calls.filter((call) => call.command === 'news.list-feed')).toHaveLength(
      feedCallsBefore,
    )
  })

  it('热榜详情并入同一 detail，不叠加第二层', async () => {
    const { context: ctx, calls } = context((command) => {
      if (command === 'news.list-feed') return { items: [item()], windowHours: 24, generatedAt: 1 }
      if (command === 'news.get-item') return { item: item(), origins: [] }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()

    await controller.openDetail(
      {
        kind: 'hot',
        entry: { rank: 1, title: '热榜条目', url: 'https://example.com/hot' },
        providerName: '知乎',
      },
      { savedScrollTop: 0, returnFocus: { kind: 'hot', rank: 1 } },
    )

    expect(controller.detail.value.entry?.kind).toBe('hot')
    expect(controller.detail.value.mode).toBe('summary')
    expect(controller.detail.value.returnFocus).toEqual({ kind: 'hot', rank: 1 })
    expect(calls.some((call) => call.command === 'news.get-item')).toBe(false)
    expect(calls.some((call) => call.command === 'news.mark-read')).toBe(false)

    await controller.openItem(controller.items.value[0])

    expect(controller.detail.value.entry?.kind).toBe('item')
    expect(controller.detail.value.returnFocus).toEqual({ kind: 'item', itemId: 'i1' })
  })

  it('enterReader / backToSummary 切换详情模式', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.list-feed') return { items: [item()], windowHours: 24, generatedAt: 1 }
      if (command === 'news.get-item') return { item: item(), origins: [] }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()
    await controller.openItem(controller.items.value[0])

    controller.enterReader()
    expect(controller.detail.value.mode).toBe('reader')
    controller.backToSummary()
    expect(controller.detail.value.mode).toBe('summary')
  })

  it('快速重复打开同一条目复用已存在的详情', async () => {
    const { context: ctx, calls } = context((command) => {
      if (command === 'news.list-feed') return { items: [item()], windowHours: 24, generatedAt: 1 }
      if (command === 'news.get-item') return { item: item(), origins: [] }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()
    const options = { savedScrollTop: 10, returnFocus: { kind: 'item' as const, itemId: 'i1' } }
    await controller.openDetail({ kind: 'item', item: controller.items.value[0], origins: [] }, options)
    const detailCalls = calls.filter((call) => call.command === 'news.get-item').length

    await controller.openDetail(
      { kind: 'item', item: controller.items.value[0], origins: [] },
      { savedScrollTop: 20, returnFocus: { kind: 'item', itemId: 'i1' } },
    )

    expect(calls.filter((call) => call.command === 'news.get-item')).toHaveLength(detailCalls)
    expect(controller.detail.value.savedScrollTop).toBe(10)
  })

  it('关闭详情后迟到的详情响应不写回', async () => {
    let resolveDetail: (value: unknown) => void = () => {}
    const pending = new Promise((resolve) => {
      resolveDetail = resolve
    })
    const { context: ctx } = context((command) => {
      if (command === 'news.list-feed') return { items: [item()], windowHours: 24, generatedAt: 1 }
      if (command === 'news.get-item') return pending
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()

    const opening = controller.openItem(controller.items.value[0])
    controller.closeDetail()
    resolveDetail({ item: item({ title: 'late' }), origins: [] })
    await opening

    expect(controller.detail.value.entry).toBeNull()
  })

  it('设置读取成功时同步开关并清除提示', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.get-settings') return { readerEnabled: false }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.loadSettings()
    expect(controller.readerEnabled.value).toBe(false)
    expect(controller.readerSettingsReady.value).toBe(true)
    expect(controller.lastKnownReaderEnabled.value).toBe(false)
    expect(controller.readerSettingsWarning.value).toBeNull()
  })

  it('设置读取失败且无上次值时保持缺省开启并显示提示', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.get-settings') {
        throw new Error('storage.failed: db closed')
      }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.loadSettings()
    expect(controller.readerEnabled.value).toBe(true)
    expect(controller.readerSettingsReady.value).toBe(true)
    expect(controller.readerSettingsWarning.value?.code).toBe('storage.failed')
  })

  it('先读到关闭再读取失败时保持上次值并显示提示', async () => {
    let fail = false
    const { context: ctx } = context((command) => {
      if (command === 'news.get-settings') {
        if (fail) throw new Error('storage.failed: db closed')
        return { readerEnabled: false }
      }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.loadSettings()
    fail = true
    await controller.loadSettings()
    expect(controller.readerEnabled.value).toBe(false)
    expect(controller.readerSettingsWarning.value?.code).toBe('storage.failed')
  })

  it('读取恢复后清除失败提示', async () => {
    let fail = true
    const { context: ctx } = context((command) => {
      if (command === 'news.get-settings') {
        if (fail) throw new Error('storage.failed: db closed')
        return { readerEnabled: true }
      }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.loadSettings()
    fail = false
    await controller.loadSettings()
    expect(controller.readerEnabled.value).toBe(true)
    expect(controller.readerSettingsWarning.value).toBeNull()
  })

  it('load 原样消费 quota 字段且不截断条目', async () => {
    const quota = {
      limits: { total: 100, perCircle: 40, perSource: 15 },
      candidates: 120,
      shown: 3,
      hiddenTotal: 117,
      hiddenBySource: 0,
      hiddenByCircle: 0,
      hiddenByGlobal: 117,
      candidatesCapped: false,
    }
    const { context: ctx } = context((command) => {
      if (command === 'news.list-feed') {
        return {
          items: [item({ id: 'i1' }), item({ id: 'i2' }), item({ id: 'i3' })],
          windowHours: 24,
          generatedAt: 1,
          quota,
        }
      }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()
    expect(controller.items.value).toHaveLength(3)
    expect(controller.quota.value).toEqual(quota)
  })

  it('quota-status 成功时写入今日计数', async () => {
    const { context: ctx, calls } = context((command) => {
      if (command === 'news.quota-status') {
        return { newToday: 42, ingestLimit: 200, droppedToday: 7, windowHours: 24 }
      }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.loadQuotaStatus()
    expect(controller.quotaStatus.value?.newToday).toBe(42)
    expect(controller.quotaStatus.value?.droppedToday).toBe(7)
    expect(controller.quotaStatusError.value).toBeNull()
    expect(calls.some((call) => call.command === 'news.quota-status')).toBe(true)
  })

  it('quota-status 失败只写配额错误，不污染列表错误', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.list-feed') return { items: [item()], windowHours: 24, generatedAt: 1 }
      if (command === 'news.quota-status') throw new Error('storage.failed: db closed')
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.load()
    await controller.loadQuotaStatus()
    expect(controller.error.value).toBeNull()
    expect(controller.items.value).toHaveLength(1)
    expect(controller.quotaStatus.value).toBeNull()
    expect(controller.quotaStatusError.value).toContain('storage.failed')
  })

  it('刷新成功后同步刷新配额状态', async () => {
    const { context: ctx, calls } = context((command) => {
      if (command === 'news.list-feed') return { items: [], windowHours: 24, generatedAt: 1 }
      if (command === 'news.refresh-all') {
        return { results: [], failed: 0, newItems: 0, skipped: 0, quotaDropped: 4 }
      }
      if (command === 'news.quota-status') {
        return { newToday: 10, ingestLimit: 200, droppedToday: 4, windowHours: 24 }
      }
      return {}
    })
    const controller = useNewsFeed(ctx)
    await controller.refresh()
    expect(controller.quotaStatus.value?.droppedToday).toBe(4)
    expect(calls.filter((call) => call.command === 'news.quota-status')).toHaveLength(1)
  })
})
