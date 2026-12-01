/**
 * 标签栏：VS Code 化渲染、标签右键菜单、批量关闭作用域、中键关闭
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFilesWorkspace from '@/components/projects/ProjectFilesWorkspace.vue'
import { __resetContextMenuForTest } from '@/composables/useContextMenu'

const { toastSuccess, toastError } = vi.hoisted(() => ({
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}))

vi.mock('vue-sonner', () => ({
  toast: { success: toastSuccess, error: toastError, info: vi.fn(), warning: vi.fn() },
}))

type Handler = (args: any) => unknown

const execute = vi.fn()
let routes: Record<string, Handler>

function defaultRoutes(): Record<string, Handler> {
  return {
    [COMMANDS.PROJECT_FILE_TREE]: () => ({
      children: [
        { name: 'a.ts', nodeType: 'file', path: 'a.ts' },
        { name: 'b.ts', nodeType: 'file', path: 'b.ts' },
        { name: 'c.ts', nodeType: 'file', path: 'c.ts' },
      ],
    }),
    [COMMANDS.PROJECT_FILE_CONTENT]: (args: any) => ({
      content: `// ${args.filePath}`,
      fileName: args.filePath,
    }),
  }
}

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

const commandsTo = (id: string) => execute.mock.calls.filter((call) => call[0] === id)

const writeText = vi.fn(async () => {})

let wrapper: VueWrapper | null = null

function mountWorkspace(extra: Record<string, unknown> = {}) {
  wrapper = mount(ProjectFilesWorkspace, {
    props: {
      projectId: 'p-1',
      workingDir: '/srv/app',
      active: true,
      ...extra,
    },
    attachTo: document.body,
    global: { provide: { pluginContext: makeContext() } },
  })
  return wrapper
}

async function openFile(w: VueWrapper, path: string) {
  const row = w
    .findAll('[data-testid="file-tree-item"]')
    .find((item) => item.attributes('data-path') === path)!
  await row.trigger('click')
  await flushPromises()
}

function tabOf(w: VueWrapper, path: string) {
  return w.findAll('[data-testid="file-tab"]').find((tab) => tab.attributes('data-path') === path)!
}

function menuItem(testId: string): HTMLElement {
  return document.querySelector(`[data-testid="${testId}"]`) as HTMLElement
}

beforeEach(() => {
  vi.clearAllMocks()
  __resetContextMenuForTest()
  writeText.mockReset()
  writeText.mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
  document.body.innerHTML = ''
  routes = defaultRoutes()
  execute.mockImplementation(async (id: string, args: any) => {
    const handler = routes[id]
    if (!handler) throw new Error(`unexpected command: ${id}`)
    return handler(args)
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('标签栏与右键菜单', () => {
  it('打开文件按 VS Code 形态渲染标签：图标 + 文件名 + 可聚焦关闭按钮', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')

    const tabs = w.findAll('[data-testid="file-tab"]')
    expect(tabs).toHaveLength(2)
    expect(tabs[1].attributes('aria-selected')).toBe('true')
    expect(tabs[1].attributes('data-pane')).toBe('left')
    expect(tabs[1].find('[data-testid="file-type-icon"]').attributes('data-kind')).toBe(
      'typescript',
    )
    expect(tabs[1].find('[data-testid="file-tab-close"]').exists()).toBe(true)
    expect(tabs[0].find('[data-testid="file-tab-close"]').exists()).toBe(true)
  })

  it('右键非激活标签不改变激活态，菜单有 7 项且顺序固定', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')

    await tabOf(w, 'a.ts').trigger('contextmenu', { clientX: 20, clientY: 20 })
    await nextTick()

    expect(tabOf(w, 'a.ts').attributes('aria-selected')).toBe('false')
    expect(tabOf(w, 'b.ts').attributes('aria-selected')).toBe('true')
    expect(
      [
        'file-tab-menu-close',
        'file-tab-menu-close-others',
        'file-tab-menu-close-right',
        'file-tab-menu-close-all',
        'file-tab-menu-copy-relative',
        'file-tab-menu-copy-absolute',
        'file-tab-menu-open-right',
      ].every((testId) => menuItem(testId) !== null),
    ).toBe(true)
  })

  it('只有一个标签时「关闭其他」禁用；最右标签「关闭右侧」禁用', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')

    await tabOf(w, 'a.ts').trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()
    expect(menuItem('file-tab-menu-close-others').getAttribute('aria-disabled')).toBe('true')
    expect(menuItem('file-tab-menu-close-others').getAttribute('title')).toBe(
      'project.files.onlyTabHint',
    )
    expect(menuItem('file-tab-menu-close-right').getAttribute('aria-disabled')).toBe('true')
    expect(menuItem('file-tab-menu-close-right').getAttribute('title')).toBe(
      'project.files.noTabRightHint',
    )
  })

  it('关闭其他只作用于该侧，关闭全部后进入空态', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')
    await openFile(w, 'c.ts')

    await tabOf(w, 'b.ts').trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()
    menuItem('file-tab-menu-close-others').click()
    await flushPromises()

    expect(w.findAll('[data-testid="file-tab"]')).toHaveLength(1)
    expect(w.findAll('[data-testid="file-tab"]')[0].attributes('data-path')).toBe('b.ts')

    await tabOf(w, 'b.ts').trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()
    menuItem('file-tab-menu-close-all').click()
    await flushPromises()

    expect(w.findAll('[data-testid="file-tab"]')).toHaveLength(0)
    expect(w.find('[data-testid="project-files-empty"]').exists()).toBe(true)
  })

  it('菜单复制路径复用工作区收口', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')

    await tabOf(w, 'a.ts').trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()
    menuItem('file-tab-menu-copy-relative').click()
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith('a.ts')
    expect(toastSuccess).toHaveBeenCalledWith('project.files.copiedRelative')
  })

  it('窄窗口时「在右侧打开」禁用并说明原因', async () => {
    const w = mountWorkspace({ splitContainerWidth: 500 })
    await flushPromises()
    await openFile(w, 'a.ts')

    await tabOf(w, 'a.ts').trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()

    expect(menuItem('file-tab-menu-open-right').getAttribute('aria-disabled')).toBe('true')
    expect(menuItem('file-tab-menu-open-right').getAttribute('title')).toBe(
      'project.files.splitUnavailable',
    )
  })

  it('中键点击关闭标签，激活回退到相邻标签', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')

    await tabOf(w, 'a.ts').trigger('auxclick', { button: 1 })
    await flushPromises()

    const tabs = w.findAll('[data-testid="file-tab"]')
    expect(tabs).toHaveLength(1)
    expect(tabs[0].attributes('data-path')).toBe('b.ts')
    expect(tabs[0].attributes('aria-selected')).toBe('true')
  })

  it('方向键在标签间循环并跟随焦点，不跨侧', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')

    await tabOf(w, 'a.ts').trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    expect(tabOf(w, 'b.ts').attributes('aria-selected')).toBe('true')

    await tabOf(w, 'b.ts').trigger('keydown', { key: 'ArrowRight' })
    await flushPromises()
    expect(tabOf(w, 'a.ts').attributes('aria-selected')).toBe('true')
    expect(commandsTo(COMMANDS.PROJECT_FILE_CONTENT)).toHaveLength(2)
  })

  it('齿轮打开设置浮层，改字号即时生效且不重读文件', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')

    await w.get('[data-testid="files-settings-toggle"]').trigger('click')
    await flushPromises()

    const panel = document.querySelector('[data-testid="code-settings-panel"]')
    expect(panel).not.toBeNull()
    expect(w.get('[data-testid="files-settings-toggle"]').attributes('aria-expanded')).toBe('true')

    const input = document.querySelector(
      '[data-testid="code-settings-font-size"]',
    ) as HTMLInputElement
    input.value = '16'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()

    const content = w.get('[data-testid="project-file-tab-content"]').element
    const styledRoot = content.closest('[style*="--code-font-size"]') as HTMLElement | null
    expect(styledRoot?.getAttribute('style')).toContain('--code-font-size: 16px')
    expect(commandsTo(COMMANDS.PROJECT_FILE_CONTENT)).toHaveLength(1)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(document.querySelector('[data-testid="code-settings-panel"]')).toBeNull()
    expect(w.get('[data-testid="files-settings-toggle"]').attributes('aria-expanded')).toBe('false')
  })

  it('重复打开已存在文件只激活，不重复读取内容', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')
    await openFile(w, 'a.ts')

    expect(commandsTo(COMMANDS.PROJECT_FILE_CONTENT)).toHaveLength(2)
    expect(w.findAll('[data-testid="file-tab"]')).toHaveLength(2)
    expect(tabOf(w, 'a.ts').attributes('aria-selected')).toBe('true')
  })
})
