import { describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import SettingsPanel from '../components/SettingsPanel.vue'
import type { QuotaStatus } from '../types'

const STATUS: QuotaStatus = {
  newToday: 12,
  ingestLimit: 200,
  droppedToday: 3,
  windowHours: 24,
}

function context(): PluginContext {
  return {
    i18n: {
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}|${JSON.stringify(params)}` : key,
      getI18n: () => ({}),
    },
    commands: {
      execute: vi.fn(async (command: string) => {
        if (command === 'news.list-sources') return { sources: [] }
        if (command === 'news.list-circles') return { circles: [] }
        if (command === 'news.list-credentials') return { credentials: [] }
        if (command === 'news.get-settings') {
          return {
            aiEnabled: false,
            aiBaseUrl: '',
            aiModel: '',
            aiApiKeyTail: '',
            aiApiKeyLen: 0,
            readerEnabled: true,
          }
        }
        if (command === 'news.list-fetch-log') return { entries: [] }
        if (command === 'news.reader-stats') {
          return { cachedCount: 0, cachedBytes: 0, archivedCount: 0, archivedBytes: 0 }
        }
        return {}
      }),
    },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
    storage: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
      flush: async () => {},
    },
  } as unknown as PluginContext
}

async function mountDataTab(quotaStatus: QuotaStatus | null, statusError: string | null) {
  const wrapper = mount(SettingsPanel, {
    props: {
      version: '0.0.1',
      readerEnabled: true,
      quotaStatus,
      quotaStatusError: statusError,
    },
    global: { provide: { pluginContext: context() } },
  })
  await flushPromises()
  await wrapper.get('[data-testid="news-settings-tab-data"]').trigger('click')
  await flushPromises()
  return wrapper
}

describe('SettingsPanel quota section', () => {
  it('数据页展示只读配额计数，不提供输入控件', async () => {
    const wrapper = await mountDataTab(STATUS, null)
    const section = wrapper.get('[data-testid="news-quota-settings"]')
    expect(section.text()).toContain('12')
    expect(section.text()).toContain('200')
    expect(section.text()).toContain('3')
    expect(section.text()).toContain('news.quota.readonlyHint')
    expect(section.findAll('input')).toHaveLength(0)
    expect(section.findAll('select')).toHaveLength(0)
    expect(section.findAll('button')).toHaveLength(0)
  })

  it('统计不可用时展示不可用文案而不是 0', async () => {
    const wrapper = await mountDataTab(null, 'storage.failed: db closed')
    const section = wrapper.get('[data-testid="news-quota-settings"]')
    expect(section.find('[data-news-quota-settings-unavailable]').exists()).toBe(true)
    expect(section.text()).toContain('news.quota.unavailable')
    expect(section.text()).not.toContain('0/200')
  })
})