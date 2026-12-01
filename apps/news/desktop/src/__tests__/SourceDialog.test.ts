import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import SourceDialog from '../components/SourceDialog.vue'
import type { SourceDraft } from '../composables/useSettings'

const DRAFT_A: SourceDraft = {
  id: 's1',
  name: 'Alpha Feed',
  kind: 'rss',
  url: 'https://example.com/a.xml',
  circleId: null,
  weight: 1,
  enabled: true,
  authId: null,
}

const DRAFT_B: SourceDraft = {
  id: 's2',
  name: 'Beta Feed',
  kind: 'rss',
  url: 'https://example.com/b.xml',
  circleId: null,
  weight: 1.4,
  enabled: true,
  authId: null,
}

function context(): PluginContext {
  return {
    i18n: {
      t: (key: string, params?: Record<string, unknown>) =>
        params ? `${key}|${JSON.stringify(params)}` : key,
      getI18n: () => ({}),
    },
    commands: { execute: vi.fn(async () => ({})) },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
    storage: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
      flush: async () => {},
    },
  } as unknown as PluginContext
}

function mountDialog(draft: SourceDraft | null) {
  return mount(SourceDialog, {
    props: {
      draft,
      circles: [],
      credentials: [],
      busy: false,
      existingUrls: [],
    },
    global: { provide: { pluginContext: context() } },
    attachTo: document.body,
  })
}

function byTestId(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="${id}"]`)
}

function inputValue(id: string): string {
  return (byTestId(id) as HTMLInputElement).value
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('SourceDialog', () => {
  it('打开时渲染 dialog 语义并把焦点放到名称输入框', async () => {
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()

    const wrapper = mountDialog(DRAFT_A)
    await flushPromises()

    const dialog = byTestId('news-source-dialog')
    expect(dialog).not.toBeNull()
    expect(dialog?.querySelector('[role="dialog"]')).not.toBeNull()
    expect(byTestId('news-source-form')).not.toBeNull()
    expect(inputValue('news-source-name')).toBe('Alpha Feed')
    expect(document.activeElement).toBe(byTestId('news-source-name'))

    await wrapper.setProps({ draft: null })
    await flushPromises()
    expect(byTestId('news-source-dialog')).toBeNull()
    expect(document.activeElement).toBe(trigger)

    wrapper.unmount()
  })

  it('编辑目标切换时整份表单重置，不停留在上一条源', async () => {
    const wrapper = mountDialog(DRAFT_A)
    await flushPromises()
    expect(inputValue('news-source-name')).toBe('Alpha Feed')

    await wrapper.setProps({ draft: DRAFT_B })
    await flushPromises()
    expect(inputValue('news-source-name')).toBe('Beta Feed')
    expect(inputValue('news-source-url')).toBe('https://example.com/b.xml')

    wrapper.unmount()
  })

  it('Esc 关闭弹窗；下拉展开时只收下拉，收起后再按才关弹窗', async () => {
    // 「种类」在编辑态禁用，用新建草稿才能展开下拉。
    const wrapper = mountDialog({ ...DRAFT_A, id: null })
    await flushPromises()

    const kindField = byTestId('news-source-kind')
    expect(kindField).not.toBeNull()
    const kindButton = kindField!.querySelector('button')
    expect(kindButton).not.toBeNull()

    // 展开「种类」下拉：Esc 先归下拉，弹窗保留
    kindButton!.click()
    await flushPromises()
    kindButton!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('cancel')).toBeUndefined()

    // 下拉已收起：再次 Esc 关闭弹窗
    kindButton!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('cancel')).toHaveLength(1)

    wrapper.unmount()
  })

  it('焦点在普通输入框时 Esc 直接关闭弹窗', async () => {
    const wrapper = mountDialog(DRAFT_A)
    await flushPromises()

    const nameInput = byTestId('news-source-name')!
    nameInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('cancel')).toHaveLength(1)

    wrapper.unmount()
  })

  it('按下与抬起都落在遮罩上才关闭', async () => {
    const wrapper = mountDialog(DRAFT_A)
    await flushPromises()
    const layer = byTestId('news-source-dialog')!

    layer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    const panel = layer.querySelector<HTMLElement>('[role="dialog"]')!
    panel.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('cancel')).toBeUndefined()

    layer.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    layer.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
    await flushPromises()
    expect(wrapper.emitted('cancel')).toHaveLength(1)

    wrapper.unmount()
  })
})
