/**
 * 符号大纲：命令契约、界面接线与跳转栈
 *
 * 分三层验证外部行为：命令回执 → 组件状态（原因 / 截断）、Ctrl+Shift+O 与筛选 /
 * 回车跳转、以及 alt+← 沿跳转栈回退（跨标签）。
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFileTabPane from '@/components/projects/ProjectFileTabPane.vue'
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

/** 订阅登记表：让用例能主动推终态事件（大纲经 worker 异步解析后回来） */
const eventHandlers = new Map<string, (payload: any) => void>()

function emitEvent(name: string, payload: unknown): void {
  eventHandlers.get(name)?.(payload)
}

function makeContext(): PluginContext {
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: (key: string) => key, getI18n: () => ({ global: { t: (k: string) => k } }) },
    commands: { execute },
    session: {},
    storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    events: {
      on: (name: string, handler: (payload: any) => void) => {
        eventHandlers.set(name, handler)
        return { dispose: () => eventHandlers.delete(name) }
      },
      emit: () => {},
    },
  } as unknown as PluginContext
}

function baseRoutes(): Record<string, Handler> {
  return {
    [COMMANDS.PROJECT_FILE_CONTENT]: (args: any) => ({
      content: CONTENT,
      fileName: args.filePath,
    }),
    [COMMANDS.CODE_OUTLINE]: () => OUTLINE,
  }
}

function mountPane(): VueWrapper {
  return mount(ProjectFileTabPane, {
    props: { projectId: 'p-1', path: 'src/a.rs', active: true },
    global: { provide: { pluginContext: makeContext() } },
  }) as VueWrapper
}

function mountWorkspace(): VueWrapper {
  return mount(ProjectFilesWorkspace, {
    props: { projectId: 'p-1', workingDir: '/srv/app', active: true, splitContainerWidth: 1200 },
    attachTo: document.body,
    global: { provide: { pluginContext: makeContext() }, stubs: { teleport: true } },
  }) as VueWrapper
}

const outlineCalls = () => execute.mock.calls.filter((call) => call[0] === COMMANDS.CODE_OUTLINE)

function pressOutlineShortcut(): void {
  window.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'O', ctrlKey: true, shiftKey: true, bubbles: true }),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  eventHandlers.clear()
  routes = baseRoutes()
  execute.mockImplementation(async (command: string, args: any) => {
    const handler = routes[command]
    if (!handler) throw new Error(`unexpected command: ${command}`)
    return handler(args)
  })
  Element.prototype.scrollIntoView = vi.fn()
})

describe('大纲取数', () => {
  it('打开大纲才发命令（不在打开文件时取数）', async () => {
    const wrapper = mountPane()
    await flushPromises()
    expect(outlineCalls().length).toBe(0)

    pressOutlineShortcut()
    await flushPromises()
    expect(outlineCalls()[0][1]).toEqual({ projectId: 'p-1', filePath: 'src/a.rs' })
    expect(wrapper.find('[data-testid="file-outline-panel"]').exists()).toBe(true)
  })

  it('按层级渲染符号并显示行号与种类', async () => {
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()

    const items = wrapper.findAll('[data-testid="file-outline-item"]')
    expect(items.map((item) => item.attributes('data-line'))).toEqual(['2', '6', '7'])
    expect(items.map((item) => item.attributes('data-kind'))).toEqual(['struct', 'impl', 'fn'])
    // 第三项是 impl 的成员：缩进比父级深
    const child = items[2].element as HTMLElement
    expect(child.style.paddingLeft).not.toBe((items[0].element as HTMLElement).style.paddingLeft)
  })

  it('筛选输入即过滤，回车跳到选中符号的行', async () => {
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()

    await wrapper.get('[data-testid="file-outline-filter"]').setValue('go')
    const items = wrapper.findAll('[data-testid="file-outline-item"]')
    expect(items.length).toBe(1)

    await wrapper.get('[data-testid="file-outline-filter"]').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.find('[data-testid="file-outline-panel"]').exists()).toBe(false)
    expect(wrapper.get('.wb-code-lines [data-line="7"]').classes()).toContain('wb-code-line--target')
  })

  it('不支持的语言 / 超限 / 解析失败各有显性文案', async () => {
    routes[COMMANDS.CODE_OUTLINE] = () => ({
      ...OUTLINE,
      supported: false,
      symbols: [],
      reason: 'too-large',
    })
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()
    expect(wrapper.get('[data-testid="file-outline-notice"]').attributes('data-reason')).toBe(
      'too-large',
    )
  })

  it('超过 4000 个符号时给出截断说明', async () => {
    routes[COMMANDS.CODE_OUTLINE] = () => ({ ...OUTLINE, truncated: true })
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()
    expect(wrapper.find('[data-testid="file-outline-truncated"]').exists()).toBe(true)
  })

  it('Escape 关闭大纲', async () => {
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()
    await wrapper.get('[data-testid="file-outline-filter"]').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[data-testid="file-outline-panel"]').exists()).toBe(false)
  })
})

describe('大纲按语言渲染（TypeScript / HTML）', () => {
  const TS_OUTLINE = {
    lang: 'typescript',
    supported: true,
    reason: null,
    truncated: false,
    symbols: [
      { name: 'Shape', kind: 'interface', startLine: 1, endLine: 3, depth: 0, parentIndex: null },
      { name: 'area', kind: 'method', startLine: 2, endLine: 2, depth: 1, parentIndex: 0 },
      { name: 'Circle', kind: 'class', startLine: 5, endLine: 9, depth: 0, parentIndex: null },
      { name: 'area', kind: 'method', startLine: 6, endLine: 8, depth: 1, parentIndex: 2 },
      { name: 'describe', kind: 'function', startLine: 11, endLine: 11, depth: 0, parentIndex: null },
    ],
  }

  const HTML_OUTLINE = {
    lang: 'html',
    supported: true,
    reason: null,
    truncated: false,
    symbols: [
      { name: 'div#app', kind: 'element', startLine: 1, endLine: 6, depth: 0, parentIndex: null },
      { name: 'style', kind: 'style', startLine: 2, endLine: 4, depth: 1, parentIndex: 0 },
      { name: 'script', kind: 'script', startLine: 5, endLine: 5, depth: 1, parentIndex: 0 },
    ],
  }

  async function openOutline(): Promise<VueWrapper> {
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()
    return wrapper
  }

  it('TypeScript 的 interface / class / function 与成员方法各自成条目', async () => {
    routes[COMMANDS.CODE_OUTLINE] = () => TS_OUTLINE
    const wrapper = await openOutline()

    const items = wrapper.findAll('[data-testid="file-outline-item"]')
    expect(items.map((item) => item.attributes('data-kind'))).toEqual([
      'interface',
      'method',
      'class',
      'method',
      'function',
    ])
    expect(items.map((item) => item.attributes('data-line'))).toEqual(['1', '2', '5', '6', '11'])
    // 两个同名方法各挂各的父节点：缩进层级与所属一致
    const indents = items.map((item) => (item.element as HTMLElement).style.paddingLeft)
    expect(indents[1]).toBe(indents[3])
    expect(indents[1]).not.toBe(indents[0])
  })

  it('HTML 的 element / script / style 渲染为可跳转条目', async () => {
    routes[COMMANDS.CODE_OUTLINE] = () => HTML_OUTLINE
    const wrapper = await openOutline()

    const items = wrapper.findAll('[data-testid="file-outline-item"]')
    expect(items.map((item) => item.attributes('data-kind'))).toEqual([
      'element',
      'style',
      'script',
    ])
    expect(items[0].text()).toContain('div#app')

    await items[2].trigger('click')
    await flushPromises()
    expect(wrapper.get('.wb-code-lines [data-line="5"]').classes()).toContain('wb-code-line--target')
  })

  it('种类列宽跟最长种类名走（interface 撑宽，Rust 的短种类不浪费宽度）', async () => {
    routes[COMMANDS.CODE_OUTLINE] = () => TS_OUTLINE
    const ts = await openOutline()
    const list = ts.get('[data-testid="file-outline-list"]').element as HTMLElement
    expect(list.style.getPropertyValue('--wb-kind-ch')).toBe('9')

    routes[COMMANDS.CODE_OUTLINE] = () => OUTLINE
    const rust = await openOutline()
    const rustList = rust.get('[data-testid="file-outline-list"]').element as HTMLElement
    expect(rustList.style.getPropertyValue('--wb-kind-ch')).toBe('6')
  })
})

describe('大纲经 worker 异步解析', () => {
  const PENDING = { pending: true, jobId: 'job-1', lang: 'rust' }

  it('命令回 pending 时保持加载态，不显示空态', async () => {
    routes[COMMANDS.CODE_OUTLINE] = () => PENDING
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()

    expect(wrapper.find('[data-testid="file-outline-loading"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="file-outline-empty"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="file-outline-item"]').length).toBe(0)
  })

  it('终态事件到达后渲染符号并结束加载态', async () => {
    routes[COMMANDS.CODE_OUTLINE] = () => PENDING
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()

    emitEvent('plugin:bedcode:outline', {
      jobId: 'job-1',
      projectId: 'p-1',
      filePath: 'src/a.rs',
      state: 'succeeded',
      outline: OUTLINE,
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="file-outline-loading"]').exists()).toBe(false)
    const items = wrapper.findAll('[data-testid="file-outline-item"]')
    expect(items.map((item) => item.attributes('data-line'))).toEqual(['2', '6', '7'])
  })

  it('终态先于命令回执到达时也能落地（竞态）', async () => {
    // 事件在命令 resolve 之前就推给前端：前端此刻还不知道 jobId
    let resolveCommand: (value: unknown) => void = () => {}
    routes[COMMANDS.CODE_OUTLINE] = () =>
      new Promise((resolve) => {
        resolveCommand = resolve
      })
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()

    emitEvent('plugin:bedcode:outline', {
      jobId: 'job-1',
      projectId: 'p-1',
      filePath: 'src/a.rs',
      state: 'succeeded',
      outline: OUTLINE,
    })
    resolveCommand(PENDING)
    await flushPromises()

    expect(wrapper.find('[data-testid="file-outline-loading"]').exists()).toBe(false)
    expect(wrapper.findAll('[data-testid="file-outline-item"]').length).toBe(3)
  })

  it('job 失败时给出错误文案而不是空白大纲', async () => {
    routes[COMMANDS.CODE_OUTLINE] = () => PENDING
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()

    emitEvent('plugin:bedcode:outline', {
      jobId: 'job-1',
      projectId: 'p-1',
      filePath: 'src/a.rs',
      state: 'failed',
      error: 'worker trap: memory allocation failed',
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="file-outline-loading"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="file-outline-notice"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="file-outline-item"]').length).toBe(0)
  })

  it('别的 jobId 的终态不打断当前在途 job', async () => {
    routes[COMMANDS.CODE_OUTLINE] = () => PENDING
    const wrapper = mountPane()
    await flushPromises()
    pressOutlineShortcut()
    await flushPromises()

    emitEvent('plugin:bedcode:outline', {
      jobId: 'job-other',
      projectId: 'p-1',
      filePath: 'src/b.rs',
      state: 'succeeded',
      outline: OUTLINE,
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="file-outline-loading"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="file-outline-item"]').length).toBe(0)
  })
})

describe('跳转栈（alt+← / alt+→）', () => {
  function mountWorkspaceWithTree(): VueWrapper {
    routes[COMMANDS.PROJECT_FILE_TREE] = () => ({
      children: [
        { name: 'a.rs', nodeType: 'file', path: 'src/a.rs' },
        { name: 'b.rs', nodeType: 'file', path: 'src/b.rs' },
      ],
    })
    return mountWorkspace()
  }

  async function openRow(wrapper: VueWrapper, path: string): Promise<void> {
    const row = wrapper
      .findAll('[data-testid="file-tree-item"]')
      .find((item) => item.attributes('data-path') === path)!
    await row.trigger('click')
    await flushPromises()
  }

  async function jumpTo(wrapper: VueWrapper, index: number): Promise<void> {
    pressOutlineShortcut()
    await flushPromises()
    await wrapper.findAll('[data-testid="file-outline-item"]')[index].trigger('click')
    await flushPromises()
  }

  const activeTab = (wrapper: VueWrapper) =>
    wrapper.get('[data-testid="file-tab-bar"] [aria-selected="true"]').attributes('data-path')

  it('大纲跳转后 alt+← 回退、alt+→ 前进', async () => {
    const wrapper = mountWorkspaceWithTree()
    await flushPromises()
    await openRow(wrapper, 'src/a.rs')

    await jumpTo(wrapper, 0)
    expect(wrapper.get('.wb-code-lines [data-line="2"]').classes()).toContain('wb-code-line--target')
    await jumpTo(wrapper, 2)
    expect(wrapper.get('.wb-code-lines [data-line="7"]').classes()).toContain('wb-code-line--target')

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }),
    )
    await flushPromises()
    expect(wrapper.get('.wb-code-lines [data-line="2"]').classes()).toContain('wb-code-line--target')

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true }),
    )
    await flushPromises()
    expect(wrapper.get('.wb-code-lines [data-line="7"]').classes()).toContain('wb-code-line--target')
  })

  it('跨标签：回退会切回上一个文件并定位', async () => {
    const wrapper = mountWorkspaceWithTree()
    await flushPromises()
    await openRow(wrapper, 'src/a.rs')

    await jumpTo(wrapper, 0)
    await jumpTo(wrapper, 2)
    await openRow(wrapper, 'src/b.rs')
    expect(activeTab(wrapper)).toBe('src/b.rs')

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }),
    )
    await flushPromises()
    expect(activeTab(wrapper)).toBe('src/a.rs')
    expect(wrapper.get('.wb-code-lines [data-line="2"]').classes()).toContain('wb-code-line--target')
  })
})
