/**
 * 工程文件 Markdown 预览与标签浏览状态
 *
 * 覆盖三件事：
 * 1. `.md` 标签默认进入渲染预览，可切回源码再切回预览；
 * 2. 标签切换 / 预览切换记住各自的滚动位置（不回到顶部、不重新刷新）；
 * 3. 大文件降级、预览态下的源码快捷键与内容缓存命中不闪 loading。
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { effectScope, ref, watch } from 'vue'
import { mount, flushPromises, type VueWrapper } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFilesWorkspace from '@/components/projects/ProjectFilesWorkspace.vue'
import { useFileContentCache } from '@/composables/useFileContentCache'
import { useProjectFileContent } from '@/composables/useProjectFileContent'
import { __resetContextMenuForTest } from '@/composables/useContextMenu'

vi.mock('vue-sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

type Handler = (args: any) => unknown

const execute = vi.fn()
let routes: Record<string, Handler>

const MD_CONTENT = [
  '# 标题',
  '',
  '- 一',
  '- 二',
  '',
  '```ts',
  'const a = 1',
  '```',
  '',
  '| a | b |',
  '| --- | --- |',
  '| 1 | 2 |',
].join('\n')

/** 折叠用例内容：符号区间与 `FOLD_OUTLINE` 的行号对应 */
const FOLD_CONTENT = [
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

const FOLD_OUTLINE = {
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

function defaultRoutes(): Record<string, Handler> {
  return {
    [COMMANDS.PROJECT_FILE_TREE]: () => ({
      children: [
        { name: 'a.md', nodeType: 'file', path: 'a.md' },
        { name: 'a.ts', nodeType: 'file', path: 'a.ts' },
        { name: 'b.ts', nodeType: 'file', path: 'b.ts' },
        { name: 'big.md', nodeType: 'file', path: 'big.md' },
        { name: 'fold.md', nodeType: 'file', path: 'fold.md' },
      ],
    }),
    [COMMANDS.PROJECT_FILE_CONTENT]: (args: any) => {
      if (args.filePath === 'big.md') {
        return { content: `# 大文件\n${'x'.repeat(200_001)}`, fileName: 'big.md' }
      }
      if (args.filePath === 'a.md') return { content: MD_CONTENT, fileName: 'a.md' }
      if (args.filePath === 'fold.md') return { content: FOLD_CONTENT, fileName: 'fold.md' }
      return { content: `// ${args.filePath}`, fileName: args.filePath }
    },
    [COMMANDS.CODE_OUTLINE]: () => FOLD_OUTLINE,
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

function mountWorkspace() {
  wrapper = mount(ProjectFilesWorkspace, {
    props: {
      projectId: 'p-1',
      workingDir: '/srv/app',
      active: true,
      splitContainerWidth: 1200,
    },
    attachTo: document.body,
    global: { provide: { pluginContext: makeContext() } },
  })
  return wrapper
}

function pane(w: VueWrapper) {
  return w.get('[data-testid="file-split-pane"][data-pane="left"]')
}

async function openFile(w: VueWrapper, path: string) {
  const row = w
    .findAll('[data-testid="file-tree-item"]')
    .find((item) => item.attributes('data-path') === path)!
  await row.trigger('click')
  await flushPromises()
}

async function activateTab(w: VueWrapper, path: string) {
  const tab = pane(w)
    .findAll('[data-testid="file-tab"]')
    .find((item) => item.attributes('data-path') === path)!
  await tab.trigger('click')
  await flushPromises()
}

function scrollElement(w: VueWrapper): HTMLElement {
  return pane(w).get('[data-scroll="project-file-tab"]').element as HTMLElement
}

function preview(w: VueWrapper) {
  return pane(w).find('[data-testid="project-file-tab-preview"]')
}

function toggleButton(w: VueWrapper) {
  return pane(w).find('[data-testid="file-markdown-view-toggle"]')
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
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = null
  document.body.innerHTML = ''
})

describe('Markdown 预览', () => {
  it('打开 md 标签默认渲染预览，标题 / 列表 / 代码块 / 表格都成结构', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.md')

    const body = preview(w)
    expect(body.exists()).toBe(true)
    expect(pane(w).find('[data-testid="project-file-tab-content"]').exists()).toBe(false)
    expect(body.element.querySelector('h1')?.textContent).toBe('标题')
    expect(body.element.querySelectorAll('ul li')).toHaveLength(2)
    expect(body.element.querySelector('pre code[data-lang="ts"]')?.textContent).toContain(
      'const a = 1',
    )
    expect(body.element.querySelectorAll('table tbody tr')).toHaveLength(1)
    expect(toggleButton(w).exists()).toBe(true)
  })

  it('预览 ↔ 源码可切换，切换后按文件记住用户选择', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.md')

    await toggleButton(w).trigger('click')
    await flushPromises()
    expect(preview(w).exists()).toBe(false)
    expect(pane(w).get('[data-testid="project-file-tab-content"]').text()).toContain('# 标题')

    // 打开别的文件再切回来：a.md 仍停在源码视图（浏览状态不被重置）
    await openFile(w, 'a.ts')
    await activateTab(w, 'a.md')
    expect(preview(w).exists()).toBe(false)
    expect(pane(w).get('[data-testid="project-file-tab-content"]').text()).toContain('# 标题')

    // 再切回预览
    await toggleButton(w).trigger('click')
    await flushPromises()
    expect(preview(w).exists()).toBe(true)
    expect(preview(w).element.querySelector('h1')?.textContent).toBe('标题')
  })

  it('源码里折叠的区间在预览 ↔ 源码切换后仍然生效', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'fold.md')
    await toggleButton(w).trigger('click')
    await flushPromises()

    window.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'O', ctrlKey: true, shiftKey: true, bubbles: true }),
    )
    await flushPromises()
    const foldToggle = pane(w)
      .findAll('.wb-code-fold-toggle')
      .find((item) => item.attributes('data-fold-key') === 'impl:Alpha:6')
    expect(foldToggle, '大纲到位后生成折叠开关').toBeTruthy()
    await foldToggle!.trigger('click')
    await flushPromises()
    expect(pane(w).get('.wb-code-lines [data-line="7"]').attributes('hidden')).toBeDefined()

    await toggleButton(w).trigger('click')
    await flushPromises()
    expect(preview(w).exists()).toBe(true)

    await toggleButton(w).trigger('click')
    await flushPromises()
    expect(pane(w).get('.wb-code-lines [data-line="7"]').attributes('hidden')).toBeDefined()
    expect(pane(w).find('.wb-code-fold-placeholder').exists()).toBe(true)
  })

  it('同一文件在另一个标签（另一侧）仍默认预览，模式互不串味', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.md')
    await toggleButton(w).trigger('click')
    await flushPromises()

    await w.get('[data-testid="file-tabs-split-toggle"]').trigger('click')
    await flushPromises()

    const right = w
      .findAll('[data-testid="file-split-pane"]')
      .find((item) => item.attributes('data-pane') === 'right')!
    expect(right.find('[data-testid="project-file-tab-preview"]').exists()).toBe(true)
  })

  it('大文件 md 不渲染预览，退回源码并给出显性提示', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'big.md')

    expect(preview(w).exists()).toBe(false)
    expect(pane(w).get('[data-testid="project-file-tab-content"]').text()).toContain('大文件')
    expect(pane(w).get('[data-testid="file-markdown-preview-too-large"]').exists()).toBe(true)
    expect(toggleButton(w).exists()).toBe(false)
  })

  it('从源码切到预览时收起查找条，不留浮层遮挡阅读', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.md')

    // 先切到源码并打开查找
    await toggleButton(w).trigger('click')
    await flushPromises()
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }))
    await flushPromises()
    expect(pane(w).find('[data-testid="file-find-bar"]').exists()).toBe(true)

    // 再看预览：查找条自动关闭
    await toggleButton(w).trigger('click')
    await flushPromises()
    expect(preview(w).exists()).toBe(true)
    expect(pane(w).find('[data-testid="file-find-bar"]').exists()).toBe(false)
  })

  it('预览态按 Ctrl+F 自动切回源码并打开查找条', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.md')
    expect(preview(w).exists()).toBe(true)

    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true, bubbles: true }))
    await flushPromises()

    expect(preview(w).exists()).toBe(false)
    expect(pane(w).find('[data-testid="file-find-bar"]').exists()).toBe(true)
  })
})

describe('标签浏览状态', () => {
  it('源码标签来回切换恢复各自的滚动位置', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.ts')

    scrollElement(w).scrollTop = 420
    scrollElement(w).scrollLeft = 24

    await openFile(w, 'b.ts')
    expect(scrollElement(w).scrollTop).toBe(0)

    await activateTab(w, 'a.ts')
    expect(scrollElement(w).scrollTop).toBe(420)
    expect(scrollElement(w).scrollLeft).toBe(24)
  })

  it('Markdown 的预览与源码各记一套滚动位置', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.md')

    const previewScroll = scrollElement(w)
    previewScroll.scrollTop = 310

    await toggleButton(w).trigger('click')
    await flushPromises()
    const sourceScroll = scrollElement(w)
    expect(sourceScroll.scrollTop).toBe(0)
    sourceScroll.scrollTop = 120

    await toggleButton(w).trigger('click')
    await flushPromises()
    expect(scrollElement(w).scrollTop).toBe(310)

    await toggleButton(w).trigger('click')
    await flushPromises()
    expect(scrollElement(w).scrollTop).toBe(120)
  })

  it('关闭标签后重新打开回到默认预览、滚动归零', async () => {
    const w = mountWorkspace()
    await flushPromises()
    await openFile(w, 'a.md')
    await toggleButton(w).trigger('click')
    await flushPromises()
    scrollElement(w).scrollTop = 90

    const close = pane(w)
      .findAll('[data-testid="file-tab"]')
      .find((item) => item.attributes('data-path') === 'a.md')!
      .get('[data-testid="file-tab-close"]')
    await close.trigger('click')
    await flushPromises()

    await openFile(w, 'a.md')
    expect(preview(w).exists()).toBe(true)
    expect(scrollElement(w).scrollTop).toBe(0)
  })
})

describe('内容缓存命中', () => {
  it('第二次 load 直接呈现缓存，不进入 loading 态', async () => {
    const context = makeContext()
    const projectId = ref('p-1')
    const path = ref('a.ts')
    const cache = useFileContentCache(context, projectId)

    const scope = effectScope()
    let api!: ReturnType<typeof useProjectFileContent>
    const loadingStates: boolean[] = []
    scope.run(() => {
      api = useProjectFileContent(context, projectId, path, cache)
      watch(api.isLoading, (value) => loadingStates.push(value), { flush: 'sync' })
    })

    await api.load()
    expect(api.content.value).toBe('// a.ts')
    expect(commandsTo(COMMANDS.PROJECT_FILE_CONTENT)).toHaveLength(1)

    await api.load()
    expect(api.content.value).toBe('// a.ts')
    expect(commandsTo(COMMANDS.PROJECT_FILE_CONTENT)).toHaveLength(1)
    expect(loadingStates).toEqual([true, false])

    scope.stop()
  })
})
