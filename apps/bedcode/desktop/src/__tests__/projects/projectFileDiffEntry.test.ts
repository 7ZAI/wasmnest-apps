/**
 * 「改动标记 → diff」的入口
 *
 * 断言外部可观察行为：点标签上的改动点、点树上的改动点，都会用该文件路径发起
 * `project.file-diff` 并展示弹窗；关闭后回到文件视图。
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFilesWorkspace from '@/components/projects/ProjectFilesWorkspace.vue'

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
      ],
    }),
    [COMMANDS.PROJECT_FILE_CONTENT]: (args: any) => ({
      content: `// ${args.filePath}`,
      fileName: args.filePath,
    }),
    [COMMANDS.PROJECT_GIT_STATUS]: () => ({ isGitRepo: true, changedPaths: ['a.ts', 'b.ts'] }),
    [COMMANDS.PROJECT_FILE_DIFF]: (args: any) => ({
      isGitRepo: true,
      fileName: args.filePath,
      binary: false,
      empty: false,
      truncated: false,
      lines: [{ type: 'added', content: 'new line', oldLineNo: null, newLineNo: 1 }],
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

async function mountWorkspace(): Promise<VueWrapper> {
  const wrapper = mount(ProjectFilesWorkspace, {
    props: { projectId: 'p-1', workingDir: '/srv/app', active: true, splitContainerWidth: 1200 },
    attachTo: document.body,
    global: { provide: { pluginContext: makeContext() }, stubs: { teleport: true } },
  })
  await flushPromises()
  return wrapper as VueWrapper
}

async function openFile(wrapper: VueWrapper, path: string): Promise<void> {
  const row = wrapper
    .findAll('[data-testid="file-tree-item"]')
    .find((item) => item.attributes('data-path') === path)!
  await row.trigger('click')
  await flushPromises()
}

const diffCalls = () => execute.mock.calls.filter((call) => call[0] === COMMANDS.PROJECT_FILE_DIFF)

beforeEach(() => {
  vi.clearAllMocks()
  routes = defaultRoutes()
  execute.mockImplementation(async (command: string, args: any) => {
    const handler = routes[command]
    if (!handler) throw new Error(`unexpected command: ${command}`)
    return handler(args)
  })
  Element.prototype.scrollIntoView = vi.fn()
})

describe('改动点打开 diff', () => {
  it('点标签上的改动点：用该文件路径取 diff 并展示', async () => {
    const wrapper = await mountWorkspace()
    await openFile(wrapper, 'a.ts')

    const dot = wrapper.get('[data-testid="file-tab-changed"]')
    expect(dot.attributes('data-path')).toBe('a.ts')
    await dot.trigger('click')
    await flushPromises()

    expect(diffCalls()[0][1]).toEqual({ projectId: 'p-1', filePath: 'a.ts' })
    expect(wrapper.find('[data-testid="file-diff-dialog"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="file-diff-lines"]').text()).toContain('new line')

    await wrapper.get('[data-testid="file-diff-close"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="file-diff-dialog"]').exists()).toBe(false)
  })

  it('点树上的文件改动点同样能打开（不必先打开文件）', async () => {
    const wrapper = await mountWorkspace()

    const dirtyRow = wrapper
      .findAll('[data-testid="file-tree-item"]')
      .find((row) => row.attributes('data-path') === 'b.ts')!
    await dirtyRow.get('[data-testid="file-tree-changed"]').trigger('click')
    await flushPromises()

    expect(diffCalls()[0][1]).toEqual({ projectId: 'p-1', filePath: 'b.ts' })
    expect(wrapper.find('[data-testid="file-diff-dialog"]').exists()).toBe(true)
  })

  it('点改动点不会同时打开该文件（点标记就是看 diff）', async () => {
    const wrapper = await mountWorkspace()
    const dirtyRow = wrapper
      .findAll('[data-testid="file-tree-item"]')
      .find((row) => row.attributes('data-path') === 'a.ts')!

    await dirtyRow.get('[data-testid="file-tree-changed"]').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('[data-testid="file-tab"]').length).toBe(0)
  })
})
