import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import MessageList from '../../../../shared/components/MessageList.vue'
import ToolCards from '../../../../shared/components/ToolCards.vue'
import type { ChatMessage } from '../../../../shared/types'
import type { ToolCardState } from '../../../../shared/tools/types'

const assistantRoot = resolve(__dirname, '../../../../')
const styles: HTMLStyleElement[] = []
const wrappers: VueWrapper[] = []
const t = (key: string) => key

function injectStyle(path: string): void {
  const source = readFileSync(resolve(assistantRoot, path), 'utf8')
  const css = source.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1] ?? source
  const element = document.createElement('style')
  element.textContent = css.replace(/@import[^;]+;/g, '')
  document.head.append(element)
  styles.push(element)
}

function minHeight(element: Element): string {
  return getComputedStyle(element).minHeight
}

function luminance(hex: string): number {
  const channels = [1, 3, 5].map((offset) => {
    const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  })
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722
}

function contrastRatio(foreground: string, background: string): number {
  const values = [luminance(foreground), luminance(background)].sort((a, b) => b - a)
  return (values[0] + 0.05) / (values[1] + 0.05)
}

afterEach(() => {
  for (const wrapper of wrappers.splice(0)) wrapper.unmount()
  for (const style of styles.splice(0)) style.remove()
  document.documentElement.style.removeProperty('--mobile-warning')
  document.documentElement.style.removeProperty('--mobile-warning-ink')
  document.documentElement.style.removeProperty('--mobile-warning-muted')
})

describe('Nest 移动触控与警告色计算样式', () => {
  it('工具确认按钮的计算最小高度不低于 44px', () => {
    injectStyle('shared/components/ToolCards.vue')
    const card: ToolCardState = {
      id: 'tool-1',
      name: 'app.invoke.demo',
      label: 'Demo',
      risk: 'write',
      argsSummary: '{}',
      state: 'awaiting',
      confirmation: { stage: 1 },
    }
    const wrapper = mount(ToolCards, {
      props: { cards: [card], t },
      attachTo: document.body,
    })
    wrappers.push(wrapper)

    expect(minHeight(wrapper.get('[data-testid="nest-tool-approve"]').element)).toBe('44px')
    expect(minHeight(wrapper.get('[data-testid="nest-tool-reject"]').element)).toBe('44px')
    wrapper.unmount()
  })

  it('消息重试按钮的计算最小高度不低于 44px', () => {
    injectStyle('shared/components/MessageList.vue')
    const message: ChatMessage = {
      id: 'message-1',
      role: 'assistant',
      content: '',
      status: 'error',
      errorMessage: 'failed',
      createdAt: '2026-01-01T00:00:00.000Z',
    }
    const wrapper = mount(MessageList, {
      props: { messages: [message], streaming: false, t },
      global: { stubs: { MarkdownBlock: true, NestMascot: true } },
      attachTo: document.body,
    })
    wrappers.push(wrapper)

    expect(minHeight(wrapper.get('[data-testid="nest-msg-retry"]').element)).toBe('44px')
    wrapper.unmount()
  })

  it('浅色移动警告徽标使用独立深色 ink token', () => {
    injectStyle('shared/theme/nest-tokens.css')
    injectStyle('shared/components/ToolCards.vue')
    document.documentElement.style.setProperty('--mobile-warning', '#d97706')
    document.documentElement.style.setProperty('--mobile-warning-muted', 'rgba(245, 158, 11, 0.12)')
    const card: ToolCardState = {
      id: 'tool-1',
      name: 'app.invoke.demo',
      label: 'Demo',
      risk: 'write',
      argsSummary: '{}',
      state: 'running',
    }
    const wrapper = mount(ToolCards, {
      props: { cards: [card], t },
      attrs: { class: 'nest-app' },
      attachTo: document.body,
    })
    wrappers.push(wrapper)

    const ink = getComputedStyle(wrapper.get('.nest-tool__risk').element).color
    expect(ink).toBe('#92400e')
    expect(contrastRatio(ink, '#fdfcfa')).toBeGreaterThanOrEqual(6)
    wrapper.unmount()
  })
})
