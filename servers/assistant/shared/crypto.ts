/**
 * Nest 助手共享核 —— 本地加密入口与随机数工具
 *
 * 双端同构：桌面经 `env.appInvoke`、移动经 `context.commands.execute`，两者
 * 都收敛到 [`AssistantInvoke`] 同形抽象。随机密钥 / nonce 由前端
 * `crypto.getRandomValues` 生成后传入 Rust（wasm guest 不为随机源新增宿主能力）。
 *
 * 用户不感知密钥：挂载时调用一次 `ensureEncryptionKey`，首次生成随机密钥落库，
 * 之后由 Rust 激活流程自动载入，无需用户干预。
 */
import { CRYPTO_INIT_COMMAND, type AssistantInvoke } from './types'

/** 生成指定字节数的随机 hex（加密密钥 / nonce / 会话本地 id 用；唯一随机源） */
export function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes)
  const webCrypto = globalThis.crypto
  if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') {
    throw new Error('crypto.getRandomValues is unavailable')
  }
  webCrypto.getRandomValues(arr)
  let out = ''
  for (const b of arr) out += b.toString(16).padStart(2, '0')
  return out
}

/** 随机密钥长度（字节，256-bit；与 Rust crypto::KEY_LEN 一致） */
export const KEY_BYTES = 32
/** AEAD nonce 长度（字节，与 Rust crypto::NONCE_LEN 一致） */
export const NONCE_BYTES = 24

/** 错误是否来自宿主运行时缺少 WebCrypto（crypto 全局 / getRandomValues / subtle）。 */
export function isMissingCryptoError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : ''
  return /crypto is not defined|crypto\.getRandomValues|crypto\.subtle/i.test(message)
}

/** 本地加密密钥初始化结果 */
export interface CryptoOpResult {
  ok: boolean
}

/**
 * 确保本地加密密钥就绪。
 *
 * 每次挂载都生成一份新随机值传入；Rust 侧只在首次（库中无密钥）时落库，
 * 之后忽略传入值并载入已有密钥。因此调用是幂等的，用户全程无感。
 */
export async function ensureEncryptionKey(invoke: AssistantInvoke): Promise<CryptoOpResult> {
  // wasm guest 没有系统时钟：首次落库时间由前端一并传入（Rust 侧用稳定锚点兜底）。
  return invoke<CryptoOpResult>(CRYPTO_INIT_COMMAND, {
    key: randomHex(KEY_BYTES),
    ts: Date.now().toString(),
  })
}

/**
 * 把命令失败转成可读文案。
 *
 * 桌面宿主的 rejection 是 `{ code, request_id }` 错误信封，不是 Error 实例；
 * `String(envelope)` 只会得到 `[object Object]`。业务错误若带 `message` /
 * `params.message` 优先原样展示，否则按宿主错误码给可读文案。
 */
export function formatCommandError(error: unknown, t: (key: string) => string): string {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : null
  if (message !== null) {
    // 宿主运行时没有注入 WebCrypto 时，原样抛出 "crypto is not defined" 对用户不可读；
    // 统一映射成平台能力缺失的显式说明（不降级到非加密随机源）。
    if (isMissingCryptoError(error)) return t('assistant.crypto.errorPlatform')
    return message
  }
  if (error && typeof error === 'object') {
    const envelope = error as { code?: unknown; message?: unknown; params?: unknown }
    if (typeof envelope.message === 'string' && envelope.message) return envelope.message
    if (envelope.params && typeof envelope.params === 'object') {
      const message = (envelope.params as { message?: unknown }).message
      if (typeof message === 'string' && message) return message
    }
    const code = typeof envelope.code === 'string' ? envelope.code : ''
    if (code === 'host.internal') return t('assistant.crypto.errorRuntime')
    if (code === 'host.plugin.not-activated') return t('assistant.crypto.errorNotRunning')
    if (code) return `${t('assistant.crypto.errorUnknown')}: ${code}`
  }
  return t('assistant.crypto.errorUnknown')
}
