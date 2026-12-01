import { describe, it, expect, vi } from 'vitest'

async function freshModule() {
  vi.resetModules()
  return import('@/composables/useVoiceInputSettings')
}

function makeEnv(
  stored: Record<string, unknown> = {},
  probe: unknown = { ok: true, registered: true, available: true },
) {
  return {
    appStorageGet: vi.fn(async (key: string) => stored[key]),
    appStorageSet: vi.fn(async () => {}),
    appInvoke: vi.fn(async () => probe),
  }
}

describe('useVoiceInputSettings', () => {
  it('服务已注册时默认开启终端语音输入，自动输入默认关闭', async () => {
    const module = await freshModule()
    const env = makeEnv()
    await module.loadVoiceInputSettings(env)
    const settings = module.useVoiceInputSettings()

    expect(settings.ready.value).toBe(true)
    expect(settings.serviceRegistered.value).toBe(true)
    expect(settings.enabled.value).toBe(true)
    expect(settings.terminalVoiceEnabled.value).toBe(true)
    expect(settings.autoInsert.value).toBe(false)
    expect(env.appInvoke).toHaveBeenCalledWith('session.voice.probe')
  })

  it('读取持久化值后覆盖两个开关的默认值', async () => {
    const module = await freshModule()
    const env = makeEnv({
      [module.VOICE_INPUT_SETTING_KEY]: false,
      [module.VOICE_AUTO_INSERT_SETTING_KEY]: true,
    })
    await module.loadVoiceInputSettings(env)
    const settings = module.useVoiceInputSettings()

    expect(settings.terminalVoiceEnabled.value).toBe(false)
    expect(settings.autoInsert.value).toBe(true)
  })

  it('存储读取失败仍保持两个开关的默认值', async () => {
    const module = await freshModule()
    const env = makeEnv()
    env.appStorageGet.mockRejectedValue(new Error('kv down'))
    await module.loadVoiceInputSettings(env)
    const settings = module.useVoiceInputSettings()

    expect(settings.enabled.value).toBe(true)
    expect(settings.terminalVoiceEnabled.value).toBe(true)
    expect(settings.autoInsert.value).toBe(false)
    expect(settings.ready.value).toBe(true)
  })

  it('服务已注册但通道未就绪时仍允许开启终端语音输入', async () => {
    const module = await freshModule()
    const env = makeEnv({}, { ok: true, registered: true, available: false })
    await module.loadVoiceInputSettings(env)

    expect(module.useVoiceInputSettings().serviceRegistered.value).toBe(true)
    expect(module.useVoiceInputSettings().terminalVoiceEnabled.value).toBe(true)
  })

  it('服务未注册时终端语音输入固定关闭且拒绝开启', async () => {
    const module = await freshModule()
    const env = makeEnv({}, { ok: false, code: 'voice-service-unavailable' })
    await module.loadVoiceInputSettings(env)

    expect(module.useVoiceInputSettings().serviceRegistered.value).toBe(false)
    expect(module.useVoiceInputSettings().terminalVoiceEnabled.value).toBe(false)
    await expect(module.setVoiceInputEnabled(env, true)).rejects.toThrow(
      'voice-service-unregistered',
    )
    expect(env.appStorageSet).not.toHaveBeenCalled()
  })

  it('刷新服务注册状态后可重新显示终端语音输入', async () => {
    const module = await freshModule()
    const env = makeEnv({}, { ok: false, code: 'voice-service-unavailable' })
    await module.loadVoiceInputSettings(env)
    expect(module.useVoiceInputSettings().terminalVoiceEnabled.value).toBe(false)

    env.appInvoke.mockResolvedValue({ ok: true, registered: true, available: false })
    await module.refreshVoiceInputService(env)

    expect(module.useVoiceInputSettings().serviceRegistered.value).toBe(true)
    expect(module.useVoiceInputSettings().terminalVoiceEnabled.value).toBe(true)
  })

  it('关闭语音输入立即生效、持久化并取消进行中的录音', async () => {
    const module = await freshModule()
    const env = makeEnv()
    await module.setVoiceInputEnabled(env, false)

    expect(module.useVoiceInputSettings().terminalVoiceEnabled.value).toBe(false)
    expect(env.appStorageSet).toHaveBeenCalledWith(module.VOICE_INPUT_SETTING_KEY, false)
    expect(env.appInvoke).toHaveBeenCalledWith('session.voice.cancel')
  })

  it('语音输入开关写入失败时回滚并抛出', async () => {
    const module = await freshModule()
    const env = makeEnv()
    env.appStorageSet.mockRejectedValue(new Error('write failed'))

    await expect(module.setVoiceInputEnabled(env, false)).rejects.toThrow('write failed')
    expect(module.useVoiceInputSettings().enabled.value).toBe(true)
  })

  it('自动输入开关持久化成功', async () => {
    const module = await freshModule()
    const env = makeEnv()
    await module.setVoiceInputAutoInsert(env, true)

    expect(module.useVoiceInputSettings().autoInsert.value).toBe(true)
    expect(env.appStorageSet).toHaveBeenCalledWith(module.VOICE_AUTO_INSERT_SETTING_KEY, true)
  })

  it('自动输入开关写入失败时回滚并抛出', async () => {
    const module = await freshModule()
    const env = makeEnv()
    env.appStorageSet.mockRejectedValue(new Error('write failed'))

    await expect(module.setVoiceInputAutoInsert(env, true)).rejects.toThrow('write failed')
    expect(module.useVoiceInputSettings().autoInsert.value).toBe(false)
  })
})
