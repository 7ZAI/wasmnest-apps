import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { COMMANDS } from '@/commands'
import { defineComponent } from 'vue'
import { mount, flushPromises } from '@vue/test-utils'
import { nextTick } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import i18n from '@/i18n'

const { pushMock, execute, toastError, openTerminal } = vi.hoisted(() => ({
  pushMock: vi.fn(async () => {}),
  execute: vi.fn(),
  toastError: vi.fn(),
  openTerminal: vi.fn(async () => true),
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({ push: pushMock, replace: pushMock }),
  useRoute: () => ({
    params: { id: 'o-1' },
    path: '/orchestrations/o-1',
    fullPath: '/orchestrations/o-1',
  }),
}))

vi.mock('vue-sonner', () => ({
  toast: { success: vi.fn(), info: vi.fn(), warning: vi.fn(), error: toastError },
}))

import OrchestrationListView from '@/views/orchestration/OrchestrationListView.vue'
import OrchestrationDetailView from '@/views/orchestration/OrchestrationDetailView.vue'
import OrchestrationTimeline from '@/components/orchestration/OrchestrationTimeline.vue'
import PlanEditor from '@/components/orchestration/PlanEditor.vue'
import StatusBadge from '@/components/orchestration/StatusBadge.vue'
import WorkflowGraph from '@/components/orchestration/WorkflowGraph.vue'
import AppSelectField from '@/components/ui/AppSelectField.vue'
import AppTextField from '@/components/ui/AppTextField.vue'
import type { Plan } from '@/utils/orchestrationPlan'

const meta = {
  statuses: ['draft', 'awaiting-approval', 'running', 'paused', 'completed', 'failed'],
  nodeStatuses: ['pending', 'ready', 'dispatching', 'running', 'succeeded', 'failed'],
  roles: ['planner', 'coder', 'reviewer', 'observer', 'custom'],
  acceptanceTypes: ['none', 'command', 'verdict'],
  reasonCodes: ['approval-required', 'scope-violation'],
  planErrorCodes: ['invalid-write-scope'],
  eventKinds: ['created', 'approved', 'started'],
  agents: [
    { id: 'pi', displayName: 'Pi', ready: true, orchestratable: true },
    { id: 'opencode', displayName: 'OpenCode', ready: false, orchestratable: true },
  ],
  agentProfiles: [
    {
      id: 'ap-frontend',
      name: '前端实现',
      cli: 'pi',
      model: 'anthropic/claude-sonnet-4.5',
      thinkingLevel: 'high',
      tags: ['frontend'],
      specialties: ['Vue'],
      description: '负责前端实现',
      enabled: true,
      ready: true,
      orchestratable: true,
      createdAt: '2026-11-05T00:00:00Z',
      updatedAt: '2026-11-05T00:00:00Z',
    },
    {
      id: 'ap-reviewer',
      name: '独立评审',
      cli: 'opencode',
      model: null,
      thinkingLevel: null,
      tags: [],
      specialties: ['评审'],
      description: '只做只读评审',
      enabled: true,
      ready: true,
      orchestratable: true,
      createdAt: '2026-11-05T00:00:00Z',
      updatedAt: '2026-11-05T00:00:00Z',
    },
    {
      id: 'ap-orchestrator',
      name: '编排',
      cli: 'pi',
      model: null,
      thinkingLevel: null,
      tags: [],
      specialties: ['编排'],
      description: '负责编排',
      enabled: true,
      ready: true,
      orchestratable: true,
      createdAt: '2026-11-05T00:00:00Z',
      updatedAt: '2026-11-05T00:00:00Z',
    },
  ],
}

const plan = {
  version: 2,
  title: '编排',
  goal: '目标',
  maxParallel: 2,
  nodes: [
    {
      key: 'n1',
      title: '实现',
      role: 'coder',
      agentRef: 'ap-frontend',
      agent: {
        profileId: 'ap-frontend',
        name: '前端实现',
        cli: 'pi',
        model: 'anthropic/claude-sonnet-4.5',
        thinkingLevel: 'high',
      },
      matchReason: '前端实现负责这个节点',
      prompt: 'do it',
      dependsOn: [],
      writeScope: ['src'],
      acceptance: { type: 'none' as const },
      maxAttempts: 2,
    },
    {
      key: 'n2',
      title: '评审',
      role: 'reviewer',
      agentRef: 'ap-reviewer',
      agent: {
        profileId: 'ap-reviewer',
        name: '独立评审',
        cli: 'opencode',
        model: null,
        thinkingLevel: null,
      },
      matchReason: '独立评审负责只读复核',
      prompt: 'review',
      dependsOn: ['n1'],
      writeScope: [],
      acceptance: { type: 'verdict' as const },
      maxAttempts: 1,
    },
  ],
}

function view(status: string) {
  return {
    orchestration: {
      id: 'o-1',
      projectId: 'p1',
      projectName: '项目',
      title: '编排',
      goal: '目标',
      mode: 'manual',
      requireApproval: true,
      orchestratorAgentId: null,
      status,
      planRev: 1,
      approved: false,
      maxParallel: 2,
      budget: { maxWallSeconds: 7200, maxDispatches: 3 },
      plannerRunId: null,
      plannerAgent: null,
      planError: null,
      plannerOutput: null,
      failureReason: null,
      createdAt: '2026-11-05T00:00:00Z',
      updatedAt: '2026-11-05T00:00:00Z',
      startedAt: null,
      endedAt: null,
    },
    plan,
    nodes: plan.nodes.map((node, index) => ({
      ...node,
      agentId: node.agent?.cli ?? '',
      status: index === 0 ? 'pending' : 'pending',
      attempt: 0,
      runId: null,
      retryable: true,
      failureReason: null,
      dispatchedAt: null,
      startedAt: null,
      endedAt: null,
    })),
    actions: {
      orchestration: [
        { kind: 'approve', enabled: true, reason: null },
        { kind: 'start', enabled: false, reason: 'approval-required' },
        { kind: 'edit-plan', enabled: true, reason: null },
        { kind: 'delete', enabled: true, reason: null },
      ],
      nodes: [],
    },
    evidence: [],
    eventSeq: 2,
  }
}

/** 当前挂载视图订阅的 Agent Hub 探测事件（测试内手动推送）。 */
let detectionHandler: ((payload: unknown) => void) | null = null

function makeContext(): PluginContext {
  const translate = (key: string, params?: Record<string, unknown>) => {
    if (!params) return key
    return `${key}(${Object.entries(params)
      .map(([name, value]) => `${name}=${value}`)
      .join(',')})`
  }
  return {
    id: 'com.wasmnest.bedcode',
    i18n: { t: translate, getI18n: () => ({ global: { t: translate } }) },
    commands: { execute },
    session: {
      openTerminal,
      closeTerminal: async () => {},
      isTerminalOpen: () => false,
      predictTerminalSize: async () => ({ cols: 120, rows: 30 }),
    },
    storage: { get: async () => undefined, set: async () => {}, delete: async () => {} },
    events: {
      on: (name: string, handler: (payload: unknown) => void) => {
        if (name === 'plugin:bedcode:detection') detectionHandler = handler
        return {
          dispose: () => {
            if (detectionHandler === handler) detectionHandler = null
          },
        }
      },
      emit: () => {},
    },
  } as unknown as PluginContext
}

function mountView(component: unknown) {
  return mount(component as never, {
    global: {
      plugins: [i18n],
      provide: { pluginContext: makeContext() },
      stubs: { teleport: true },
    },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  detectionHandler = null
  execute.mockImplementation(async (command: string) => {
    switch (command) {
      case COMMANDS.ORCHESTRATION_META:
        return meta
      case COMMANDS.ORCHESTRATION_LIST:
        return {
          orchestrations: [
            {
              id: 'o-1',
              projectId: 'p1',
              projectName: '项目',
              title: '编排',
              mode: 'manual',
              status: 'awaiting-approval',
              approved: false,
              nodeCount: 2,
              succeededCount: 0,
              failedCount: 0,
              runningCount: 0,
              agents: ['pi', 'opencode'],
              deletable: true,
              updatedAt: '2026-11-05T00:00:00Z',
              startedAt: null,
              endedAt: null,
            },
          ],
        }
      case COMMANDS.PROJECT_LIST:
        return { projects: [{ id: 'p1', name: '项目' }] }
      case COMMANDS.ORCHESTRATION_GET:
        return view('awaiting-approval')
      case COMMANDS.ORCHESTRATION_EVENTS:
        return {
          events: [
            {
              seq: 1,
              kind: 'created',
              nodeKey: null,
              attempt: null,
              payload: {},
              at: '2026-11-05T00:00:00Z',
            },
            {
              seq: 2,
              kind: 'approved',
              nodeKey: null,
              attempt: null,
              payload: {},
              at: '2026-11-05T00:00:01Z',
            },
          ],
          nextSeq: 2,
        }
      case COMMANDS.ORCHESTRATION_CREATE:
        return { id: 'o-2', status: 'draft' }
      case COMMANDS.ORCHESTRATION_APPROVE:
      case COMMANDS.ORCHESTRATION_UPDATE_PLAN:
        return { id: 'o-1', status: 'awaiting-approval' }
      case COMMANDS.ORCHESTRATION_DELETE:
        return { id: 'o-1', deleted: true, warnings: [] }
      default:
        throw new Error(`unexpected command: ${command}`)
    }
  })
})

describe('OrchestrationListView', () => {
  it('渲染编排行：标题 / 状态 / 进度 / 参与者', async () => {
    const wrapper = mountView(OrchestrationListView)
    await flushPromises()

    expect(wrapper.find('[data-testid="orchestration-list"]').exists()).toBe(true)
    const rows = wrapper.findAll('[data-testid="orchestration-row"]')
    expect(rows).toHaveLength(1)
    expect(rows[0].text()).toContain('编排')
    expect(rows[0].text()).toContain('成功 0/2')
    expect(rows[0].findAll('[data-testid="orchestration-row-agents"] svg')).toHaveLength(2)
    wrapper.unmount()
  })

  it('空态可见；新建后跳到详情', async () => {
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.ORCHESTRATION_META) return meta
      if (command === COMMANDS.PROJECT_LIST) return { projects: [{ id: 'p1', name: '项目' }] }
      if (command === COMMANDS.ORCHESTRATION_LIST) return { orchestrations: [] }
      if (command === COMMANDS.ORCHESTRATION_CREATE) return { id: 'o-2', status: 'draft' }
      throw new Error(`unexpected command: ${command}`)
    })
    const wrapper = mountView(OrchestrationListView)
    await flushPromises()
    expect(wrapper.find('[data-testid="orchestration-empty"]').exists()).toBe(true)

    await wrapper.find('[data-testid="orchestration-create"]').trigger('click')
    await wrapper.find('[data-testid="orchestration-create-name"]').setValue('新编排')
    await wrapper.find('[data-testid="orchestration-create-goal"]').setValue('目标')
    await wrapper.find('[data-testid="orchestration-create-submit"]').trigger('click')
    await flushPromises()

    const created = execute.mock.calls.filter((call) => call[0] === COMMANDS.ORCHESTRATION_CREATE)
    expect(created).toHaveLength(1)
    expect(created[0][1]).toMatchObject({
      projectId: 'p1',
      title: '新编排',
      goal: '目标',
      mode: 'manual',
    })
    expect(pushMock).toHaveBeenCalledWith('/orchestrations/o-2')
    wrapper.unmount()
  })

  it('任务 tab：选择已有编排作为工作流创建任务', async () => {
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.ORCHESTRATION_META) return meta
      if (command === COMMANDS.PROJECT_LIST) return { projects: [{ id: 'p1', name: '项目' }] }
      if (command === COMMANDS.ORCHESTRATION_LIST) {
        return {
          orchestrations: [
            {
              id: 'tpl-1',
              projectId: 'p1',
              projectName: '项目',
              title: '断点续传工作流',
              mode: 'manual',
              templateId: null,
              templateTitle: '',
              hasPlan: true,
              status: 'awaiting-approval',
              approved: false,
              nodeCount: 2,
              succeededCount: 0,
              failedCount: 0,
              runningCount: 0,
              agents: [],
              deletable: true,
              updatedAt: '2026-11-05T00:00:00Z',
              startedAt: null,
              endedAt: null,
            },
          ],
        }
      }
      if (command === COMMANDS.ORCHESTRATION_CREATE_TASK) {
        return { id: 'task-1', status: 'running', planError: null, startError: null }
      }
      throw new Error(`unexpected command: ${command}`)
    })
    const wrapper = mountView(OrchestrationListView)
    await flushPromises()

    await wrapper.find('[data-testid="orchestration-tab-tasks"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="task-empty"]').exists()).toBe(true)

    await wrapper.find('[data-testid="task-empty-create"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="task-create-template"]').text()).toContain('断点续传工作流')
    await wrapper.find('[data-testid="task-create-name"]').setValue('任务 A')
    await wrapper.find('[data-testid="task-create-goal"]').setValue('实现登录修复')
    await wrapper.find('[data-testid="task-create-submit"]').trigger('click')
    await flushPromises()

    const created = execute.mock.calls.filter(
      ([command]) => command === COMMANDS.ORCHESTRATION_CREATE_TASK,
    )
    expect(created).toHaveLength(1)
    expect(created[0][1]).toEqual({
      templateId: 'tpl-1',
      title: '任务 A',
      goal: '实现登录修复',
    })
    expect(pushMock).toHaveBeenCalledWith('/orchestrations/task-1')
    wrapper.unmount()
  })

  it('任务 tab：没有可用工作流时给出回到编排的入口', async () => {
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.ORCHESTRATION_META) return meta
      if (command === COMMANDS.PROJECT_LIST) return { projects: [{ id: 'p1', name: '项目' }] }
      if (command === COMMANDS.ORCHESTRATION_LIST) return { orchestrations: [] }
      throw new Error(`unexpected command: ${command}`)
    })
    const wrapper = mountView(OrchestrationListView)
    await flushPromises()

    await wrapper.find('[data-testid="orchestration-tab-tasks"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="task-empty-go-templates"]').exists()).toBe(true)

    await wrapper.find('[data-testid="task-empty-go-templates"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="orchestration-empty"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('删除编排', () => {
  it('列表行删除入口只在可删行出现，确认后才发命令', async () => {
    const wrapper = mountView(OrchestrationListView)
    await flushPromises()
    const deleteButton = wrapper.find('[data-testid="orchestration-row-delete"]')
    expect(deleteButton.exists()).toBe(true)

    await deleteButton.trigger('click')
    await flushPromises()
    expect(pushMock).not.toHaveBeenCalledWith('/orchestrations/o-1')
    expect(execute.mock.calls.some(([command]) => command === COMMANDS.ORCHESTRATION_DELETE)).toBe(
      false,
    )

    await wrapper.find('[data-testid="orchestration-delete-confirm"]').trigger('click')
    await flushPromises()
    const calls = execute.mock.calls.filter(
      ([command]) => command === COMMANDS.ORCHESTRATION_DELETE,
    )
    expect(calls).toHaveLength(1)
    expect(calls[0][1]).toEqual({ id: 'o-1' })
    wrapper.unmount()
  })

  it('在途编排不给列表删除入口（必须先取消）', async () => {
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.ORCHESTRATION_META) return meta
      if (command === COMMANDS.PROJECT_LIST) return { projects: [{ id: 'p1', name: '项目' }] }
      if (command === COMMANDS.ORCHESTRATION_LIST) {
        return {
          orchestrations: [
            {
              id: 'o-run',
              projectId: 'p1',
              projectName: '项目',
              title: '执行中编排',
              mode: 'manual',
              status: 'running',
              approved: true,
              nodeCount: 1,
              succeededCount: 0,
              failedCount: 0,
              runningCount: 1,
              agents: [],
              deletable: false,
              updatedAt: '2026-11-05T00:00:00Z',
              startedAt: '2026-11-05T00:00:00Z',
              endedAt: null,
            },
          ],
        }
      }
      throw new Error(`unexpected command: ${command}`)
    })
    const wrapper = mountView(OrchestrationListView)
    await flushPromises()
    expect(wrapper.findAll('[data-testid="orchestration-row"]')).toHaveLength(1)
    expect(wrapper.find('[data-testid="orchestration-row-delete"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('详情页删除走二次确认，成功后返回列表', async () => {
    const wrapper = mountView(OrchestrationDetailView)
    await flushPromises()

    await wrapper.find('[data-testid="orchestration-delete"]').trigger('click')
    await flushPromises()
    expect(execute.mock.calls.some(([command]) => command === COMMANDS.ORCHESTRATION_DELETE)).toBe(
      false,
    )

    await wrapper.find('[data-testid="orchestration-detail-delete-confirm"]').trigger('click')
    await flushPromises()
    expect(execute.mock.calls.some(([command]) => command === COMMANDS.ORCHESTRATION_DELETE)).toBe(
      true,
    )
    expect(pushMock).toHaveBeenCalledWith('/orchestrations')
    wrapper.unmount()
  })
})

describe('OrchestrationListView（池轮询生命周期）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  const noReadyMeta = {
    ...meta,
    agents: meta.agents.map((agent) => ({ ...agent, ready: false })),
  }

  function mountCachedList() {
    const Host = defineComponent({
      components: { OrchestrationListView },
      data: () => ({ show: true }),
      template: '<KeepAlive><OrchestrationListView v-if="show" /></KeepAlive>',
    })
    return mount(Host, {
      global: {
        plugins: [i18n],
        provide: { pluginContext: makeContext() },
        stubs: { teleport: true },
      },
    })
  }

  function mockCommands(detect: () => Promise<unknown>) {
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.ORCHESTRATION_META) return noReadyMeta
      if (command === COMMANDS.ORCHESTRATION_LIST) return { orchestrations: [] }
      if (command === COMMANDS.PROJECT_LIST) return { projects: [{ id: 'p1', name: '项目' }] }
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [] }
      if (command === COMMANDS.AGENT_DETECT) return detect()
      throw new Error(`unexpected command: ${command}`)
    })
  }

  const metaCount = () =>
    execute.mock.calls.filter(([command]) => command === COMMANDS.ORCHESTRATION_META).length

  async function openPoolAndRefresh(wrapper: ReturnType<typeof mountCachedList>) {
    await wrapper.find('[data-testid="orchestration-tab-pool"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.find('[data-testid="orchestration-pool-refresh-cli"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
  }

  it('进入 Agent 分区时重新拉取 meta，使用 Agent Hub 最新已安装 CLI', async () => {
    let metaCalls = 0
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.ORCHESTRATION_META) return metaCalls++ === 0 ? noReadyMeta : meta
      if (command === COMMANDS.ORCHESTRATION_LIST) return { orchestrations: [] }
      if (command === COMMANDS.PROJECT_LIST) return { projects: [{ id: 'p1', name: '项目' }] }
      if (command === COMMANDS.AGENT_PROFILE_LIST) return { profiles: [] }
      throw new Error(`unexpected command: ${command}`)
    })
    const wrapper = mountCachedList()
    await vi.advanceTimersByTimeAsync(0)
    const before = metaCount()

    await wrapper.find('[data-testid="orchestration-tab-pool"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)

    expect(metaCount()).toBe(before + 1)
    expect(
      wrapper.find('[data-testid="orchestration-pool-create"]').attributes('disabled'),
    ).toBeUndefined()
    wrapper.unmount()
  })

  it('进入 Agent 分区且尚无探测结论时自动探测一次，之后不重复', async () => {
    mockCommands(async () => ({}))
    const wrapper = mountCachedList()
    await vi.advanceTimersByTimeAsync(0)
    const detectCount = () =>
      execute.mock.calls.filter(([command]) => command === COMMANDS.AGENT_DETECT).length
    expect(detectCount()).toBe(0)

    await wrapper.find('[data-testid="orchestration-tab-pool"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    expect(detectCount()).toBe(1)

    await wrapper.find('[data-testid="orchestration-tab-list"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await wrapper.find('[data-testid="orchestration-tab-pool"]').trigger('click')
    await vi.advanceTimersByTimeAsync(0)
    await flushPromises()
    expect(detectCount()).toBe(1)
    wrapper.unmount()
  })

  it('探测期间被 KeepAlive 切走：回来后不再起轮询', async () => {
    let resolveDetect: (() => void) | null = null
    mockCommands(
      () =>
        new Promise<void>((resolve) => {
          resolveDetect = () => resolve()
        }),
    )
    const wrapper = mountCachedList()
    await vi.advanceTimersByTimeAsync(0)
    await openPoolAndRefresh(wrapper)
    expect(resolveDetect).toBeTruthy()

    const before = metaCount()
    await wrapper.setData({ show: false })
    resolveDetect!()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(metaCount()).toBe(before, 'deactivated view must not start pool polling')
    wrapper.unmount()
  })

  it('失活停表、激活恢复：池轮询不在后台空转', async () => {
    mockCommands(async () => ({}))
    const wrapper = mountCachedList()
    await vi.advanceTimersByTimeAsync(0)
    await openPoolAndRefresh(wrapper)

    const before = metaCount()
    await vi.advanceTimersByTimeAsync(2100)
    expect(metaCount()).toBeGreaterThan(before, 'pool polling must run while active')

    const mid = metaCount()
    await wrapper.setData({ show: false })
    await vi.advanceTimersByTimeAsync(6000)
    expect(metaCount()).toBe(mid, 'deactivated view must stop pool polling')

    await wrapper.setData({ show: true })
    await vi.advanceTimersByTimeAsync(0)
    const afterActivate = metaCount()
    expect(afterActivate).toBeGreaterThan(mid, 'reactivated view must reload')
    await vi.advanceTimersByTimeAsync(2100)
    expect(metaCount()).toBeGreaterThan(afterActivate, 'pool polling must resume on activate')
    wrapper.unmount()
  })
})

describe('OrchestrationDetailView', () => {
  it('渲染状态 / 动作 / 工作流 / 节点；批准按钮发命令', async () => {
    const wrapper = mountView(OrchestrationDetailView)
    await flushPromises()

    expect(wrapper.find('[data-testid="orchestration-detail"]').exists()).toBe(true)
    expect(
      wrapper.find('[data-testid="orchestration-detail-status"]').attributes('data-status'),
    ).toBe('awaiting-approval')
    expect(wrapper.find('[data-testid="orchestration-workflow"]').exists()).toBe(true)
    expect(wrapper.findAll('[data-testid="orchestration-workflow-node"]')).toHaveLength(2)
    expect(wrapper.findAll('[data-testid="orchestration-plan-node"]')).toHaveLength(2)

    const approve = wrapper.find('[data-testid="orchestration-approve"]')
    expect(approve.attributes('disabled')).toBeUndefined()
    await approve.trigger('click')
    await flushPromises()
    expect(execute.mock.calls.some((call) => call[0] === COMMANDS.ORCHESTRATION_APPROVE)).toBe(true)
    wrapper.unmount()
  })

  it('任务详情显示来源编排，并可回到模板', async () => {
    const base = execute.getMockImplementation()!
    execute.mockImplementation(async (command: string, args?: unknown) => {
      if (command === COMMANDS.ORCHESTRATION_GET) {
        const data = view('running') as { orchestration: Record<string, unknown> }
        data.orchestration.templateId = 'tpl-1'
        data.orchestration.templateTitle = '断点续传工作流'
        return data
      }
      return base(command, args)
    })
    const wrapper = mountView(OrchestrationDetailView)
    await flushPromises()

    const link = wrapper.find('[data-testid="orchestration-detail-template"]')
    expect(link.exists()).toBe(true)
    expect(link.text()).toContain('断点续传工作流')
    await link.trigger('click')
    expect(pushMock).toHaveBeenCalledWith('/orchestrations/tpl-1')
    wrapper.unmount()
  })

  it('编辑计划保存走 update-plan；审阅者节点带 verdict 验收', async () => {
    const wrapper = mountView(OrchestrationDetailView)
    await flushPromises()

    expect(wrapper.find('[data-testid="orchestration-plan-editor"]').exists()).toBe(false)
    await wrapper.find('[data-testid="orchestration-edit-plan"]').trigger('click')
    expect(wrapper.find('[data-testid="orchestration-plan-editor"]').exists()).toBe(true)

    await wrapper.find('[data-testid="orchestration-plan-save"]').trigger('click')
    await flushPromises()
    const calls = execute.mock.calls.filter(
      (call) => call[0] === COMMANDS.ORCHESTRATION_UPDATE_PLAN,
    )
    expect(calls).toHaveLength(1)
    expect((calls[0][1] as { plan: { nodes: unknown[] } }).plan.nodes).toHaveLength(2)
    wrapper.unmount()
  })

  it('事件按 nextSeq 增量拉取，命中单页上限继续翻页合并（H8）', async () => {
    const firstPage = Array.from({ length: 500 }, (_, index) => ({
      seq: index + 1,
      kind: 'note',
      nodeKey: null,
      attempt: null,
      payload: {},
      at: '2026-11-05T00:00:00Z',
    }))
    const latest = {
      seq: 501,
      kind: 'note',
      nodeKey: null,
      attempt: null,
      payload: {},
      at: '2026-11-05T00:00:01Z',
    }
    execute.mockImplementation(async (command: string, args?: unknown) => {
      if (command === COMMANDS.ORCHESTRATION_META) return meta
      if (command === COMMANDS.ORCHESTRATION_GET) return view('completed')
      if (command === COMMANDS.ORCHESTRATION_EVENTS) {
        const afterSeq = (args as { afterSeq?: number })?.afterSeq ?? 0
        return afterSeq === 0
          ? { events: firstPage, nextSeq: 500 }
          : { events: [latest], nextSeq: 501 }
      }
      throw new Error(`unexpected command: ${command}`)
    })

    const wrapper = mountView(OrchestrationDetailView)
    await flushPromises()

    const calls = execute.mock.calls.filter(
      ([command]) => command === COMMANDS.ORCHESTRATION_EVENTS,
    )
    expect(calls[0][1]).toMatchObject({ afterSeq: 0, limit: 500 })
    expect(calls[1][1]).toMatchObject({ afterSeq: 500, limit: 500 })
    expect(wrapper.findComponent(OrchestrationTimeline).props('events')).toHaveLength(501)
    wrapper.unmount()
  })

  it('KeepAlive 切走后停止 1s 轮询，切回恢复取数（H7）', async () => {
    const Host = defineComponent({
      components: { OrchestrationDetailView },
      data: () => ({ show: true }),
      template: '<KeepAlive><OrchestrationDetailView v-if="show" /></KeepAlive>',
    })
    const wrapper = mount(Host, {
      global: {
        plugins: [i18n],
        provide: { pluginContext: makeContext() },
        stubs: { teleport: true },
      },
    })
    await flushPromises()

    const count = () =>
      execute.mock.calls.filter(([command]) => command === COMMANDS.ORCHESTRATION_GET).length
    const before = count()

    await wrapper.setData({ show: false })
    await flushPromises()
    await new Promise((resolve) => setTimeout(resolve, 1200))
    await flushPromises()
    expect(count()).toBe(before, 'deactivated view must not keep polling')

    await wrapper.setData({ show: true })
    await flushPromises()
    expect(count()).toBeGreaterThan(before, 'reactivated view must reload')
    wrapper.unmount()
  })
})

describe('创建编排：自动模式', () => {
  it('显示编排 Agent 与人工批准开关', async () => {
    const wrapper = mountView(OrchestrationListView)
    await flushPromises()
    await wrapper.find('[data-testid="orchestration-create"]').trigger('click')
    await flushPromises()

    const vm = wrapper.vm as unknown as { createForm: { mode: string } }
    vm.createForm.mode = 'auto'
    await nextTick()

    expect(wrapper.find('[data-testid="orchestration-create-orchestrator"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="orchestration-create-approval"]').exists()).toBe(true)
    wrapper.unmount()
  })
})

describe('PlanEditor（轮询不覆盖用户输入）', () => {
  it('未编辑时跟随服务端计划；编辑中忽略轮询换对象', async () => {
    const wrapper = mount(PlanEditor, {
      props: { plan, agentProfiles: meta.agentProfiles, errors: [] },
      global: { plugins: [i18n] },
    })
    const titleInput = () => wrapper.findAll('input')[0]

    await wrapper.setProps({ plan: { ...plan, title: '服务端标题' } })
    expect((titleInput().element as HTMLInputElement).value).toBe('服务端标题')

    await titleInput().setValue('用户输入')
    await wrapper.setProps({ plan: { ...plan, title: '轮询标题' } })
    expect((titleInput().element as HTMLInputElement).value).toBe('用户输入')
    wrapper.unmount()
  })

  it('无桥接池成员在节点选人里置灰并标明原因', async () => {
    const profiles = [
      ...meta.agentProfiles,
      {
        ...meta.agentProfiles[0],
        id: 'ap-claude',
        name: 'Claude 成员',
        cli: 'claude',
        orchestratable: false,
      },
    ]
    const wrapper = mount(PlanEditor, {
      props: { plan, agentProfiles: profiles, errors: [] },
      global: { plugins: [i18n] },
    })
    await flushPromises()

    const field = wrapper
      .findAllComponents(AppSelectField)
      .find((entry) => entry.props('testid') === 'orchestration-plan-node-agent')
    expect(field).toBeTruthy()
    const options = field?.props('options') as {
      value: string
      label: string
      disabled?: boolean
    }[]
    const claude = options.find((option) => option.value === 'ap-claude')
    expect(claude?.disabled).toBe(true)
    expect(claude?.label).toContain('无桥接')
    expect(options.find((option) => option.value === 'ap-frontend')?.disabled).toBe(false)
    wrapper.unmount()
  })

  it('命令 argv 保留引号参数：回显重新加引号，提交按引号切分', async () => {
    const commandPlan = JSON.parse(JSON.stringify(plan)) as Plan
    commandPlan.nodes[0].acceptance = {
      type: 'command',
      command: ['echo', 'hello world'],
      cwd: null,
      timeoutSec: null,
    }
    const wrapper = mount(PlanEditor, {
      props: { plan: commandPlan, agentProfiles: meta.agentProfiles, errors: [] },
      global: { plugins: [i18n] },
    })

    const field = wrapper
      .findAllComponents(AppTextField)
      .find((entry) => entry.props('modelValue') === 'echo "hello world"')
    expect(field).toBeTruthy()

    await field!.vm.$emit('update:modelValue', 'pnpm exec vitest run --grep "two words"')
    await wrapper.find('[data-testid="orchestration-plan-save"]').trigger('click')
    const saved = wrapper.emitted('save')?.[0]?.[0] as Plan
    expect(saved.nodes[0].acceptance).toMatchObject({
      type: 'command',
      command: ['pnpm', 'exec', 'vitest', 'run', '--grep', 'two words'],
    })
    wrapper.unmount()
  })

  it('改名被拒后输入框回滚到原 key；成功改名同步依赖', async () => {
    const wrapper = mount(PlanEditor, {
      props: { plan, agentProfiles: meta.agentProfiles, errors: [] },
      global: { plugins: [i18n] },
    })
    const keyField = () => wrapper.findAll('[data-testid="orchestration-plan-node-key"]')[0]

    // 重名被拒：DOM 不得停留在被拒文本上
    await keyField().setValue('n2')
    await keyField().trigger('change')
    expect(wrapper.find('[data-testid="orchestration-plan-key-error"]').exists()).toBe(true)
    expect((keyField().element as HTMLInputElement).value).toBe('n1')

    // 非法字符同样被拒并回滚
    await keyField().setValue('Bad Key')
    await keyField().trigger('change')
    expect((keyField().element as HTMLInputElement).value).toBe('n1')

    // 成功改名：依赖 chip 跟随重写
    await keyField().setValue('impl')
    await keyField().trigger('change')
    await wrapper.find('[data-testid="orchestration-plan-save"]').trigger('click')
    const saved = wrapper.emitted('save')?.[0]?.[0] as Plan
    expect(saved.nodes[0].key).toBe('impl')
    expect(saved.nodes[1].dependsOn).toEqual(['impl'])
    wrapper.unmount()
  })
})

describe('StatusBadge（批准换档）', () => {
  function mountBadge(props: { status: string; approved?: boolean }) {
    return mount(StatusBadge, { props, global: { plugins: [i18n] } })
  }

  it('awaiting-approval 未批准仍示待批准；已批准换「已批准」档', () => {
    const pending = mountBadge({ status: 'awaiting-approval' })
    expect(pending.text()).toContain('待批准')
    pending.unmount()

    const approved = mountBadge({ status: 'awaiting-approval', approved: true })
    expect(approved.text()).toContain('已批准')
    expect(approved.text()).not.toContain('待批准')
    // data-status 保留原始状态：E2E / 样式锚点不随文案档漂移
    expect(approved.attributes('data-status')).toBe('awaiting-approval')
    approved.unmount()
  })

  it('批准标志只影响 awaiting-approval，其余状态照常', () => {
    const running = mountBadge({ status: 'running', approved: true })
    expect(running.text()).toContain('执行中')
    running.unmount()
  })
})

describe('批准后的徽章同步（列表 + 详情）', () => {
  it('列表行徽章随 approved 换「已批准」', async () => {
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.ORCHESTRATION_META) return meta
      if (command === COMMANDS.PROJECT_LIST) return { projects: [{ id: 'p1', name: '项目' }] }
      if (command === COMMANDS.ORCHESTRATION_LIST) {
        return {
          orchestrations: [
            {
              id: 'o-1',
              projectId: 'p1',
              projectName: '项目',
              title: '编排',
              mode: 'manual',
              status: 'awaiting-approval',
              approved: true,
              nodeCount: 2,
              succeededCount: 0,
              failedCount: 0,
              runningCount: 0,
              agents: ['pi'],
              deletable: true,
              updatedAt: '2026-11-05T00:00:00Z',
              startedAt: null,
              endedAt: null,
            },
          ],
        }
      }
      throw new Error(`unexpected command: ${command}`)
    })
    const wrapper = mountView(OrchestrationListView)
    await flushPromises()
    const row = wrapper.find('[data-testid="orchestration-row"]')
    expect(row.text()).toContain('已批准')
    expect(row.text()).not.toContain('待批准')
    wrapper.unmount()
  })

  it('详情头部徽章随 approved 换「已批准」', async () => {
    const approvedView = view('awaiting-approval')
    approvedView.orchestration.approved = true
    execute.mockImplementation(async (command: string) => {
      if (command === COMMANDS.ORCHESTRATION_META) return meta
      if (command === COMMANDS.ORCHESTRATION_GET) return approvedView
      if (command === COMMANDS.ORCHESTRATION_EVENTS) return { events: [], nextSeq: 0 }
      throw new Error(`unexpected command: ${command}`)
    })
    const wrapper = mountView(OrchestrationDetailView)
    await flushPromises()
    const badge = wrapper.find('[data-testid="orchestration-detail-status"]')
    expect(badge.text()).toContain('已批准')
    expect(badge.attributes('data-status')).toBe('awaiting-approval')
    wrapper.unmount()
  })
})

describe('列表筛选与图节点可读性', () => {
  it('筛选下拉带可见标签（项目 / 状态），不只靠占位符', async () => {
    const wrapper = mountView(OrchestrationListView)
    await flushPromises()
    const labels = wrapper.findAllComponents(AppSelectField).map((field) => field.props('label'))
    expect(labels).toContain('项目')
    expect(labels).toContain('状态')
    wrapper.unmount()
  })

  it('节点标题为空时图节点回退显示 key，不出现空白标题', () => {
    const graphPlan = JSON.parse(JSON.stringify(plan)) as Plan
    graphPlan.nodes[0].title = ''
    const nodes = view('draft').nodes
    nodes[0].title = ''
    const wrapper = mount(WorkflowGraph, {
      props: { plan: graphPlan, nodes, agentProfiles: meta.agentProfiles },
      global: { plugins: [i18n] },
    })
    const first = wrapper.findAll('[data-testid="orchestration-workflow-node"]')[0]
    expect(first.text()).toContain('n1')
    wrapper.unmount()
  })
})
describe('Agent Hub 探测收敛后动态刷新池清单', () => {
  it('探测中不刷新，收敛后静默刷新 meta', async () => {
    const wrapper = mountView(OrchestrationListView)
    await flushPromises()
    const metaCalls = () =>
      execute.mock.calls.filter(([command]) => command === COMMANDS.ORCHESTRATION_META).length
    const before = metaCalls()
    expect(before).toBeGreaterThan(0)
    expect(detectionHandler).toBeTypeOf('function')

    detectionHandler?.({ envStatus: 'detecting', clis: { pi: { status: 'detecting' } } })
    await flushPromises()
    expect(metaCalls()).toBe(before)

    detectionHandler?.({
      envStatus: 'ok',
      clis: { pi: { status: 'ok' }, opencode: { status: 'ok' } },
    })
    await flushPromises()
    expect(metaCalls()).toBe(before + 1)

    wrapper.unmount()
    expect(detectionHandler).toBeNull()
  })
})
