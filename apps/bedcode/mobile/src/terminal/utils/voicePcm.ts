/**
 * 移动端语音输入的音频传输编码
 *
 * 只负责把 WebView 采集到的 Float32 样本按原始小端字节交给语音服务 Rust 层；
 * 重采样、PCM16 / WAV 编码、分帧与识别通道选择全部在 Rust 层完成。
 */

/** 合并同一轮采集到的 Float32 块（仅传输拼接，不做格式转换） */
export function mergeFloat32(chunks: readonly Float32Array[]): Float32Array {
  let total = 0
  for (const chunk of chunks) total += chunk.length
  const merged = new Float32Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  return merged
}

/** 字节转 base64（分块避免超长参数） */
export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize)
    binary += String.fromCharCode(...chunk)
  }
  return btoa(binary)
}

/** Float32 样本按原始小端字节转 base64 */
export function float32ToBase64(samples: Float32Array): string {
  return bytesToBase64(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength))
}
