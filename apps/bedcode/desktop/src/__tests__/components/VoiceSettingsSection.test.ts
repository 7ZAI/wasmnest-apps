import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { toast } from 'vue-sonner'
import i18n from '@/i18n'
import VoiceSettingsSection from '@/components/VoiceSettingsSection.vue'
import {
  refreshVoiceInputService,
  setVoiceInputAutoInsert,
  setVoiceInputEnabled,
} from '@/composables/useVoiceInputSettings'
import type { AppMountEnv } from '@/entry'

vi.mock('vue-sonner', () => ({
  toast: { info: vi.fn(), error: vi.fn() },
}))

const wrappers: VueWrapper[] = []

function makeHarness(probe: unknown = { ok: true, registered: true, available: true }) {
  const appInvoke = vi.fn(async () => probe)
  const appStorageSet = vi.fn(async () => {})
  const env = {
    appId: 'com.wasmnest.bedcode',
    appInvoke,
    appStorageGet: vi.fn(async () => undefined),
    appStorageSet,
    appStorageDelete: vi.fn(async () => {}),
    locale: 'zh-CN',
    theme: 'light',
    initialRoute: '/settings',
  } as unknown as AppMountEnv
  const wrapper = mount(VoiceSettingsSection, {
    global: { plugins: [i18n], provide: { appEnv: env } },
    attachTo: document.body,
  })
  wrappers.push(wrapper)
  return { wrapper, env, appStorageSet }
}

beforeEach(async () => {
  const env = {
    appStorageGet: vi.fn(async () => undefined),
    appStorageSet: vi.fn(async () => {}),
    appInvoke: vi.fn(async () => ({ ok: true, registered: true, available: true })),
  }
  await refreshVoiceInputService(env)
  await setVoiceInputEnabled(env, true)
  await setVoiceInputAutoInsert(env, false)
  vi.clearAllMocks()
})

afterEach(() => {
  wrappers.splice(0).forEach((wrapper) => wrapper.unmount())
  document.body.innerHTML = ''
})

describe('VoiceSettingsSection', () => {
  it('服务已注册时终端语音输入默认开启，自动输入默认关闭', async () => {
    const { wrapper } = makeHarness()
    await flushPromises()

    expect(
      (wrapper.get('[data-testid="voice-settings-toggle"]').element as HTMLInputElement).checked,
    ).toBe(true)
    expect(
      (wrapper.get('[data-testid="voice-auto-insert-toggle"]').element as HTMLInputElement).checked,
    ).toBe(false)
  })

  it('服务未注册时开关固定为关，点击开启只提示且不写设置', async () => {
    const { wrapper, appStorageSet } = makeHarness({ ok: false, code: 'voice-service-unavailable' })
    await flushPromises()
    const toggle = wrapper.get('[data-testid="voice-settings-toggle"]')

    expect((toggle.element as HTMLInputElement).checked).toBe(false)
    expect((toggle.element as HTMLInputElement).disabled).toBe(false)
    await toggle.setValue(true)
    await flushPromises()

    expect(toast.info).toHaveBeenCalledWith(
      i18n.global.t('com.wasmnest.bedcode.voice.settings.notRegistered'),
    )
    expect(appStorageSet).not.toHaveBeenCalledWith('settings.voiceInput.enabled', true)
    expect((toggle.element as HTMLInputElement).checked).toBe(false)
    expect(wrapper.text()).toContain(
      i18n.global.t('com.wasmnest.bedcode.voice.settings.notRegisteredHint'),
    )
  })

  it('关闭终端语音输入会持久化并更新共享状态', async () => {
    const { wrapper, appStorageSet } = makeHarness()
    await flushPromises()

    await wrapper.get('[data-testid="voice-settings-toggle"]').setValue(false)
    await flushPromises()

    expect(appStorageSet).toHaveBeenCalledWith('settings.voiceInput.enabled', false)
    expect(
      (wrapper.get('[data-testid="voice-settings-toggle"]').element as HTMLInputElement).checked,
    ).toBe(false)
  })

  it('开启自动输入会持久化并更新开关状态', async () => {
    const { wrapper, appStorageSet } = makeHarness()
    await flushPromises()

    await wrapper.get('[data-testid="voice-auto-insert-toggle"]').setValue(true)
    await flushPromises()

    expect(appStorageSet).toHaveBeenCalledWith('settings.voiceInput.autoInsert', true)
    expect(
      (wrapper.get('[data-testid="voice-auto-insert-toggle"]').element as HTMLInputElement).checked,
    ).toBe(true)
  })

  it('自动输入保存失败时回滚并提示', async () => {
    const { wrapper, appStorageSet } = makeHarness()
    appStorageSet.mockRejectedValue(new Error('write failed'))
    await flushPromises()

    await wrapper.get('[data-testid="voice-auto-insert-toggle"]').setValue(true)
    await flushPromises()

    expect(toast.error).toHaveBeenCalledWith(
      i18n.global.t('com.wasmnest.bedcode.voice.settings.saveFailed'),
    )
    expect(
      (wrapper.get('[data-testid="voice-auto-insert-toggle"]').element as HTMLInputElement).checked,
    ).toBe(false)
  })
})
