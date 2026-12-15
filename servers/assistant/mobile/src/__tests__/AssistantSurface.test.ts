/**
 * Nest 移动运行面包装单测
 *
 * 覆盖壳装配与命令 / 事件接线：挂载后初始化本地加密密钥（经宿主
 * commands.execute）并直接进会话页（ChatView），无口令门；事件订阅绑定
 * `context.events.on`；失败路径点名原因。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { createI18n } from 'vue-i18n'
import AssistantSurface from '../components/AssistantSurface.vue'
import { messages } from '../i18n'
import manifest from '../../plugin.json'
import { ASSISTANT_PLUGIN_ID } from '@nest-shared/types'

const NAMESPACE = 'com.wasmnest.assistant'

/** 测试用 i18n：与宿主注册口径一致（插件 ID 前缀的扁平 key） */
function makeI18n(locale = 'zh-CN') {
  const prefixed: Record<string, string> = {}
  for (const [key, value] of Object.entries(messages['zh-CN'])) {
    prefixed[`${NAMESPACE}.${key}`] = value
  }
  const enPrefixed: Record<string, string> = {}
  for (const [key, value] of Object.entries(messages.en)) {
    enPrefixed[`${NAMESPACE}.${key}`] = value
  }
  return createI18n({
    legacy: false,
    locale,
    fallbackLocale: 'zh-CN',
    messages: { 'zh-CN': prefixed, en: enPrefixed },
  })
}

const mounted: VueWrapper[] = []

afterEach(() => {
  while (mounted.length > 0) mounted.pop()?.unmount()
  vi.restoreAllMocks()
})

type BackHandler = (payload: { canGoBack: boolean }) => boolean | void

interface FakeContext {
  id: string
  commands: { execute: (command: string, ...args: unknown[]) => Promise<unknown> }
  events: { on: (event: string, handler: (payload: unknown) => void) => { dispose: () => void } }
  apps?: {
    list: () => Promise<unknown[]>
    invoke: (appId: string, command: string, args?: unknown) => Promise<unknown>
    open: (appId: string) => Promise<void>
  }
  ui: {
    onBackPressed: (handler: BackHandler) => { dispose: () => void }
  }
}

function mountSurface(
  execute: (command: string, ...args: unknown[]) => Promise<unknown>,
  events?: FakeContext['events'],
  apps?: FakeContext['apps'],
  ui?: FakeContext['ui'],
) {
  const context: FakeContext = {
    id: NAMESPACE,
    commands: { execute },
    events: events ?? { on: () => ({ dispose: () => {} }) },
    apps,
    ui: ui ?? { onBackPressed: () => ({ dispose: () => {} }) },
  }
  const wrapper = mount(AssistantSurface, {
    global: {
      plugins: [makeI18n()],
      provide: { pluginContext: context },
    },
  })
  mounted.push(wrapper)
  return wrapper
}

function okExecute() {
  return vi.fn(async (command: string) => {
    if (command === 'assistant.crypto-init') return { ok: true }
    if (command === 'assistant.providers-list') return { providers: [] }
    if (command === 'assistant.conversations-list') return { conversations: [] }
    return {}
  })
}

describe('AssistantSurface（移动运行面接线）', () => {
  it('挂载后直接进会话页：初始化本地加密密钥并拉供应商，无口令门', async () => {
    const execute = okExecute()
    const wrapper = mountSurface(execute)

    await flushPromises()

    expect(execute).toHaveBeenCalledWith('assistant.crypto-init', {
      key: expect.any(String),
      ts: expect.any(String),
    })
    expect(wrapper.find('[data-testid="nest-chat"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="nest-vault"]').exists()).toBe(false)
    expect(execute.mock.calls.map((c) => c[0])).toContain('assistant.providers-list')
  })

  it('宿主注入应用调用桥时渲染语音入口（移动端语音由语音服务跨应用转写）', async () => {
    const execute = okExecute()
    const wrapper = mountSurface(execute, undefined, {
      list: async () => [],
      invoke: async () => ({}),
      open: async () => undefined,
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="nest-composer-mic"]').exists()).toBe(true)
  })

  it('密钥初始化失败：显性报错，点名原因', async () => {
    const execute = vi.fn(async (_command: string) => {
      throw new Error('key store unavailable')
    })
    const wrapper = mountSurface(execute)

    await flushPromises()

    const errorEl = wrapper.find('[data-testid="nest-composer-error"]')
    expect(errorEl.text()).toContain('key store unavailable')
    expect(execute.mock.calls.map((c) => c[0])).not.toContain('assistant.providers-list')
  })

  it('供应商保存失败在面板内报错并保留草稿，重试成功后清空', async () => {
    let failSave = true
    const provider = {
      id: 'prov-retry',
      name: 'Retry provider',
      apiStyle: 'openai-compatible',
      baseUrl: 'https://example.test/v1',
      model: 'gpt-test',
      isDefault: true,
    }
    const execute = vi.fn(async (command: string) => {
      if (command === 'assistant.crypto-init') return { ok: true }
      if (command === 'assistant.providers-list') {
        return { providers: failSave ? [] : [provider] }
      }
      if (command === 'assistant.conversations-list') return { conversations: [] }
      if (command === 'assistant.providers-upsert') {
        if (failSave) throw new Error('provider store unavailable')
        return { ok: true }
      }
      if (command === 'assistant.vault-set-secret') return { ok: true }
      if (command === 'assistant.vault-get-secret') return { value: 'sk-test' }
      return {}
    })
    const wrapper = mountSurface(execute)
    await flushPromises()
    await wrapper.find('[data-testid="nest-open-settings"]').trigger('click')

    await wrapper.find('[data-testid="nest-provider-name"]').setValue(provider.name)
    await wrapper.find('[data-testid="nest-provider-baseurl"]').setValue(provider.baseUrl)
    await wrapper.find('[data-testid="nest-provider-model"]').setValue(provider.model)
    await wrapper.find('[data-testid="nest-provider-apikey"]').setValue('sk-draft-secret')
    await wrapper.find('.nest-settings__form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[data-testid="nest-settings-error"]').text()).toContain(
      'provider store unavailable',
    )
    expect(
      (wrapper.find('[data-testid="nest-provider-name"]').element as HTMLInputElement).value,
    ).toBe(provider.name)
    expect(
      (wrapper.find('[data-testid="nest-provider-apikey"]').element as HTMLInputElement).value,
    ).toBe('sk-draft-secret')
    expect(
      wrapper.find('[data-testid="nest-provider-save"]').attributes('disabled'),
    ).toBeUndefined()

    failSave = false
    await wrapper.find('.nest-settings__form').trigger('submit')
    await flushPromises()

    expect(wrapper.find('[data-testid="nest-settings-error"]').exists()).toBe(false)
    expect(
      (wrapper.find('[data-testid="nest-provider-name"]').element as HTMLInputElement).value,
    ).toBe('')
    expect(wrapper.find('[data-testid="nest-provider-item"]').text()).toContain(provider.name)
  })

  it('事件订阅绑定 context.events.on：发送消息后订阅流通道并渲染流式回复', async () => {
    const handlers: Array<{ event: string; handler: (payload: unknown) => void }> = []
    const on = vi.fn((event: string, handler: (payload: unknown) => void) => {
      handlers.push({ event, handler })
      return { dispose: vi.fn() }
    })
    const execute = vi.fn(async (command: string) => {
      switch (command) {
        case 'assistant.crypto-init':
          return { ok: true }
        case 'assistant.providers-list':
          return {
            providers: [
              {
                id: 'p1',
                name: 'Test',
                apiStyle: 'openai-compatible',
                baseUrl: 'https://example.test/v1',
                model: 'm1',
                isDefault: true,
              },
            ],
          }
        case 'assistant.vault-get-secret':
          return { key: 'provider:p1', value: 'sk-test' }
        case 'assistant.chat-stream':
          return { streamId: 's1', streamEvent: 'assistant:stream:s1' }
        case 'assistant.conversations-list':
          return { conversations: [] }
        case 'assistant.conversations-create':
          return { ok: true, id: 'c1' }
        case 'assistant.messages-append':
          return { ok: true }
        default:
          return {}
      }
    })
    const wrapper = mountSurface(execute, { on })
    await flushPromises()

    await wrapper.find('[data-testid="nest-composer-input"]').setValue('你好')
    await wrapper.find('[data-testid="nest-composer-send"]').trigger('click')
    await flushPromises()

    const streamSub = handlers.find((h) => h.event === 'assistant:stream:s1')
    expect(streamSub).toBeTruthy()

    streamSub!.handler({
      chunk: 'data: {"choices":[{"delta":{"content":"你"}}]}\n\n',
      done: false,
    })
    streamSub!.handler({
      chunk: 'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
      done: false,
    })
    await flushPromises()
    expect(wrapper.find('[data-testid="nest-msg-assistant"]').text()).toContain('你')

    streamSub!.handler({ done: true })
    await flushPromises()
    expect(wrapper.find('[data-testid="nest-msg-assistant"]').text()).toContain('你好')
    expect(wrapper.find('[data-testid="nest-composer-send"]').exists()).toBe(true)
  })

  it('Android 系统返回键：先关闭应用内设置抽屉，栈空交回宿主', async () => {
    let handler: BackHandler | undefined
    const ui = {
      onBackPressed: vi.fn((next: BackHandler) => {
        handler = next
        return { dispose: vi.fn() }
      }),
    }
    const wrapper = mountSurface(okExecute(), undefined, undefined, ui)
    await flushPromises()

    await wrapper.find('[data-testid="nest-open-settings"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="nest-settings-layer"]').exists()).toBe(true)

    expect(handler?.({ canGoBack: false })).toBe(true)
    await flushPromises()
    expect(wrapper.find('[data-testid="nest-settings-layer"]').exists()).toBe(false)
    expect(handler?.({ canGoBack: false })).toBe(false)
  })

  it('移动清单声明 ui:back 以接管系统返回键', () => {
    expect(manifest.permissions).toContain('ui:back')
  })
})
