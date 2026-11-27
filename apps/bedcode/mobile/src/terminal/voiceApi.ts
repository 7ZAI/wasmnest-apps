/**
 * 移动端语音输入 HTTP 面（桌面 `/api/voice/*`）
 *
 * 移动宿主没有跨应用互调面与本地音频推理：录音在 WebView 内完成后，经宿主
 * JWT + 链路加密通道提交到已连接的桌面端，由桌面插件转给 `com.wasmnest.speech`
 * 识别。端点形状与桌面 `voice` 模块 / 冻结网关别名表逐条对应。
 */

import { getMobileApi } from '@binblink/wasmnest-plugin-sdk-mobile'

/** 语音任务视图（桌面插件收敛后的字段） */
export interface VoiceJobView {
  ok?: boolean
  code?: string
  message?: string
  jobId?: string | null
  state?: string | null
  channel?: string | null
  text?: string | null
  error?: { kind?: string; message?: string } | null
}

export interface VoiceAudioPayload {
  /** 容器：webm / ogg / m4a（MediaRecorder 实际输出决定） */
  container: string
  dataBase64: string
}

interface HttpEnvelope<T> {
  code?: number
  message?: string
  data?: T
}

/** 业务失败（桌面 HTTP 200 + code 1002）或传输失败统一抬成 Error */
function unwrap<T>(result: HttpEnvelope<T>, action: string): T {
  if (result?.code !== 0) {
    throw new Error(`voice-service-unavailable: ${action}: ${result?.message || 'request failed'}`)
  }
  if (!result.data) {
    throw new Error(`voice-service-unavailable: ${action}: empty reply`)
  }
  const data = result.data as T & { ok?: boolean; code?: string; message?: string }
  if (data.ok === false) {
    throw new Error(data.message || data.code || `voice-service-unavailable: ${action}`)
  }
  return data
}

/** 提交录音（POST /api/voice/transcribe）→ 任务视图（本地通道需再查） */
export async function submitVoiceAudio(audio: VoiceAudioPayload): Promise<VoiceJobView> {
  const result = await getMobileApi().httpRequest<VoiceJobView>('/api/voice/transcribe', {
    method: 'POST',
    body: {
      audio: {
        container: audio.container,
        dataBase64: audio.dataBase64,
      },
      language: 'auto',
    },
  })
  return unwrap(result, 'submit')
}

/** 查询识别任务（POST /api/voice/result） */
export async function fetchVoiceResult(jobId: string): Promise<VoiceJobView> {
  const result = await getMobileApi().httpRequest<VoiceJobView>('/api/voice/result', {
    method: 'POST',
    body: { jobId },
  })
  return unwrap(result, 'result')
}