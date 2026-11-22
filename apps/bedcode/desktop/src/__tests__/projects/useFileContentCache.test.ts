/**
 * 内容缓存：并发去重、命中不发命令、失败不写缓存、LRU 淘汰
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { useFileContentCache } from '@/composables/useFileContentCache'

const execute = vi.fn()

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: (key: string) => key, getI18n: () => ({ global: { t: (k: string) => k } }) },
    commands: { execute },
    session: {},
    storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  } as unknown as PluginContext
}

function setup() {
  return useFileContentCache(makeContext(), ref('p-1'))
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('useFileContentCache', () => {
  it('并发读取同一路径只发一次命令', async () => {
    let resolveRead: ((value: { content: string; fileName: string }) => void) | null = null
    execute.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveRead = resolve
        }),
    )
    const cache = setup()

    const first = cache.ensureLoaded('a.ts')
    const second = cache.ensureLoaded('a.ts')
    expect(execute).toHaveBeenCalledTimes(1)

    resolveRead!({ content: 'hello', fileName: 'a.ts' })
    const [a, b] = await Promise.all([first, second])
    expect(a).toBe(b)
    expect(cache.get('a.ts')?.content).toBe('hello')
  })

  it('命中缓存后不再发命令', async () => {
    execute.mockResolvedValue({ content: 'once', fileName: 'a.ts' })
    const cache = setup()

    await cache.ensureLoaded('a.ts')
    await cache.ensureLoaded('a.ts')
    expect(execute).toHaveBeenCalledTimes(1)
  })

  it('读取失败不写缓存，下次可重试', async () => {
    execute.mockResolvedValueOnce(null)
    const cache = setup()

    await expect(cache.ensureLoaded('a.ts')).rejects.toThrow()
    expect(cache.get('a.ts')).toBeUndefined()

    execute.mockResolvedValueOnce({ content: 'ok', fileName: 'a.ts' })
    await expect(cache.ensureLoaded('a.ts')).resolves.toMatchObject({ content: 'ok' })
  })

  it('超过 12 条时淘汰最久未访问项', async () => {
    execute.mockImplementation(async (_id: string, args: any) => ({
      content: args.filePath,
      fileName: args.filePath,
    }))
    const cache = setup()

    for (let index = 0; index < 13; index += 1) {
      await cache.ensureLoaded(`f${index}.ts`)
    }

    expect(cache.get('f0.ts')).toBeUndefined()
    expect(cache.get('f1.ts')?.content).toBe('f1.ts')
    expect(cache.get('f12.ts')?.content).toBe('f12.ts')
  })

  it('高亮结果写入缓存并可清除', async () => {
    execute.mockResolvedValue({ content: 'x', fileName: 'a.ts' })
    const cache = setup()
    const entry = await cache.ensureLoaded('a.ts')

    cache.setHighlight('a.ts', 'sig', '<pre/>')
    expect(cache.get('a.ts')?.highlight).toEqual({ html: '<pre/>', signature: 'sig' })
    expect(entry.highlightState).toBe('on')

    cache.setHighlightState('a.ts', 'failed')
    expect(cache.get('a.ts')?.highlightState).toBe('failed')

    cache.invalidate('a.ts')
    expect(cache.get('a.ts')).toBeUndefined()
  })
})
