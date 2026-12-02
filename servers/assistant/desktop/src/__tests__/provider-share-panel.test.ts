import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import ProviderSharePanel from '../components/ProviderSharePanel.vue'
import type { ProviderRecord } from '@nest-shared/types'

const qr = vi.hoisted(() => ({
  create: vi.fn(() => ({ modules: { size: 21, data: new Uint8Array() } })),
  toCanvas: vi.fn(async () => undefined),
}))

vi.mock('qrcode', () => ({
  default: {
    create: qr.create,
    toCanvas: qr.toCanvas,
  },
}))

const PROVIDER: ProviderRecord = {
  id: 'prov-1',
  name: 'OpenAI',
  apiStyle: 'openai-compatible',
  baseUrl: 'https://api.openai.com/v1',
  model: 'gpt-4o-mini',
  isDefault: true,
}

const t = (key: string): string => key

function makeInvoke(secret = 'sk-test-12345678') {
  return vi.fn(async (command: string) => {
    if (command === 'assistant.vault-get-secret') return { value: secret }
    return {}
  })
}

beforeEach(() => {
  qr.create.mockClear()
  qr.toCanvas.mockClear()
  Object.defineProperty(HTMLCanvasElement.prototype, 'getContext', {
    configurable: true,
    value: vi.fn(() => ({})),
  })
})

describe('ProviderSharePanel（桌面分享供应商配置）', () => {
  it('先风险确认，确认后才读取密钥并生成二维码', async () => {
    const invoke = makeInvoke()
    const wrapper = mount(ProviderSharePanel, {
      props: { invoke: invoke as never, t, providers: [PROVIDER] },
    })

    await wrapper.find('[data-testid="nest-provider-share-create"]').trigger('click')
    expect(wrapper.find('[data-testid="nest-provider-share-confirm-box"]').exists()).toBe(true)
    expect(invoke).not.toHaveBeenCalled()

    await wrapper.find('[data-testid="nest-provider-share-confirm"]').trigger('click')
    await flushPromises()

    expect(invoke).toHaveBeenCalledWith('assistant.vault-get-secret', {
      key: 'provider:prov-1',
    })
    expect(wrapper.find('[data-testid="nest-provider-share-qr"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('OpenAI')
    expect(wrapper.text()).toContain('https://api.openai.com/v1')
    expect(qr.toCanvas).toHaveBeenCalled()
  })

  it('没有供应商时禁用分享并给出原因', () => {
    const wrapper = mount(ProviderSharePanel, {
      props: { invoke: makeInvoke() as never, t, providers: [] },
    })

    expect(wrapper.find('[data-testid="nest-provider-share-blocked"]').exists()).toBe(true)
    expect(
      (wrapper.find('[data-testid="nest-provider-share-create"]').element as HTMLButtonElement)
        .disabled,
    ).toBe(true)
  })

  it('二维码 60 秒后自动隐藏，关闭按钮立即清除', async () => {
    vi.useFakeTimers()
    try {
      const wrapper = mount(ProviderSharePanel, {
        props: { invoke: makeInvoke() as never, t, providers: [PROVIDER] },
      })

      await wrapper.find('[data-testid="nest-provider-share-create"]').trigger('click')
      await wrapper.find('[data-testid="nest-provider-share-confirm"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="nest-provider-share-qr"]').exists()).toBe(true)

      vi.advanceTimersByTime(59_000)
      await nextTick()
      expect(wrapper.find('[data-testid="nest-provider-share-qr"]').exists()).toBe(true)

      vi.advanceTimersByTime(1_000)
      await nextTick()
      expect(wrapper.find('[data-testid="nest-provider-share-qr"]').exists()).toBe(false)

      await wrapper.find('[data-testid="nest-provider-share-create"]').trigger('click')
      await wrapper.find('[data-testid="nest-provider-share-confirm"]').trigger('click')
      await flushPromises()
      expect(wrapper.find('[data-testid="nest-provider-share-qr"]').exists()).toBe(true)

      await wrapper.find('[data-testid="nest-provider-share-close"]').trigger('click')
      expect(wrapper.find('[data-testid="nest-provider-share-qr"]').exists()).toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('读取密钥失败时显性报错，不生成二维码', async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === 'assistant.vault-get-secret') throw new Error('保险库读取失败')
      return {}
    })
    const wrapper = mount(ProviderSharePanel, {
      props: { invoke: invoke as never, t, providers: [PROVIDER] },
    })

    await wrapper.find('[data-testid="nest-provider-share-create"]').trigger('click')
    await wrapper.find('[data-testid="nest-provider-share-confirm"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="nest-provider-share-error"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="nest-provider-share-qr"]').exists()).toBe(false)
  })
})
