import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import QuotaBar from '../components/QuotaBar.vue'
import QuotaTruncation from '../components/QuotaTruncation.vue'
import zhCN from '../i18n/zh-CN'
import type { FeedView, QuotaReport, QuotaStatus } from '../types'

const QUOTA: QuotaReport = {
  limits: { total: 100, perCircle: 40, perSource: 15 },
  candidates: 120,
  shown: 100,
  hiddenTotal: 20,
  hiddenBySource: 0,
  hiddenByCircle: 0,
  hiddenByGlobal: 20,
  candidatesCapped: false,
}

const STATUS: QuotaStatus = {
  newToday: 42,
  ingestLimit: 200,
  droppedToday: 7,
  windowHours: 24,
}

function context(): PluginContext {
  return {
    i18n: {
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}|${JSON.stringify(params)}` : key,
      getI18n: () => ({}),
    },
    commands: { execute: vi.fn() },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
    storage: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
      flush: async () => {},
    },
  } as unknown as PluginContext
}

function mountBar(
  quota: QuotaReport | null = QUOTA,
  status: QuotaStatus | null = STATUS,
  statusError: string | null = null,
) {
  return mount(QuotaBar, {
    props: { quota, status, statusError },
    global: { provide: { pluginContext: context() } },
  })
}

function mountTruncation(view: FeedView, quota: QuotaReport | null) {
  return mount(QuotaTruncation, {
    props: { view, quota },
    global: { provide: { pluginContext: context() } },
  })
}

describe('QuotaBar', () => {
  it('渲染今日新增、丢弃与限额说明', () => {
    const wrapper = mountBar()
    expect(wrapper.get('[data-testid="news-quota-new"]').text()).toContain('42')
    expect(wrapper.get('[data-testid="news-quota-new"]').text()).toContain('200')
    expect(wrapper.get('[data-testid="news-quota-dropped"]').text()).toContain('7')
    expect(wrapper.text()).toContain('news.quota.limits')
    expect(wrapper.find('[data-testid="news-quota-unavailable"]').exists()).toBe(false)
  })

  it('hiddenTotal 为 0 时不渲染折叠提示', () => {
    const wrapper = mountBar({ ...QUOTA, hiddenTotal: 0 })
    expect(wrapper.find('[data-testid="news-quota-folded"]').exists()).toBe(false)
  })

  it('折叠提示展示条数，候选池触顶时追加说明', () => {
    const wrapper = mountBar({ ...QUOTA, candidatesCapped: true })
    const folded = wrapper.get('[data-testid="news-quota-folded"]')
    expect(folded.text()).toContain('20')
    expect(folded.text()).toContain('news.quota.foldedCapped')
  })

  it('统计失败时显性提示不可用，不显示 0', () => {
    const wrapper = mountBar(null, null, 'storage.failed: db closed')
    expect(wrapper.get('[data-testid="news-quota-unavailable"]').text()).toContain(
      'news.quota.unavailable',
    )
    expect(wrapper.find('[data-testid="news-quota-new"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="news-quota-dropped"]').exists()).toBe(false)
  })

  it('不含失败色与任何输入控件', () => {
    const wrapper = mountBar()
    expect(wrapper.find('.news-quota').classes().join(' ')).not.toMatch(/danger|warn/)
    expect(wrapper.findAll('input')).toHaveLength(0)
    expect(wrapper.findAll('select')).toHaveLength(0)
    expect(wrapper.findAll('button')).toHaveLength(0)
  })
})
describe('QuotaTruncation', () => {
  it('收藏超过取数上限时渲染 savedCapped', () => {
    const wrapper = mountTruncation('saved', {
      ...QUOTA,
      hiddenTotal: 0,
      candidatesCapped: true,
    })
    expect(wrapper.get('[data-testid="news-quota-truncated"]').text()).toContain(
      'news.quota.savedCapped',
    )
  })

  it('收藏未触顶时不渲染', () => {
    const wrapper = mountTruncation('saved', {
      ...QUOTA,
      hiddenTotal: 0,
      candidatesCapped: false,
    })
    expect(wrapper.find('[data-testid="news-quota-truncated"]').exists()).toBe(false)
  })

  it('有限额视图 folded 为 0 且触顶时渲染 truncated', () => {
    const wrapper = mountTruncation('today', { ...QUOTA, hiddenTotal: 0, candidatesCapped: true })
    expect(wrapper.get('[data-testid="news-quota-truncated"]').text()).toContain(
      'news.quota.truncated',
    )
  })

  it('有限额视图有折叠时不重复渲染', () => {
    const wrapper = mountTruncation('today', { ...QUOTA, hiddenTotal: 20, candidatesCapped: true })
    expect(wrapper.find('[data-testid="news-quota-truncated"]').exists()).toBe(false)
  })

  it('未触顶时任何视图都不渲染', () => {
    for (const view of ['today', 'circles', 'realtime', 'saved'] as const) {
      const wrapper = mountTruncation(view, {
        ...QUOTA,
        hiddenTotal: 0,
        candidatesCapped: false,
      })
      expect(wrapper.find('[data-testid="news-quota-truncated"]').exists()).toBe(false)
    }
  })

  it('文案不含「没有更多」「全部已显示」', () => {
    expect(zhCN['news.quota.truncated']).not.toMatch(/没有更多|全部已显示/)
    expect(zhCN['news.quota.savedCapped']).not.toMatch(/没有更多|全部已显示/)
  })
})
