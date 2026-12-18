import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const assistantRoot = resolve(__dirname, '../../../../')

function readAssistant(relativePath: string): string {
  return readFileSync(resolve(assistantRoot, relativePath), 'utf8')
}

describe('Nest 界面样式契约', () => {
  it('输入区保留应用内焦点基线，并用容器环替代宿主描边', () => {
    const controls = readAssistant('shared/theme/nest-controls.css')
    const composer = readAssistant('shared/components/Composer.vue')

    expect(controls).toMatch(
      /textarea:focus-visible[^}]*\{\s*outline:\s*var\(--nest-focus-width\) solid var\(--nest-focus\);/s,
    )
    expect(composer).toMatch(
      /\.nest-composer__box:focus-within\s*\{[^}]*box-shadow:\s*var\(--nest-shadow-focus\);/s,
    )
    expect(composer).toMatch(
      /\.nest-composer__box textarea\.nest-composer__input:focus-visible\s*\{\s*outline:\s*none;/s,
    )
    expect(composer).not.toMatch(/\.nest-composer__input\s*\{\s*outline:\s*none;/s)
  })

  it('输入区保留单层静态边框与聚焦替代环', () => {
    const composer = readAssistant('shared/components/Composer.vue')
    const boxRule = composer.match(/\.nest-composer__box\s*\{([^}]*)\}/s)?.[1] ?? ''
    const focusRule = composer.match(/\.nest-composer__box:focus-within\s*\{([^}]*)\}/s)?.[1] ?? ''

    expect(boxRule.match(/border:/g)).toHaveLength(1)
    expect(boxRule).toContain('border: 1px solid var(--nest-border-input)')
    expect(boxRule).not.toMatch(/^\s*box-shadow:/m)
    expect(focusRule).toContain('border-color: var(--nest-accent)')
    expect(focusRule).toContain('box-shadow: var(--nest-shadow-focus)')
  })

  it.each([
    [
      'shared/components/ProviderSettings.vue',
      ".nest-settings__field > input:not([type='radio']):focus-visible",
    ],
    [
      'shared/components/AssistantSettingsPanel.vue',
      '.nest-settings-panel__field input:focus-visible',
    ],
    ['shared/components/MemoryView.vue', 'input.nest-memory__input:focus-visible'],
    ['shared/components/MemoryView.vue', 'textarea.nest-memory__textarea:focus-visible'],
    ['shared/components/ChatView.vue', 'input.nest-chat__rename-input:focus-visible'],
  ])('%s 的每个原生焦点抑制都有替代环', (path, selector) => {
    const source = readAssistant(path)
    const start = source.indexOf(selector)
    const rule = start < 0 ? '' : source.slice(start, source.indexOf('}', start))

    expect(rule).toContain('outline: none')
    expect(rule).toContain('box-shadow: var(--nest-shadow-focus)')
  })

  it('设置与记忆筛选使用可见单选而非原生下拉', () => {
    const provider = readAssistant('shared/components/ProviderSettings.vue')
    const memory = readAssistant('shared/components/MemoryView.vue')

    expect(provider).not.toMatch(/<select\b/)
    expect(provider.match(/type="radio"/g)).toHaveLength(1)
    expect(provider).toContain('v-model="form.apiStyle"')
    expect(memory).not.toMatch(/<select\b/)
    expect(memory.match(/type="radio"/g)).toHaveLength(1)
    expect(memory).toContain('v-model="scopeFilter"')
    expect(memory).toContain(':aria-pressed="tab === key"')
    expect(memory).not.toContain('role="tablist"')
  })

  it('输入类控件不出横向滚动条（多行文本强制换行）', () => {
    const controls = readAssistant('shared/theme/nest-controls.css')
    const composer = readAssistant('shared/components/Composer.vue')

    expect(controls).toMatch(
      /\.nest-app :where\(input, textarea\)\s*\{[^}]*overflow-x:\s*hidden;/s,
    )
    expect(controls).toMatch(
      /\.nest-app textarea\s*\{[^}]*white-space:\s*pre-wrap;[^}]*overflow-wrap:\s*anywhere;/s,
    )
    expect(composer).toMatch(/wrap="soft"/)
    expect(composer).toMatch(/\.nest-composer__input\s*\{[^}]*overflow-x:\s*hidden;/s)
  })

  it('触屏下发送与工具按钮保持正圆且满足 44px 触控目标', () => {
    const composer = readAssistant('shared/components/Composer.vue')
    const coarse = composer.match(/@media \(pointer: coarse\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? ''

    expect(coarse).toMatch(
      /\.nest-composer__send,\s*\.nest-composer__tool:not\(\.nest-composer__tool--recording\)\s*\{[^}]*width:\s*44px;[^}]*height:\s*44px;/s,
    )
    expect(coarse).toMatch(/\.nest-composer__tool\s*\{[^}]*height:\s*44px;/s)
    expect(composer).toMatch(/\.nest-composer__send\s*\{[^}]*border-radius:\s*50%;/s)
  })

  it('移动入口导入双端共享主题与控件基线', () => {
    const mobileEntry = readAssistant('mobile/src/index.ts')
    const tokens = readAssistant('shared/theme/nest-tokens.css')

    expect(mobileEntry).toContain("import '../../shared/theme/nest-tokens.css'")
    expect(tokens).toContain("@import './nest-controls.css'")
    expect(readAssistant('shared/theme/nest-controls.css')).toContain('min-block-size: 44px')
  })

  it('记忆与审计共用二级页面外壳，字号只取主题 token', () => {
    const tokens = readAssistant('shared/theme/nest-tokens.css')
    const page = readAssistant('shared/theme/nest-page.css')

    expect(tokens).toContain("@import './nest-page.css'")
    expect(page).not.toMatch(/font-size:\s*[0-9]+px/)

    for (const path of ['shared/components/MemoryView.vue', 'shared/components/AuditView.vue']) {
      const source = readAssistant(path)
      expect(source).toContain('class="nest-page ')
      expect(source).toContain('nest-page__header')
      expect(source).toContain('nest-page__content')
      expect(source).toContain('nest-page__footer')
      expect(source).not.toMatch(/font-size:\s*[0-9]+px/)
    }
  })

  it('设置抽屉常驻合成层，仅逐帧写 transform（不挂 CSS 过渡 / 不重新插入 DOM）', () => {
    const chat = readAssistant('shared/components/ChatView.vue')
    const css = chat.slice(chat.indexOf('<style scoped>'))

    expect(chat).not.toContain('<Transition name="nest-settings-drawer"')
    expect(chat).toContain("from '../ui/slideMotion'")
    expect(chat).toContain('createSlideMotion({')
    expect(chat).toContain(':class="{ \'nest-chat__settings-layer--open\': showSettings }"')
    expect(css).toContain('transform: translate3d(100%, 0, 0)')
    expect(css).toContain('.nest-chat__settings-layer--open')
    expect(css).not.toMatch(/nest-chat__settings-layer[^}]*transition:/s)
    expect(css).not.toContain('nest-settings-drawer-enter-active')
    expect(css).not.toMatch(/nest-chat__settings-layer[\s\S]{0,400}opacity/)
  })
})
