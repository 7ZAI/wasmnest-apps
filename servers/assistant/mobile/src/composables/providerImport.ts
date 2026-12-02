/**
 * 把扫码得到的供应商配置写入移动端本地库
 *
 * 供应商元数据走 `assistant.providers-upsert`，API Key 走本地加密保险库的
 * `provider:<id>` 密钥槽。导入即设为默认供应商，保证扫码后可直接对话。
 *
 * 两步写入不是原子的：任一步失败都按导入前的供应商快照回滚，避免留下
 * 「默认供应商已存在但 API Key 缺失」的半配置。回滚失败与原始错误一并显性
 * 上报，不静默吞掉。
 */
import type { AssistantProviderShare } from '@nest-shared/provider-share'
import { NONCE_BYTES, randomHex } from '@nest-shared/crypto'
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
} from '@nest-shared/types'

/** 导入前的供应商快照：回滚只依赖宿主命令，不缓存密钥明文 */
interface ProviderSnapshot {
  providers: ProviderRecord[]
  defaultProviderId: string | null
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** 读导入前状态；读取失败直接中止，不在不知道原状态时写入 */
async function readSnapshot(invoke: AssistantInvoke): Promise<ProviderSnapshot> {
  const result = await invoke<{ providers?: ProviderRecord[] }>(ASSISTANT_PROVIDERS_LIST_COMMAND)
  const providers = Array.isArray(result?.providers) ? result.providers : []
  return {
    providers,
    defaultProviderId: providers.find((provider) => provider.isDefault)?.id ?? null,
  }
}

/**
 * 恢复导入前的供应商记录与默认标记。
 *
 * - 导入前已有同 id：写回原字段（含原默认标记）；
 * - 导入前没有：删除本次新增的记录；
 * - 导入动作清掉过原默认供应商：重新设回原默认。
 */
async function rollbackProvider(
  invoke: AssistantInvoke,
  snapshot: ProviderSnapshot,
  importedId: string,
): Promise<void> {
  const original = snapshot.providers.find((provider) => provider.id === importedId)
  if (original) {
    await invoke(ASSISTANT_PROVIDERS_UPSERT_COMMAND, {
      id: original.id,
      name: original.name,
      apiStyle: original.apiStyle,
      baseUrl: original.baseUrl,
      model: original.model,
      isDefault: original.isDefault,
    })
  } else {
    await invoke(ASSISTANT_PROVIDERS_DELETE_COMMAND, { id: importedId })
  }
  if (snapshot.defaultProviderId && snapshot.defaultProviderId !== importedId) {
    await invoke(ASSISTANT_PROVIDERS_SET_DEFAULT_COMMAND, {
      id: snapshot.defaultProviderId,
    })
  }
}

export async function importProviderShare(
  invoke: AssistantInvoke,
  share: AssistantProviderShare,
): Promise<void> {
  const { provider, apiKey } = share
  const snapshot = await readSnapshot(invoke)
  try {
    await invoke(ASSISTANT_PROVIDERS_UPSERT_COMMAND, {
      id: provider.id,
      name: provider.name,
      apiStyle: provider.apiStyle,
      baseUrl: provider.baseUrl,
      model: provider.model,
      isDefault: true,
    })
    if (apiKey) {
      await invoke(ASSISTANT_VAULT_SET_SECRET_COMMAND, {
        key: providerSecretKey(provider.id),
        value: apiKey,
        nonce: randomHex(NONCE_BYTES),
        ts: Date.now().toString(),
      })
      return
    }
    await invoke(ASSISTANT_VAULT_DELETE_SECRET_COMMAND, {
      key: providerSecretKey(provider.id),
    })
  } catch (error) {
    try {
      await rollbackProvider(invoke, snapshot, provider.id)
    } catch (rollbackError) {
      throw new Error(
        `导入失败：${messageOf(error)}；恢复导入前配置失败：${messageOf(rollbackError)}`,
      )
    }
    throw error
  }
}
