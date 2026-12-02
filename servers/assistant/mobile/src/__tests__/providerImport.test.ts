import { describe, expect, it, vi } from 'vitest'
import type { AssistantProviderShare } from '@nest-shared/provider-share'
import { importProviderShare } from '../composables/providerImport'

const SHARE: AssistantProviderShare = {
  provider: {
    id: 'prov-1',
    name: 'OpenAI',
    apiStyle: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  apiKey: 'sk-test-12345678',
  generatedAt: 0,
}

describe('importProviderShare（移动端导入供应商配置）', () => {
  it('导入供应商并写入本地加密保险库，同时设为默认', async () => {
    const invoke = vi.fn(async () => ({}))
    await importProviderShare(invoke as never, SHARE)

    expect(invoke.mock.calls).toEqual([
      [
        'assistant.providers-upsert',
        {
          id: 'prov-1',
          name: 'OpenAI',
          apiStyle: 'openai-compatible',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4o-mini',
          isDefault: true,
        },
      ],
      [
        'assistant.vault-set-secret',
        {
          key: 'provider:prov-1',
          value: 'sk-test-12345678',
          nonce: expect.stringMatching(/^[0-9a-f]{48}$/),
          ts: expect.any(String),
        },
      ],
    ])
  })

  it('分享未包含密钥时清除同 ID 的旧密钥，保证配置一致', async () => {
    const invoke = vi.fn(async () => ({}))
    await importProviderShare(invoke as never, { ...SHARE, apiKey: '' })

    expect(invoke).toHaveBeenCalledWith('assistant.providers-upsert', expect.any(Object))
    expect(invoke).toHaveBeenCalledWith('assistant.vault-delete-secret', {
      key: 'provider:prov-1',
    })
    expect(invoke).not.toHaveBeenCalledWith('assistant.vault-set-secret', expect.anything())
  })

  it('供应商写入失败时原样上交，不继续写密钥', async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === 'assistant.providers-upsert') throw new Error('本地库写入失败')
      return {}
    })
    await expect(importProviderShare(invoke as never, SHARE)).rejects.toThrow('本地库写入失败')
    expect(invoke).not.toHaveBeenCalledWith('assistant.vault-set-secret', expect.anything())
  })
})
