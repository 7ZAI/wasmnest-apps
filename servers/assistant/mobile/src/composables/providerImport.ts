/**
 * 把扫码得到的供应商配置写入移动端本地库
 *
 * 供应商元数据走 `assistant.providers-upsert`，API Key 走本地加密保险库的
 * `provider:<id>` 密钥槽。导入即设为默认供应商，保证扫码后可直接对话。
 */
import type { AssistantProviderShare } from '@nest-shared/provider-share'
import { NONCE_BYTES, randomHex } from '@nest-shared/crypto'
import {
  ASSISTANT_PROVIDERS_UPSERT_COMMAND,
  ASSISTANT_VAULT_DELETE_SECRET_COMMAND,
  ASSISTANT_VAULT_SET_SECRET_COMMAND,
  providerSecretKey,
  type AssistantInvoke,
} from '@nest-shared/types'

export async function importProviderShare(
  invoke: AssistantInvoke,
  share: AssistantProviderShare,
): Promise<void> {
  const { provider, apiKey } = share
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
}
