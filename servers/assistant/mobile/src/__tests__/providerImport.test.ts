import { describe, expect, it, vi } from 'vitest'
import type { AssistantProviderShare } from '@nest-shared/provider-share'
import type { ProviderRecord } from '@nest-shared/types'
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

const OTHER_DEFAULT: ProviderRecord = {
  id: 'prov-old',
  name: 'Old provider',
  apiStyle: 'anthropic',
  baseUrl: 'https://api.anthropic.com',
  model: 'claude-3-5-sonnet',
  isDefault: true,
}

const ORIGINAL_SAME_ID: ProviderRecord = {
  id: 'prov-1',
  name: 'Old OpenAI',
  apiStyle: 'openai-compatible',
  baseUrl: 'https://old.example.com/v1',
  model: 'gpt-4o',
  isDefault: false,
}

interface FakeState {
  providers: ProviderRecord[]
}

function setDefault(state: FakeState, id: string): void {
  state.providers = state.providers.map((provider) => ({
    ...provider,
    isDefault: provider.id === id,
  }))
}

function upsert(state: FakeState, args: Record<string, unknown>): void {
  const record: ProviderRecord = {
    id: String(args.id),
    name: String(args.name),
    apiStyle: args.apiStyle as ProviderRecord['apiStyle'],
    baseUrl: String(args.baseUrl),
    model: String(args.model),
    isDefault: args.isDefault === true,
  }
  state.providers = state.providers.filter((provider) => provider.id !== record.id)
  state.providers.push(record)
  if (record.isDefault) setDefault(state, record.id)
}

/**
 * 按宿主命令语义实现的内存供应商库：
 * upsert 先写记录、isDefault=true 时再清空旧默认并设当前记录为默认。
 */
function createInvoke(state: FakeState, failCommands: string[] = []) {
  return vi.fn(async (command: string, args: Record<string, unknown> = {}) => {
    if (failCommands.includes(command)) throw new Error(`${command} failed`)
    switch (command) {
      case 'assistant.providers-list':
        return { providers: state.providers.map((provider) => ({ ...provider })) }
      case 'assistant.providers-upsert':
        upsert(state, args)
        return { ok: true, id: args.id }
      case 'assistant.providers-set-default':
        setDefault(state, String(args.id))
        return { ok: true, id: args.id }
      case 'assistant.providers-delete': {
        const before = state.providers.length
        state.providers = state.providers.filter((provider) => provider.id !== args.id)
        return { ok: true, id: args.id, deleted: before !== state.providers.length }
      }
      case 'assistant.vault-set-secret':
      case 'assistant.vault-delete-secret':
        return { ok: true }
      default:
        throw new Error(`unexpected command: ${command}`)
    }
  })
}

describe('importProviderShare（移动端导入供应商配置）', () => {
  it('导入供应商并写入本地加密保险库，同时设为默认', async () => {
    const state: FakeState = { providers: [] }
    const invoke = createInvoke(state)

    await importProviderShare(invoke as never, SHARE)

    expect(state.providers).toEqual([{ ...SHARE.provider, isDefault: true }])
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      'assistant.providers-list',
      'assistant.providers-upsert',
      'assistant.vault-set-secret',
    ])
    expect(invoke).toHaveBeenCalledWith(
      'assistant.vault-set-secret',
      expect.objectContaining({
        key: 'provider:prov-1',
        value: 'sk-test-12345678',
        nonce: expect.stringMatching(/^[0-9a-f]{48}$/),
        ts: expect.any(String),
      }),
    )
  })

  it('分享未包含密钥时清除同 ID 的旧密钥，保证配置一致', async () => {
    const state: FakeState = { providers: [] }
    const invoke = createInvoke(state)

    await importProviderShare(invoke as never, { ...SHARE, apiKey: '' })

    expect(state.providers).toEqual([{ ...SHARE.provider, isDefault: true }])
    expect(invoke).toHaveBeenCalledWith('assistant.vault-delete-secret', {
      key: 'provider:prov-1',
    })
    expect(invoke).not.toHaveBeenCalledWith('assistant.vault-set-secret', expect.anything())
  })

  it('供应商写入失败时原样上报，不继续写密钥', async () => {
    const state: FakeState = { providers: [] }
    const invoke = createInvoke(state, ['assistant.providers-upsert'])

    await expect(importProviderShare(invoke as never, SHARE)).rejects.toThrow(
      'assistant.providers-upsert failed',
    )
    expect(invoke).not.toHaveBeenCalledWith('assistant.vault-set-secret', expect.anything())
    expect(state.providers).toEqual([])
  })

  it('密钥写入失败时删除本次新增供应商并恢复原默认供应商', async () => {
    const state: FakeState = { providers: [{ ...OTHER_DEFAULT }] }
    const invoke = createInvoke(state, ['assistant.vault-set-secret'])

    await expect(importProviderShare(invoke as never, SHARE)).rejects.toThrow(
      'assistant.vault-set-secret failed',
    )

    expect(state.providers).toEqual([{ ...OTHER_DEFAULT }])
    expect(state.providers.some((provider) => provider.id === SHARE.provider.id)).toBe(false)
    expect(invoke).toHaveBeenCalledWith('assistant.providers-delete', {
      id: SHARE.provider.id,
    })
    expect(invoke).toHaveBeenCalledWith('assistant.providers-set-default', {
      id: OTHER_DEFAULT.id,
    })
  })

  it('覆盖已有同 ID 供应商后失败，写回原字段与原默认标记', async () => {
    const state: FakeState = {
      providers: [{ ...ORIGINAL_SAME_ID }, { ...OTHER_DEFAULT }],
    }
    const invoke = createInvoke(state, ['assistant.vault-set-secret'])

    await expect(importProviderShare(invoke as never, SHARE)).rejects.toThrow(
      'assistant.vault-set-secret failed',
    )

    const byId = (providers: ProviderRecord[]) =>
      [...providers].sort((left, right) => left.id.localeCompare(right.id))
    expect(byId(state.providers)).toEqual(byId([{ ...ORIGINAL_SAME_ID }, { ...OTHER_DEFAULT }]))
    expect(invoke).not.toHaveBeenCalledWith('assistant.providers-delete', expect.anything())
  })

  it('清除旧密钥失败时同样回滚供应商记录', async () => {
    const state: FakeState = { providers: [{ ...ORIGINAL_SAME_ID }] }
    const invoke = createInvoke(state, ['assistant.vault-delete-secret'])

    await expect(importProviderShare(invoke as never, { ...SHARE, apiKey: '' })).rejects.toThrow(
      'assistant.vault-delete-secret failed',
    )

    expect(state.providers).toEqual([{ ...ORIGINAL_SAME_ID }])
  })

  it('读取导入前状态失败时中止，不写入任何供应商记录', async () => {
    const state: FakeState = { providers: [{ ...OTHER_DEFAULT }] }
    const invoke = createInvoke(state, ['assistant.providers-list'])

    await expect(importProviderShare(invoke as never, SHARE)).rejects.toThrow(
      'assistant.providers-list failed',
    )

    expect(state.providers).toEqual([{ ...OTHER_DEFAULT }])
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('回滚失败时把原始错误与恢复失败一并显性上报', async () => {
    const state: FakeState = { providers: [] }
    const invoke = createInvoke(state, ['assistant.vault-set-secret', 'assistant.providers-delete'])

    await expect(importProviderShare(invoke as never, SHARE)).rejects.toThrow(
      '导入失败：assistant.vault-set-secret failed；恢复导入前配置失败：assistant.providers-delete failed',
    )
  })
})
