/**
 * 定义跳转的界面接线
 *
 * 断言外部可观察结果：Ctrl+点击把行列交给命令、三态各自落地（找到即跳 / 歧义
 * 列候选且不自动选 / 未找到显性提示）、F12 用最近点击位置、跳转进入跳转栈。
 * 词提取与符号匹配的正确性在 Rust 单测里锁住，这里不重复解析。
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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
const mounted: VueWrapper[] = []

const A_CONTENT = 'const alpha = 1\nconst beta = alpha\n'
const B_CONTENT = 'export function alpha() {}\nconst other = 2\n'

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
      content: args.filePath.endsWith('b.ts') ? B_CONTENT : A_CONTENT,
      fileName: args.filePath,
    }),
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

function foundCandidate(path = 'src/a.ts', line = 1) {
  return {
    path,
    line,
    column: 7,
    name: 'alpha',
    kind: 'function',
    snippet: 'const alpha = 1',
  }
}

function mountPane(): VueWrapper {
  const wrapper = mount(ProjectFileTabPane, {
    props: { projectId: 'p-1', path: 'src/a.ts', active: true },
    attachTo: document.body,
    global: { provide: { pluginContext: makeContext() } },
  }) as VueWrapper
  mounted.push(wrapper)
  return wrapper
}

function mountWorkspace(): VueWrapper {
  const wrapper = mount(ProjectFilesWorkspace, {
    props: { projectId: 'p-1', workingDir: '/srv/app', active: true, splitContainerWidth: 1200 },
    attachTo: document.body,
    global: { provide: { pluginContext: makeContext() }, stubs: { teleport: true } },
  }) as VueWrapper
  mounted.push(wrapper)
  return wrapper
}

/** 行内第一个文本节点：行号是伪元素、代码包在内容容器里，插入点只能落在文本节点上 */
function firstTextNode(root: Node): Node | null {
  if (root.nodeType === 3) return root
  for (const child of Array.from(root.childNodes)) {
    const found = firstTextNode(child)
    if (found) return found
  }
  return null
}

/** 把浏览器插入点固定在某个行元素的指定字符偏移处（列 = offset + 1） */
function stubCaret(lineEl: Element, offset: number): void {
  ;(document as Document & { caretRangeFromPoint?: unknown }).caretRangeFromPoint = () => {
    const node = firstTextNode(lineEl)
    if (!node) return null
    const range = document.createRange()
    range.setStart(node, offset)
    range.collapse(true)
    return range
  }
}

function lineElement(wrapper: VueWrapper, line: number) {
  return wrapper.get(`.wb-code-lines [data-line="${line}"]`)
}

async function openWorkspaceFile(wrapper: VueWrapper, path: string): Promise<void> {
  const row = wrapper
    .findAll('[data-testid="file-tree-item"]')
    .find((item) => item.attributes('data-path') === path)
  expect(row, `树里应有 ${path}`).toBeTruthy()
  await row!.trigger('click')
  await flushPromises()
}

function definitionCalls() {
  return execute.mock.calls.filter((call) => call[0] === COMMANDS.CODE_DEFINITION)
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

afterEach(() => {
  for (const wrapper of mounted) wrapper.unmount()
  mounted.length = 0
  delete (document as Document & { caretRangeFromPoint?: unknown }).caretRangeFromPoint
})

describe('Ctrl+点击跳定义', () => {
  it('找到唯一定义：命令拿到点击行与列，直接跳到定义行', async () => {
    const wrapper = mountPane()
    await flushPromises()
    routes[COMMANDS.CODE_DEFINITION] = () => ({
      status: 'found',
      word: 'alpha',
      candidates: [foundCandidate()],
      truncated: false,
    })
    const line = lineElement(wrapper, 2)
    stubCaret(line.element, 13)
    await line.trigger('click', { ctrlKey: true })
    await flushPromises()

    const calls = definitionCalls()
    expect(calls).toHaveLength(1)
    expect(calls[0][1]).toMatchObject({
      projectId: 'p-1',
      filePath: 'src/a.ts',
      line: 2,
      column: 14,
    })
    expect(wrapper.find('[data-testid="file-definition-panel"]').exists()).toBe(false)
    expect(lineElement(wrapper, 1).classes()).toContain('wb-code-line--target')
  })

  it('歧义：列出全部候选且不自动选第一个，点候选才跳', async () => {
    const wrapper = mountPane()
    await flushPromises()
    routes[COMMANDS.CODE_DEFINITION] = () => ({
      status: 'ambiguous',
      word: 'alpha',
      candidates: [foundCandidate('src/a.ts', 1), foundCandidate('src/b.ts', 2)],
      truncated: false,
    })
    const line = lineElement(wrapper, 2)
    stubCaret(line.element, 13)
    await line.trigger('click', { ctrlKey: true })
    await flushPromises()

    const items = wrapper.findAll('[data-testid="file-definition-item"]')
    expect(items.map((item) => item.attributes('data-path'))).toEqual([
      'src/a.ts',
      'src/b.ts',
    ])
    expect(
      wrapper.findAll('.wb-code-line--target'),
      '歧义时不得自动跳到任何候选',
    ).toHaveLength(0)

    await items[0].trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="file-definition-panel"]').exists()).toBe(false)
    expect(lineElement(wrapper, 1).classes()).toContain('wb-code-line--target')
  })

  it('未找到：面板显性说明，不发生跳转', async () => {
    const wrapper = mountPane()
    await flushPromises()
    routes[COMMANDS.CODE_DEFINITION] = () => ({
      status: 'not-found',
      word: 'nope',
      candidates: [],
      truncated: false,
    })
    const line = lineElement(wrapper, 2)
    stubCaret(line.element, 13)
    await line.trigger('click', { ctrlKey: true })
    await flushPromises()

    const notice = wrapper.get('[data-testid="file-definition-not-found"]')
    expect(notice.text()).toBe('project.definition.notFound')
    expect(wrapper.findAll('.wb-code-line--target')).toHaveLength(0)
  })
})

describe('F12 与跳转栈', () => {
  it('F12 用最近一次点击的符号触发；从没点过时提示先点击', async () => {
    const wrapper = mountPane()
    await flushPromises()
    routes[COMMANDS.CODE_DEFINITION] = () => ({
      status: 'found',
      word: 'alpha',
      candidates: [foundCandidate('src/a.ts', 1)],
      truncated: false,
    })

    // 先点一次（不带 Ctrl）：只记落点，不查询
    const line = lineElement(wrapper, 2)
    stubCaret(line.element, 13)
    await line.trigger('click')
    await flushPromises()
    expect(definitionCalls()).toHaveLength(0)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F12', bubbles: true }))
    await flushPromises()
    expect(definitionCalls()).toHaveLength(1)
    expect(definitionCalls()[0][1]).toMatchObject({ line: 2, column: 14 })
    expect(lineElement(wrapper, 1).classes()).toContain('wb-code-line--target')
  })

  it('跨文件跳转进入跳转栈，Alt+← 回到原文件', async () => {
    routes[COMMANDS.PROJECT_FILE_TREE] = () => ({
      children: [
        { name: 'a.ts', nodeType: 'file', path: 'src/a.ts' },
        { name: 'b.ts', nodeType: 'file', path: 'src/b.ts' },
      ],
    })
    routes[COMMANDS.CODE_DEFINITION] = () => ({
      status: 'found',
      word: 'alpha',
      candidates: [foundCandidate('src/b.ts', 1)],
      truncated: false,
    })
    const wrapper = mountWorkspace()
    await flushPromises()
    await openWorkspaceFile(wrapper, 'src/a.ts')

    const line = lineElement(wrapper, 2)
    stubCaret(line.element, 13)
    await line.trigger('click', { ctrlKey: true })
    await flushPromises()

    const bTab = () =>
      wrapper
        .findAll('[data-testid="file-tab"]')
        .find((tab) => tab.attributes('data-path') === 'src/b.ts')
    expect(bTab(), '跳转应打开目标文件标签').toBeTruthy()
    expect(bTab()!.attributes('aria-selected')).toBe('true')

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true, bubbles: true }),
    )
    await flushPromises()
    const aTab = wrapper
      .findAll('[data-testid="file-tab"]')
      .find((tab) => tab.attributes('data-path') === 'src/a.ts')!
    expect(aTab.attributes('aria-selected')).toBe('true')
  })

  it('没有落点时 F12 只提示先点击符号，不发查询', async () => {
    const wrapper = mountPane()
    await flushPromises()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F12', bubbles: true }))
    await flushPromises()
    expect(definitionCalls()).toHaveLength(0)
    expect(wrapper.find('[data-testid="file-definition-no-cursor"]').exists()).toBe(true)
  })
})