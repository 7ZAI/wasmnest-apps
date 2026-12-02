/**
 * ZXing 解码适配层（扫码回退路径）
 *
 * 用 html5-qrcode 随包分发的 zxing-js 直接解 ImageData，不经过其相机循环。
 * 例外一律按「没解出」返回 null，不在这里记日志。
 */
import * as ZXingBundle from 'html5-qrcode/third_party/zxing-js.umd.js'

/** 解码输入：`ImageData` 的最小子集（RGBA，行优先） */
export interface QrImage {
  data: Uint8ClampedArray | Uint8Array
  width: number
  height: number
}

interface ZxingReader {
  decode(bitmap: unknown, hints: Map<number, unknown>): { text?: string }
}

interface ZxingApi {
  RGBLuminanceSource: new (luminances: Uint8ClampedArray, width: number, height: number) => unknown
  HybridBinarizer: new (source: unknown) => unknown
  BinaryBitmap: new (binarizer: unknown) => unknown
  MultiFormatReader: new (verbose: boolean, hints: Map<number, unknown>) => ZxingReader
  DecodeHintType: { POSSIBLE_FORMATS: number; TRY_HARDER: number }
  BarcodeFormat: { QR_CODE: number }
}

function loadZxing(): ZxingApi | null {
  const raw = ZXingBundle as unknown as Record<string, unknown>
  const candidate = (raw.RGBLuminanceSource
    ? raw
    : (raw.default as Record<string, unknown>)) as unknown as ZxingApi | undefined
  if (!candidate) return null
  for (const key of [
    'RGBLuminanceSource',
    'HybridBinarizer',
    'BinaryBitmap',
    'MultiFormatReader',
  ]) {
    if (typeof (candidate as unknown as Record<string, unknown>)[key] !== 'function') return null
  }
  return candidate
}

const ZXING = loadZxing()

/** 包是否可用 */
export const zxingAvailable = ZXING !== null

const hintCache = new Map<boolean, Map<number, unknown>>()

function hintsFor(tryHarder: boolean): Map<number, unknown> {
  const cached = hintCache.get(tryHarder)
  if (cached) return cached
  const hints = new Map<number, unknown>()
  hints.set(ZXING!.DecodeHintType.POSSIBLE_FORMATS, [ZXING!.BarcodeFormat.QR_CODE])
  if (tryHarder) hints.set(ZXING!.DecodeHintType.TRY_HARDER, true)
  hintCache.set(tryHarder, hints)
  return hints
}

export function decodeQrImage(image: QrImage, tryHarder = true): string | null {
  const api = ZXING
  if (!api) return null
  const { data, width, height } = image
  const pixels = width * height
  if (width <= 0 || height <= 0 || data.length < pixels * 4) return null

  const luminance = new Uint8ClampedArray(pixels)
  for (let i = 0, offset = 0; i < pixels; i++, offset += 4) {
    luminance[i] = (data[offset] + 2 * data[offset + 1] + data[offset + 2]) >> 2
  }

  const hints = hintsFor(tryHarder)
  try {
    const source = new api.RGBLuminanceSource(luminance, width, height)
    const bitmap = new api.BinaryBitmap(new api.HybridBinarizer(source))
    const text = new api.MultiFormatReader(false, hints).decode(bitmap, hints).text
    return typeof text === 'string' && text.length > 0 ? text : null
  } catch {
    return null
  }
}
