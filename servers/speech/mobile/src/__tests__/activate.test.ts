import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../utils/random', () => ({
  randomHex: (bytes: number) => 'ab'.repeat(bytes),
}))

import { activate, deactivate } from '../index'
import { credentialKeyPersisted, cryptoInitError } from '../activation'
import { messages } from '../i18n'

function makeContext(result: unknown = { ok: true, initialized: true }) {
  const registerMessages = vi.fn()
  const registerSurface = vi.fn()
  const execute = vi.fn(async () => result)
  const info = vi.fn()
  const warn = vi.fn()
  const error = vi.fn()
  const context = {
    id: 'com.wasmnest.speech',
    i18n: { registerMessages },
    ui: { registerSurface },
    commands: { execute },
    logger: { info, warn, error, debug: vi.fn() },
  }
  return { context, registerMessages, registerSurface, execute, info, warn }
}

describe('移动端 activate / deactivate 契约', () => {
  beforeEach(() => {
    cryptoInitError.value = null
    credentialKeyPersisted.value = true
    localStorage.clear()
  })

  it('注册两种语言、初始化凭据密钥并注册运行面', async () => {
    const { context, registerMessages, registerSurface, execute, info } = makeContext()

    await activate(context as never)

    expect(registerMessages).toHaveBeenCalledTimes(2)
    const locales = registerMessages.mock.calls.map(([locale]) => locale)
    expect(locales.sort()).toEqual(['en', 'zh-CN'])
    expect(registerMessages).toHaveBeenCalledWith('zh-CN', messages['zh-CN'])

    expect(execute).toHaveBeenCalledWith('speech.crypto-init', { keyHex: 'ab'.repeat(32) })
    expect(registerSurface).toHaveBeenCalledTimes(1)
    expect(registerSurface.mock.calls[0][0]).toMatchObject({ component: expect.anything() })
    expect(cryptoInitError.value).toBeNull()
    expect(credentialKeyPersisted.value).toBe(true)
    expect(localStorage.getItem('com.wasmnest.speech.credential-key.v1')).toBe('ab'.repeat(32))
    expect(info).toHaveBeenCalled()
  })

  it('凭据密钥初始化失败保留明确错误态，但仍注册运行面', async () => {
    const { context, registerSurface, warn } = makeContext({
      ok: false,
      error: { kind: 'internal', message: 'storage unavailable' },
    })

    await activate(context as never)

    expect(cryptoInitError.value).toBe('storage unavailable')
    expect(registerSurface).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalled()
  })

  it('命令抛错时同样保留错误态', async () => {
    const { context, registerSurface, warn } = makeContext()
    context.commands.execute.mockRejectedValueOnce(new Error('crypto unavailable'))

    await activate(context as never)

    expect(cryptoInitError.value).toBe('crypto unavailable')
    expect(registerSurface).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalled()
  })

  it('deactivate 落日志', async () => {
    const { context, info } = makeContext()
    await activate(context as never)
    info.mockClear()
    await deactivate()
    expect(info).toHaveBeenCalledTimes(1)
  })
})
