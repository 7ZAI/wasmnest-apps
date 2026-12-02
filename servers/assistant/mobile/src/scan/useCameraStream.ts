/**
 * 相机流生命周期
 *
 * 本模块只负责流（getUserMedia / 播放 / 手电筒 / 停轨），帧循环在
 * `./useQrScanLoop`。流只在面板存活期间持有，dispose 必须停掉所有轨道。
 */

import type { LoggerLike } from './types'

/** 相机失败分类：permission = 权限被拒；unavailable = 设备或 API 不可用 */
export type CameraErrorKind = 'permission' | 'unavailable'

export interface CameraStreamOptions {
  logger: LoggerLike
  onError: (kind: CameraErrorKind) => void
}

export interface CameraStream {
  attach: (video: HTMLVideoElement) => Promise<boolean>
  stop: () => void
  dispose: () => void
  setTorch: (on: boolean) => Promise<boolean>
}

function errText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function cameraErrorKind(error: unknown): CameraErrorKind {
  const name = error instanceof Error ? error.name : ''
  return name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError'
    ? 'permission'
    : 'unavailable'
}

export function useCameraStream(options: CameraStreamOptions): CameraStream {
  let stream: MediaStream | null = null
  let videoEl: HTMLVideoElement | null = null
  let disposed = false

  function releaseStream(): void {
    if (!stream) return
    for (const track of stream.getTracks()) {
      try {
        track.stop()
      } catch {
        // 流对象即将丢弃，浏览器会随页面回收
      }
    }
    stream = null
  }

  function stop(): void {
    const video = videoEl
    releaseStream()
    videoEl = null
    if (video) video.srcObject = null
  }

  function dispose(): void {
    disposed = true
    stop()
  }

  function track(): MediaStreamTrack | null {
    return stream?.getVideoTracks()[0] ?? null
  }

  async function attach(video: HTMLVideoElement): Promise<boolean> {
    const previous = videoEl
    releaseStream()
    if (previous && previous !== video) previous.srcObject = null
    videoEl = video

    const media = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    if (!media || typeof media.getUserMedia !== 'function') {
      options.logger.warn('[nest] qr camera unavailable: navigator.mediaDevices missing')
      options.onError('unavailable')
      return false
    }

    let acquired: MediaStream
    try {
      acquired = await media.getUserMedia({
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      })
    } catch (error) {
      options.logger.warn(`[nest] qr camera start failed: ${errText(error)}`)
      options.onError(cameraErrorKind(error))
      return false
    }

    if (disposed) {
      for (const acquiredTrack of acquired.getTracks()) {
        try {
          acquiredTrack.stop()
        } catch {
          // 丢弃即可
        }
      }
      return false
    }

    stream = acquired
    video.srcObject = acquired
    video.setAttribute('playsinline', 'true')
    video.muted = true
    try {
      await video.play()
    } catch (error) {
      options.logger.warn(`[nest] qr camera play failed: ${errText(error)}`)
    }
    return true
  }

  async function setTorch(on: boolean): Promise<boolean> {
    const current = track()
    if (!current) return false
    const capabilities = (current.getCapabilities?.() ?? {}) as { torch?: boolean }
    if (capabilities.torch === false) return false
    await current.applyConstraints({
      advanced: [{ torch: on }],
    } as unknown as MediaTrackConstraints)
    return true
  }

  return { attach, stop, dispose, setTorch }
}
