/**
 * 原生 `BarcodeDetector` 探测与降级
 *
 * 构造函数存在 ≠ 能用：部分 WebView 暴露该 API 但 detect() 恒失败。探测口径是
 * 构造一次并对 32×32 空画布真实检测一次；不可用时退回 ZXing 多尺度路径。
 */

/** 原生检测结果的最小形状 */
export interface NativeQrResult {
  rawValue?: string
}

/** 检测器实例 */
export interface NativeQrDetector {
  detect(source: CanvasImageSource): Promise<ReadonlyArray<NativeQrResult>>
}

/** detect() 连续失败多少次后放弃原生路径 */
export const NATIVE_MAX_FAILURES = 2

const QR_FORMAT = 'qr_code'
const PROBE_SIZE = 32

interface BarcodeDetectorCtor {
  new (options?: { formats?: string[] }): NativeQrDetector
  getSupportedFormats?: () => Promise<string[]>
}

function detectorCtor(): BarcodeDetectorCtor | null {
  const ctor = (globalThis as { BarcodeDetector?: unknown }).BarcodeDetector
  return typeof ctor === 'function' ? (ctor as BarcodeDetectorCtor) : null
}

export async function probeNativeQrDetector(): Promise<NativeQrDetector | null> {
  const ctor = detectorCtor()
  if (!ctor || typeof document === 'undefined') return null

  if (typeof ctor.getSupportedFormats === 'function') {
    try {
      const formats = await ctor.getSupportedFormats()
      if (Array.isArray(formats) && formats.length > 0 && !formats.includes(QR_FORMAT)) return null
    } catch {
      // 查询失败不代表检测不可用，继续探真实 detect()
    }
  }

  let detector: NativeQrDetector
  try {
    detector = new ctor({ formats: [QR_FORMAT] })
  } catch {
    return null
  }

  const probe = document.createElement('canvas')
  probe.width = PROBE_SIZE
  probe.height = PROBE_SIZE
  try {
    await detector.detect(probe)
  } catch (error) {
    const name = error instanceof Error ? error.name : ''
    if (name !== 'NotFoundError') return null
  }
  return detector
}
