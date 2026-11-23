/**
 * 左右分屏：创建 / 合并、活动侧落点、宽度门禁、空态与项目切换
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFilesWorkspace from '@/components/projects/ProjectFilesWorkspace.vue'
import { __resetContextMenuForTest } from '@/composables/useContextMenu'

vi.mock('vue-sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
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

let wrapper: VueWrapper | null = null

function mountWorkspace(extra: Record<string, unknown> = {}) {
  wrapper = mount(ProjectFilesWorkspace, {
    props: {
      projectId: 'p-1',
      workingDir: '/srv/app',
      active: true,
      splitContainerWidth: 1200,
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

function pane(w: VueWrapper, side: 'left' | 'right') {
  return w
    .findAll('[data-testid="file-split-pane"]')
    .find((item) => item.attributes('data-pane') === side)!
}

function tabOf(w: VueWrapper, side: 'left' | 'right', path: string) {
  return pane(w, side)
    .findAll('[data-testid="file-tab"]')
    .find((tab) => tab.attributes('data-path') === path)!
}

beforeEach(() => {
  vi.clearAllMocks()
  __resetContextMenuForTest()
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

describe('分屏创建与合并', () => {
  it('分屏按钮把当前文件放到右侧并激活右侧，左侧保持不变', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')

    await w.get('[data-testid="file-tabs-split-toggle"]').trigger('click')
    await flushPromises()

    expect(w.findAll('[data-testid="file-split-pane"]')).toHaveLength(2)
    expect(pane(w, 'left').findAll('[data-testid="file-tab"]')).toHaveLength(2)
    expect(pane(w, 'right').findAll('[data-testid="file-tab"]')).toHaveLength(1)
    expect(tabOf(w, 'right', 'b.ts').attributes('aria-selected')).toBe('true')
    expect(pane(w, 'right').attributes('data-active')).toBe('true')
    expect(w.get('[data-testid="file-tabs-split-toggle"]').attributes('aria-pressed')).toBe('true')
  })

  it('再次点击分屏按钮合并标签并去重，取消分屏', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')
    await w.get('[data-testid="file-tabs-split-toggle"]').trigger('click')
    await flushPromises()

    await w.get('[data-testid="file-tabs-split-toggle"]').trigger('click')
    await flushPromises()

    expect(w.findAll('[data-testid="file-split-pane"]')).toHaveLength(1)
    const tabs = w.findAll('[data-testid="file-tab"]')
    expect(tabs.map((tab) => tab.attributes('data-path'))).toEqual(['a.ts', 'b.ts'])
    expect(
      tabs.find((tab) => tab.attributes('data-path') === 'b.ts')!.attributes('aria-selected'),
    ).toBe('true')
  })

  it('右键「在右侧打开」已分屏时只替换右侧，不建第三侧', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')
    await w.get('[data-testid="file-tabs-split-toggle"]').trigger('click')
    await flushPromises()

    // 左侧激活 a，右键后在右侧打开 a
    await pane(w, 'left')
      .find('[data-testid="file-tab"][data-path="a.ts"]')
      .trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()
    ;(document.querySelector('[data-testid="file-tab-menu-open-right"]') as HTMLElement).click()
    await flushPromises()

    expect(w.findAll('[data-testid="file-split-pane"]')).toHaveLength(2)
    expect(
      pane(w, 'right')
        .findAll('[data-testid="file-tab"]')
        .map((tab) => tab.attributes('data-path')),
    ).toEqual(['b.ts', 'a.ts'])
    expect(tabOf(w, 'right', 'a.ts').attributes('aria-selected')).toBe('true')
  })
})

describe('活动侧与落点', () => {
  it('聚焦右侧后从文件树打开新文件落在右侧，左侧不变', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')
    await w.get('[data-testid="file-tabs-split-toggle"]').trigger('click')
    await flushPromises()

    pane(w, 'right').element.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await nextTick()

    await openFile(w, 'c.ts')
    expect(
      pane(w, 'right')
        .findAll('[data-testid="file-tab"]')
        .map((tab) => tab.attributes('data-path')),
    ).toContain('c.ts')
    expect(
      pane(w, 'left')
        .findAll('[data-testid="file-tab"]')
        .map((tab) => tab.attributes('data-path')),
    ).toEqual(['a.ts', 'b.ts'])
  })
})

describe('宽度门禁', () => {
  it('代码区不足 640px 时禁用分屏按钮并给出原因', async () => {
    const w = mountWorkspace({ splitContainerWidth: 500 })
    await flushPromises()
    await openFile(w, 'a.ts')

    const toggle = w.get('[data-testid="file-tabs-split-toggle"]')
    expect(toggle.attributes('disabled')).toBe('')
    expect(toggle.attributes('title')).toBe('project.files.splitUnavailable')
  })

  it('已分屏后窗口变窄显示提示条，但布局不自动改变', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await w.get('[data-testid="file-tabs-split-toggle"]').trigger('click')
    await flushPromises()

    await w.setProps({ splitContainerWidth: 500 })
    await nextTick()

    expect(w.find('[data-testid="file-split-narrow-hint"]').exists()).toBe(true)
    expect(w.find('[data-testid="file-split-narrow-hint"]').attributes('role')).toBe('status')
    expect(w.findAll('[data-testid="file-split-pane"]')).toHaveLength(2)
  })
})

describe('副屏空态与项目切换', () => {
  it('右侧标签全部关闭后保留空态，点取消分屏才收起', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await w.get('[data-testid="file-tabs-split-toggle"]').trigger('click')
    await flushPromises()

    await tabOf(w, 'right', 'a.ts').trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()
    ;(document.querySelector('[data-testid="file-tab-menu-close-all"]') as HTMLElement).click()
    await flushPromises()

    expect(w.find('[data-testid="file-split-empty"]').exists()).toBe(true)
    expect(w.findAll('[data-testid="file-split-pane"]')).toHaveLength(2)

    await w.get('[data-testid="file-split-close"]').trigger('click')
    await flushPromises()
    expect(w.findAll('[data-testid="file-split-pane"]')).toHaveLength(1)
  })

  it('切换项目重置分屏与两侧标签', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await w.get('[data-testid="file-tabs-split-toggle"]').trigger('click')
    await flushPromises()

    await w.setProps({ projectId: 'p-2' })
    await flushPromises()

    expect(w.findAll('[data-testid="file-split-pane"]')).toHaveLength(1)
    expect(w.findAll('[data-testid="file-tab"]')).toHaveLength(0)
  })

  it('单侧读取失败不影响另一侧', async () => {
    routes[COMMANDS.PROJECT_FILE_CONTENT] = (args: any) => {
      if (args.filePath === 'b.ts') throw new Error('read failed')
      return { content: `// ${args.filePath}`, fileName: args.filePath }
    }
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')
    await openFile(w, 'b.ts')
    await w.get('[data-testid="file-tabs-split-toggle"]').trigger('click')
    await flushPromises()

    // 右侧是读取失败的 b，左侧切回正常的 a
    await tabOf(w, 'left', 'a.ts').trigger('click')
    await flushPromises()

    expect(pane(w, 'right').find('[data-testid="project-file-tab-error"]').exists()).toBe(true)
    expect(pane(w, 'left').find('[data-testid="project-file-tab-content"]').text()).toContain(
      '// a.ts',
    )
  })
})
