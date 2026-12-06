/**
 * 文件内查找条与跳行的界面行为
 *
 * 断言外部可观察结果：快捷键唤起、计数、循环导航、关闭后无残留、跳行钳制、
 * 输入框里不抢快捷键。查找本身（匹配算法）在 `findMatches` / `useCodeSearch`
 * 的用例里锁住，这里只看界面接线。
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFileTabPane from '@/components/projects/ProjectFileTabPane.vue'
import { SEARCH_HIT_CLASS } from '@/composables/useCodeSearch'

vi.mock('vue-sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

const execute = vi.fn()
let fileContent = 'const a = 1\nconst b = 2\nlet c = a'

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: (key: string) => key, getI18n: () => ({ global: { t: (k: string) => k } }) },
    commands: { execute },
    session: {},
    storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  } as unknown as PluginContext
}

async function mountPane(props: Record<string, unknown> = {}) {
  const wrapper = mount(ProjectFileTabPane, {
    props: { projectId: 'p-1', path: 'a.ts', active: true, ...props },
    global: { provide: { pluginContext: makeContext() } },
  })
  await flushPromises()
  return wrapper as VueWrapper
}

function pressCtrl(key: string, target: EventTarget = window): void {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, ctrlKey: true, bubbles: true }))
}

const findInput = (wrapper: VueWrapper) => wrapper.get('[data-testid="file-find-input"]')
const count = (wrapper: VueWrapper) => wrapper.get('[data-testid="file-find-count"]')

beforeEach(() => {
  vi.clearAllMocks()
  fileContent = 'const a = 1\nconst b = 2\nlet c = a'
  execute.mockImplementation(async (command: string) => {
    if (command === COMMANDS.PROJECT_FILE_CONTENT) {
      return { content: fileContent, fileName: 'a.ts' }
    }
    throw new Error(`unexpected command: ${command}`)
  })
  Element.prototype.scrollIntoView = vi.fn()
})

describe('查找条', () => {
  it('Ctrl+F 唤起查找条，输入即匹配并给出「第 n / 共 m」', async () => {
    const wrapper = await mountPane()
    expect(wrapper.find('[data-testid="file-find-bar"]').exists()).toBe(false)

    pressCtrl('f')
    await flushPromises()
    expect(wrapper.find('[data-testid="file-find-bar"]').exists()).toBe(true)

    await findInput(wrapper).setValue('const')
    expect(count(wrapper).attributes('data-current')).toBe('1')
    expect(count(wrapper).attributes('data-total')).toBe('2')

    const target = wrapper.get('.wb-code-lines [data-line="1"]')
    expect(target.classes()).toContain('wb-code-line--target')
    expect(target.find(`mark.${SEARCH_HIT_CLASS}`).text()).toBe('const')
  })

  it('回车循环下一个，Shift+回车回到上一个', async () => {
    const wrapper = await mountPane()
    pressCtrl('f')
    await flushPromises()
    await findInput(wrapper).setValue('const')
    expect(count(wrapper).attributes('data-current')).toBe('1')

    await findInput(wrapper).trigger('keydown', { key: 'Enter' })
    expect(count(wrapper).attributes('data-current')).toBe('2')
    expect(wrapper.get('.wb-code-lines [data-line="2"]').classes()).toContain('wb-code-line--target')

    await findInput(wrapper).trigger('keydown', { key: 'Enter' })
    expect(count(wrapper).attributes('data-current')).toBe('1')

    await findInput(wrapper).trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(count(wrapper).attributes('data-current')).toBe('2')
  })

  it('无匹配给显性提示，不静默停住', async () => {
    const wrapper = await mountPane()
    pressCtrl('f')
    await flushPromises()
    await findInput(wrapper).setValue('zzz')

    expect(count(wrapper).text()).toBe('project.fileFind.noResults')
    expect(count(wrapper).classes()).toContain('wb-find-count--empty')
    expect(count(wrapper).attributes('data-total')).toBe('0')
  })

  it('Escape 关闭后不留任何标记', async () => {
    const wrapper = await mountPane()
    pressCtrl('f')
    await flushPromises()
    await findInput(wrapper).setValue('const')
    expect(wrapper.findAll(`mark.${SEARCH_HIT_CLASS}`).length).toBeGreaterThan(0)

    await findInput(wrapper).trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[data-testid="file-find-bar"]').exists()).toBe(false)
    expect(wrapper.findAll(`mark.${SEARCH_HIT_CLASS}`).length).toBe(0)
    expect(wrapper.findAll('.wb-code-line--match').length).toBe(0)
  })
})

describe('跳转到行', () => {
  it('Ctrl+G 打开跳行，回车落到目标行', async () => {
    const wrapper = await mountPane()
    pressCtrl('g')
    await flushPromises()

    const input = findInput(wrapper)
    expect(input.attributes('data-mode')).toBe('goto')
    await input.setValue('3')
    await input.trigger('keydown', { key: 'Enter' })

    expect(wrapper.get('.wb-code-lines [data-line="3"]').classes()).toContain('wb-code-line--target')
    expect(wrapper.find('[data-testid="file-find-bar"]').exists()).toBe(false)
  })

  it('越界行号钳制到有效范围，不报错', async () => {
    const wrapper = await mountPane()
    pressCtrl('g')
    await flushPromises()

    const input = findInput(wrapper)
    await input.setValue('999')
    await input.trigger('keydown', { key: 'Enter' })
    expect(wrapper.get('.wb-code-lines [data-line="3"]').classes()).toContain('wb-code-line--target')
  })

  it('输入框里不抢快捷键：焦点在别处输入框时 Ctrl+F 不打开查找', async () => {
    const wrapper = await mountPane({ keyboardTarget: true, active: true })
    const foreign = document.createElement('input')
    document.body.appendChild(foreign)
    foreign.focus()

    pressCtrl('f', foreign)
    await flushPromises()
    expect(wrapper.find('[data-testid="file-find-bar"]').exists()).toBe(false)

    foreign.remove()
  })

  it('非活动侧不接管快捷键（分屏时只有活动侧响应）', async () => {
    const wrapper = await mountPane({ keyboardTarget: false })
    pressCtrl('f')
    await flushPromises()
    expect(wrapper.find('[data-testid="file-find-bar"]').exists()).toBe(false)
  })
})
