/**
 * 单文件 diff 弹窗的行为
 *
 * 只断言外部可观察结果：发哪条命令、渲染出哪些类型行与双侧行号、四种无内容状态
 * 的显性说明、失败可重试、关闭即退出。
 */
import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { mount, flushPromises } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import ProjectFileDiffDialog from '@/components/projects/ProjectFileDiffDialog.vue'

vi.mock('vue-sonner', () => ({
  toast: { success: vi.fn(), error: vi.fn(), info: vi.fn(), warning: vi.fn() },
}))

type Handler = (args: any) => unknown

const execute = vi.fn()
let routes: Record<string, Handler>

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

function diffResponse(overrides: Record<string, unknown> = {}) {
  return {
    isGitRepo: true,
    fileName: 'a.ts',
    binary: false,
    empty: false,
    truncated: false,
    lines: [
      { type: 'context', content: 'const a = 1', oldLineNo: 1, newLineNo: 1 },
      { type: 'removed', content: 'const b = 2', oldLineNo: 2, newLineNo: null },
      { type: 'added', content: 'const b = 3', oldLineNo: null, newLineNo: 2 },
    ],
    ...overrides,
  }
}

function mountDialog(path = 'src/a.ts') {
  return mount(ProjectFileDiffDialog, {
    props: { projectId: 'p-1', path },
    global: {
      provide: { pluginContext: makeContext() },
      // 弹窗走 <Teleport to="body">：stub 掉让内容留在组件树内可断言
      stubs: { teleport: true },
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  routes = {
    [COMMANDS.PROJECT_FILE_DIFF]: () => diffResponse(),
  }
  execute.mockImplementation(async (command: string, args: any) => {
    const handler = routes[command]
    if (!handler) throw new Error(`unexpected command: ${command}`)
    return handler(args)
  })
})

describe('diff 渲染', () => {
  it('按命令取数并渲染增 / 删 / 上下文行', async () => {
    const wrapper = mountDialog()
    await flushPromises()

    const args = execute.mock.calls.filter((call) => call[0] === COMMANDS.PROJECT_FILE_DIFF)[0][1]
    expect(args).toEqual({ projectId: 'p-1', filePath: 'src/a.ts' })

    expect(wrapper.get('[data-testid="file-diff-name"]').text()).toBe('a.ts')
    expect(wrapper.findAll('[data-type="context"]').length).toBe(1)
    expect(wrapper.findAll('[data-type="removed"]').length).toBe(1)
    expect(wrapper.findAll('[data-type="added"]').length).toBe(1)
    // 双侧行号：删除行只有旧行号、新增行只有新行号
    const removed = wrapper.get('[data-type="removed"]')
    expect(removed.findAll('.wb-diff-no').map((cell) => cell.text())).toEqual(['2', ''])
    const added = wrapper.get('[data-type="added"]')
    expect(added.findAll('.wb-diff-no').map((cell) => cell.text())).toEqual(['', '2'])
  })

  it('非 git 项目给「不可用」，不显示空 diff', async () => {
    routes[COMMANDS.PROJECT_FILE_DIFF] = () =>
      diffResponse({ isGitRepo: false, empty: true, lines: [] })
    const wrapper = mountDialog()
    await flushPromises()

    const notice = wrapper.get('[data-testid="file-diff-notice"]')
    expect(notice.attributes('data-notice')).toBe('not-repo')
    expect(wrapper.find('[data-testid="file-diff-lines"]').exists()).toBe(false)
  })

  it('二进制文件给「不产出文本 diff」', async () => {
    routes[COMMANDS.PROJECT_FILE_DIFF] = () =>
      diffResponse({ binary: true, empty: false, lines: [] })
    const wrapper = mountDialog()
    await flushPromises()
    expect(wrapper.get('[data-testid="file-diff-notice"]').attributes('data-notice')).toBe('binary')
  })

  it('没有可显示的 diff 时说清三种可能', async () => {
    routes[COMMANDS.PROJECT_FILE_DIFF] = () => diffResponse({ empty: true, lines: [] })
    const wrapper = mountDialog()
    await flushPromises()
    expect(wrapper.get('[data-testid="file-diff-notice"]').attributes('data-notice')).toBe('empty')
  })

  it('超长 diff：给截断说明，同时仍显示前若干行', async () => {
    routes[COMMANDS.PROJECT_FILE_DIFF] = () => diffResponse({ truncated: true })
    const wrapper = mountDialog()
    await flushPromises()
    expect(wrapper.get('[data-testid="file-diff-notice"]').attributes('data-notice')).toBe(
      'truncated',
    )
    expect(wrapper.find('[data-testid="file-diff-lines"]').exists()).toBe(true)
  })

  it('读取失败显性展示并可重试', async () => {
    routes[COMMANDS.PROJECT_FILE_DIFF] = () => {
      throw new Error('git failed')
    }
    const wrapper = mountDialog()
    await flushPromises()
    expect(wrapper.find('[data-testid="file-diff-error"]').exists()).toBe(true)

    routes[COMMANDS.PROJECT_FILE_DIFF] = () => diffResponse()
    await wrapper.get('[data-testid="file-diff-retry"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="file-diff-lines"]').exists()).toBe(true)
  })

  it('点关闭向上抛 close', async () => {
    const wrapper = mountDialog()
    await flushPromises()
    await wrapper.get('[data-testid="file-diff-close"]').trigger('click')
    expect(wrapper.emitted('close')).toBeTruthy()
  })
})
