/**
 * 移动端全局浮球装载入口（壳级 mountOverlay）
 */
import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { mountOverlay } from '../index'

function makeEnv() {
  const openFullView = vi.fn()
  return {
    openFullView,
    env: {
      appId: 'com.wasmnest.assistant',
      mountContract: '1',
      overlay: {
        api: '1' as const,
        position: { x: 1, y: 1 },
        ballSize: 52,
        onPositionChange: vi.fn(),
        openFullView,
      },
      appInvoke: vi.fn(async () => ({})),
      appStorageGet: vi.fn(async () => undefined),
      appStorageSet: vi.fn(async () => undefined),
      appStorageDelete: vi.fn(async () => undefined),
      locale: 'zh-CN',
      theme: 'light',
      platform: 'mobile',
    },
  }
}

describe('mountOverlay（移动端壳级浮球）', () => {
  it('装载后显示浮球，点击交给宿主打开应用', async () => {
    const { env, openFullView } = makeEnv()
    const root = document.createElement('div')
    document.body.appendChild(root)

    const handle = await mountOverlay(root, env)
    await flushPromises()

    const ball = root.querySelector('[data-testid="nest-floatball"]')
    expect(ball).not.toBeNull()
    const target = ball as HTMLElement
    target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, clientX: 5, clientY: 5 }))
    target.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, clientX: 5, clientY: 5 }))
    expect(openFullView).toHaveBeenCalledTimes(1)

    await handle.unmount()
    root.remove()
  })
})
