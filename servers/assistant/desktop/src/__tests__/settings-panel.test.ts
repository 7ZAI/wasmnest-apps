/**
 * 宿主设置模块：Nest 应用设置面板
 *
 * 覆盖供应商列表 / 密钥状态、动效与上下文设置的读取与保存。
 */
import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import AssistantSettingsPanel from '@nest-shared/components/AssistantSettingsPanel.vue'
import type { NestPrefsAdapter } from '@nest-shared/ui/prefs'
import type { ProviderRecord } from '@nest-shared/types'

const PROVIDER: ProviderRecord = {
  id: 'prov-1',
  name: 'OpenAI',
  apiStyle: 'openai-compatible',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  isDefault: true,
}

const t = (key: string): string => key

function makeInvoke(overrides: Record<string, unknown> = {}) {
  return vi.fn(async (command: string) => {
    if (command in overrides) {
      const value = overrides[command]
      if (value instanceof Error) throw value
      return value
    }
    if (command === 'assistant.providers-list') return { providers: [PROVIDER] }
    if (command === 'assistant.vault-get-secret') throw new Error('密钥槽不存在')
    if (command === 'assistant.settings-get') return { value: '20' }
    if (command === 'assistant.providers-upsert') return { ok: true }
    if (command === 'assistant.vault-set-secret') return { ok: true }
    if (command === 'assistant.settings-set') return { ok: true }
    return {}
  })
}

function makePrefs(initial: { motionEnabled?: boolean } = {}) {
  const writes: unknown[] = []
  const prefs: NestPrefsAdapter = {
    read: vi.fn(async () => ({ viewMode: 'full' as const, ...initial })),
    write: vi.fn(async (value) => {
      writes.push(value)
    }),
  }
  return { prefs, writes }
}

describe('AssistantSettingsPanel（宿主设置模块）', () => {
  it('渲染供应商列表与密钥状态（不回显密钥）', async () => {
    const invoke = makeInvoke()
    const { prefs } = makePrefs()
    const wrapper = mount(AssistantSettingsPanel, {
      props: { invoke: invoke as never, t, prefs },
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="nest-provider-item"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('OpenAI')
    expect(wrapper.text()).toContain('assistant.settings.keyMissing')
    expect(wrapper.text()).not.toContain('sk-')
  })

  it('保存动效与上下文设置：写应用偏好与设置 KV', async () => {
    const invoke = makeInvoke({ 'assistant.settings-get': { value: '20' } })
    const { prefs, writes } = makePrefs({ motionEnabled: false })
    const wrapper = mount(AssistantSettingsPanel, {
      props: { invoke: invoke as never, t, prefs },
    })
    await flushPromises()

    const motion = wrapper.find('[data-testid="nest-settings-motion"]')
    expect((motion.element as HTMLInputElement).checked).toBe(false)

    await motion.setValue(true)
    await wrapper.find('[data-testid="nest-settings-context-limit"]').setValue('30')
    await wrapper.find('[data-testid="nest-settings-summary-threshold"]').setValue('60')
    await wrapper.find('[data-testid="nest-settings-general-save"]').trigger('click')
    await flushPromises()

    expect(writes).toHaveLength(1)
    expect((writes[0] as { motionEnabled: boolean }).motionEnabled).toBe(true)
    const commands = (invoke as unknown as { mock: { calls: Array<[string]> } }).mock.calls.map(
      (call) => call[0],
    )
    expect(commands.filter((command) => command === 'assistant.settings-set')).toHaveLength(2)
  })

  it('新增供应商：upsert 后写入保险库密钥槽', async () => {
    const invoke = makeInvoke()
    const { prefs } = makePrefs()
    const wrapper = mount(AssistantSettingsPanel, {
      props: { invoke: invoke as never, t, prefs },
    })
    await flushPromises()

    await wrapper.find('[data-testid="nest-provider-name"]').setValue('Local')
    await wrapper.find('[data-testid="nest-provider-baseurl"]').setValue('http://127.0.0.1:8000/v1')
    await wrapper.find('[data-testid="nest-provider-model"]').setValue('qwen')
    await wrapper.find('[data-testid="nest-provider-apikey"]').setValue('secret-key')
    await wrapper.find('[data-testid="nest-provider-save"]').trigger('submit')
    await flushPromises()

    const commands = (invoke as unknown as { mock: { calls: Array<[string]> } }).mock.calls.map(
      (call) => call[0],
    )
    expect(commands).toContain('assistant.providers-upsert')
    expect(commands).toContain('assistant.vault-set-secret')
  })

  it('数字字段拒绝带后缀的输入', async () => {
    const invoke = makeInvoke()
    const { prefs } = makePrefs()
    const wrapper = mount(AssistantSettingsPanel, {
      props: { invoke: invoke as never, t, prefs },
    })
    await flushPromises()

    await wrapper.find('[data-testid="nest-settings-context-limit"]').setValue('20abc')
    await flushPromises()
    expect(wrapper.text()).toContain('assistant.settingsPanel.invalidNumber')
    expect(
      (wrapper.find('[data-testid="nest-settings-general-save"]').element as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })

  it('偏好写入失败不显示保存成功，也不继续写设置 KV', async () => {
    const invoke = makeInvoke()
    const { prefs } = makePrefs()
    prefs.write = vi.fn(async () => {
      throw new Error('偏好写入失败')
    })
    const wrapper = mount(AssistantSettingsPanel, {
      props: { invoke: invoke as never, t, prefs },
    })
    await flushPromises()

    await wrapper.find('[data-testid="nest-settings-general-save"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('偏好写入失败')
    expect(wrapper.text()).not.toContain('assistant.settingsPanel.saved')
    expect(invoke).not.toHaveBeenCalledWith('assistant.settings-set', expect.anything())
  })

  it('密钥状态读取失败可见，不伪装成未配置', async () => {
    const invoke = makeInvoke({ 'assistant.vault-get-secret': new Error('保险库读取失败') })
    const { prefs } = makePrefs()
    const wrapper = mount(AssistantSettingsPanel, {
      props: { invoke: invoke as never, t, prefs },
    })
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('assistant.settings.keyMissing')
  })
})