import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { encodeProviderShare, type AssistantProviderShare } from '@nest-shared/provider-share'
import ScanPanel from '@qr-scanner/ScanPanel.vue'
import ProviderImportPanel from '../components/ProviderImportPanel.vue'

const importProviderShare = vi.fn(async () => {
  throw new Error('vault-set-secret failed')
})

vi.mock('../composables/providerImport', () => ({
  importProviderShare: (...args: unknown[]) => importProviderShare(...args),
}))

const SHARE: AssistantProviderShare = {
  provider: {
    id: 'prov-1',
    name: 'OpenAI',
    apiStyle: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  apiKey: 'sk-test-12345678',
  generatedAt: 0,
}

const t = (key: string, params?: Record<string, unknown>) =>
  params ? `${key}:${JSON.stringify(params)}` : key

describe('ProviderImportPanel（设置页导入入口）', () => {
  it('导入失败时显示错误且不显示成功提示，providers 不作为根节点 attribute', async () => {
    const wrapper = mount(ProviderImportPanel, {
      props: { invoke: vi.fn() as never, t, providers: [] },
    })

    expect(wrapper.attributes('providers')).toBeUndefined()

    await wrapper.find('[data-testid="nest-provider-import-scan"]').trigger('click')
    const dialog = wrapper.find('[data-testid="nest-provider-scan"]')
    expect(dialog.attributes('role')).toBe('dialog')
    expect(dialog.attributes('aria-modal')).toBe('true')
    wrapper
      .findComponent(ScanPanel)
      .vm.$emit('decoded', encodeProviderShare(SHARE.provider, SHARE.apiKey))
    await flushPromises()
    expect(wrapper.find('[data-testid="nest-provider-import-preview"]').exists()).toBe(true)

    await wrapper.find('[data-testid="nest-provider-import-confirm"]').trigger('click')
    await flushPromises()

    const error = wrapper.find('[data-testid="nest-provider-import-error"]')
    expect(error.exists()).toBe(true)
    expect(error.text()).toContain('vault-set-secret failed')
    expect(wrapper.find('[data-testid="nest-provider-imported"]').exists()).toBe(false)
    expect(importProviderShare).toHaveBeenCalledTimes(1)
  })
})
