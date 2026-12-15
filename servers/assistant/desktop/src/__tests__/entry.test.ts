/**
 * Nest 助手挂载契约单测（桌面）
 *
 * 覆盖 shell 装配与入口契约：mountApp 挂载全屏会话页（ChatView）、本地加密密钥
 * 初始化（无口令门）、unmount 清空、setLocale 切换；失败路径显性呈现。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { mountApp, mountContract, type AppMountEnv } from '../entry'
import en from '../i18n/en'
import zhCN from '../i18n/zh-CN'
import manifest from '../../plugin.json'
import { ASSISTANT_PLUGIN_ID } from '@nest-shared/types'

afterEach(() => {
  vi.restoreAllMocks()
})

function mountEnv(overrides: Partial<AppMountEnv> = {}): AppMountEnv {
  return {
    appId: ASSISTANT_PLUGIN_ID,
    mountContract,
    invoke: vi.fn(async () => ({})) as AppMountEnv['invoke'],
    appInvoke: vi.fn(async () => ({})) as AppMountEnv['appInvoke'],
    appStorageGet: vi.fn(async () => undefined),
    appStorageSet: vi.fn(async () => {}),
    appStorageDelete: vi.fn(async () => {}),
    locale: 'zh-CN',
    theme: 'light',
    platform: 'linux',
    initialRoute: '/assistant',
    ...overrides,
  }
}

/** 正常命令面：crypto-init 成功，其余返回空集合 */
function okInvoke(): AppMountEnv['appInvoke'] {
  return vi.fn(async (command: string) => {
    if (command === 'assistant.crypto-init') return { ok: true }
    if (command === 'assistant.providers-list') return { providers: [] }
    if (command === 'assistant.conversations-list') return { conversations: [] }
    return {}
  }) as AppMountEnv['appInvoke']
}

function commandsOf(invoke: AppMountEnv['appInvoke']): string[] {
  return (invoke as unknown as { mock: { calls: Array<[string, unknown]> } }).mock.calls.map(
    (c) => c[0],
  )
}

describe('mountApp 挂载契约（桌面）', () => {
  it('清单、全局入口与界面标题统一为 Nest AI 助手', () => {
    expect(manifest.name).toBe('Nest AI 助手')
    expect('nameI18n' in manifest).toBe(false)
    expect(manifest.contributes.globalEntries[0].title).toBe('Nest AI 助手')
    expect(manifest.contributes.globalOverlay.title).toBe('Nest AI 助手')
    expect(manifest.contributes.settingsPanel.title).toBe('Nest AI 助手')
    expect(zhCN['assistant.title']).toBe('Nest AI 助手')
    expect(zhCN['assistant.float.title']).toBe('Nest AI 助手')
    expect(en['assistant.title']).toBe('Nest AI 助手')
    expect(en['assistant.float.title']).toBe('Nest AI 助手')
  })

  it('导出挂载契约版本 mountContract = "1"（宿主装载时比对）', () => {
    expect(mountContract).toBe('1')
  })

  it('挂载后直接进对话：初始化本地加密密钥并拉供应商，无口令门', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const appInvoke = okInvoke()
    const handle = await mountApp(root, mountEnv({ appInvoke }))
    await flushPromises()

    expect(root.querySelector('[data-testid="nest-chat"]')).not.toBeNull()
    expect(root.querySelector('[data-testid="nest-vault"]')).toBeNull()
    const commands = commandsOf(appInvoke)
    expect(commands).toContain('assistant.crypto-init')
    expect(commands).toContain('assistant.providers-list')
    expect(commands).not.toContain('assistant.vault-status')

    await handle.unmount()
    expect(root.innerHTML).toBe('')
    root.remove()
  })

  it('整页始终全屏，不渲染应用内浮球或 panel 形态（浮球只属于壳级浮层）', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = await mountApp(
      root,
      mountEnv({
        appInvoke: okInvoke(),
        appStorageGet: vi.fn(async (key: string) =>
          key === 'nest.prefs' ? { panel: { x: 80, y: 60 } } : undefined,
        ) as AppMountEnv['appStorageGet'],
        overlay: { supported: true, enabled: false },
      }),
    )
    await flushPromises()

    expect(root.querySelector('[data-testid="nest-chat"]')).not.toBeNull()
    expect(root.querySelector('[data-testid="nest-floatball"]')).toBeNull()
    expect(root.querySelector('[data-testid="nest-quickpanel"]')).toBeNull()
    expect(root.querySelector('[data-testid="nest-collapse-to-float"]')).toBeNull()
    expect('setOverlayState' in handle).toBe(false)

    await handle.unmount()
    root.remove()
  })

  it('密钥初始化失败：显性报错，不继续拉会话数据', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const appInvoke = vi.fn(async () => {
      throw new Error('crypto init rejected: key store unavailable')
    }) as AppMountEnv['appInvoke']

    const handle = await mountApp(root, mountEnv({ appInvoke }))
    await flushPromises()

    const errorEl = root.querySelector('[data-testid="nest-composer-error"]')
    expect(errorEl?.textContent).toContain('key store unavailable')
    expect(commandsOf(appInvoke)).not.toContain('assistant.providers-list')

    await handle.unmount()
    root.remove()
  })

  it('宿主错误信封：显示可读文案而非 [object Object]', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const appInvoke = vi.fn(async () => {
      throw { code: 'host.internal', request_id: 'req-1' }
    }) as AppMountEnv['appInvoke']

    const handle = await mountApp(root, mountEnv({ appInvoke }))
    await flushPromises()

    const errorEl = root.querySelector('[data-testid="nest-composer-error"]')
    expect(errorEl?.getAttribute('role')).toBe('alert')
    expect(errorEl?.textContent).toContain('本地加密初始化失败')
    expect(errorEl?.textContent).not.toContain('[object Object]')

    await handle.unmount()
    root.remove()
  })

  it('setLocale 切换当前挂载实例的 i18n 语言（zh-CN / en 白名单）', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = await mountApp(root, mountEnv({ appInvoke: okInvoke() }))
    await flushPromises()

    handle.setLocale?.('en')
    await flushPromises()
    expect(root.textContent).toContain(en['assistant.chat.newTask'])

    handle.setLocale?.('zh-CN')
    await flushPromises()
    expect(root.textContent).not.toContain(en['assistant.chat.newTask'])

    await handle.unmount()
    root.remove()
  })

  it('平台返回键经挂载句柄关闭应用内设置抽屉', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = await mountApp(root, mountEnv({ appInvoke: okInvoke() }))
    await flushPromises()

    const open = root.querySelector<HTMLButtonElement>('[data-testid="nest-open-settings"]')
    open?.click()
    await flushPromises()
    expect(root.querySelector('[data-testid="nest-settings-layer"]')).not.toBeNull()

    expect(handle.back?.()).toBe(true)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(root.querySelector('[data-testid="nest-settings-layer"]')).toBeNull()
    expect(handle.back?.()).toBe(false)

    await handle.unmount()
    root.remove()
  })
})
