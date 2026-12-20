/**
 * 供应商与密钥槽命令封装（主会话页设置抽屉与宿主设置面板共用）
 *
 * 密钥只进密钥槽（`provider:<id>`），不落供应商表、不进日志；读取只回报
 * 存在性与可读性，不回显明文。
 */
import { NONCE_BYTES, randomHex } from './crypto'
import { readProviderSecret } from './env'
import {
  ASSISTANT_PROVIDERS_DELETE_COMMAND,
  ASSISTANT_PROVIDERS_LIST_COMMAND,
  ASSISTANT_PROVIDERS_SET_DEFAULT_COMMAND,
  ASSISTANT_PROVIDERS_UPSERT_COMMAND,
  ASSISTANT_VAULT_DELETE_SECRET_COMMAND,
  ASSISTANT_VAULT_SET_SECRET_COMMAND,
  providerSecretKey,
  type AssistantInvoke,
  type ProviderRecord,
} from './types'

export async function listProviders(invoke: AssistantInvoke): Promise<ProviderRecord[]> {
  const res = await invoke<{ providers?: ProviderRecord[] }>(ASSISTANT_PROVIDERS_LIST_COMMAND)
  return Array.isArray(res?.providers) ? res.providers : []
}

export interface KeySetProbe {
  keySet: Record<string, boolean>;
  /** 非「未设置」类读取失败（密钥未就绪等），点名呈现不静默 */
  error: string | null;
}

export async function probeProviderKeys(invoke: AssistantInvoke): Promise<KeySetProbe> {
  let providers: ProviderRecord[] = []
  try {
    providers = await listProviders(invoke)
  } catch (error) {
    return { keySet: {}, error: error instanceof Error ? error.message : String(error) }
  }
  const keySet: Record<string, boolean> = {}
  let error: string | null = null
  await Promise.all(
    providers.map(async (provider) => {
      try {
        keySet[provider.id] = (await readProviderSecret(invoke, provider.id)) !== null
      } catch {
        keySet[provider.id] = false
        error = error ?? 'host.conflict'
      }
    }),
  )
  return { keySet, error }
}

export async function upsertProvider(
  invoke: AssistantInvoke,
  provider: ProviderRecord,
  apiKey: string,
): Promise<void> {
  await invoke(ASSISTANT_PROVIDERS_UPSERT_COMMAND, {
    id: provider.id,
    name: provider.name,
    apiStyle: provider.apiStyle,
    baseUrl: provider.baseUrl,
    model: provider.model,
    isDefault: provider.isDefault,
  })
  if (apiKey) {
    await invoke(ASSISTANT_VAULT_SET_SECRET_COMMAND, {
      key: providerSecretKey(provider.id),
      value: apiKey,
      nonce: randomHex(NONCE_BYTES),
      ts: Date.now().toString(),
    })
  }
}

export async function deleteProvider(invoke: AssistantInvoke, id: string): Promise<void> {
  try {
    await invoke(ASSISTANT_VAULT_DELETE_SECRET_COMMAND, { key: providerSecretKey(id) })
  } catch {
    // 未设密钥也允许删除供应商
  }
  await invoke(ASSISTANT_PROVIDERS_DELETE_COMMAND, { id })
}

export async function setDefaultProvider(invoke: AssistantInvoke, id: string): Promise<void> {
  await invoke(ASSISTANT_PROVIDERS_SET_DEFAULT_COMMAND, { id })
}
