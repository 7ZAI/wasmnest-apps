/**
 * useVoiceInputSettings 行为契约
 *
 * 开关真源是插件私有 KV；读取失败保持默认开启，写入失败必须回滚——
 * 不允许「界面关了但没存」。
 */

import { describe, it, expect, vi } from 'vitest'

async function freshModule() {
  vi.resetModules()
  return import('@/composables/useVoiceInputSettings')
}

function makeEnv(stored?: boolean, write?: () => Promise<void>) {
  return {
    appStorageGet: vi.fn(async () => stored),
    appStorageSet: write ?? vi.fn(async () => {}),
  }
}

describe('useVoiceInputSettings', () => {
  it('默认开启，读取持久值后覆盖', async () => {
    const module = await freshModule()
    const env = makeEnv(false)
    await module.loadVoiceInputSettings(env)
    expect(module.useVoiceInputSettings().ready.value).toBe(true)
    expect(module.useVoiceInputSettings().enabled.value).toBe(false)
  })

  it('读取失败保持默认开启', async () => {
    const module = await freshModule()
    const env = {
      appStorageGet: vi.fn(async () => {
        throw new Error('kv down')
      }),
      appStorageSet: vi.fn(async () => {}),
    }
    await module.loadVoiceInputSettings(env)
    expect(module.useVoiceInputSettings().enabled.value).toBe(true)
    expect(module.useVoiceInputSettings().ready.value).toBe(true)
  })

  it('写入成功立即生效并持久化', async () => {
    const module = await freshModule()
    const env = makeEnv()
    await module.setVoiceInputEnabled(env, false)
    expect(module.useVoiceInputSettings().enabled.value).toBe(false)
    expect(env.appStorageSet).toHaveBeenCalledWith(module.VOICE_INPUT_SETTING_KEY, false)
  })

  it('写入失败回滚并抛出', async () => {
    const module = await freshModule()
    const env = makeEnv(true, async () => {
      throw new Error('write failed')
    })
    await expect(module.setVoiceInputEnabled(env, false)).rejects.toThrow('write failed')
    expect(module.useVoiceInputSettings().enabled.value).toBe(true)
  })
})