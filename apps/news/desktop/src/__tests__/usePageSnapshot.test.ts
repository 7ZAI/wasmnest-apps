import { describe, expect, it, vi } from 'vitest'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { usePageSnapshot } from '../composables/usePageSnapshot'
import type { PageSnapshotView } from '../types'

const READY: PageSnapshotView = {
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

function context(execute: (command: string, args?: Record<string, unknown>) => unknown) {
  return { commands: { execute: vi.fn(execute) } } as unknown as PluginContext
}

describe('usePageSnapshot', () => {
  it('加载成功并缓存当前条目，force 才重新请求', async () => {
    const execute = vi.fn(async () => READY)
    const state = usePageSnapshot(context(execute))

    await state.load('i1')
    expect(state.status.value).toBe('ready')
    expect(state.view.value?.image).toBe(READY.image)
    expect(execute).toHaveBeenCalledTimes(1)

    await state.load('i1')
    expect(execute).toHaveBeenCalledTimes(1)

    await state.load('i1', true)
    expect(execute).toHaveBeenCalledTimes(2)
  })

  it('失败视图进入 failed 状态并保留分类原因', async () => {
    const execute = vi.fn(async () => ({
      ...READY,
      state: 'failed',
      image: null,
      errorKind: 'reader.snapshot_too_large',
      errorDetail: 'too large',
    }))
    const state = usePageSnapshot(context(execute))

    await state.load('i1')
    expect(state.status.value).toBe('failed')
    expect(state.error.value).toEqual({
      code: 'reader.snapshot_too_large',
      detail: 'too large',
    })
  })

  it('命令抛错时保留重试入口', async () => {
    const execute = vi.fn(async () => {
      throw new Error('reader.disabled: reader is disabled in settings')
    })
    const state = usePageSnapshot(context(execute))

    await state.load('i1')
    expect(state.status.value).toBe('failed')
    expect(state.error.value?.code).toBe('reader.disabled')

    state.reset()
    expect(state.status.value).toBe('idle')
    expect(state.view.value).toBeNull()
    expect(state.error.value).toBeNull()
  })

  it('reset 作废在飞请求：重新加载会重新发请求，旧结果不覆盖', async () => {
    let resolveFirst!: (value: PageSnapshotView) => void
    const firstResponse = new Promise<PageSnapshotView>((resolve) => {
      resolveFirst = resolve
    })
    const execute = vi
      .fn()
      .mockImplementationOnce(() => firstResponse)
      .mockImplementationOnce(async () => READY)
    const state = usePageSnapshot(context(execute))

    const first = state.load('i1')
    expect(state.status.value).toBe('loading')

    state.reset()
    expect(state.status.value).toBe('idle')

    // 重置后重新打开同一原文：不能被旧 promise 复用，必须重新请求
    const second = state.load('i1')
    expect(execute).toHaveBeenCalledTimes(2)

    // 旧请求晚到：代次已变，结果丢弃，且不影响进行中的新请求状态
    resolveFirst(READY)
    await first
    await second
    expect(state.status.value).toBe('ready')
    expect(state.view.value?.itemId).toBe('i1')
  })
})
