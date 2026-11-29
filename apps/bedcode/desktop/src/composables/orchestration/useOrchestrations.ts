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
  ListItemView,
  MetaView,
  OrchestrationStatus,
  OrchestrationView,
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
