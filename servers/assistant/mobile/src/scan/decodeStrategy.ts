/**
 * 扫码解码策略（纯函数层）
 *
 * 每帧不只解一次：按代价升序给若干档（原生检测 → 全尺寸 → 降采样 → ROI 放大），
 * 命中即停。本模块只做计划，不碰 DOM、不解码，便于单测锁定预算裁剪与原生优先。
 */

/** 解码能力快照（每帧取一次） */
export interface DecodeCapabilities {
  /** 启动探测通过的 BarcodeDetector */
  nativeDetector: boolean
}

/** 单档解码尝试 */
export interface DecodeAttempt {
  kind: 'native' | 'zxing'
  /** 相对工作画布的缩放；1 = 全尺寸，> 1 = 中心 ROI 裁剪后放大 */
  scale: number
  /** 图像顺时针旋转的 90° 次数（0~3，仅 zxing 档） */
  quarterTurns: 0 | 1 | 2 | 3
  /** ZXing `TRY_HARDER` */
  tryHarder: boolean
  /** 本档时间预算（ms） */
  budgetMs: number
}

/** 单帧总预算（ms） */
export const FRAME_BUDGET_MS = 60

/** 单档预算下限（ms） */
export const MIN_ATTEMPT_BUDGET_MS = 15

/** 追加 ROI 放大档所需的连续未命中帧数 */
export const ROI_MISS_THRESHOLD = 30

/** ROI 档的缩放：中心 1/1.4 短边的正方形裁剪，再放大回来 */
export const ROI_SCALE = 1.4

/** 工作画布短边上限（设备像素） */
export const MAX_DECODE_EDGE = 720

/** 采样间隔：正常 10fps */
export const FRAME_INTERVAL_MS = 100

/** 采样间隔：慢帧降到 5fps */
export const SLOW_FRAME_INTERVAL_MS = 200

/** 判定慢帧的单帧耗时阈值（ms） */
export const SLOW_FRAME_THRESHOLD_MS = 120

const NATIVE_BUDGET_MS = 15
const FULL_SCALE_BUDGET_MS = 25
const DOWNSCALE_BUDGET_MS = 15
const ROI_BUDGET_MS = 15
const DOWNSCALE_STEPS = [0.66, 0.45] as const

export function planAttempts(
  caps: DecodeCapabilities,
  consecutiveMisses: number,
  budgetMs: number = FRAME_BUDGET_MS,
): DecodeAttempt[] {
  const misses =
    Number.isFinite(consecutiveMisses) && consecutiveMisses > 0 ? Math.floor(consecutiveMisses) : 0
  const turn = (offset: number): 0 | 1 | 2 | 3 =>
    ((((misses + offset) % 4) + 4) % 4) as 0 | 1 | 2 | 3

  const candidates: DecodeAttempt[] = []
  if (caps.nativeDetector) {
    candidates.push({
      kind: 'native',
      scale: 1,
      quarterTurns: 0,
      tryHarder: false,
      budgetMs: NATIVE_BUDGET_MS,
    })
  }
  candidates.push({
    kind: 'zxing',
    scale: 1,
    quarterTurns: turn(0),
    tryHarder: true,
    budgetMs: FULL_SCALE_BUDGET_MS,
  })
  candidates.push({
    kind: 'zxing',
    scale: DOWNSCALE_STEPS[0],
    quarterTurns: turn(2),
    tryHarder: true,
    budgetMs: DOWNSCALE_BUDGET_MS,
  })
  const roiReady = misses >= ROI_MISS_THRESHOLD
  if (roiReady) {
    candidates.push({
      kind: 'zxing',
      scale: ROI_SCALE,
      quarterTurns: turn(1),
      tryHarder: true,
      budgetMs: ROI_BUDGET_MS,
    })
  }
  candidates.push({
    kind: 'zxing',
    scale: DOWNSCALE_STEPS[1],
    quarterTurns: turn(3),
    tryHarder: true,
    budgetMs: DOWNSCALE_BUDGET_MS,
  })

  const limit = Number.isFinite(budgetMs) && budgetMs > 0 ? budgetMs : FRAME_BUDGET_MS
  const attempts: DecodeAttempt[] = []
  let used = 0
  for (const candidate of candidates) {
    const remaining = limit - used
    if (remaining < MIN_ATTEMPT_BUDGET_MS) break
    attempts.push({ ...candidate, budgetMs: Math.min(candidate.budgetMs, remaining) })
    used += Math.min(candidate.budgetMs, remaining)
  }
  if (attempts.length === 0) {
    const first = candidates[0]
    attempts.push({ ...first, budgetMs: limit })
  }
  return attempts
}

/** 一档尝试在源画布上的取样矩形与输出尺寸（设备像素） */
export interface CaptureGeometry {
  sx: number
  sy: number
  sw: number
  sh: number
  dw: number
  dh: number
}

export function attemptCapture(scale: number, width: number, height: number): CaptureGeometry {
  const w = Math.max(1, Math.round(width))
  const h = Math.max(1, Math.round(height))
  if (!Number.isFinite(scale) || scale <= 0 || Math.abs(scale - 1) < 1e-6) {
    return { sx: 0, sy: 0, sw: w, sh: h, dw: w, dh: h }
  }
  if (scale < 1) {
    return {
      sx: 0,
      sy: 0,
      sw: w,
      sh: h,
      dw: Math.max(1, Math.round(w * scale)),
      dh: Math.max(1, Math.round(h * scale)),
    }
  }
  const side = Math.max(1, Math.round(Math.min(w, h) / scale))
  const out = Math.max(side, Math.min(Math.round(side * scale), MAX_DECODE_EDGE))
  return {
    sx: Math.max(0, Math.round((w - side) / 2)),
    sy: Math.max(0, Math.round((h - side) / 2)),
    sw: side,
    sh: side,
    dw: out,
    dh: out,
  }
}

export function workCanvasEdge(cssShortEdge: number): number {
  const css = Number.isFinite(cssShortEdge) && cssShortEdge > 0 ? cssShortEdge : 0
  return Math.min(MAX_DECODE_EDGE, Math.max(240, Math.round(css * 2)))
}

export function nextFrameDelayMs(frameCostMs: number): number {
  return frameCostMs > SLOW_FRAME_THRESHOLD_MS ? SLOW_FRAME_INTERVAL_MS : FRAME_INTERVAL_MS
}
