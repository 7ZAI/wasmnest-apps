/**
 * 凭据密钥持久化
 *
 * 移动端没有宿主 secret-store，API Key 以应用自持密钥加密后存插件私有 KV。
 * 密钥放在 WebView 本地存储：只有同一份密钥在重启后再次载入，密文才可解密。
 * 本地存储不可用时退化为会话密钥——本次运行可用，重启后需要重新录入或导入。
 *
 * 威胁模型结论（明确接受，暂不迁移）：
 * - 风险：同一 WebView 源下的其他应用前端（或同源脚本注入）可以读取本键。
 *   密钥保护的是插件私有 KV 里的 API Key 密文；能读取 localStorage 的攻击者
 *   已经越过插件的命令面与权限边界，但密钥泄露仍会削弱密文存储的隔离价值。
 * - 未迁移原因：宿主 storage API 要求目标插件处于运行态（Activated / Degraded），
 *   而插件在 activate() 期间取密钥时还是 Activating，直接改用宿主 storage 会让
 *   每次重启退化为会话密钥。宿主目前也没有独立的 secret-store 原语。
 * - 后续计划：平台提供 secret-store（或允许激活期访问的插件隔离存储）后迁移；
 *   迁移时先读取旧 localStorage 密钥完成一次解密，再以新存储重新初始化，
 *   最后删除旧键。在那之前不把明文密钥写入日志或任何网络载荷。
 */

/** 本地存储键（同壳 WebView 共享信任域，键必须带插件命名空间） */
export const CREDENTIAL_KEY_STORAGE = 'com.wasmnest.speech.credential-key.v1'

/** 密钥长度（32 字节的 hex） */
export const CREDENTIAL_KEY_HEX_LENGTH = 64

/** 最小存储面（测试可注入内存实现） */
export type CredentialKeyStorage = Pick<Storage, 'getItem' | 'setItem'>

/** 解析结果 */
export interface ResolvedCredentialKey {
  /** 交给 `speech.crypto-init` 的 hex 密钥 */
  keyHex: string
  /** 是否已持久化（false = 仅本次会话有效） */
  persisted: boolean
  /** 是否替换了损坏的旧值 */
  replaced: boolean
}

function isKeyHex(value: string): boolean {
  return new RegExp(`^[0-9a-f]{${CREDENTIAL_KEY_HEX_LENGTH}}$`, 'i').test(value)
}

function readStored(storage: CredentialKeyStorage | null): {
  present: boolean
  keyHex: string | null
} {
  if (!storage) return { present: false, keyHex: null }
  try {
    const raw = storage.getItem(CREDENTIAL_KEY_STORAGE)
    if (raw === null) return { present: false, keyHex: null }
    return { present: true, keyHex: isKeyHex(raw) ? raw.toLowerCase() : null }
  } catch {
    return { present: false, keyHex: null }
  }
}

function writeStored(storage: CredentialKeyStorage | null, keyHex: string): boolean {
  if (!storage) return false
  try {
    storage.setItem(CREDENTIAL_KEY_STORAGE, keyHex)
    return true
  } catch {
    return false
  }
}

/**
 * 读取或生成凭据密钥。
 *
 * 已有合法密钥直接复用；存储损坏时生成新密钥并尽量覆盖；没有可用存储时
 * 仍返回本次会话密钥，只是 `persisted=false`。
 */
export function resolveCredentialKey(
  storage: CredentialKeyStorage | null,
  generate: () => string,
): ResolvedCredentialKey {
  const stored = readStored(storage)
  if (stored.keyHex) {
    return { keyHex: stored.keyHex, persisted: true, replaced: false }
  }
  const generated = generate().trim().toLowerCase()
  if (!isKeyHex(generated)) {
    throw new Error('resolveCredentialKey: generated key is not 32 bytes of hex')
  }
  return {
    keyHex: generated,
    persisted: writeStored(storage, generated),
    replaced: stored.present,
  }
}

/** 访问 WebView 本地存储；不可用（隐私模式 / 策略禁用）时返回 null */
export function browserCredentialKeyStorage(): CredentialKeyStorage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}
