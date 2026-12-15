/**
 * 文件树视图：类型图标、工具栏动作、无障碍名称
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { nextTick } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFileTree from '@/components/projects/ProjectFileTree.vue'
import ProjectFilesWorkspace from '@/components/projects/ProjectFilesWorkspace.vue'
import { __resetContextMenuForTest, useContextMenu } from '@/composables/useContextMenu'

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
        { name: 'src', nodeType: 'folder', path: 'src' },
        { name: 'main.ts', nodeType: 'file', path: 'src/main.ts' },
        { name: 'main.rs', nodeType: 'file', path: 'main.rs' },
        { name: 'App.vue', nodeType: 'file', path: 'App.vue' },
        { name: 'tool.py', nodeType: 'file', path: 'tool.py' },
        { name: 'LICENSE', nodeType: 'file', path: 'LICENSE' },
        { name: 'notes.unknown', nodeType: 'file', path: 'notes.unknown' },
      ],
    }),
    [COMMANDS.PROJECT_GIT_STATUS]: () => ({
      isGitRepo: false,
      changedPaths: [],
      changes: [],
    }),
  }
}

function makeContext(storage: Partial<PluginContext['storage']> = {}): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: (key: string) => key, getI18n: () => ({ global: { t: (k: string) => k } }) },
    commands: { execute },
    session: {},
    storage: {
      get: async () => undefined,
      set: async () => {},
      delete: async () => {},
      ...storage,
    },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  } as unknown as PluginContext
}

function mountTree(props: Record<string, unknown> = {}) {
  return mount(ProjectFileTree, {
    props: {
      projectId: 'p-1',
      workingDir: '/srv/app',
      active: true,
      ...props,
    },
    global: { provide: { pluginContext: makeContext() } },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  __resetContextMenuForTest()
  routes = defaultRoutes()
  execute.mockImplementation(async (id: string, args: any) => {
    const handler = routes[id]
    if (!handler) throw new Error(`unexpected command: ${id}`)
    return handler(args)
  })
})

describe('ProjectFileTree', () => {
  it('文件节点按语言显示不同图标，未知类型回落通用图标', async () => {
    const wrapper = mountTree()
    await flushPromises()

    const iconFor = (path: string) => {
      const row = wrapper
        .findAll('[data-testid="file-tree-item"]')
        .find((item) => item.attributes('data-path') === path)!
      return row.get('[data-testid="file-type-icon"]')
    }

    expect(iconFor('src/main.ts').attributes('data-kind')).toBe('typescript')
    expect(iconFor('main.rs').attributes('data-kind')).toBe('rust')
    expect(iconFor('App.vue').attributes('data-kind')).toBe('vue')
    expect(iconFor('tool.py').attributes('data-kind')).toBe('python')
    expect(iconFor('LICENSE').attributes('data-kind')).toBe('generic')
    expect(iconFor('notes.unknown').attributes('data-kind')).toBe('generic')

    const tsHtml = iconFor('src/main.ts').html()
    const rsHtml = iconFor('main.rs').html()
    const vueHtml = iconFor('App.vue').html()
    const pyHtml = iconFor('tool.py').html()
    expect(new Set([tsHtml, rsHtml, vueHtml, pyHtml]).size).toBe(4)
    expect(iconFor('LICENSE').html()).toBe(iconFor('notes.unknown').html())
  })

  it('文件夹保留展开/收起图标，不套用文件类型图标', async () => {
    const wrapper = mountTree()
    await flushPromises()

    const folder = wrapper
      .findAll('[data-testid="file-tree-item"]')
      .find((item) => item.attributes('data-path') === 'src')!
    expect(folder.attributes('data-node-type')).toBe('folder')
    expect(folder.find('[data-testid="file-type-icon"]').exists()).toBe(false)
  })

  it('工具栏不再显示工作目录路径，保留刷新 / 全部收起 / 设置', async () => {
    const wrapper = mountTree()
    await flushPromises()

    expect(wrapper.find('[data-testid="project-files-root"]').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('/srv/app')
    expect(wrapper.find('[data-testid="files-refresh"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="files-collapse-all"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="files-settings-toggle"]').exists()).toBe(true)
  })

  it('设置齿轮：aria-expanded 跟随开关，点击向上抛事件', async () => {
    const wrapper = mountTree({ settingsOpen: false })
    await flushPromises()

    const gear = wrapper.get('[data-testid="files-settings-toggle"]')
    expect(gear.attributes('aria-expanded')).toBe('false')
    expect(gear.attributes('aria-controls')).toBe('files-code-settings')
    await gear.trigger('click')
    expect(wrapper.emitted('settings-toggle')).toHaveLength(1)

    await wrapper.setProps({ settingsOpen: true })
    expect(gear.attributes('aria-expanded')).toBe('true')
  })

  it('树容器有非空可访问名称', async () => {
    const wrapper = mountTree()
    await flushPromises()

    expect(wrapper.get('[data-testid="project-file-tree"]').attributes('aria-label')).toBe(
      'project.files.ariaLabel',
    )
  })

  it('当前打开文件在资源管理器中显示选中态', async () => {
    const wrapper = mountTree({ activePath: 'src/main.ts' })
    await flushPromises()

    const rowOf = (path: string) =>
      wrapper
        .findAll('[data-testid="file-tree-item"]')
        .find((item) => item.attributes('data-path') === path)!

    expect(rowOf('src/main.ts').attributes('data-active')).toBe('true')
    expect(rowOf('src/main.ts').attributes('aria-selected')).toBe('true')
    expect(rowOf('main.rs').attributes('data-active')).toBeUndefined()
  })
})
describe('文件树右键菜单', () => {
  function menuState() {
    return useContextMenu().active.value
  }

  function rowOf(wrapper: ReturnType<typeof mountTree>, path: string) {
    return wrapper
      .findAll('[data-testid="file-tree-item"]')
      .find((item) => item.attributes('data-path') === path)!
  }

  it('右键文件打开两项菜单，不触发展开或打开，目标行高亮', async () => {
    const wrapper = mountTree()
    await flushPromises()

    const row = rowOf(wrapper, 'src/main.ts')
    await row.trigger('contextmenu', { clientX: 40, clientY: 60 })
    await nextTick()

    const active = menuState()
    expect(active).not.toBeNull()
    expect(active!.items.map((item) => item.testId)).toEqual([
      'file-tree-menu-copy-relative',
      'file-tree-menu-copy-absolute',
    ])
    expect(active!.items.every((item) => !item.disabled)).toBe(true)
    expect(active!.x).toBe(40)
    expect(active!.y).toBe(60)
    expect(wrapper.emitted('open')).toBeUndefined()
    expect(row.attributes('data-context-target')).toBe('true')
  })

  it('Shift+F10 打开同一菜单', async () => {
    const wrapper = mountTree()
    await flushPromises()

    const row = rowOf(wrapper, 'src/main.ts')
    await row.trigger('keydown', { key: 'F10', shiftKey: true })
    await nextTick()

    expect(menuState()).not.toBeNull()
    expect(wrapper.emitted('open')).toBeUndefined()
  })

  it('文件夹节点同样可复制路径', async () => {
    const wrapper = mountTree()
    await flushPromises()

    await rowOf(wrapper, 'src').trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()

    const active = menuState()
    expect(active!.items.every((item) => !item.disabled)).toBe(true)
    expect(wrapper.emitted('toggle')).toBeUndefined()
  })

  it('项目目录不可用时绝对路径项禁用并给出原因', async () => {
    const wrapper = mountTree({ workingDir: '' })
    await flushPromises()

    await rowOf(wrapper, 'src/main.ts').trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()

    const absolute = menuState()!.items[1]
    expect(absolute.disabled).toBe(true)
    expect(absolute.disabledHint).toBe('project.files.absoluteDisabledHint')
    expect(menuState()!.items[0].disabled).toBe(false)
  })

  it('菜单动作向上抛出复制请求，关闭后清除目标高亮', async () => {
    const wrapper = mountTree()
    await flushPromises()

    const row = rowOf(wrapper, 'src/main.ts')
    await row.trigger('contextmenu', { clientX: 10, clientY: 10 })
    await nextTick()

    menuState()!.items[0].onSelect()
    expect(wrapper.emitted('copy-path')?.[0]).toEqual(['relative', 'src/main.ts'])
    menuState()!.items[1].onSelect()
    expect(wrapper.emitted('copy-path')?.[1]).toEqual(['absolute', 'src/main.ts'])

    useContextMenu().close()
    await nextTick()
    expect(row.attributes('data-context-target')).toBeUndefined()
  })
})

describe('ProjectFilesWorkspace 复制路径', () => {
  const writeText = vi.fn<(text: string) => Promise<void>>()
  let wrapper: VueWrapper | null = null

  beforeEach(() => {
    writeText.mockReset()
    writeText.mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    })
    document.body.innerHTML = ''
  })

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  async function openNodeMenu(path = 'src/main.ts') {
    wrapper = mount(ProjectFilesWorkspace, {
      props: { projectId: 'p-1', workingDir: '/srv/app', active: true },
      attachTo: document.body,
      global: { provide: { pluginContext: makeContext() } },
    })
    await flushPromises()

    const row = wrapper
      .findAll('[data-testid="file-tree-item"]')
      .find((item) => item.attributes('data-path') === path)!
    await row.trigger('contextmenu', { clientX: 20, clientY: 20 })
    await flushPromises()
  }

  it('复制相对路径并提示成功', async () => {
    await openNodeMenu()
    const item = document.querySelector('[data-testid="file-tree-menu-copy-relative"]')
    expect(item).not.toBeNull()
    ;(item as HTMLElement).click()
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith('src/main.ts')
    expect(toastSuccess).toHaveBeenCalledWith('project.files.copiedRelative')
  })

  it('复制绝对路径：项目目录 + 相对路径', async () => {
    await openNodeMenu()
    ;(document.querySelector('[data-testid="file-tree-menu-copy-absolute"]') as HTMLElement).click()
    await flushPromises()

    expect(writeText).toHaveBeenCalledWith('/srv/app/src/main.ts')
    expect(toastSuccess).toHaveBeenCalledWith('project.files.copiedAbsolute')
  })

  it('剪贴板不可用时显性提示失败', async () => {
    writeText.mockRejectedValueOnce(new Error('denied'))
    await openNodeMenu()
    ;(document.querySelector('[data-testid="file-tree-menu-copy-relative"]') as HTMLElement).click()
    await flushPromises()

    expect(toastError).toHaveBeenCalledWith('project.files.copyFailed')
  })
})

describe('资源管理器折叠', () => {
  let wrapper: VueWrapper | null = null

  afterEach(() => {
    wrapper?.unmount()
    wrapper = null
    document.body.innerHTML = ''
  })

  function mountWorkspace(storage: Partial<PluginContext['storage']> = {}) {
    wrapper = mount(ProjectFilesWorkspace, {
      props: { projectId: 'p-1', workingDir: '/srv/app', active: true },
      attachTo: document.body,
      global: { provide: { pluginContext: makeContext(storage) } },
    })
    return wrapper
  }

  it('收起后留窄轨并写 KV，展开后恢复文件树', async () => {
    const set = vi.fn(async () => {})
    const workspace = mountWorkspace({ set })
    await flushPromises()

    const column = workspace.get('[data-testid="workspace-file-tree"]')
    expect(column.classes()).not.toContain('wb-files-tree--collapsed')
    expect(workspace.find('[data-testid="files-explorer-rail"]').exists()).toBe(false)

    await workspace.get('[data-testid="files-explorer-collapse"]').trigger('click')
    await flushPromises()
    expect(column.classes()).toContain('wb-files-tree--collapsed')
    expect(workspace.find('[data-testid="files-explorer-rail"]').exists()).toBe(true)
    expect(workspace.find('[data-testid="project-files"]').isVisible()).toBe(false)
    expect(set).toHaveBeenCalledWith('project.files.explorerCollapsed', true)
    expect(document.activeElement?.getAttribute('data-testid')).toBe('files-explorer-expand')

    await workspace.get('[data-testid="files-explorer-expand"]').trigger('click')
    await flushPromises()
    expect(column.classes()).not.toContain('wb-files-tree--collapsed')
    expect(workspace.find('[data-testid="files-explorer-rail"]').exists()).toBe(false)
    expect(set).toHaveBeenLastCalledWith('project.files.explorerCollapsed', false)
    expect(document.activeElement?.getAttribute('data-testid')).toBe('files-explorer-collapse')
  })

  it('上次收起时重进直接落在窄轨', async () => {
    const get = vi.fn(async () => true)
    const workspace = mountWorkspace({ get })
    await flushPromises()

    expect(get).toHaveBeenCalledWith('project.files.explorerCollapsed')
    expect(workspace.get('[data-testid="workspace-file-tree"]').classes()).toContain(
      'wb-files-tree--collapsed',
    )
    expect(workspace.find('[data-testid="files-explorer-expand"]').exists()).toBe(true)
  })

  it('读取折叠状态失败时按展开处理，文件树仍可用', async () => {
    const get = vi.fn(async () => {
      throw new Error('kv unavailable')
    })
    const workspace = mountWorkspace({ get })
    await flushPromises()

    expect(workspace.get('[data-testid="workspace-file-tree"]').classes()).not.toContain(
      'wb-files-tree--collapsed',
    )
    expect(workspace.find('[data-testid="files-explorer-collapse"]').exists()).toBe(true)
  })
})
