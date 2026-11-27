/**
 * 移动端语音 HTTP 面契约
 *
 * 路径 / 方法与桌面冻结网关别名表逐字对应；业务失败（`ok:false` 或 code≠0）
 * 必须抬成错误，不能把空任务当成功交给状态机。
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { installMockMobileApi, uninstallMockMobileApi } from './testKit'
import { fetchVoiceResult, submitVoiceAudio } from '../voiceApi'

describe('voiceApi', () => {
  let httpRequest = vi.fn()

  beforeEach(() => {
    httpRequest = vi.fn(async () => ({ code: 0, message: 'ok', data: { ok: true } }))
    installMockMobileApi({ httpRequest: httpRequest as never })
  })

  afterEach(() => {
    uninstallMockMobileApi()
  })

  it('提交：POST /api/voice/transcribe，body 只带音频与自动语言', async () => {
    await submitVoiceAudio({ container: 'webm', dataBase64: 'AAAA' })
    expect(httpRequest).toHaveBeenCalledWith('/api/voice/transcribe', {
      method: 'POST',
      body: {
        audio: { container: 'webm', dataBase64: 'AAAA' },
        language: 'auto',
      },
    })
  })

  it('查询：POST /api/voice/result + jobId', async () => {
    await fetchVoiceResult('sp-1')
    expect(httpRequest).toHaveBeenCalledWith('/api/voice/result', {
      method: 'POST',
      body: { jobId: 'sp-1' },
    })
  })

  it('HTTP 业务错误（code≠0）抬成错误', async () => {
    httpRequest.mockResolvedValue({
      code: 1002,
      message: 'voice-service-not-ready: model not installed',
    })
    await expect(submitVoiceAudio({ container: 'webm', dataBase64: 'AAAA' })).rejects.toThrow(
      'voice-service-not-ready',
    )
  })

  it('结构化失败（data.ok=false）抬成错误', async () => {
    httpRequest.mockResolvedValue({
      code: 0,
      message: 'ok',
      data: { ok: false, code: 'voice-too-long', message: 'voice-too-long: audio exceeds 8 MiB' },
    })
    await expect(fetchVoiceResult('sp-1')).rejects.toThrow('voice-too-long')
  })
})