/**
 * 编排取数 / 命令调用
 *
 * 红线与其余域一致：只经 `context.commands.execute`，不直连网络 / 文件 / 导航。
 * 本模块不做文案映射——错误上抛，由视图经 `resolvePluginErrorText` 转提示。
 */
import { COMMANDS, type BedcodeCommandId } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type {
  EventsResponse,
  ExplainView,
  GateView,
  ListItemView,
  MetaView,
  OrchestrationStatus,
  OrchestrationView,
  RollupItemView,
} from './types'
import type { Plan, PlanError, PlanMode } from '@/utils/orchestrationPlan'

export interface OrchestrationCreateInput {
  projectId: string
  title: string
  goal: string
  mode: PlanMode
  /** 自动模式必填：池里的编排 Agent */
  orchestratorAgentId?: string
  /** 自动计划完成后是否必须人工批准（默认 true） */
  requireApproval?: boolean
  plan?: Plan
}

/** 变更命令的最小回执（详情由 get 刷新） */
export interface OrchestrationReceipt {
  id: string
  status: OrchestrationStatus
  planError?: PlanError[] | null
}

/** 任务创建回执：`startError` 非空表示记录已建但启动检查未通过（停在待批准）。 */
export interface TaskReceipt extends OrchestrationReceipt {
  startError: string | null
}

/** 由已有编排（工作流模板）创建任务 */
export interface TaskCreateInput {
  templateId: string
  title: string
  /** 任务输入：写进计划 goal，并替换节点工作单里的模板目标 */
  goal: string
}

export interface OrchestrationDeleteReceipt {
  id: string
  deleted: boolean
  title?: string
  warnings: string[]
}

export function useOrchestrations(context: PluginContext) {
  const execute = <T>(command: BedcodeCommandId, args: unknown): Promise<T> =>
    invokeCommand<T>(context, command, args)

  return {
    meta: () => execute<MetaView>(COMMANDS.ORCHESTRATION_META, {}),

    list: async (projectId?: string): Promise<ListItemView[]> => {
      const raw = await execute<{ orchestrations: ListItemView[] }>(
        COMMANDS.ORCHESTRATION_LIST,
        projectId ? { projectId } : {},
      )
      return raw.orchestrations
    },

    get: (id: string) => execute<OrchestrationView>(COMMANDS.ORCHESTRATION_GET, { id }),

    create: (input: OrchestrationCreateInput) =>
      execute<OrchestrationReceipt>(COMMANDS.ORCHESTRATION_CREATE, input),

    createTask: (input: TaskCreateInput) =>
      execute<TaskReceipt>(COMMANDS.ORCHESTRATION_CREATE_TASK, input),

    updatePlan: (id: string, plan: Plan) =>
      execute<OrchestrationReceipt>(COMMANDS.ORCHESTRATION_UPDATE_PLAN, { id, plan }),

    approve: (id: string) => execute<OrchestrationReceipt>(COMMANDS.ORCHESTRATION_APPROVE, { id }),

    plan: (id: string, agentProfileId?: string) =>
      execute<OrchestrationReceipt>(
        COMMANDS.ORCHESTRATION_PLAN,
        agentProfileId ? { id, agentProfileId } : { id },
      ),

    start: (id: string) => execute<OrchestrationReceipt>(COMMANDS.ORCHESTRATION_START, { id }),

    pause: (id: string) => execute<OrchestrationReceipt>(COMMANDS.ORCHESTRATION_PAUSE, { id }),

    resume: (id: string) => execute<OrchestrationReceipt>(COMMANDS.ORCHESTRATION_RESUME, { id }),

    cancel: (id: string) => execute<OrchestrationReceipt>(COMMANDS.ORCHESTRATION_CANCEL, { id }),

    remove: (id: string) =>
      execute<OrchestrationDeleteReceipt>(COMMANDS.ORCHESTRATION_DELETE, { id }),

    retryNode: (id: string, nodeKey: string, options?: { force?: boolean; acknowledge?: string }) =>
      execute<OrchestrationReceipt>(COMMANDS.ORCHESTRATION_RETRY_NODE, {
        id,
        nodeKey,
        ...(options?.force ? { force: true, acknowledge: options.acknowledge } : {}),
      }),

    skipNode: (id: string, nodeKey: string) =>
      execute<OrchestrationReceipt>(COMMANDS.ORCHESTRATION_SKIP_NODE, { id, nodeKey }),

    cleanWorktree: (id: string, nodeKey: string) =>
      execute<{ nodeKey: string; cleaned: boolean }>(COMMANDS.ORCHESTRATION_WORKTREE_CLEAN, {
        id,
        nodeKey,
      }),

    events: (id: string, afterSeq = 0, limit?: number) =>
      execute<EventsResponse>(COMMANDS.ORCHESTRATION_EVENTS, {
        id,
        afterSeq,
        ...(limit ? { limit } : {}),
      }),

    rollup: async (projectId?: string): Promise<RollupItemView[]> => {
      const raw = await execute<{ orchestrations: RollupItemView[] }>(
        COMMANDS.ORCHESTRATION_ROLLUP,
        projectId ? { projectId } : {},
      )
      return raw.orchestrations
    },

    inbox: async (projectId?: string, limit?: number): Promise<GateView[]> => {
      const raw = await execute<{ gates: GateView[] }>(COMMANDS.ORCHESTRATION_INBOX, {
        ...(projectId ? { projectId } : {}),
        ...(limit ? { limit } : {}),
      })
      return raw.gates
    },

    answerGate: (id: string, gateId: string, option: string, text?: string) =>
      execute<{ gate: { id: string; status: string; replyState: string | null } }>(
        COMMANDS.ORCHESTRATION_GATE_ANSWER,
        { id, gateId, option, ...(text ? { text } : {}) },
      ),

    setGatePolicy: (id: string, policy: 'off' | 'readonly' | 'all', confirm?: string) =>
      execute<{ gatePolicy: OrchestrationView['gatePolicy'] }>(
        COMMANDS.ORCHESTRATION_SET_GATE_POLICY,
        { id, policy, ...(confirm ? { confirm } : {}) },
      ),

    explain: async (id: string, nodeKey?: string): Promise<Record<string, ExplainView>> => {
      const raw = await execute<{ id: string; nodes: { nodeKey: string; explain: ExplainView }[] }>(
        COMMANDS.ORCHESTRATION_EXPLAIN,
        nodeKey ? { id, nodeKey } : { id },
      )
      return Object.fromEntries(raw.nodes.map((entry) => [entry.nodeKey, entry.explain]))
    },

    setLimits: (id: string, limits: Record<string, unknown>) =>
      execute<{ limits: Record<string, unknown> }>(COMMANDS.ORCHESTRATION_SET_LIMITS, {
        id,
        limits,
      }),

    setScheduling: (id: string, scheduling: { priority?: number; weight?: number }) =>
      execute<{ scheduling: { priority: number; weight: number } }>(
        COMMANDS.ORCHESTRATION_SET_SCHEDULING,
        { id, ...scheduling },
      ),

    checkpointList: (id: string) =>
      execute<{ checkpoints: { nodeKey: string; attempt: number; ref: string }[] }>(
        COMMANDS.ORCHESTRATION_CHECKPOINT_LIST,
        { id },
      ),

    checkpointDiff: (id: string, nodeKey: string, attempt?: number) =>
      execute<{ stat: string; files: string[]; truncated: boolean }>(
        COMMANDS.ORCHESTRATION_CHECKPOINT_DIFF,
        { id, nodeKey, ...(attempt === undefined ? {} : { attempt }) },
      ),

    checkpointRollback: (id: string, nodeKey: string, attempt?: number) =>
      execute<{ rolledBack: boolean }>(COMMANDS.ORCHESTRATION_CHECKPOINT_ROLLBACK, {
        id,
        nodeKey,
        confirm: true,
        ...(attempt === undefined ? {} : { attempt }),
      }),
  }
}

export type OrchestrationsApi = ReturnType<typeof useOrchestrations>

/** reason code → app 域 i18n 相对 key（词表由 `meta.reasonCodes` 锁死） */
export function reasonKey(reason: string): string {
  return `orchestration.reason.${reason}`
}

/** 状态 → app 域 i18n 相对 key */
export function statusKey(status: string): string {
  return `orchestration.status.${status}`
}

/** 节点状态 → app 域 i18n 相对 key */
export function nodeStatusKey(status: string): string {
  return `orchestration.nodeStatus.${status}`
}
