/**
 * 工程文件阅读面的折叠与面包屑
 *
 * 断言外部可观察结果：折叠开关由符号区间生成、点击后隐藏行并出现占位、
 * 点占位恢复；面包屑点击把树逐层展开到对应路径。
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

const OUTLINE = {
  lang: 'rust',
  supported: true,
  reason: null,
  truncated: false,
  symbols: [
    { name: 'Alpha', kind: 'struct', startLine: 2, endLine: 4, depth: 0, parentIndex: null },
    { name: 'Alpha', kind: 'impl', startLine: 6, endLine: 10, depth: 0, parentIndex: null },
    { name: 'go', kind: 'fn', startLine: 7, endLine: 9, depth: 1, parentIndex: 1 },
  ],
}

const CONTENT = [
  '// sample',
  'pub struct Alpha {',
  '    pub id: u64,',
  '}',
  '',
  'impl Alpha {',
  '    pub fn go(&self) {}',
  '    pub fn stop(&self) {}',
  '}',
  '',
].join('\n')

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: (key: string) => key, getI18n: () => ({ global: { t: (k: string) => k } }) },
    commands: { execute },
    storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    events: { on: () => ({ dispose: () => {} }), emit: () => {} },
  } as unknown as PluginContext
}

function baseRoutes(): Record<string, Handler> {
  return {
    [COMMANDS.PROJECT_FILE_CONTENT]: (args: any) => ({
      content: CONTENT,
      fileName: args.filePath,
    }),
    [COMMANDS.CODE_OUTLINE]: () => OUTLINE,
    [COMMANDS.PROJECT_GIT_STATUS]: () => ({ isGitRepo: false, changedPaths: [] }),
    [COMMANDS.PROJECT_FILE_STAT]: (args: any) => ({
      entries: (args.paths ?? []).map((path: string) => ({
        path,
        size: 10,
        mtimeMs: null,
        isFile: true,
      })),
    }),
  }
}

function mountWorkspace(): VueWrapper {
  return mount(ProjectFilesWorkspace, {
    props: { projectId: 'p-1', workingDir: '/srv/app', active: true, splitContainerWidth: 1200 },
    attachTo: document.body,
    global: { provide: { pluginContext: makeContext() }, stubs: { teleport: true } },
  }) as VueWrapper
}

function pressOutlineShortcut(): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'O', ctrlKey: true, shiftKey: true, bubbles: true }),
  )
}

async function openRow(wrapper: VueWrapper, path: string): Promise<void> {
  const row = wrapper
    .findAll('[data-testid="file-tree-item"]')
    .find((item) => item.attributes('data-path') === path)!
  await row.trigger('click')
  await flushPromises()
}

beforeEach(() => {
  vi.clearAllMocks()
  routes = baseRoutes()
  execute.mockImplementation(async (command: string, args: any) => {
    const handler = routes[command]
    if (!handler) throw new Error(`unexpected command: ${command}`)
    return handler(args)
  })
  Element.prototype.scrollIntoView = vi.fn()
})

describe('按符号折叠', () => {
  it('大纲符号到位后出现折叠开关，折叠隐藏区间并给出可展开占位', async () => {
    routes[COMMANDS.PROJECT_FILE_TREE] = () => ({
      children: [{ name: 'a.rs', nodeType: 'file', path: 'src/a.rs' }],
    })
    const wrapper = mountWorkspace()
    await flushPromises()
    await openRow(wrapper, 'src/a.rs')
    pressOutlineShortcut()
    await flushPromises()

    const toggle = wrapper
      .findAll('.wb-code-fold-toggle')
      .find((item) => item.attributes('data-fold-key') === 'impl:Alpha:6')
    expect(toggle, '跨行符号应生成折叠开关').toBeTruthy()
    await toggle!.trigger('click')
    await flushPromises()

    expect(wrapper.get('.wb-code-lines [data-line="7"]').attributes('hidden')).toBeDefined()
    const placeholder = wrapper.find('.wb-code-fold-placeholder')
    expect(placeholder.exists()).toBe(true)

    await placeholder.trigger('click')
    await flushPromises()
    expect(wrapper.get('.wb-code-lines [data-line="7"]').attributes('hidden')).toBeUndefined()
  })

  it('折叠状态按文件记忆：切走再回来仍折叠，另一个文件不受影响', async () => {
    routes[COMMANDS.PROJECT_FILE_TREE] = () => ({
      children: [
        { name: 'a.rs', nodeType: 'file', path: 'src/a.rs' },
        { name: 'b.rs', nodeType: 'file', path: 'src/b.rs' },
      ],
    })
    const wrapper = mountWorkspace()
    await flushPromises()
    await openRow(wrapper, 'src/a.rs')
    pressOutlineShortcut()
    await flushPromises()

    const toggle = wrapper
      .findAll('.wb-code-fold-toggle')
      .find((item) => item.attributes('data-fold-key') === 'impl:Alpha:6')!
    await toggle.trigger('click')
    await flushPromises()
    expect(wrapper.get('.wb-code-lines [data-line="7"]').attributes('hidden')).toBeDefined()

    await openRow(wrapper, 'src/b.rs')
    pressOutlineShortcut()
    await flushPromises()
    expect(
      wrapper
        .findAll('.wb-code-lines [data-line="7"]')
        .some((line) => line.attributes('hidden') !== undefined),
      '另一个文件不应继承折叠状态',
    ).toBe(false)

    await wrapper
      .findAll('[data-testid="file-tab"]')
      .find((tab) => tab.attributes('data-path') === 'src/a.rs')!
      .trigger('click')
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()
    expect(wrapper.get('.wb-code-lines [data-line="7"]').attributes('hidden')).toBeDefined()
  })

  it('切换项目会清空折叠状态，切回后不再继承', async () => {
    routes[COMMANDS.PROJECT_FILE_TREE] = () => ({
      children: [{ name: 'a.rs', nodeType: 'file', path: 'src/a.rs' }],
    })
    const wrapper = mountWorkspace()
    await flushPromises()
    await openRow(wrapper, 'src/a.rs')
    pressOutlineShortcut()
    await flushPromises()
    const toggle = wrapper
      .findAll('.wb-code-fold-toggle')
      .find((item) => item.attributes('data-fold-key') === 'impl:Alpha:6')!
    await toggle.trigger('click')
    await flushPromises()
    expect(wrapper.get('.wb-code-lines [data-line="7"]').attributes('hidden')).toBeDefined()

    await wrapper.setProps({ projectId: 'p-2' })
    await flushPromises()
    await wrapper.setProps({ projectId: 'p-1' })
    await flushPromises()
    await openRow(wrapper, 'src/a.rs')
    pressOutlineShortcut()
    await flushPromises()
    expect(
      wrapper
        .findAll('.wb-code-lines [data-line="7"]')
        .some((line) => line.attributes('hidden') !== undefined),
      '切项目后折叠状态必须清空',
    ).toBe(false)
  })

  it('折叠后跳到被藏起来的行会先展开再定位', async () => {
    routes[COMMANDS.PROJECT_FILE_TREE] = () => ({
      children: [{ name: 'a.rs', nodeType: 'file', path: 'src/a.rs' }],
    })
    const wrapper = mountWorkspace()
    await flushPromises()
    await openRow(wrapper, 'src/a.rs')
    pressOutlineShortcut()
    await flushPromises()
    const toggle = wrapper
      .findAll('.wb-code-fold-toggle')
      .find((item) => item.attributes('data-fold-key') === 'impl:Alpha:6')!
    await toggle.trigger('click')
    await flushPromises()
    expect(wrapper.get('.wb-code-lines [data-line="7"]').attributes('hidden')).toBeDefined()

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'g', ctrlKey: true, bubbles: true }))
    await flushPromises()
    const input = wrapper.get('[data-testid="file-find-input"]')
    await input.setValue('7')
    await input.trigger('keydown', { key: 'Enter' })
    await flushPromises()

    const target = wrapper.get('.wb-code-lines [data-line="7"]')
    expect(target.attributes('hidden')).toBeUndefined()
    expect(target.classes()).toContain('wb-code-line--target')
  })

  it('无符号信息的文件不显示折叠开关，面包屑仍可用', async () => {
    routes[COMMANDS.PROJECT_FILE_TREE] = () => ({
      children: [{ name: 'a.md', nodeType: 'file', path: 'docs/a.md' }],
    })
    routes[COMMANDS.PROJECT_FILE_CONTENT] = () => ({
      content: '# notes\n\nhello',
      fileName: 'a.md',
    })
    routes[COMMANDS.CODE_OUTLINE] = () => ({
      lang: 'unknown',
      supported: false,
      reason: 'unsupported-language',
      truncated: false,
      symbols: [],
    })
    const wrapper = mountWorkspace()
    await flushPromises()
    await openRow(wrapper, 'docs/a.md')
    pressOutlineShortcut()
    await flushPromises()

    expect(wrapper.find('.wb-code-fold-toggle').exists()).toBe(false)
    expect(
      wrapper
        .findAll('[data-testid="file-breadcrumb-segment"]')
        .map((item) => item.attributes('data-path')),
    ).toEqual(['docs', 'docs/a.md'])
  })
})

describe('面包屑定位文件树', () => {
  it('点击中间路径段会逐层展开树并定位到该目录', async () => {
    routes[COMMANDS.PROJECT_FILE_TREE] = (args: any) => {
      if (!args.dirPath) {
        return { children: [{ name: 'src', nodeType: 'folder', path: 'src' }] }
      }
      if (args.dirPath === 'src') {
        return { children: [{ name: 'deep', nodeType: 'folder', path: 'src/deep' }] }
      }
      return { children: [{ name: 'a.ts', nodeType: 'file', path: 'src/deep/a.ts' }] }
    }
    const wrapper = mountWorkspace()
    await flushPromises()
    await openRow(wrapper, 'src')
    await openRow(wrapper, 'src/deep')
    await openRow(wrapper, 'src/deep/a.ts')

    await wrapper.get('[data-testid="files-collapse-all"]').trigger('click')
    await flushPromises()
    const srcRow = () =>
      wrapper
        .findAll('[data-testid="file-tree-item"]')
        .find((item) => item.attributes('data-path') === 'src')!

    expect(srcRow().attributes('aria-expanded')).toBe('false')
    const srcSegment = wrapper
      .findAll('[data-testid="file-breadcrumb-segment"]')
      .find((item) => item.attributes('data-path') === 'src')!
    await srcSegment.trigger('click')
    await flushPromises()
    expect(srcRow().attributes('aria-expanded')).toBe('true')
    expect(
      wrapper
        .findAll('[data-testid="file-tree-item"]')
        .some((item) => item.attributes('data-path') === 'src/deep'),
    ).toBe(true)
  })
})