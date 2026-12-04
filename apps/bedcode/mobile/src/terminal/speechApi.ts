/**
 * 移动端语音服务调用面
 *
 * 经宿主通用应用调用桥（`apps:control`）调用 `com.wasmnest.speech` 的采集会话
 * 命令。前端只提交 WebView 采集的 Float32 样本并展示返回视图；供应商路由、
 * 重采样、编码、分帧、实时文本合并与超时都在语音服务 Rust 层完成。
 */
import type { AppControlAPI } from '@binblink/wasmnest-plugin-sdk-mobile'
import { float32ToBase64 } from './utils/voicePcm'

/** 语音服务插件 id */
export const SPEECH_APP_ID = 'com.wasmnest.speech'

/** 语音采集会话视图 */
export interface CaptureView {
  ok?: boolean
  sessionId?: string | null
  state?: string | null
  mode?: string | null
  provider?: string | null
  text?: string | null
  committedText?: string | null
  tentativeText?: string | null
  elapsedMs?: number | null
  bytes?: number | null
  error?: { kind?: string; message?: string } | null
  code?: string
  message?: string
}

/** 调用失败：携带宿主桥错误码或服务错误分类 */
export class SpeechCallError extends Error {
  readonly kind: string

  constructor(kind: string, message: string) {
    super(message)
    this.name = 'SpeechCallError'
    this.kind = kind
  }
}

function errorKind(error: unknown): string {
  if (
    error &&
    typeof error === 'object' &&
    typeof (error as { code?: unknown }).code === 'string'
  ) {
    return (error as { code: string }).code
  }
  if (
    error &&
    typeof error === 'object' &&
    typeof (error as { kind?: unknown }).kind === 'string'
  ) {
    return (error as { kind: string }).kind
  }
  return 'internal'
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  return String(error ?? '')
}

export function captureViewFailure(view: CaptureView | null): SpeechCallError | null {
  if (!view) return new SpeechCallError('internal', 'command returned no data')
  if (view.ok === false) {
    return new SpeechCallError(
      view.error?.kind ?? 'internal',
      view.error?.message ?? view.message ?? view.code ?? 'speech command failed',
    )
  }
  if (view.state === 'failed' || view.state === 'cancelled') {
    return new SpeechCallError(
      view.error?.kind ?? 'internal',
      view.error?.message ?? view.code ?? view.message ?? 'speech command failed',
    )
  }
  return null
}

/** 语音服务采集会话客户端 */
export interface SpeechServiceApi {
  captureStart(args: { callerTag?: string }): Promise<CaptureView>
  capturePush(sessionId: string, sampleRate: number, samples: Float32Array): Promise<CaptureView>
  captureStop(sessionId: string): Promise<CaptureView>
  captureStatus(sessionId: string): Promise<CaptureView>
  captureCancel(sessionId: string): Promise<unknown>
}

export function createSpeechServiceApi(apps: AppControlAPI): SpeechServiceApi {
  async function invoke<T>(command: string, args?: unknown): Promise<T> {
    try {
      return await apps.invoke<T>(SPEECH_APP_ID, command, args)
    } catch (error) {
      throw new SpeechCallError(errorKind(error), errorMessage(error))
    }
  }

  return {
    captureStart: (args) => invoke<CaptureView>('speech.capture-start', args),
    capturePush: (sessionId, sampleRate, samples) =>
      invoke<CaptureView>('speech.capture-push', {
        sessionId,
        samples: {
          sampleRate,
          dataF32Base64: float32ToBase64(samples),
        },
      }),
    captureStop: (sessionId) =>
      invoke<CaptureView>('speech.capture-stop', { sessionId }),
    captureStatus: (sessionId) =>
      invoke<CaptureView>('speech.capture-status', { sessionId }),
    captureCancel: (sessionId) =>
      invoke('speech.capture-cancel', { sessionId }),
  }
}
