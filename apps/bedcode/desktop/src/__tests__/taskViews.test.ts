/**
 * 任务域视图行为契约（票 17，自 `com.wasmnest.auto-task` 前端搬入）
 *
 * 旧插件工程此前没有任何测试面（spec S3 记为覆盖缺口），搬迁正好补上。
 * 契约来源：搬迁前的组件行为 + spec D6「界面维持，贡献方换人」（像素与交互不变，
 * 只换归属与命令命名空间）。断言全部是外部可见行为——发往插件后端的命令名与入参、
 * 事件驱动的重取数、可见文案 key（i18n 桩直返 key）；不测内部状态、不测 mock 自身。
 *
 * 契约清单：
 * - M1 常驻不取数：弹窗随激活常驻挂载，但只在可见时才发取数命令（避免每 webview
 *   常驻轮询后端）
 * - M2 取数走新命令命名空间：队列 / 当前任务 / 开关 / 预设四条各一次且带 session_id
 * - M3 入队：输入回车 → `task.queue-add` 收 {session_id, prompt}，随后重取队列
 * - M4 开关：目标值在 await 前固化（事件先于 invoke 返回到达也不回翻）
 * - M5 事件门：队列变更仅在可见时重取
 * - H1 历史视图挂载即拉六域数据（记录 / 定时 / 会话配置 / 运行中会话 / 任务队列 / 预设）
 * - H2 记录筛选：history-list 与 history-stats 收同一份筛选条件，且带分页 limit/offset
 * - H3 无会话时的创建路径落预设（不写队列）
 * - H4 选择「创建新的 {配置} 会话」时任务写入任务队列（create-and-enqueue，
 *    不写运行中会话队列/预设）
 * - H5 任务队列卡片：启动 → config-queue-start；自动模式开关 → config-queue-set-auto
 * - H6 预设「加入队列」：写入所选目标任务队列（preset-enqueue-queue）
 * - H7 任务队列未执行任务可行内编辑：queue-update 收占位键 scope + 改写后 prompt
 */

import { COMMANDS } from '@/commands'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { mount, flushPromises } from '@vue/test-utils'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import TaskQueueModal from '../components/TaskQueueModal.vue'
import TaskHistoryView from '../components/TaskHistoryView.vue'
import { taskModalVisible } from '../state'

// 日期选择器与宿主共享下拉：只关心命令调用与渲染文案，第三方控件内部实现不进契约
vi.mock('@vuepic/vue-datepicker', () => ({
  default: { name: 'Datepicker', render: () => null },
}))
vi.mock('@binblink/wasmnest-plugin-sdk-desktop/ui', () => ({
  default: { name: 'Select', props: ['modelValue'], template: '<div />' },
}))

// app 自有 router：终端窗口路由参数即当前会话 id（宿主前端下沉：sharedRouter
// 直读 src/router；default 经 getter 惰性求值，测试可随时换桩）
const routerStub = vi.hoisted(() => ({
  current: {
    push: vi.fn(async () => {}),
    currentRoute: { value: { params: { id: '' }, query: {} } },
  } as unknown,
}))
vi.mock('@/router', () => ({
  get default() {
    return routerStub.current
  },
}))

const SESSION_ID = 'sess-1'
const TARGET = {
  project_id: 'p1',
  project_name: '项目一',
  environment: 'linux',
  working_dir: '/work',
  agent_id: 'claude',
  agent_name: 'Claude Code',
  supported: true,
  config_id: 'c1',
  active_session_id: SESSION_ID,
  active_status: 'running',
  pending_count: 0,
}

/** 命令面路由：按新命令 id 返回最小可渲染载荷，并记录调用 */
async function defaultExecute(command: string, args?: unknown) {
  switch (command) {
    case COMMANDS.TASK_QUEUE_LIST:
      return {
        tasks: [],
        active_task: null,
        session_id: (args as { session_id: string }).session_id,
      }
    case COMMANDS.TASK_HISTORY_LIST:
      return { tasks: [], total: 0 }
    case COMMANDS.TASK_HISTORY_STATS:
      return { total: 0, completed: 0, success_rate: 0 }
    case COMMANDS.TASK_LOG_SESSION:
      return taskLogDetail()
    case COMMANDS.AGENT_GET_RESUME_COMMAND:
      return { command: 'claude --resume c-1', binary: 'claude', displayName: 'Claude Code' }
    case COMMANDS.AGENT_SCAN_USAGE:
      return { state: { status: 'syncing' } }
    case COMMANDS.AGENT_GET_USAGE_STATE:
      return { state: { status: 'ok' } }
    case COMMANDS.TASK_TARGETS:
      return { targets: [TARGET] }
    case COMMANDS.TASK_PRESET_LIST:
      return {
        presets: [
          {
            id: 'p1',
            project_id: 'p1',
            agent_id: 'claude',
            prompt: '预设内容',
            created_at: '',
          },
        ],
      }
    case COMMANDS.TASK_SESSION_SETTINGS:
      return { auto_execute: false, auto_answer: false }
    case COMMANDS.TASK_RUNNING_SESSIONS:
      return {
        sessions: [
          {
            session_id: SESSION_ID,
            project_id: 'p1',
            project_name: '项目一',
            agent: 'claude',
            is_supported: true,
            task_status: 'idle',
          },
        ],
      }
    case COMMANDS.TASK_SCHEDULED_LIST:
      return { jobs: [] }
    case COMMANDS.TASK_QUEUE_ADD:
      return { task_id: 't1', position: 0 }
    case COMMANDS.TASK_CREATE_AND_ENQUEUE:
      return { queue_id: 'q1', task_id: 't2', position: 0 }
    case COMMANDS.TASK_CONFIG_QUEUES_LIST:
      return {
        queues: [
          {
            id: 'q1',
            config_id: 'c1',
            name: 'claude-dev',
            workingDir: '/work',
            auto_mode: false,
            created_at: '2026-01-01 00:00:00',
            tasks: [{ id: 'qt1', prompt: '队列任务一', position: 1, status: 'pending' }],
          },
        ],
      }
    case COMMANDS.TASK_CONFIG_QUEUE_START:
      return { session_id: 'new-sess-1' }
    case COMMANDS.TASK_CONFIG_QUEUE_SET_AUTO:
      return { auto_mode: true }
    case COMMANDS.TASK_PRESET_ENQUEUE:
      return { task_id: 't3', position: 0 }
    case COMMANDS.TASK_QUEUE_UPDATE:
      return { updated: true }
    case COMMANDS.TASK_QUEUE_REMOVE:
      return { removed: true }
    case COMMANDS.TASK_PRESET_CREATE:
      return { preset_id: 'p2' }
    case COMMANDS.TASK_SET_AUTO_MODE:
      return { ok: true }
    default:
      throw new Error(`unexpected command: ${command}`)
  }
}

const execute = vi.fn(defaultExecute)

function makeContext(): PluginContext {
  return {
    i18n: { t: (key: string) => key, getI18n: () => undefined },
    commands: { execute },
    events: { on: () => ({ dispose: () => {} }) },
  } as unknown as PluginContext
}

function mountComponent(component: unknown) {
  return mount(component as never, {
    global: { provide: { pluginContext: makeContext() }, stubs: { teleport: true } },
  })
}

function commandsTo(id: string) {
  return execute.mock.calls.filter((c) => c[0] === id)
}

describe('TaskQueueModal（终端工具栏任务弹窗）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    execute.mockImplementation(defaultExecute)
    routerStub.current = {
      push: vi.fn(async () => {}),
      currentRoute: { value: { params: { id: SESSION_ID }, query: {} } },
    }
    taskModalVisible.value = false
  })

  it('M1 常驻挂载不发取数命令，打开后才发', async () => {
    const wrapper = mountComponent(TaskQueueModal)
    await flushPromises()
    expect(execute).not.toHaveBeenCalled()

    taskModalVisible.value = true
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_QUEUE_LIST)).toHaveLength(1)
    wrapper.unmount()
  })

  it('M2 打开时按新命令命名空间取四域数据，且逐条带当前会话 id', async () => {
    const wrapper = mountComponent(TaskQueueModal)
    taskModalVisible.value = true
    await flushPromises()

    for (const id of [
      COMMANDS.TASK_QUEUE_LIST,
      COMMANDS.TASK_HISTORY_LIST,
      COMMANDS.TASK_SESSION_SETTINGS,
    ]) {
      const calls = commandsTo(id)
      expect(calls, `${id} 应被调用`).toHaveLength(1)
      expect(calls[0][1]).toMatchObject({ session_id: SESSION_ID })
    }
    // 预设是全局列表：调用不带任何入参（不按会话过滤）
    expect(commandsTo(COMMANDS.TASK_PRESET_LIST)).toEqual([[COMMANDS.TASK_PRESET_LIST]])
    wrapper.unmount()
  })

  it('M3 输入回车入队：queue-add 收 session_id + prompt，成功后重取队列', async () => {
    const wrapper = mountComponent(TaskQueueModal)
    taskModalVisible.value = true
    await flushPromises()
    const queueCallsBefore = commandsTo(COMMANDS.TASK_QUEUE_LIST).length

    const input = wrapper.find('textarea')
    expect(input.exists()).toBe(true)
    await input.setValue('  跑一轮回归  ')
    await input.trigger('keydown', { key: 'Enter', shiftKey: false, isComposing: false })
    await flushPromises()

    expect(commandsTo(COMMANDS.TASK_QUEUE_ADD)).toEqual([
      [COMMANDS.TASK_QUEUE_ADD, { session_id: SESSION_ID, prompt: '跑一轮回归' }],
    ])
    expect(commandsTo(COMMANDS.TASK_QUEUE_LIST).length).toBe(queueCallsBefore + 1)
    wrapper.unmount()
  })

  it('M4 两个开关各自独立下发目标值（不是整包覆盖）', async () => {
    const wrapper = mountComponent(TaskQueueModal)
    taskModalVisible.value = true
    await flushPromises()

    // 开关是无文本的 role=switch 按钮，标签在同行的 p 里；按出现顺序取
    const switches = wrapper.findAll('button[role="switch"]')
    expect(switches).toHaveLength(2)
    expect(switches[0].attributes('aria-checked')).toBe('false')

    await switches[0].trigger('click')
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_SET_AUTO_MODE)).toEqual([
      [COMMANDS.TASK_SET_AUTO_MODE, { session_id: SESSION_ID, auto_execute: true }],
    ])

    await switches[1].trigger('click')
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_SET_AUTO_MODE)[1]).toEqual([
      COMMANDS.TASK_SET_AUTO_MODE,
      { session_id: SESSION_ID, auto_answer: true },
    ])
    wrapper.unmount()
  })

  it('M5 队列变更事件仅在弹窗可见时重取队列', async () => {
    let onEvent: ((data: unknown) => void) | null = null
    execute.mockImplementation(defaultExecute)
    const context = {
      i18n: { t: (key: string) => key, getI18n: () => undefined },
      commands: { execute },
      events: {
        on: (event: string, handler: (data: unknown) => void) => {
          if (event === 'task:queue-changed') onEvent = handler
          return { dispose: () => {} }
        },
      },
    } as unknown as PluginContext

    const wrapper = mount(TaskQueueModal, {
      global: { provide: { pluginContext: context }, stubs: { teleport: true } },
    })
    taskModalVisible.value = true
    await flushPromises()
    expect(onEvent).toBeTruthy()

    const before = commandsTo(COMMANDS.TASK_QUEUE_LIST).length
    taskModalVisible.value = false
    onEvent?.({ session_id: SESSION_ID })
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_QUEUE_LIST)).toHaveLength(before)

    taskModalVisible.value = true
    await flushPromises()
    const afterOpen = commandsTo(COMMANDS.TASK_QUEUE_LIST).length
    onEvent?.({ session_id: SESSION_ID })
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_QUEUE_LIST).length).toBeGreaterThan(afterOpen)
    wrapper.unmount()
  })
})

// ==================== 任务日志详情夹具（与后端 log-session 线形状同构） ====================

const TASK_FIXTURE = {
  id: 'task-1',
  description: '跑一轮回归',
  status: 'completed',
  agent: 'claude',
  source: 'queue',
  session_id: 'sess-1',
  claude_sid: 'c-1',
  working_dir: '/work/proj',
  auto_approve: 0,
  exit_reason: null,
  created_at: '2026-11-07 10:00:00',
  started_at: '2026-11-07 10:00:05',
  completed_at: '2026-11-07 10:01:05',
  input_tokens: 120,
  output_tokens: 30,
}

/** 成功读到的详情：两条事件 + 两行原始 JSONL（倒序渲染见组件契约） */
function taskLogDetail() {
  return {
    task: TASK_FIXTURE,
    adapter: 'claude',
    cliSessionId: 'c-1',
    resolvedBy: 'claude_sid',
    reason: null,
    log: {
      events: [
        { ts: 1_700_000_000_000, role: 'user', text: '请跑回归', model: null, tokens: null },
        {
          ts: 1_700_000_001_000,
          role: 'assistant',
          text: '已完成',
          model: 'opus',
          tokens: { input: 120, output: 30, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
        },
      ],
      eventsTruncated: false,
      raw: ['{"type":"user"}', '{"type":"assistant"}'],
      rawTruncated: false,
      skippedLines: 0,
    },
  }
}

describe('TaskHistoryView（侧边栏任务历史）', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    execute.mockImplementation(defaultExecute)
    routerStub.current = {
      push: vi.fn(async () => {}),
      currentRoute: { value: { params: { id: SESSION_ID }, query: {} } },
    }
    taskModalVisible.value = false
  })

  it('H1 挂载即拉六域数据（命令名全部落 task.* 命名空间）', async () => {
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()

    for (const id of [
      COMMANDS.TASK_HISTORY_LIST,
      COMMANDS.TASK_HISTORY_STATS,
      COMMANDS.TASK_SCHEDULED_LIST,
      COMMANDS.TASK_TARGETS,
      COMMANDS.TASK_RUNNING_SESSIONS,
      COMMANDS.TASK_CONFIG_QUEUES_LIST,
      COMMANDS.TASK_PRESET_LIST,
    ]) {
      expect(commandsTo(id), `${id} 未被调用`).toHaveLength(1)
    }
    wrapper.unmount()
  })

  it('H1-1 页签顺序：自动任务 → 定时任务 → 任务日志 → 统计', async () => {
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()
    const ids = wrapper
      .findAll('[data-testid^="tasks-tab-"]')
      .map((b) => b.attributes('data-testid'))
    expect(ids).toEqual([
      'tasks-tab-current',
      'tasks-tab-scheduled',
      'tasks-tab-records',
      'tasks-tab-stats',
    ])
    // 首页签文案由 i18n 真源钉住（测试里 i18n 桩直返 key，读不到中文）
    const zh = readFileSync(resolve(process.cwd(), 'src/i18n/zh-CN.ts'), 'utf8')
    expect(zh).toMatch(/'task\.tabsCurrent': '自动任务'/)
    wrapper.unmount()
  })

  it('H2 列表与统计共用同一份筛选条件，列表另带分页参数', async () => {
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()

    const list = commandsTo(COMMANDS.TASK_HISTORY_LIST)[0][1] as Record<string, unknown>
    const stats = commandsTo(COMMANDS.TASK_HISTORY_STATS)[0][1] as Record<string, unknown>
    expect(list).toEqual({ ...stats, limit: expect.any(Number), offset: expect.any(Number) })
    wrapper.unmount()
  })

  it('H3 未选目标时创建落预设、不写任何队列；选了项目 + agent 才入队', async () => {
    const inputs = () => wrapper.findAll('textarea')
    const createBox = () => inputs()[inputs().length - 1]

    // 清空默认目标：创建只落预设（带空目标）
    let wrapper = mountComponent(TaskHistoryView)
    await flushPromises()
    wrapper.findComponent({ name: 'Select' }).vm.$emit('update:modelValue', '')
    await flushPromises()
    await createBox().setValue('夜间跑一轮回归')
    await createBox().trigger('keydown', { key: 'Enter', shiftKey: false, isComposing: false })
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_PRESET_CREATE)).toEqual([
      [COMMANDS.TASK_PRESET_CREATE, { prompt: '夜间跑一轮回归', project_id: '', agent_id: '' }],
    ])
    expect(commandsTo(COMMANDS.TASK_QUEUE_ADD)).toEqual([])
    wrapper.unmount()

    // 默认目标已选中：创建直接按项目 + agent 入队
    vi.clearAllMocks()
    execute.mockImplementation(defaultExecute)
    wrapper = mountComponent(TaskHistoryView)
    await flushPromises()
    await createBox().setValue('白天跑冒烟')
    await createBox().trigger('keydown', { key: 'Enter', shiftKey: false, isComposing: false })
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_QUEUE_ADD)).toEqual([
      [COMMANDS.TASK_QUEUE_ADD, { project_id: 'p1', agent_id: 'claude', prompt: '白天跑冒烟' }],
    ])
    expect(commandsTo(COMMANDS.TASK_PRESET_CREATE)).toEqual([])
    wrapper.unmount()
  })

  it('H4 预设加入队列：按预设自带项目 + agent 投递（preset-enqueue）', async () => {
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()

    const addBtn = wrapper.findAll('button').find((b) => b.text() === 'task.addToQueue')
    expect(addBtn?.attributes('disabled')).toBeUndefined()
    await addBtn?.trigger('click')
    await flushPromises()

    expect(commandsTo(COMMANDS.TASK_PRESET_ENQUEUE)).toEqual([
      [COMMANDS.TASK_PRESET_ENQUEUE, { preset_id: 'p1', project_id: 'p1', agent_id: 'claude' }],
    ])
    expect(commandsTo(COMMANDS.TASK_PRESET_ENQUEUE_QUEUE)).toEqual([])
    wrapper.unmount()
  })

  it('H5 任务队列卡片：启动与自动模式各自下发目标命令', async () => {
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()

    // 启动按钮（mock 队列带任务 → 可用）
    const startBtn = wrapper.findAll('button').find((b) => b.text() === 'task.queueStart')
    expect(startBtn?.attributes('disabled')).toBeUndefined()
    await startBtn?.trigger('click')
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_CONFIG_QUEUE_START)).toEqual([
      [COMMANDS.TASK_CONFIG_QUEUE_START, { queue_id: 'q1' }],
    ])

    // 自动模式开关（开启 → auto_mode: true）
    const autoBtn = wrapper.findAll('button').find((b) => b.text().includes('task.queueAutoMode'))
    expect(autoBtn).toBeTruthy()
    await autoBtn?.trigger('click')
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_CONFIG_QUEUE_SET_AUTO)).toEqual([
      [COMMANDS.TASK_CONFIG_QUEUE_SET_AUTO, { queue_id: 'q1', auto_mode: true }],
    ])
    wrapper.unmount()
  })

  it('H7 任务队列未执行任务可行内编辑（queue-update 用队列 id 作占位键）', async () => {
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()

    // 任务队列卡片内的编辑按钮（title = task.edit）
    const editBtn = wrapper.findAll('button').find((b) => b.attributes('title') === 'task.edit')
    expect(editBtn).toBeTruthy()
    await editBtn?.trigger('click')
    await flushPromises()

    // 编辑态出现 textarea（提取最后一个：创建任务输入框之外的新增编辑框）
    const editBox = wrapper.findAll('textarea').at(-1)!
    await editBox.setValue('改写后的任务内容')
    await editBox.trigger('keydown', { key: 'Enter', shiftKey: false, isComposing: false })
    await flushPromises()

    expect(commandsTo(COMMANDS.TASK_QUEUE_UPDATE)).toEqual([
      [
        COMMANDS.TASK_QUEUE_UPDATE,
        { session_id: 'q1', task_id: 'qt1', prompt: '改写后的任务内容' },
      ],
    ])
    // 保存后刷新任务队列区
    expect(commandsTo(COMMANDS.TASK_CONFIG_QUEUES_LIST).length).toBeGreaterThanOrEqual(2)
    wrapper.unmount()
  })

  it('H0 创建任务输入项只有一层边框（textarea 无自带描边，容器接管焦点色）', async () => {
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()
    const box = wrapper.get('[data-testid="task-create-prompt"]')
    expect(box.classes()).toContain('border-0')
    expect(box.classes()).not.toContain('focus:border-[var(--color-primary)]')
    expect(box.element.parentElement?.className).toContain('focus-within:border-')
    wrapper.unmount()
  })

  it('H7-1 未执行任务可删除：队列 id / 会话 id 各自命中，删除后两区都刷新', async () => {
    execute.mockImplementation(async (command: string, args?: unknown) => {
      if (command === COMMANDS.TASK_RUNNING_SESSIONS) {
        const base = (await defaultExecute(command, args)) as {
          sessions: Record<string, unknown>[]
        }
        return { sessions: base.sessions.map((s) => ({ ...s, queue_count: 1 })) }
      }
      if (command === COMMANDS.TASK_QUEUE_LIST) {
        return {
          tasks: [
            { id: 'st1', prompt: '会话队列任务', position: 1, status: 'pending', created_at: '' },
          ],
          active_task: null,
          session_id: (args as { session_id: string }).session_id,
        }
      }
      return defaultExecute(command, args)
    })
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()

    let removeBtns = wrapper.findAll('[data-testid="queue-task-remove"]')
    expect(removeBtns, '任务队列与执行任务区都应提供删除').toHaveLength(2)
    await removeBtns[0].trigger('click')
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_QUEUE_REMOVE)).toEqual([
      [COMMANDS.TASK_QUEUE_REMOVE, { session_id: 'q1', task_id: 'qt1' }],
    ])
    expect(commandsTo(COMMANDS.TASK_CONFIG_QUEUES_LIST).length).toBeGreaterThanOrEqual(2)
    expect(commandsTo(COMMANDS.TASK_RUNNING_SESSIONS).length).toBeGreaterThanOrEqual(2)

    removeBtns = wrapper.findAll('[data-testid="queue-task-remove"]')
    await removeBtns[1].trigger('click')
    await flushPromises()
    expect(commandsTo(COMMANDS.TASK_QUEUE_REMOVE)[1]).toEqual([
      COMMANDS.TASK_QUEUE_REMOVE,
      { session_id: SESSION_ID, task_id: 'st1' },
    ])
    wrapper.unmount()
  })

  it('H7-2 删除失败：顶部错误条显性提示，不静默回退', async () => {
    execute.mockImplementation(async (command: string, args?: unknown) => {
      if (command === COMMANDS.TASK_QUEUE_REMOVE) throw new Error('remove failed')
      return defaultExecute(command, args)
    })
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()
    await wrapper.get('[data-testid="queue-task-remove"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="task-remove-error"]').text()).toBe('task.removeFailed')
    wrapper.unmount()
  })

  it('H8 任务日志：点行进入详情，任务记录 / 原始 JSONL 页签都可看，可返回表格', async () => {
    execute.mockImplementation(async (command: string, args?: unknown) => {
      if (command === COMMANDS.TASK_HISTORY_LIST) return { tasks: [TASK_FIXTURE], total: 1 }
      return defaultExecute(command, args)
    })
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()
    await wrapper.get('[data-testid="tasks-tab-records"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="task-log-row"]').trigger('click')
    await flushPromises()

    // 详情按任务 id 取数（不信任前端缓存的整行）
    expect(commandsTo(COMMANDS.TASK_LOG_SESSION)).toEqual([
      [COMMANDS.TASK_LOG_SESSION, { task_id: 'task-1' }],
    ])
    // 任务记录：倒序（最后回复在最上面）
    expect(wrapper.findAll('.ah-msg .ah-msg-text').map((el) => el.text())).toEqual([
      '已完成',
      '请跑回归',
    ])
    // 原始 JSONL 页签
    await wrapper.get('[data-testid="task-log-tab-raw"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('{"type":"assistant"}')
    // 返回后仍是原表格
    await wrapper.get('[data-testid="task-log-back"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="task-log-row"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('H9 未索引：给分类文案与扫描出路；扫描落定后自动重读并展示转写', async () => {
    let detailCalls = 0
    execute.mockImplementation(async (command: string, args?: unknown) => {
      if (command === COMMANDS.TASK_HISTORY_LIST) return { tasks: [TASK_FIXTURE], total: 1 }
      if (command === COMMANDS.TASK_LOG_SESSION) {
        detailCalls += 1
        return detailCalls === 1
          ? { ...taskLogDetail(), reason: 'not-indexed', log: null }
          : taskLogDetail()
      }
      if (command === COMMANDS.AGENT_SCAN_USAGE) return { state: { status: 'syncing' } }
      if (command === COMMANDS.AGENT_GET_USAGE_STATE) return { state: { status: 'ok' } }
      return defaultExecute(command, args)
    })
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()
    await wrapper.get('[data-testid="tasks-tab-records"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="task-log-row"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('task.log.notIndexed')
    expect(wrapper.find('[data-testid="task-log-scan"]').exists()).toBe(true)

    await wrapper.get('[data-testid="task-log-scan"]').trigger('click')
    await flushPromises()

    // 扫描走 Agent 管理的同一套命令；落定后自动重读详情
    expect(commandsTo(COMMANDS.AGENT_SCAN_USAGE)).toEqual([[COMMANDS.AGENT_SCAN_USAGE, {}]])
    expect(commandsTo(COMMANDS.AGENT_GET_USAGE_STATE).length).toBeGreaterThanOrEqual(1)
    expect(detailCalls).toBe(2)
    // 重读后不再是分类原因面，转写可见
    expect(wrapper.find('[data-testid="task-log-reason"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('已完成')
    wrapper.unmount()
  })

  it('H10 无 CLI 会话：显性说明，恢复按钮禁用且不提供无效扫描', async () => {
    execute.mockImplementation(async (command: string, args?: unknown) => {
      if (command === COMMANDS.TASK_HISTORY_LIST) return { tasks: [TASK_FIXTURE], total: 1 }
      if (command === COMMANDS.TASK_LOG_SESSION) {
        return {
          ...taskLogDetail(),
          adapter: '',
          cliSessionId: '',
          resolvedBy: 'none',
          reason: 'no-cli-session',
          log: null,
        }
      }
      return defaultExecute(command, args)
    })
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()
    await wrapper.get('[data-testid="tasks-tab-records"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="task-log-row"]').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain('task.log.noSession')
    expect(wrapper.get('[data-testid="task-log-resume"]').attributes('disabled')).toBeDefined()
    // 没有 CLI 会话 id 时扫描也解决不了，不摆一个点了没用的按钮
    expect(wrapper.find('[data-testid="task-log-scan"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('H11 详情「恢复会话」：按解析出的 CLI 会话生成命令，工作目录取任务行', async () => {
    execute.mockImplementation(async (command: string, args?: unknown) => {
      if (command === COMMANDS.TASK_HISTORY_LIST) return { tasks: [TASK_FIXTURE], total: 1 }
      return defaultExecute(command, args)
    })
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()
    await wrapper.get('[data-testid="tasks-tab-records"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="task-log-row"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="task-log-resume"]').trigger('click')
    await flushPromises()

    expect(commandsTo(COMMANDS.AGENT_GET_RESUME_COMMAND)).toEqual([
      [COMMANDS.AGENT_GET_RESUME_COMMAND, { adapter: 'claude', cliSessionId: 'c-1' }],
    ])
    expect(wrapper.find('[data-testid="resume-dialog"]').exists()).toBe(true)
    expect(
      (wrapper.get('[data-testid="resume-working-dir"]').element as HTMLInputElement).value,
    ).toBe('/work/proj')
    wrapper.unmount()
  })

  it('H12 等待运行的任务：按占位键删除（不依赖真实会话）', async () => {
    execute.mockImplementation(async (command: string, args?: unknown) => {
      if (command === COMMANDS.TASK_TARGETS) {
        return {
          targets: [
            {
              ...TARGET,
              active_session_id: null,
              active_status: null,
              pending_count: 1,
              pending_session_id: 'pending:p1:claude',
              pending_tasks: [
                {
                  id: 'pt1',
                  prompt: '等待运行的任务',
                  position: 1,
                  status: 'pending',
                  created_at: '',
                },
              ],
            },
          ],
        }
      }
      return defaultExecute(command, args)
    })
    const wrapper = mountComponent(TaskHistoryView)
    await flushPromises()

    expect(wrapper.text()).toContain('等待运行的任务')
    await wrapper.get('[data-testid="pending-task-remove"]').trigger('click')
    await flushPromises()

    expect(commandsTo(COMMANDS.TASK_QUEUE_REMOVE)).toEqual([
      [COMMANDS.TASK_QUEUE_REMOVE, { session_id: 'pending:p1:claude', task_id: 'pt1' }],
    ])
    wrapper.unmount()
  })
})
