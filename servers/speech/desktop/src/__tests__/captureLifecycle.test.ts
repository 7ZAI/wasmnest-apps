import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mountApp, type AppMountEnv } from '../entry'

const settings = {
  mode: 'auto',
  local: { enabled: true, modelId: 'small', language: 'auto' },
  remote: { enabled: false, endpoint: '', adapter: 'openai-compatible', model: 'whisper-1' },
}

function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((settle) => {
    resolve = settle
  })
  return { promise, resolve }
}

function createEnv(appInvoke: AppMountEnv['appInvoke']): AppMountEnv {
  return {
    appId: 'com.wasmnest.speech',
    mountContract: '1',
    invoke: vi.fn(),
    appInvoke,
    appStorageGet: vi.fn(async () => undefined),
    locale: 'zh-CN',
    theme: 'light',
    initialRoute: '',
  }
}

async function mountWith(invoke: (command: string, ...args: unknown[]) => Promise<unknown>) {
  const root = document.createElement('div')
  document.body.append(root)
  const appInvoke = vi.fn(invoke)
  const handle = await mountApp(root, createEnv(appInvoke as AppMountEnv['appInvoke']))
  await settle()
  return { root, appInvoke, handle }
}

async function settle() {
  if (vi.isFakeTimers()) {
    await vi.advanceTimersByTimeAsync(0)
  } else {
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await nextTick()
}

afterEach(() => {
  vi.useRealTimers()
  document.body.replaceChildren()
})

describe('speech capture lifecycle', () => {
  it('aborts a late start after unmount without creating a polling timer', async () => {
    vi.useFakeTimers()
    const start = deferred<unknown>()
    const { root, appInvoke, handle } = await mountWith(async (command) => {
      switch (command) {
        case 'speech.settings-get':
          return { settings, hasKey: false }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [] }
        case 'speech.records-list':
          return []
        case 'speech.capture-start':
          return start.promise
        default:
          return null
      }
    })

    root.querySelector<HTMLButtonElement>('[data-testid="speech-record-start"]')?.click()
    const timersBeforeStart = vi.getTimerCount()
    expect(appInvoke).toHaveBeenCalledWith('speech.capture-start')
    await handle.unmount()
    start.resolve({ provider: 'local', sessionState: 'streaming' })
    await settle()

    expect(appInvoke).toHaveBeenCalledWith('speech.capture-abort')
    expect(vi.getTimerCount()).toBe(timersBeforeStart)
    expect(root.querySelector('[data-testid="speech-record-stop"]')).toBeNull()
  })

  it('does not overlap capture pulls while a previous pull is pending', async () => {
    vi.useFakeTimers()
    const firstPull = deferred<unknown>()
    let pulls = 0
    const { root, appInvoke, handle } = await mountWith(async (command) => {
      switch (command) {
        case 'speech.settings-get':
          return { settings, hasKey: false }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [] }
        case 'speech.records-list':
          return []
        case 'speech.capture-start':
          return { provider: 'local', sessionState: 'streaming' }
        case 'speech.capture-pull':
          pulls += 1
          if (pulls === 1) return firstPull.promise
          return {
            offset: 1280,
            bytes: 1280,
            level: null,
            truncated: false,
            provider: 'local',
            sessionState: 'streaming',
          }
        default:
          return null
      }
    })

    root.querySelector<HTMLButtonElement>('[data-testid="speech-record-start"]')?.click()
    await settle()
    await vi.advanceTimersByTimeAsync(1_000)
    expect(pulls).toBe(1)

    firstPull.resolve({
      offset: 1280,
      bytes: 1280,
      level: null,
      truncated: false,
      provider: 'local',
      sessionState: 'streaming',
    })
    await settle()
    await vi.advanceTimersByTimeAsync(250)
    expect(pulls).toBe(2)

    await handle.unmount()
    expect(appInvoke).toHaveBeenCalledWith('speech.capture-abort')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('keeps complete job metadata when the soft limit finishes recording', async () => {
    vi.useFakeTimers()
    const finished = {
      jobId: 'j-auto',
      state: 'completed',
      channel: 'remote',
      provider: 'xfyun-rtasr',
      modelId: 'rtasr',
      language: 'zh',
      text: '自动收尾的转写',
      elapsedMs: 4321,
      audioBytes: 8192,
    }
    const { root, handle } = await mountWith(async (command) => {
      switch (command) {
        case 'speech.settings-get':
          return { settings, hasKey: false }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [] }
        case 'speech.records-list':
          return []
        case 'speech.capture-start':
          return { provider: 'xfyun-rtasr', sessionState: 'streaming' }
        case 'speech.capture-pull':
          return { offset: 8192, bytes: 8192, level: null, truncated: false, ...finished, autoFinished: true }
        case 'speech.job-result':
          return finished
        default:
          return null
      }
    })

    root.querySelector<HTMLButtonElement>('[data-testid="speech-record-start"]')?.click()
    await settle()
    await vi.advanceTimersByTimeAsync(250)
    await settle()

    const job = root.querySelector('[data-testid="speech-job"]')
    expect(job?.textContent).toContain('rtasr')
    expect(job?.textContent).toContain('讯飞')
    expect(job?.textContent).toContain('4.3')
    expect(job?.textContent).toContain('自动收尾的转写')
    expect(job?.textContent).not.toContain('NaN')
    expect(root.querySelector('[data-testid="speech-record-stop"]')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    await handle.unmount()
  })

  it('fails visibly instead of rendering an incomplete auto-finished job', async () => {
    vi.useFakeTimers()
    const { root, handle } = await mountWith(async (command) => {
      switch (command) {
        case 'speech.settings-get':
          return { settings, hasKey: false }
        case 'speech.models-list':
          return { models: [] }
        case 'speech.channels-probe':
          return { channels: [] }
        case 'speech.records-list':
          return []
        case 'speech.capture-start':
          return { provider: 'local', sessionState: 'streaming' }
        case 'speech.capture-pull':
          return {
            offset: 1280,
            bytes: 1280,
            level: null,
            truncated: false,
            jobId: 'j-incomplete',
            state: 'completed',
            autoFinished: true,
          }
        default:
          return null
      }
    })

    root.querySelector<HTMLButtonElement>('[data-testid="speech-record-start"]')?.click()
    await settle()
    await vi.advanceTimersByTimeAsync(250)
    await settle()

    expect(root.querySelector('[data-testid="speech-error"]')?.textContent).toContain(
      'incomplete job metadata',
    )
    expect(root.querySelector('[data-testid="speech-job"]')).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    await handle.unmount()
  })

  it('marks required remote credentials and connects xfyun errors to the focused field', async () => {
    const { root, handle } = await mountWith(async (command) => {
      switch (command) {
        case 'speech.settings-get':
          return {
            settings: {
              ...settings,
              remote: {
                ...settings.remote,
                enabled: true,
                endpoint: 'https://api.example.com/v1/audio/transcriptions',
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

    root.querySelector<HTMLInputElement>('[data-testid="speech-provider-xfyun"]')?.click()
    await nextTick()
    const form = root.querySelector('form')
    const appId = root.querySelector<HTMLInputElement>('[data-testid="speech-xfyun-appid"]')
    const endpoint = root.querySelector<HTMLInputElement>('[data-testid="speech-endpoint"]')
    expect(form?.hasAttribute('novalidate')).toBe(true)
    expect(endpoint?.required).toBe(true)
    expect(appId?.required).toBe(true)

    form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await settle()

    expect(root.querySelector('[data-testid="speech-form-error"]')?.getAttribute('role')).toBe('alert')
    expect(appId?.getAttribute('aria-invalid')).toBe('true')
    expect(appId?.getAttribute('aria-describedby')).toBe('speech-xfyun-appid-error')
    expect(document.activeElement).toBe(appId)

    await handle.unmount()
  })
})
