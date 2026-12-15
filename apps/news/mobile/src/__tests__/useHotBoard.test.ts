import { describe, expect, it, vi } from 'vitest'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import { useHotBoard } from '../composables/useHotBoard'
import type { HotBoard } from '../types'

function board(provider: string): HotBoard {
  return {
    provider,
    state: 'ready',
    entries: [{ rank: 1, title: provider, url: `https://example.com/${provider}` }],
    fetchedAt: 1,
    stale: false,
  }
}

function contextWith(execute: (command: string, args?: Record<string, unknown>) => unknown) {
  return { commands: { execute: vi.fn(execute) } } as unknown as PluginContext
}

describe('useHotBoard（移动端）', () => {
  it('首次载入先取平台清单，再取默认平台榜单', async () => {
    const context = contextWith((command) => {
      if (command === 'news.list-hot-providers') {
        return Promise.resolve({
          providers: [
            { id: 'zhihu', requiresAuth: false, available: true },
            { id: 'v2ex', requiresAuth: false, available: true },
          ],
        })
      }
      if (command === 'news.get-hot-board') return Promise.resolve(board('zhihu'))
      return Promise.resolve({})
    })
    const hot = useHotBoard(context)

    await hot.ensureLoaded()

    expect(hot.provider.value).toBe('zhihu')
    expect(hot.board.value?.provider).toBe('zhihu')
    expect(hot.error.value).toBeNull()
  })

  it('连续切换平台时只保留最后一次响应', async () => {
    let resolveA: (value: HotBoard) => void = () => {}
    let resolveB: (value: HotBoard) => void = () => {}
    const pendingA = new Promise<HotBoard>((resolve) => {
      resolveA = resolve
    })
    const pendingB = new Promise<HotBoard>((resolve) => {
      resolveB = resolve
    })
    const context = contextWith((command, args) => {
      if (command === 'news.list-hot-providers') {
        return Promise.resolve({
          providers: [
            { id: 'a', requiresAuth: false, available: true },
            { id: 'b', requiresAuth: false, available: true },
          ],
        })
      }
      if (command === 'news.get-hot-board') {
        return args?.provider === 'a' ? pendingA : pendingB
      }
      return Promise.resolve({})
    })
    const hot = useHotBoard(context)
    hot.providers.value = [
      { id: 'a', requiresAuth: false, available: true },
      { id: 'b', requiresAuth: false, available: true },
    ]
    hot.provider.value = 'a'

    const first = hot.selectProvider('a')
    const second = hot.selectProvider('b')
    resolveB(board('b'))
    await second
    resolveA(board('a'))
    await first

    expect(hot.provider.value).toBe('b')
    expect(hot.board.value?.provider).toBe('b')
    expect(hot.loading.value).toBe(false)
  })

  it('命令失败时保留可读分类，不伪造空榜', async () => {
    const context = contextWith((command) => {
      if (command === 'news.list-hot-providers') {
        return Promise.resolve({
          providers: [{ id: 'zhihu', requiresAuth: false, available: true }],
        })
      }
      if (command === 'news.get-hot-board') {
        return Promise.reject(new Error('storage.failed: disk is read-only'))
      }
      return Promise.resolve({})
    })
    const hot = useHotBoard(context)

    await hot.ensureLoaded()

    expect(hot.board.value).toBeNull()
    expect(hot.error.value?.code).toBe('storage.failed')
    expect(hot.error.value?.detail).toBe('disk is read-only')
  })

  it('刷新命令失败时保留上一次成功的榜单快照', async () => {
    let call = 0
    const context = contextWith((command) => {
      if (command === 'news.list-hot-providers') {
        return Promise.resolve({
          providers: [{ id: 'zhihu', requiresAuth: false, available: true }],
        })
      }
      if (command === 'news.get-hot-board') {
        call += 1
        return call === 1
          ? Promise.resolve(board('zhihu'))
          : Promise.reject(new Error('storage.failed: disk is read-only'))
      }
      return Promise.resolve({})
    })
    const hot = useHotBoard(context)

    await hot.ensureLoaded()
    expect(hot.board.value?.provider).toBe('zhihu')

    await hot.refresh()

    expect(hot.board.value?.provider).toBe('zhihu')
    expect(hot.error.value?.code).toBe('storage.failed')
  })
})
