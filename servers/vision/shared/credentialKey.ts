/**
 * 移动端凭据密钥持久化（应用自持密钥，密文存插件私有 KV）。
 *
 * 旧 WebView 版本把密钥放 `localStorage`；NSH TSX 没有 DOM，改经
 * `HostBridge.storageGet/Set`（`app.storage.*`，本 app 私有 KV）保存。只有同一份
 * 密钥在重启后再次载入，密文才可解密；存储不可用时退化为会话密钥（重启后需要
 * 重新录入密钥），不伪造已持久化。
 */

/** 存储键（本 app 私有 KV；带插件命名空间） */
export const CREDENTIAL_KEY_STORAGE = 'com.wasmnest.vision.credential-key.v1'

/** 密钥长度（32 字节的 hex） */
export const CREDENTIAL_KEY_HEX_LENGTH = 64

/** 最小存储面（测试可注入异步内存实现；bridge 适配器也实现它） */
export interface CredentialKeyStorage {
  get(key: string): Promise<unknown>
  set(key: string, value: string): Promise<void>
}

export interface ResolvedCredentialKey {
  /** 交给 `vision.crypto-init` 的 hex 密钥 */
  keyHex: string
  /** 是否已持久化（false = 仅本次会话有效） */
  persisted: boolean
  /** 是否替换了损坏的旧值 */
  replaced: boolean
}

export function isCredentialKeyHex(value: string): boolean {
  return new RegExp(`^[0-9a-f]{${CREDENTIAL_KEY_HEX_LENGTH}}$`, 'i').test(value)
}

/**
 * 前端随机数：生成加密密钥与 nonce。
 *
 * NSH TSX 的标准环境提供 `crypto.getRandomValues`；不可用时显性抛错，不返回
 * 可预测的伪随机值。
 */
export function randomHex(byteLength: number): string {
  if (!Number.isInteger(byteLength) || byteLength <= 0) {
    throw new Error(`randomHex: invalid byte length ${byteLength}`)
  }
  const webCrypto = globalThis.crypto
  if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') {
    throw new Error('randomHex: crypto.getRandomValues is unavailable')
  }
  const bytes = new Uint8Array(byteLength)
  webCrypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * 读取或生成凭据密钥。
 *
 * - 已有合法密钥直接复用（`persisted=true`）；
 * - 存储损坏时生成新密钥并尽量覆盖（`replaced=true`）；
 * - 存储不可用 / 写入失败时返回会话密钥（`persisted=false`）。
 */
export async function resolveCredentialKey(
  storage: CredentialKeyStorage | null,
  generate: () => string,
): Promise<ResolvedCredentialKey> {
  let present = false
  let stored: string | null = null
  if (storage) {
    try {
      const raw = await storage.get(CREDENTIAL_KEY_STORAGE)
      if (raw !== null && raw !== undefined) {
        present = true
        if (typeof raw === 'string' && isCredentialKeyHex(raw)) {
          stored = raw.trim().toLowerCase()
        }
      }
    } catch {
      // 读失败按没有可用存储处理（仍会生成会话密钥）。
    }
  }
  if (stored) {
    return { keyHex: stored, persisted: true, replaced: false }
  }
  const generated = generate().trim().toLowerCase()
  if (!isCredentialKeyHex(generated)) {
    throw new Error('resolveCredentialKey: generated key is not 32 bytes of hex')
  }
  let persisted = false
  if (storage) {
    try {
      await storage.set(CREDENTIAL_KEY_STORAGE, generated)
      persisted = true
    } catch {
      persisted = false
    }
  }
  return { keyHex: generated, persisted, replaced: present }
}
