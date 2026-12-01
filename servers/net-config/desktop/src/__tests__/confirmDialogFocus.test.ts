/**
 * 不可逆移除确认框的焦点管理契约：
 * - 打开后初始焦点落在「取消」，Tab / Shift+Tab 在面板内循环；
 * - 焦点逃出面板后，Esc 仍能关闭确认框并把焦点还给「移除配置」触发按钮。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import i18n from '@/i18n'
import type { NetConfigContext } from '@/appContext'
import { RELAY_CONTROL_PROTOCOL } from '@/relay/relayImport'
import type { StoredRelaySettings } from '@/types'

import NetConfigView from '@/components/NetConfigView.vue'

const t = (key: string, params?: Record<string, unknown>) =>
  i18n.global.t(`com.wasmnest.net-config.${key}`, params ?? {})

const PEER_ID = '12D3KooWEgB32or8rjD4jBv6KdABzehxstZ4oFVJV934U9GU387H'
const FINGERPRINT = 'd842779d48acb8694b01b0091b72e4b81f7a52bad4bca0ee03cf14e3c689cadb'
const ADDR = `/dns4/relay.example.com/tcp/4001/p2p/${PEER_ID}`

const CLEAR = '[data-testid="net-config-import-clear"]'
const REMOVE_CONFIRM = '[data-testid="net-config-remove-confirm"]'
const REMOVE_CANCEL = '[data-testid="net-config-remove-confirm-cancel"]'
const REMOVE_OK = '[data-testid="net-config-remove-confirm-ok"]'

function stored(): StoredRelaySettings {
  return {
    version: 1,
    relayAddrs: [ADDR],
    peerId: PEER_ID,
    peerIdSha256: FINGERPRINT,
    accessMode: 'allowlist',
    relayVersion: '0.0.1',
    controlProtocol: RELAY_CONTROL_PROTOCOL,
    quota: { maxCircuitBytes: 1073741824, maxCircuitDurationSecs: 3600 },
    importedAt: '2026-11-08T00:00:00.000Z',
    source: 'json',
  }
}

function makeContext(): NetConfigContext {
  const appInvoke = vi.fn(async (command: string) => {
    switch (command) {
      case 'net-config.relay.get':
        return { configured: true, config: stored() }
      case 'net-config.wan-policy.get':
        return { version: 1, apps: {} }
      default:
        throw new Error(`unexpected command: ${command}`)
    }
  })
  const hostInvoke = vi.fn(async () => [] as unknown[])
  return {
    id: 'com.wasmnest.net-config',
    appInvoke,
    hostInvoke,
    i18n: { t },
    locale: () => 'zh-CN',
  } as unknown as NetConfigContext
}

async function mountView(): Promise<VueWrapper> {
  const wrapper = mount(NetConfigView, {
    // 焦点归还依赖元素挂在 document 上；默认挂载点是游离 div。
    attachTo: document.body,
    global: {
      plugins: [i18n],
      provide: { pluginContext: makeContext() },
    },
  })
  // 读取分支包含 WebCrypto 指纹复算（真正的异步任务），等状态落定再断言。
  await vi.waitFor(() => {
    const settled =
      wrapper.find('[data-testid="net-config-state-empty"]').exists() ||
      wrapper.find('[data-testid="net-config-state-configured"]').exists() ||
      wrapper.find('[data-testid="net-config-load-error"]').exists()
    if (!settled) throw new Error('net-config still loading')
  })
  await flushPromises()
  return wrapper
}

async function openRemoveConfirm(wrapper: VueWrapper): Promise<void> {
  await wrapper.get(CLEAR).trigger('click')
  await flushPromises()
  expect(document.body.querySelector(REMOVE_CONFIRM)).not.toBeNull()
}

function keydown(target: EventTarget, key: string, shiftKey = false): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, shiftKey, bubbles: true }))
}

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  document.body.innerHTML = ''
})

describe('移除确认框焦点管理', () => {
  it('初始焦点在「取消」，Tab 从末项回到首项，Shift+Tab 反向循环', async () => {
    const wrapper = await mountView()
    await openRemoveConfirm(wrapper)

    const cancel = document.body.querySelector(REMOVE_CANCEL) as HTMLElement
    const ok = document.body.querySelector(REMOVE_OK) as HTMLElement
    expect(document.activeElement).toBe(cancel)

    ok.focus()
    keydown(ok, 'Tab')
    expect(document.activeElement).toBe(cancel)

    keydown(cancel, 'Tab', true)
    expect(document.activeElement).toBe(ok)

    wrapper.unmount()
  })

  it('焦点逃出面板后 Esc 仍关闭确认框并把焦点还给触发按钮', async () => {
    const wrapper = await mountView()
    await openRemoveConfirm(wrapper)

    // 模拟焦点逃到遮罩后的页面：面板上的 @keydown 不在事件路径上。
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    outside.focus()
    keydown(outside, 'Escape')
    await flushPromises()

    expect(document.body.querySelector(REMOVE_CONFIRM)).toBeNull()
    // 触发按钮在组件挂载树里（Teleport 弹层才挂 body），焦点须回到它身上。
    const trigger = wrapper.get(CLEAR).element
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(trigger)
    })

    wrapper.unmount()
  })

  it('面板内 Esc 照常关闭，不调用清除命令', async () => {
    const wrapper = await mountView()
    await openRemoveConfirm(wrapper)

    const cancel = document.body.querySelector(REMOVE_CANCEL) as HTMLElement
    keydown(cancel, 'Escape')
    await flushPromises()

    expect(document.body.querySelector(REMOVE_CONFIRM)).toBeNull()

    wrapper.unmount()
  })
})
