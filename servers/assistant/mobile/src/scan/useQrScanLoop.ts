/**
 * 自建扫码帧循环
 *
 * 每帧把相机当前帧画进工作画布，按 decodeStrategy 的尝试序列逐档解码，命中即停。
 * 未命中按耗时调度下一帧（正常 10fps，慢帧 5fps）。原文只交给 onResult，
 * 不写日志。
 */

import {
  attemptCapture,
  FRAME_BUDGET_MS,
  FRAME_INTERVAL_MS,
  nextFrameDelayMs,
  planAttempts,
  workCanvasEdge,
  type DecodeAttempt,
} from './decodeStrategy'
import { NATIVE_MAX_FAILURES, probeNativeQrDetector, type NativeQrDetector } from './nativeDetector'
import type { LoggerLike } from './types'
import { decodeQrImage, zxingAvailable } from './zxingDecoder'

export interface QrScanLoopOptions {
  logger: LoggerLike
  onResult: (text: string) => void
  onMiss?: () => void
}

export interface QrScanLoop {
  start: (video: HTMLVideoElement) => Promise<void>
  stop: () => void
}

interface Surface {
  canvas: HTMLCanvasElement
  ctx: CanvasRenderingContext2D
}

function now(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function createSurface(width: number, height: number): Surface | null {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, width)
  canvas.height = Math.max(1, height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  return ctx ? { canvas, ctx } : null
}

const SCRATCH_CACHE_LIMIT = 6

export function useQrScanLoop(options: QrScanLoopOptions): QrScanLoop {
  let running = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let video: HTMLVideoElement | null = null
  let work: Surface | null = null
  const scratch = new Map<string, Surface>()
  let native: NativeQrDetector | null = null
  let nativeFailures = 0
  let misses = 0

  function clearTimer(): void {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
  }

  function schedule(delay: number): void {
    if (!running) return
    clearTimer()
    timer = setTimeout(() => {
      timer = null
      void runFrame().catch((error) => {
        options.logger.warn(`[nest] qr scan frame failed: ${errText(error)}`)
        schedule(FRAME_INTERVAL_MS)
      })
    }, delay)
  }

  function ensureWork(width: number, height: number): Surface | null {
    if (work && work.canvas.width === width && work.canvas.height === height) return work
    work = createSurface(width, height)
    return work
  }

  function scratchFor(width: number, height: number): Surface | null {
    const key = `${width}x${height}`
    const cached = scratch.get(key)
    if (cached) return cached
    const surface = createSurface(width, height)
    if (!surface) return null
    if (scratch.size >= SCRATCH_CACHE_LIMIT) scratch.clear()
    scratch.set(key, surface)
    return surface
  }

  async function tryNative(): Promise<string | null> {
    const detector = native
    if (!detector || !work) return null
    try {
      const results = await detector.detect(work.canvas)
      nativeFailures = 0
      for (const result of results) {
        if (typeof result.rawValue === 'string' && result.rawValue.length > 0)
          return result.rawValue
      }
      return null
    } catch (error) {
      nativeFailures += 1
      if (nativeFailures >= NATIVE_MAX_FAILURES) {
        options.logger.warn(`[nest] qr native detector disabled: ${errText(error)}`)
        native = null
      }
      return null
    }
  }

  function tryZxing(attempt: DecodeAttempt): string | null {
    if (!work) return null
    const source = work.canvas
    const geometry = attemptCapture(attempt.scale, source.width, source.height)
    const turns = attempt.quarterTurns

    if (
      turns === 0 &&
      geometry.sx === 0 &&
      geometry.sy === 0 &&
      geometry.sw === source.width &&
      geometry.sh === source.height &&
      geometry.dw === source.width &&
      geometry.dh === source.height
    ) {
      return decodeQrImage(work.ctx.getImageData(0, 0, geometry.dw, geometry.dh), attempt.tryHarder)
    }

    const outWidth = turns % 2 === 0 ? geometry.dw : geometry.dh
    const outHeight = turns % 2 === 0 ? geometry.dh : geometry.dw
    const target = scratchFor(outWidth, outHeight)
    if (!target) return null
    const ctx = target.ctx
    ctx.save()
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    if (turns === 1) {
      ctx.translate(outWidth, 0)
      ctx.rotate(Math.PI / 2)
    } else if (turns === 2) {
      ctx.translate(outWidth, outHeight)
      ctx.rotate(Math.PI)
    } else if (turns === 3) {
      ctx.translate(0, outHeight)
      ctx.rotate(-Math.PI / 2)
    }
    ctx.drawImage(
      source,
      geometry.sx,
      geometry.sy,
      geometry.sw,
      geometry.sh,
      0,
      0,
      geometry.dw,
      geometry.dh,
    )
    ctx.restore()
    return decodeQrImage(ctx.getImageData(0, 0, outWidth, outHeight), attempt.tryHarder)
  }

  async function runFrame(): Promise<void> {
    const element = video
    if (!running || !element) return

    if (element.readyState < 2 || element.videoWidth === 0 || element.videoHeight === 0) {
      schedule(FRAME_INTERVAL_MS)
      return
    }

    const cssShort = Math.min(
      element.clientWidth || element.videoWidth,
      element.clientHeight || element.videoHeight,
    )
    const edge = workCanvasEdge(cssShort)
    const aspect = element.videoWidth / element.videoHeight
    const width = aspect >= 1 ? edge : Math.max(1, Math.round(edge * aspect))
    const height = aspect >= 1 ? Math.max(1, Math.round(edge / aspect)) : edge

    const surface = ensureWork(width, height)
    if (!surface) {
      running = false
      options.logger.warn('[nest] qr scan stopped: 2d context unavailable')
      return
    }
    surface.ctx.drawImage(element, 0, 0, width, height)

    const started = now()
    const attempts = planAttempts({ nativeDetector: native !== null }, misses, FRAME_BUDGET_MS)
    let hit: string | null = null
    let hitTier = -1
    for (let tier = 0; tier < attempts.length; tier++) {
      if (!running) return
      if (now() - started > FRAME_BUDGET_MS) break
      const attempt = attempts[tier]
      hit = attempt.kind === 'native' ? await tryNative() : tryZxing(attempt)
      if (hit) {
        hitTier = tier
        break
      }
    }

    const cost = now() - started
    if (!running) return

    if (hit) {
      running = false
      clearTimer()
      const winning = attempts[hitTier]
      options.logger.info?.(
        `[nest] qr decoded: tier=${hitTier} kind=${winning.kind} scale=${winning.scale} turn=${winning.quarterTurns} cost=${Math.round(cost)}ms`,
      )
      options.onResult(hit)
      return
    }

    misses += 1
    options.onMiss?.()
    schedule(nextFrameDelayMs(cost))
  }

  async function start(element: HTMLVideoElement): Promise<void> {
    stop()
    video = element
    misses = 0
    nativeFailures = 0
    running = true
    if (!zxingAvailable) {
      options.logger.warn('[nest] qr zxing decoder unavailable: bundle shape changed')
    }
    const detector = await probeNativeQrDetector()
    if (!running) return
    native = detector
    options.logger.info?.(
      detector
        ? '[nest] qr native detector ready'
        : '[nest] qr native detector unavailable; zxing only',
    )
    schedule(0)
  }

  function stop(): void {
    running = false
    clearTimer()
    video = null
    native = null
    nativeFailures = 0
    misses = 0
  }

  return { start, stop }
}
