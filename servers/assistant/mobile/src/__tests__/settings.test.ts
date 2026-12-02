/**
 * 移动端应用设置面板装载单测
 *
 * 覆盖：复用共享设置面板、自带 i18n、隐藏移动端不存在的悬浮球说明、
 * 命令经宿主 env 透传、卸载清理。
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { mountSettings } from '../settings'

const { ensureEncryptionKey } = vi.hoisted(() => ({
  ensureEncryptionKey: vi.fn(async () => ({ ok: true })),
}))

vi.mock('@nest-shared/crypto', () => ({
  ensureEncryptionKey: () => ensureEncryptionKey(),
}))

function makeEnv(locale = 'zh-CN') {
  const calls: Array<{ command: string; args: unknown }> = []
  return {
    calls,
    env: {
      appId: 'com.wasmnest.assistant',
      appInvoke: async <T = unknown>(command: string, args?: unknown): Promise<T> => {
        calls.push({ command, args })
        if (command === 'assistant.providers-list') return { providers: [] } as T
        if (command === 'assistant.settings-get') return { value: null } as T
        return {} as T
      },
      appStorageGet: async () => undefined,
      appStorageSet: async () => {},
      appStorageDelete: async () => {},
      locale,
      theme: 'light',
      platform: 'mobile',
    },
  }
}

beforeEach(() => {
  ensureEncryptionKey.mockClear()
})

describe('mountSettings（移动端宿主设置面板）', () => {
  it('should_mountSharedPanelAndHideOverlayHint_when_mobile', async () => {
    const { env, calls } = makeEnv()
    const root = document.createElement('div')
    document.body.appendChild(root)

    const handle = await mountSettings(root, env as never)
    await flushPromises()

    expect(ensureEncryptionKey).toHaveBeenCalledTimes(1)
    expect(root.querySelector('[data-testid="nest-settings-panel"]')).not.toBeNull()
    expect(root.textContent).toContain('模型供应商')
    expect(root.textContent).not.toContain('全局悬浮球由宿主设置中的开关控制')
    expect(calls.map((c) => c.command)).toContain('assistant.providers-list')

    await handle.unmount()
    root.remove()
  })

  it('should_switchLocale_when_handleSetLocale', async () => {
    const { env } = makeEnv()
    const root = document.createElement('div')
    document.body.appendChild(root)

    const handle = await mountSettings(root, env as never)
    await flushPromises()
    handle.setLocale?.('en')
    await flushPromises()

    expect(root.textContent).toContain('Model providers')
    await handle.unmount()
    root.remove()
  })
})
