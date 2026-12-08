/**
 * 代码显示设置浮层：控件事件、键盘关闭、只读目录
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import CodeSettingsPanel from '@/components/projects/CodeSettingsPanel.vue'
import { DEFAULT_CODE_VIEWER_SETTINGS } from '@/utils/projects/codeViewerSettings'

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: (key: string) => key, getI18n: () => ({ global: { t: (k: string) => k } }) },
    commands: { execute: vi.fn() },
    session: {},
    storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  } as unknown as PluginContext
}

let wrapper: VueWrapper | null = null

function mountPanel(settings = { ...DEFAULT_CODE_VIEWER_SETTINGS }) {
  wrapper = mount(CodeSettingsPanel, {
    props: {
      open: true,
      anchorRect: { left: 200, top: 40, right: 240, bottom: 64 },
      workingDir: '/srv/app',
      settings,
    },
    attachTo: document.body,
    global: { provide: { pluginContext: makeContext() } },
  })
  return wrapper
}

beforeEach(() => {
  vi.clearAllMocks()
  document.body.innerHTML = ''
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('CodeSettingsPanel', () => {
  it('打开时渲染面板，焦点落在当前主题', async () => {
    mountPanel()
    await flushPromises()
    await nextTick()

    const panel = document.querySelector('[data-testid="code-settings-panel"]')
    expect(panel).not.toBeNull()
    expect(panel?.getAttribute('role')).toBe('dialog')
    expect(document.activeElement?.getAttribute('aria-checked')).toBe('true')
  })

  it('主题色块与 Tab 宽度发出 patch', async () => {
    mountPanel()
    await flushPromises()

    const github = document.querySelector('[data-theme-id="github"]') as HTMLElement
    github.click()
    expect(wrapper!.emitted('patch')?.[0]).toEqual([{ themeId: 'github' }])

    ;(document.querySelector('[data-testid="code-settings-tab-8"]') as HTMLElement).click()
    expect(wrapper!.emitted('patch')?.[1]).toEqual([{ tabSize: 8 }])
  })

  it('字体族三段按钮发出 patch', async () => {
    mountPanel()
    await flushPromises()

    ;(document.querySelector('[data-testid="code-settings-font-ligatures"]') as HTMLElement).click()
    expect(wrapper!.emitted('patch')?.[0]).toEqual([{ fontFamily: 'ligatures' }])
  })

  it('字号与三个开关发出 patch', async () => {
    mountPanel()
    await flushPromises()

    const input = document.querySelector(
      '[data-testid="code-settings-font-size"]',
    ) as HTMLInputElement
    input.value = '18'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await nextTick()
    expect(wrapper!.emitted('patch')?.at(-1)).toEqual([{ fontSize: 18 }])

    const wrap = document.querySelector(
      '[data-testid="code-settings-wrap"] input',
    ) as HTMLInputElement
    wrap.dispatchEvent(new Event('change', { bubbles: true }))
    expect(wrapper!.emitted('patch')?.at(-1)).toEqual([{ wordWrap: true }])

    const highlight = document.querySelector(
      '[data-testid="code-settings-highlight"] input',
    ) as HTMLInputElement
    highlight.dispatchEvent(new Event('change', { bubbles: true }))
    expect(wrapper!.emitted('patch')?.at(-1)).toEqual([{ highlight: false }])
  })

  it('恢复默认与只读工作目录', async () => {
    mountPanel()
    await flushPromises()

    ;(document.querySelector('[data-testid="code-settings-reset"]') as HTMLElement).click()
    expect(wrapper!.emitted('reset')).toHaveLength(1)
    expect(document.querySelector('[data-testid="code-settings-workdir"]')?.textContent).toContain(
      '/srv/app',
    )
  })

  it('Esc 与外部点击关闭', async () => {
    mountPanel()
    await flushPromises()

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await nextTick()
    expect(wrapper!.emitted('close')).toHaveLength(1)

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await nextTick()
    expect(wrapper!.emitted('close')).toHaveLength(2)
  })

  it('方向键在主题间循环选择', async () => {
    mountPanel()
    await flushPromises()

    const group = document.querySelector('[data-testid="code-settings-theme"]') as HTMLElement
    group.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await nextTick()
    expect(wrapper!.emitted('patch')?.at(-1)).toEqual([{ themeId: 'vitesse' }])
  })

  it('代码外观默认深色，切换浅色发出 patch', async () => {
    mountPanel()
    await flushPromises()

    const dark = document.querySelector(
      '[data-testid="code-settings-appearance-dark"]',
    ) as HTMLElement
    expect(dark.getAttribute('aria-checked')).toBe('true')

    const light = document.querySelector(
      '[data-testid="code-settings-appearance-light"]',
    ) as HTMLElement
    light.click()
    expect(wrapper!.emitted('patch')?.[0]).toEqual([{ appearance: 'light' }])
  })

  it('开启自动换行时提示行号仍按逻辑行显示', async () => {
    mountPanel({ ...DEFAULT_CODE_VIEWER_SETTINGS, wordWrap: true })
    await flushPromises()

    expect(document.body.textContent).toContain('project.codeSettings.wrapHint')
  })

  it('行号开关独立发出 patch，不被换行开关牵制', async () => {
    mountPanel({ ...DEFAULT_CODE_VIEWER_SETTINGS, wordWrap: true })
    await flushPromises()

    const lineNumbers = document.querySelector(
      '[data-testid="code-settings-line-numbers"] input',
    ) as HTMLInputElement
    lineNumbers.dispatchEvent(new Event('change', { bubbles: true }))
    expect(wrapper!.emitted('patch')?.at(-1)).toEqual([{ lineNumbers: false }])
  })
})
