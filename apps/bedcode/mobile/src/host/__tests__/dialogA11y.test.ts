/**
 * 自绘弹层键盘契约（Modal）
 *
 * 应用禁用原生 `<dialog>`，因此模态语义、Esc 关闭、焦点包含与归还都必须自证：
 * - 面板带 `role="dialog"` / `aria-modal` / 标题关联；
 * - 打开后焦点进入首个可聚焦控件；
 * - Tab / Shift+Tab 在弹层内循环，不逃逸到背后的页面；
 * - Esc 关闭（closable=false 时不可关闭）。
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import Modal from '../components/ui/Modal.vue'

function makeContext(): PluginContext {
  return {
    i18n: { t: (key: string) => key },
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
  } as unknown as PluginContext
}

function mountModal(props: Record<string, unknown>) {
  return mount(Modal, {
    props: { modelValue: true, title: '选择 Agent', ...props },
    slots: {
      default: '<button id="first">first</button><button id="last">last</button>',
    },
    global: { provide: { pluginContext: makeContext() } },
    attachTo: document.body,
  })
}

function keydown(key: string, init: KeyboardEventInit = {}): void {
  document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }))
}

afterEach(() => {
  document.body.innerHTML = ''
})

describe('Modal 键盘与焦点契约', () => {
  it('should_exposeDialogSemanticsAndFocusFirstControl_when_opened', async () => {
    const wrapper = mountModal({})
    await nextTick()

    const panel = document.querySelector<HTMLElement>('[role="dialog"]')
    expect(panel).toBeTruthy()
    expect(panel?.getAttribute('aria-modal')).toBe('true')

    const labelledBy = panel?.getAttribute('aria-labelledby')
    expect(labelledBy).toBeTruthy()
    expect(document.getElementById(labelledBy!)?.textContent).toContain('选择 Agent')
    expect(document.activeElement?.id).toBe('first')

    wrapper.unmount()
  })

  it('should_keepTabInsideDialog_when_tabbingPastLastControl', async () => {
    const wrapper = mountModal({})
    await nextTick()

    const controls = Array.from(
      document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button'),
    )
    const last = controls[controls.length - 1]
    last.focus()
    keydown('Tab')
    expect(document.activeElement?.id).toBe('first')

    keydown('Tab', { shiftKey: true })
    expect(document.activeElement).toBe(last)

    wrapper.unmount()
  })

  it('should_closeOnEscape_when_closable', async () => {
    const wrapper = mountModal({})
    await nextTick()

    keydown('Escape')
    await nextTick()

    expect(wrapper.emitted('update:modelValue')?.[0]).toEqual([false])
    wrapper.unmount()
  })

  it('should_ignoreEscape_when_notClosable', async () => {
    const wrapper = mountModal({ closable: false })
    await nextTick()

    keydown('Escape')
    await nextTick()

    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    wrapper.unmount()
  })
})
