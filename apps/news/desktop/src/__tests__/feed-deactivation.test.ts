import { describe, expect, it, vi } from 'vitest'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { useNewsFeed } from '../composables/useNewsFeed'
import { createLifecycleGuard } from '../composables/useLifecycle'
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
    i18n: { t: (key: string) => key, getI18n: () => ({}) },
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

describe('news feed deactivation', () => {
  it('卸载后在飞的列表结果被丢弃', async () => {
    let resolveFeed: (value: unknown) => void = () => {}
    const pending = new Promise((resolve) => {
      resolveFeed = resolve
    })
    const { context: ctx } = context((command) => {
      if (command === 'news.list-feed') return pending
      return {}
    })
    const guard = createLifecycleGuard()
    const controller = useNewsFeed(ctx, guard)

    const loading = controller.load()
    controller.deactivate()
    resolveFeed({ items: [item()], windowHours: 24, generatedAt: 1 })
    await loading

    expect(controller.items.value).toEqual([])
    expect(guard.isActive()).toBe(false)
  })

  it('通道令牌被拒后进入失活态且不写错误、不重试', async () => {
    const { context: ctx, calls } = context((command) => {
      if (command === 'news.list-feed') {
        throw { code: 'host.internal', request_id: 'r1' }
      }
      return {}
    })
    const guard = createLifecycleGuard()
    const controller = useNewsFeed(ctx, guard)

    await controller.load()

    expect(guard.isActive()).toBe(false)
    expect(controller.error.value).toBeNull()
    expect(calls.filter((call) => call.command === 'news.list-feed')).toHaveLength(1)
  })

  it('重新挂载的新实例恢复正常取数', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.list-feed') {
        return { items: [item()], windowHours: 24, generatedAt: 1 }
      }
      return {}
    })
    const guard = createLifecycleGuard()
    const controller = useNewsFeed(ctx, guard)

    await controller.load()

    expect(guard.isActive()).toBe(true)
    expect(controller.items.value).toHaveLength(1)
  })

  it('刷新结果写入 deferred 计数', async () => {
    const { context: ctx } = context((command) => {
      if (command === 'news.refresh-all') {
        return {
          results: [],
          failed: 0,
          newItems: 0,
          skipped: 0,
          processed: 6,
          deferred: 2,
          dueTotal: 8,
        }
      }
      if (command === 'news.list-feed') return { items: [], windowHours: 24, generatedAt: 0 }
      if (command === 'news.list-sources') return { sources: [] }
      if (command === 'news.list-circles') return { circles: [] }
      if (command === 'news.quota-status') return {}
      return {}
    })
    const guard = createLifecycleGuard()
    const controller = useNewsFeed(ctx, guard)

    await controller.refresh()

    expect(controller.deferred.value).toBe(2)
  })
})
