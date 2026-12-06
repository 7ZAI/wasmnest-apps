import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { mountApp, mountPreview, type AppMountEnv } from '../entry'

function settingsView() {
  return {
    settings: {
      mode: 'auto',
      local: { enabled: true, endpoint: '', model: '' },
      remote: { enabled: false, provider: 'qwen', endpoint: '', model: '', maxTokens: 1024 },
    },
    hasLocalKey: false,
    hasRemoteKey: false,
    providers: [
      {
        id: 'qwen',
        name: '阿里云百炼 · 通义千问 VL',
        endpoint:
          'https://dashscope.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation',
        model: 'qwen-vl-max-latest',
      },
    ],
    limits: { maxImageBytes: 8 * 1024 * 1024, maxPromptChars: 4096 },
  }
}

function probeView() {
  return {
    channels: [
      {
        channel: 'local',
        available: true,
        endpoint: 'http://127.0.0.1:11434/api/chat',
        model: 'qwen2.5vl:7b',
        hasKey: false,
      },
      { channel: 'remote', available: false, readiness: 'not-enabled', provider: 'qwen' },
    ],
  }
}

function env(overrides: Record<string, unknown> = {}): AppMountEnv {
  return {
    appId: 'com.wasmnest.vision',
    mountContract: '1',
    invoke: async () => ({}),
    appInvoke: async (command: string) => {
      switch (command) {
        case 'vision.settings-get':
          return settingsView()
        case 'vision.channels-probe':
          return probeView()
        case 'vision.records-list':
          return []
        default:
          return {}
      }
    },
    appStorageGet: async () => undefined,
    locale: 'zh-CN',
    theme: 'light',
    initialRoute: '/',
    ...overrides,
  } as unknown as AppMountEnv
}

async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await nextTick()
    await Promise.resolve()
  }
}

describe('vision desktop entry', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('mounts the service page with the shell contract', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = await mountApp(root, env())
    await flush()
    expect(root.querySelector('[data-testid="vision-page"]')).not.toBeNull()
    expect(root.textContent).toContain('图像识别')
    expect(root.querySelector('[data-testid="vision-local-card"]')).not.toBeNull()
    expect(root.querySelector('[data-testid="vision-remote-card"]')).not.toBeNull()
    await handle.unmount()
  })

  it('switches locale through the handle', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = await mountApp(root, env())
    await flush()
    handle.setLocale?.('en')
    await flush()
    expect(root.textContent).toContain('Image Recognition')
    await handle.unmount()
  })

  it('mounts the preview card from stored settings', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = mountPreview(root, {
      appId: 'com.wasmnest.vision',
      appInvoke: async () => ({}),
      appStorageGet: async () => settingsView().settings,
      locale: 'zh-CN',
      theme: 'light',
    } as unknown as Parameters<typeof mountPreview>[1])
    await flush()
    expect(root.querySelector('[data-testid="vision-preview"]')).not.toBeNull()
    expect(root.textContent).toContain('图像识别')
    await handle.unmount()
  })

  it('reports load failures without crashing the page', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = await mountApp(
      root,
      env({
        appInvoke: async (command: string) => {
          if (command === 'vision.settings-get') throw new Error('auth-failed: nope')
          return {}
        },
      }),
    )
    await flush()
    expect(root.querySelector('[data-testid="vision-error"]')?.textContent).toContain('鉴权失败')
    await handle.unmount()
  })

  it('keeps the mount handle shape stable', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = await mountApp(root, env())
    expect(typeof handle.unmount).toBe('function')
    expect(typeof handle.setLocale).toBe('function')
    expect(typeof handle.setRoute).toBe('function')
    await handle.unmount()
  })

  it('unmounts cleanly', async () => {
    const root = document.createElement('div')
    document.body.appendChild(root)
    const handle = await mountApp(root, env())
    await flush()
    await handle.unmount()
    expect(root.innerHTML).toBe('')
  })
})
