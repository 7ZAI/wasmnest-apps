import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mountApp, mountContract, type AppMountEnv } from '../entry'

vi.mock('qrcode', () => ({
  default: {
    create: () => ({ modules: { size: 25, data: new Uint8Array(625) } }),
    toCanvas: async () => undefined,
  },
}))

const settings = {
  mode: 'auto',
  local: { enabled: true, modelId: 'small', language: 'auto' },
  remote: { enabled: false, endpoint: '', adapter: 'openai-compatible', model: 'whisper-1' },
}

function env(overrides: Record<string, unknown> = {}) {
  const appInvoke = vi.fn(async (command: string) => {
    switch (command) {
      case 'speech.settings-get':
        return { settings, hasKey: false }
      case 'speech.models-list':
        return { models: [] }
      case 'speech.channels-probe':
        return { channels: [] }
      case 'speech.records-list':
        return []
      default:
        return null
    }
  })
  return {
    appId: 'com.wasmnest.speech',
    mountContract: '1',
    invoke: vi.fn(),
    appInvoke,
    appStorageGet: vi.fn(async () => undefined),
    locale: 'zh-CN',
    theme: 'light',
    initialRoute: '',
    ...overrides,
  } as unknown as AppMountEnv & { appInvoke: typeof appInvoke }
}

describe('speech entry contract', () => {
  it('declares mount contract version 1', () => {
    expect(mountContract).toBe('1')
  })

  it('mounts the service page and loads settings', async () => {
    const root = document.createElement('div')
    document.body.append(root)
    const appEnv = env()
    const handle = await mountApp(root, appEnv)
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()
    expect(root.querySelector('[data-testid="speech-title"]')?.textContent).toContain(
      '语音识别服务',
    )
    expect(appEnv.appInvoke).toHaveBeenCalledWith('speech.settings-get')
    await handle.unmount()
    root.remove()
  })

  it('shows honest unknown channel and empty model states after load', async () => {
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env())
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    expect(root.querySelector('[data-testid="speech-channel-local"]')?.textContent).toContain(
      '未探测',
    )
    const local = root.querySelector('[data-testid="speech-local"]')
    expect(local?.textContent).toContain('暂无可用模型')
    expect(local?.textContent).not.toContain('加载中')

    await handle.unmount()
    root.remove()
  })

  it('renders localized record headers and keeps error kinds addressable', async () => {
    const appInvoke = vi.fn(async (command: string) => {
      switch (command) {
        case 'speech.settings-get':
          return { settings, hasKey: false }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [{ channel: 'local', available: true }] }
        case 'speech.records-list':
          return [
            {
              id: 'r1',
              createdAt: 1700000000000,
              channel: 'local',
              modelId: 'small',
              audioBytes: 1024,
              textChars: 12,
              elapsedMs: 2400,
              errorKind: 'model-not-installed',
            },
            {
              id: 'r2',
              createdAt: 1700000001000,
              channel: 'local',
              modelId: 'small',
              audioBytes: 2048,
              textChars: 0,
              elapsedMs: 1200,
              errorKind: 'no-speech',
            },
          ]
        default:
          return null
      }
    })
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env({ appInvoke }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    const records = root.querySelector('[data-testid="speech-records"]')
    expect(records?.querySelector('table')).not.toBeNull()
    expect(records?.querySelector('th')?.getAttribute('scope')).toBe('col')
    expect(records?.textContent).toContain('时间')
    expect(records?.textContent).toContain('字节')
    expect(records?.textContent).toContain('model-not-installed')
    expect(records?.textContent).toContain('未检测到语音')
    expect(records?.textContent).not.toContain('no-speech')
    expect(records?.textContent).not.toContain('elapsed')

    const rows = records?.querySelectorAll('tbody tr') ?? []
    expect(rows[0]?.lastElementChild?.classList.contains('speech-record-error')).toBe(true)
    expect(rows[1]?.lastElementChild?.classList.contains('speech-record-muted')).toBe(true)
    expect(rows[1]?.lastElementChild?.classList.contains('speech-record-error')).toBe(false)

    await handle.unmount()
    root.remove()
  })

  it('labels a no-speech job as a neutral outcome instead of a failure', async () => {
    const appInvoke = vi.fn(async (command: string) => {
      switch (command) {
        case 'speech.settings-get':
          return { settings, hasKey: false }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [{ channel: 'local', available: true }] }
        case 'speech.records-list':
          return []
        case 'speech.capture-start':
          return { streamId: 'audio-test' }
        case 'speech.capture-stop':
          return { jobId: 'j1', channel: 'local', modelId: 'small', state: 'running' }
        case 'speech.job-result':
          return {
            jobId: 'j1',
            state: 'failed',
            channel: 'local',
            modelId: 'small',
            elapsedMs: 1200,
            error: { kind: 'no-speech', message: 'no speech detected' },
          }
        default:
          return null
      }
    })
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env({ appInvoke }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    root.querySelector<HTMLButtonElement>('[data-testid="speech-record-start"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    root.querySelector<HTMLButtonElement>('[data-testid="speech-record-stop"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    const job = root.querySelector('[data-testid="speech-job"]')
    expect(job?.textContent).toContain('未检测到语音')
    expect(job?.textContent).not.toContain('失败')
    expect(job?.textContent).not.toContain('no-speech')

    const noSpeech = root.querySelector('[data-testid="speech-job-no-speech"]')
    expect(noSpeech?.textContent).toContain('请靠近麦克风')
    expect(noSpeech?.getAttribute('role')).toBe('status')

    await handle.unmount()
    root.remove()
  })

  it('surfaces validation errors and focuses the invalid endpoint', async () => {
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env())
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    const remote = root.querySelector<HTMLInputElement>('[data-testid="speech-remote-enabled"]')
    if (!remote) throw new Error('remote switch missing')
    remote.checked = true
    remote.dispatchEvent(new Event('change', { bubbles: true }))
    await nextTick()

    root
      .querySelector('form')
      ?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    const error = root.querySelector('[data-testid="speech-form-error"]')
    expect(error?.textContent).toContain('识别端点')
    const endpoint = root.querySelector<HTMLInputElement>('[data-testid="speech-endpoint"]')
    expect(endpoint?.getAttribute('aria-invalid')).toBe('true')
    expect(document.activeElement).toBe(endpoint)

    await handle.unmount()
    root.remove()
  })

  it('renders the xfyun provider fields and readiness', async () => {
    const xfyunSettings = {
      mode: 'auto',
      local: { enabled: true, modelId: 'small', language: 'auto' },
      remote: {
        enabled: true,
        provider: 'xfyun-rtasr',
        endpoint: 'wss://rtasr.xfyun.cn/v1/ws',
        adapter: 'openai-compatible',
        model: 'rtasr',
        xfyun: { language: 'zh' },
      },
    }
    const appInvoke = vi.fn(async (command: string) => {
      switch (command) {
        case 'speech.settings-get':
          return {
            settings: xfyunSettings,
            hasKey: false,
            hasAppId: true,
            hasApiKey: false,
          }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return {
            channels: [
              {
                channel: 'remote',
                available: false,
                provider: 'xfyun-rtasr',
                readiness: 'missing-credentials',
                credentials: { appId: true, apiKey: false },
                clockOk: true,
                lastError: null,
              },
            ],
          }
        case 'speech.records-list':
          return []
        default:
          return null
      }
    })
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env({ appInvoke }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    expect(
      root.querySelector<HTMLInputElement>('[data-testid="speech-provider-xfyun"]')?.checked,
    ).toBe(true)
    expect(root.querySelector('[data-testid="speech-xfyun-appid"]')).not.toBeNull()
    expect(root.querySelector('[data-testid="speech-xfyun-apikey"]')).not.toBeNull()
    expect(root.querySelector('[data-testid="speech-xfyun-apisecret"]')).toBeNull()
    expect(root.querySelector<HTMLInputElement>('[data-testid="speech-endpoint"]')?.value).toBe(
      'wss://rtasr.xfyun.cn/v1/ws',
    )
    expect(root.querySelector('[data-testid="speech-probe-readiness"]')?.textContent).toContain(
      '凭据缺失',
    )

    await handle.unmount()
    root.remove()
  })

  it('replaces the live transcript by seq instead of appending', async () => {
    const xfyunSettings = {
      mode: 'auto',
      local: { enabled: true, modelId: 'small', language: 'auto' },
      remote: {
        enabled: true,
        provider: 'xfyun-rtasr',
        endpoint: 'wss://rtasr.xfyun.cn/v1/ws',
        adapter: 'openai-compatible',
        model: 'rtasr',
        xfyun: { language: 'zh' },
      },
    }
    let pulls = 0
    const appInvoke = vi.fn(async (command: string) => {
      switch (command) {
        case 'speech.settings-get':
          return {
            settings: xfyunSettings,
            hasKey: false,
            hasAppId: true,
            hasApiKey: true,
          }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [] }
        case 'speech.records-list':
          return []
        case 'speech.capture-start':
          return { provider: 'xfyun-rtasr', sessionState: 'streaming' }
        case 'speech.capture-pull':
          pulls += 1
          return pulls === 1
            ? {
                offset: 1280,
                bytes: 1280,
                level: null,
                truncated: false,
                provider: 'xfyun-rtasr',
                sessionState: 'streaming',
                partialText: '今天',
                seq: 1,
              }
            : {
                offset: 2560,
                bytes: 2560,
                level: null,
                truncated: false,
                provider: 'xfyun-rtasr',
                sessionState: 'streaming',
                partialText: '今天天气',
                seq: 2,
              }
        default:
          return null
      }
    })
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env({ appInvoke }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    root.querySelector<HTMLButtonElement>('[data-testid="speech-record-start"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 750))
    await nextTick()

    const live = root.querySelector('[data-testid="speech-partial-text"]')
    expect(live?.textContent?.trim()).toBe('今天天气')
    expect(live?.textContent).not.toContain('今天今天')
    expect(root.querySelector('[data-testid="speech-session-state"]')?.textContent).toContain(
      '识别中',
    )
    expect(root.querySelector('[data-testid="speech-segment-index"]')).toBeNull()

    await handle.unmount()
    root.remove()
  })

  it('maps a clock-unavailable probe to the readiness badge', async () => {
    const xfyunSettings = {
      mode: 'auto',
      local: { enabled: true, modelId: 'small', language: 'auto' },
      remote: {
        enabled: true,
        provider: 'xfyun-rtasr',
        endpoint: 'wss://rtasr.xfyun.cn/v1/ws',
        adapter: 'openai-compatible',
        model: 'rtasr',
        xfyun: { language: 'zh' },
      },
    }
    const appInvoke = vi.fn(async (command: string) => {
      switch (command) {
        case 'speech.settings-get':
          return { settings: xfyunSettings, hasKey: false, hasAppId: true, hasApiKey: true }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return {
            channels: [
              {
                channel: 'remote',
                available: false,
                provider: 'xfyun-rtasr',
                readiness: 'clock-unavailable',
                credentials: { appId: true, apiKey: true },
                clockOk: false,
                lastError: null,
              },
            ],
          }
        case 'speech.records-list':
          return []
        default:
          return null
      }
    })
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env({ appInvoke }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    expect(root.querySelector('[data-testid="speech-probe-readiness"]')?.textContent).toContain(
      '系统时间不可用',
    )

    await handle.unmount()
    root.remove()
  })

  it('shows the partial-incomplete hint for a failed job that kept text', async () => {
    const appInvoke = vi.fn(async (command: string) => {
      switch (command) {
        case 'speech.settings-get':
          return { settings, hasKey: false }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [{ channel: 'local', available: true }] }
        case 'speech.records-list':
          return []
        case 'speech.capture-start':
          return { streamId: 'audio-test' }
        case 'speech.capture-stop':
          return { jobId: 'j1', channel: 'local', modelId: 'small', state: 'running' }
        case 'speech.job-result':
          return {
            jobId: 'j1',
            state: 'failed',
            channel: 'local',
            modelId: 'small',
            partialText: '断了也要留住的文字',
            elapsedMs: 1200,
            error: { kind: 'network', message: 'network error: connection reset' },
          }
        default:
          return null
      }
    })
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env({ appInvoke }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    root.querySelector<HTMLButtonElement>('[data-testid="speech-record-start"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    root.querySelector<HTMLButtonElement>('[data-testid="speech-record-stop"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    const job = root.querySelector('[data-testid="speech-job"]')
    expect(job?.textContent).toContain('失败')
    expect(job?.textContent).toContain('断了也要留住的文字')
    const partial = root.querySelector('[data-testid="speech-partial-incomplete"]')
    expect(partial?.textContent).toContain('部分结果（未完整）')
    expect(partial?.getAttribute('role')).toBe('status')

    await handle.unmount()
    root.remove()
  })
  it('shares the saved OpenAI configuration through a QR code', async () => {
    const share = {
      uri: 'wasmnest://speech-remote/v2/abc',
      provider: 'openai-compatible',
      endpoint: 'https://api.example.com/v1/audio/transcriptions',
      model: 'whisper-1',
      language: 'auto',
      insecureHttp: false,
      generatedAt: 1700000000000,
    }
    const appInvoke = vi.fn(async (command: string) => {
      switch (command) {
        case 'speech.settings-get':
          return {
            settings: {
              mode: 'auto',
              local: { enabled: true, modelId: 'small', language: 'auto' },
              remote: {
                enabled: true,
                provider: 'openai',
                endpoint: 'https://api.example.com/v1/audio/transcriptions',
                adapter: 'openai-compatible',
                model: 'whisper-1',
                xfyun: { language: 'auto' },
              },
            },
            hasKey: true,
          }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [] }
        case 'speech.records-list':
          return []
        case 'speech.share-create':
          return share
        default:
          return null
      }
    })
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env({ appInvoke }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    const create = root.querySelector<HTMLButtonElement>('[data-testid="speech-share-create"]')
    expect(create?.disabled).toBe(false)
    create?.click()
    await nextTick()
    expect(root.querySelector('[data-testid="speech-share-confirm-box"]')).not.toBeNull()

    root.querySelector<HTMLButtonElement>('[data-testid="speech-share-confirm"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    expect(appInvoke).toHaveBeenCalledWith('speech.share-create')
    const qr = root.querySelector('[data-testid="speech-share-qr"]')
    expect(qr?.textContent).toContain('https://api.example.com/v1/audio/transcriptions')
    expect(qr?.textContent).toContain('whisper-1')

    root.querySelector<HTMLButtonElement>('[data-testid="speech-share-close"]')?.click()
    await nextTick()
    expect(root.querySelector('[data-testid="speech-share-qr"]')).toBeNull()

    await handle.unmount()
    root.remove()
  })

  it('blocks sharing until iFlytek credentials are saved', async () => {
    const appInvoke = vi.fn(async (command: string) => {
      switch (command) {
        case 'speech.settings-get':
          return {
            settings: {
              mode: 'auto',
              local: { enabled: true, modelId: 'small', language: 'auto' },
              remote: {
                enabled: true,
                provider: 'xfyun-rtasr',
                endpoint: 'wss://rtasr.xfyun.cn/v1/ws',
                adapter: 'openai-compatible',
                model: 'rtasr',
                xfyun: { language: 'auto' },
              },
            },
            hasKey: false,
          }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [] }
        case 'speech.records-list':
          return []
        default:
          return null
      }
    })
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env({ appInvoke }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    const create = root.querySelector<HTMLButtonElement>('[data-testid="speech-share-create"]')
    expect(create?.disabled).toBe(true)
    expect(root.querySelector('[data-testid="speech-share-blocked"]')?.textContent).toContain(
      '讯飞',
    )
    expect(appInvoke).not.toHaveBeenCalledWith('speech.share-create')

    await handle.unmount()
    root.remove()
  })

  it('shares the saved iFlytek configuration through a QR code', async () => {
    const share = {
      uri: 'wasmnest://speech-remote/v2/xfyun',
      provider: 'xfyun-rtasr',
      endpoint: 'ws://rtasr.xfyun.cn/v1/ws',
      model: 'rtasr',
      language: 'auto',
      insecureHttp: false,
      generatedAt: 1700000000000,
    }
    const appInvoke = vi.fn(async (command: string) => {
      switch (command) {
        case 'speech.settings-get':
          return {
            settings: {
              mode: 'auto',
              local: { enabled: true, modelId: 'small', language: 'auto' },
              remote: {
                enabled: true,
                provider: 'xfyun-rtasr',
                endpoint: 'wss://rtasr.xfyun.cn/v1/ws',
                adapter: 'openai-compatible',
                model: 'rtasr',
                xfyun: { language: 'auto' },
              },
            },
            hasKey: false,
            hasAppId: true,
            hasApiKey: true,
          }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [] }
        case 'speech.records-list':
          return []
        case 'speech.share-create':
          return share
        default:
          return null
      }
    })
    const root = document.createElement('div')
    document.body.append(root)
    const handle = await mountApp(root, env({ appInvoke }))
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    const create = root.querySelector<HTMLButtonElement>('[data-testid="speech-share-create"]')
    expect(create?.disabled).toBe(false)
    create?.click()
    await nextTick()
    expect(root.querySelector('[data-testid="speech-share-confirm-box"]')).not.toBeNull()

    root.querySelector<HTMLButtonElement>('[data-testid="speech-share-confirm"]')?.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    await nextTick()

    expect(appInvoke).toHaveBeenCalledWith('speech.share-create')
    const qr = root.querySelector('[data-testid="speech-share-qr"]')
    expect(qr?.textContent).toContain('讯飞')
    expect(qr?.textContent).toContain('ws://rtasr.xfyun.cn/v1/ws')

    await handle.unmount()
    root.remove()
  })
})
