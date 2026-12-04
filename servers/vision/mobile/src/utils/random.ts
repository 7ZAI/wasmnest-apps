/**
 * 前端随机数：生成加密密钥与 nonce
 *
 * wasm guest 没有随机源；密钥与 nonce 一律由 WebView 的
 * `crypto.getRandomValues` 生成后传给后端。不可用时显性抛错，不返回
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
