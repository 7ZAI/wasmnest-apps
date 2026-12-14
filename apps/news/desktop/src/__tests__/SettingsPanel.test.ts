import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import SettingsPanel from '../components/SettingsPanel.vue'
import type { NewsCircle, NewsSource, QuotaStatus } from '../types'

const STATUS: QuotaStatus = {
  newToday: 12,
  ingestLimit: 200,
  droppedToday: 3,
  windowHours: 24,
}

function context(): { ctx: PluginContext; execute: ReturnType<typeof vi.fn> } {
  const execute = vi.fn(async (command: string) => {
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
        refreshIntervalMinutes: 15,
        quota: {
          ingestDailyLimit: 200,
          todayTotalLimit: 100,
          perCircleLimit: 40,
          perSourceLimit: 15,

        },
      }
    }
    if (command === 'news.list-fetch-log') return { entries: [] }
    if (command === 'news.reader-stats') {
      return { cachedCount: 0, cachedBytes: 0, archivedCount: 0, archivedBytes: 0 }
    }
    return {}
  })
  const ctx = {
    i18n: {
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}|${JSON.stringify(params)}` : key,
      getI18n: () => ({}),
    },
    commands: { execute },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
    storage: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
      flush: async () => {},
    },
  } as unknown as PluginContext
  return { ctx, execute }
}

const SOURCES: NewsSource[] = [
  {
    id: 's1',
    name: 'Alpha Feed',
    kind: 'rss',
    url: 'https://example.com/a.xml',
    weight: 1,
    enabled: true,
    experimental: false,
    hasCredential: false,
    state: { failCount: 0 },
  },
  {
    id: 's2',
    name: 'Beta Feed',
    kind: 'rss',
    url: 'https://example.com/b.xml',
    weight: 1.4,
    enabled: true,
    experimental: false,
    hasCredential: false,
    state: { failCount: 0 },
  },
]

const CIRCLES: NewsCircle[] = [
  { id: 'c1', name: '科技', weight: 1, sortOrder: 0, createdAt: 0, sourceCount: 0 },
  { id: 'c2', name: '财经', weight: 1.5, sortOrder: 1, createdAt: 0, sourceCount: 1 },
]

function sourceContext(sources: NewsSource[], circles: NewsCircle[] = []) {
  const execute = vi.fn(async (command: string) => {
    if (command === 'news.list-sources') return { sources }
    if (command === 'news.list-circles') return { circles }
    if (command === 'news.list-credentials') return { credentials: [] }
    if (command === 'news.get-settings') {
      return {
        aiEnabled: false,
        aiBaseUrl: '',
        aiModel: '',
        aiApiKeyTail: '',
        aiApiKeyLen: 0,
        readerEnabled: true,
        refreshIntervalMinutes: 15,
      }
    }
    if (command === 'news.list-fetch-log') return { entries: [] }
    if (command === 'news.reader-stats') {
      return { cachedCount: 0, cachedBytes: 0, archivedCount: 0, archivedBytes: 0 }
    }
    return {}
  })
  const context = {
    i18n: {
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}|${JSON.stringify(params)}` : key,
      getI18n: () => ({}),
    },
    commands: { execute },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
    storage: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
      flush: async () => {},
    },
  } as unknown as PluginContext
  return { context, execute }
}

function byTestId(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
}

async function mountSourceTab(sources: NewsSource[], circles: NewsCircle[] = []) {
  const { context: ctx, execute } = sourceContext(sources, circles)
  const wrapper = mount(SettingsPanel, {
    props: { version: '0.0.1', readerEnabled: true },
    global: { provide: { pluginContext: ctx } },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, execute }
}

afterEach(() => {
  document.body.innerHTML = ''
})

async function mountDataTab(quotaStatus: QuotaStatus | null, statusError: string | null) {
  const { ctx, execute } = context()
  const wrapper = mount(SettingsPanel, {
    props: {
      version: '0.0.1',
      readerEnabled: true,
      quotaStatus,
      quotaStatusError: statusError,
    },
    global: { provide: { pluginContext: ctx } },
  })
  await flushPromises()
  await wrapper.get('[data-testid="news-settings-tab-data"]').trigger('click')
  await flushPromises()
  return { wrapper, execute }
}

describe('SettingsPanel quota section', () => {
  it('数据页展示配额输入与当前用量，默认值来自设置', async () => {
    const { wrapper } = await mountDataTab(STATUS, null)
    const section = wrapper.get('[data-testid="news-quota-settings"]')
    expect(section.text()).toContain('12')
    expect(section.text()).toContain('200')
    expect(section.text()).toContain('3')
    const inputs = section.findAll<HTMLInputElement>('input[type="number"]')
    expect(inputs.map((input) => input.element.value)).toEqual([
      '200',
      '100',
      '40',
      '15',

    ])
  })

  it('修改配额后提交完整对象', async () => {
    const { wrapper, execute } = await mountDataTab(STATUS, null)
    const section = wrapper.get('[data-testid="news-quota-settings"]')
    await section.get('[data-testid="news-quota-ingestDailyLimit"]').setValue('300')
    await section.get('[data-testid="news-quota-perSourceLimit"]').setValue('8')
    await section.trigger('submit')
    await flushPromises()

    const call = (execute.mock.calls as unknown as Array<[string, unknown?]>).find(
      ([command]) => command === 'news.set-settings',
    )
    expect(call?.[1]).toEqual({
      quota: {
        ingestDailyLimit: 300,
        todayTotalLimit: 100,
        perCircleLimit: 40,
        perSourceLimit: 8,

      },
    })
    expect(section.find('[data-testid="news-quota-error"]').exists()).toBe(false)
  })

  it('越界配额显示错误且不发起保存', async () => {
    const { wrapper, execute } = await mountDataTab(STATUS, null)
    const section = wrapper.get('[data-testid="news-quota-settings"]')
    await section.get('[data-testid="news-quota-perSourceLimit"]').setValue('0')
    await section.trigger('submit')
    await flushPromises()

    expect(section.find('[data-testid="news-quota-error"]').exists()).toBe(true)
    const call = (execute.mock.calls as unknown as Array<[string, unknown?]>).find(
      ([command]) => command === 'news.set-settings',
    )
    expect(call).toBeUndefined()
  })

  it('恢复默认把表单回填为默认档位', async () => {
    const { wrapper } = await mountDataTab(STATUS, null)
    const section = wrapper.get('[data-testid="news-quota-settings"]')
    await section.get('[data-testid="news-quota-ingestDailyLimit"]').setValue('500')
    await section.get('[data-testid="news-quota-reset"]').trigger('click')
    await flushPromises()
    expect(
      (section.get('[data-testid="news-quota-ingestDailyLimit"]').element as HTMLInputElement).value,
    ).toBe('200')
  })

  it('统计不可用时展示不可用文案而不是 0', async () => {
    const { wrapper } = await mountDataTab(null, 'storage.failed: db closed')
    const section = wrapper.get('[data-testid="news-quota-settings"]')
    expect(section.find('[data-news-quota-settings-unavailable]').exists()).toBe(true)
    expect(section.text()).toContain('news.quota.unavailable')
    expect(section.text()).not.toContain('0/200')
  })
})

describe('SettingsPanel refresh interval', () => {
  function intervalContext(): { ctx: PluginContext; execute: ReturnType<typeof vi.fn> } {
    let interval = 30
    const settings = () => ({
      aiEnabled: false,
      aiBaseUrl: '',
      aiModel: '',
      aiApiKeyTail: '',
      aiApiKeyLen: 0,
      readerEnabled: true,
      refreshIntervalMinutes: interval,
    })
    const execute = vi.fn(async (command: string, args?: Record<string, unknown>) => {
      if (command === 'news.list-sources') return { sources: [] }
      if (command === 'news.list-circles') return { circles: [] }
      if (command === 'news.list-credentials') return { credentials: [] }
      if (command === 'news.list-fetch-log') return { entries: [] }
      if (command === 'news.reader-stats') {
        return { cachedCount: 0, cachedBytes: 0, archivedCount: 0, archivedBytes: 0 }
      }
      if (command === 'news.get-settings') return settings()
      if (command === 'news.set-settings') {
        interval = args?.refreshIntervalMinutes as number
        return settings()
      }
      return {}
    })
    const ctx = {
      i18n: {
        t: (key: string, params?: Record<string, unknown>) =>
          params ? `${key}|${JSON.stringify(params)}` : key,
        getI18n: () => ({}),
      },
      commands: { execute },
      events: { on: () => ({ dispose: () => {} }), emit: () => {} },
      storage: {
        get: async () => undefined,
        set: async () => {},
        delete: async () => {},
        flush: async () => {},
      },
    } as unknown as PluginContext
    return { ctx, execute }
  }

  it('数据页按当前设置选中档位，切换后只写 refreshIntervalMinutes', async () => {
    const { ctx, execute } = intervalContext()
    const wrapper = mount(SettingsPanel, {
      props: { version: '0.0.1', readerEnabled: true },
      global: { provide: { pluginContext: ctx } },
    })
    await flushPromises()
    await wrapper.get('[data-testid="news-settings-tab-data"]').trigger('click')
    await flushPromises()

    const section = wrapper.get('[data-testid="news-refresh-interval"]')
    const radios = section.findAll<HTMLInputElement>('input[type="radio"]')
    expect(radios).toHaveLength(5)
    expect(radios.map((radio) => radio.element.checked)).toEqual([
      false,
      true,
      false,
      false,
      false,
    ])

    await radios[2].setValue(true)
    await flushPromises()
    const call = (execute.mock.calls as unknown as Array<[string, unknown?]>).find(
      ([command]) => command === 'news.set-settings',
    )
    expect(call?.[1]).toEqual({ refreshIntervalMinutes: 60 })
    expect(radios[2].element.checked).toBe(true)

    wrapper.unmount()
  })
})

describe('SettingsPanel header', () => {
  it('返回按钮以文字展示，点击发出 close', async () => {
    const { wrapper } = await mountSourceTab([])
    const back = wrapper.get('[data-testid="news-settings-back"]')
    expect(back.text()).toContain('news.toolbar.back')
    expect(wrapper.find('[data-testid="news-settings-close"]').exists()).toBe(false)

    await back.trigger('click')
    expect(wrapper.emitted('close')).toHaveLength(1)

    wrapper.unmount()
  })
})

describe('SettingsPanel source dialog', () => {
  it('新增源走弹窗，关闭后列表区不残留表单', async () => {
    const { wrapper } = await mountSourceTab(SOURCES)
    expect(byTestId('news-source-form')).toBeNull()

    await wrapper.get('[data-testid="news-add-source"]').trigger('click')
    await flushPromises()

    const dialog = byTestId('news-source-dialog')
    expect(dialog).not.toBeNull()
    expect(dialog?.querySelector('[role="dialog"]')).not.toBeNull()
    expect(dialog?.querySelector('h2')?.textContent).toBe('news.settings.sourceForm.titleNew')
    expect(byTestId('news-source-form')).not.toBeNull()

    ;(byTestId('news-source-dialog-close') as HTMLElement).click()
    await flushPromises()
    expect(byTestId('news-source-dialog')).toBeNull()
    expect(byTestId('news-source-form')).toBeNull()

    wrapper.unmount()
  })

  it('编辑回填所选源并以 update-source 提交，成功后关闭弹窗', async () => {
    const { wrapper, execute } = await mountSourceTab(SOURCES)

    await wrapper.get('[data-testid="news-source-edit-s1"]').trigger('click')
    await flushPromises()

    const dialog = byTestId('news-source-dialog')
    expect(dialog?.querySelector('h2')?.textContent).toBe('news.settings.sourceForm.titleEdit')
    const nameInput = byTestId('news-source-name') as HTMLInputElement
    expect(nameInput.value).toBe('Alpha Feed')
    expect((byTestId('news-source-url') as HTMLInputElement).value).toBe(
      'https://example.com/a.xml',
    )

    nameInput.value = 'Alpha Feed edited'
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    const form = byTestId('news-source-form') as HTMLFormElement
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()

    const update = (execute.mock.calls as unknown as Array<[string, unknown?]>).find(
      ([command]) => command === 'news.update-source',
    )
    expect(update).toBeDefined()
    expect(update?.[1]).toMatchObject({
      id: 's1',
      name: 'Alpha Feed edited',
      url: 'https://example.com/a.xml',
      weight: 1,
      enabled: true,
    })
    expect(byTestId('news-source-dialog')).toBeNull()

    wrapper.unmount()
  })
})
describe('SettingsPanel circle dialog', () => {
  it('新建与编辑圈子都以弹窗打开，编辑目标切换时字段同步', async () => {
    const { wrapper } = await mountSourceTab([], CIRCLES)
    await wrapper.get('[data-testid="news-settings-tab-circles"]').trigger('click')
    await flushPromises()
    expect(byTestId('news-circle-form')).toBeNull()

    await wrapper.get('[data-testid="news-add-circle"]').trigger('click')
    await flushPromises()
    const newDialog = byTestId('news-circle-dialog')
    expect(newDialog?.querySelector('[role="dialog"]')).not.toBeNull()
    expect(newDialog?.querySelector('h2')?.textContent).toBe('news.settings.circles.titleNew')
    ;(byTestId('news-circle-dialog-close') as HTMLElement).click()
    await flushPromises()
    expect(byTestId('news-circle-dialog')).toBeNull()

    await wrapper.get('[data-testid="news-circle-edit-c1"]').trigger('click')
    await flushPromises()
    expect(byTestId('news-circle-dialog')?.querySelector('h2')?.textContent).toBe(
      'news.settings.circles.titleEdit',
    )
    expect((byTestId('news-circle-name') as HTMLInputElement).value).toBe('科技')

    await wrapper.get('[data-testid="news-circle-edit-c2"]').trigger('click')
    await flushPromises()
    expect((byTestId('news-circle-name') as HTMLInputElement).value).toBe('财经')

    wrapper.unmount()
  })

  it('编辑圈子以 update-circle 提交，成功后关闭弹窗', async () => {
    const { wrapper, execute } = await mountSourceTab([], CIRCLES)
    await wrapper.get('[data-testid="news-settings-tab-circles"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="news-circle-edit-c1"]').trigger('click')
    await flushPromises()
    const nameInput = byTestId('news-circle-name') as HTMLInputElement
    nameInput.value = '科技前沿'
    nameInput.dispatchEvent(new Event('input', { bubbles: true }))
    const form = byTestId('news-circle-form') as HTMLFormElement
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
    await flushPromises()

    const update = (execute.mock.calls as unknown as Array<[string, unknown?]>).find(
      ([command]) => command === 'news.update-circle',
    )
    expect(update).toBeDefined()
    expect(update?.[1]).toMatchObject({ id: 'c1', name: '科技前沿', weight: 1 })
    expect(byTestId('news-circle-dialog')).toBeNull()

    wrapper.unmount()
  })
})
