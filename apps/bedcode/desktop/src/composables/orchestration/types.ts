/**
 * 编排命令面 wire 形状
 *
 * 与 Rust `orchestration::service` 的 JSON 输出逐字段对齐；前端不推导状态迁移，
 * 按钮可用性只读 `actions`。
 */
import type { AgentSnapshot, Plan, PlanError, PlanMode } from '@/utils/orchestrationPlan'

export type OrchestrationStatus =
  | 'draft'
  | 'planning'
  | 'awaiting-approval'
  | 'running'
  | 'pausing'
  | 'paused'
  | 'cancelling'
  | 'cancelled'
  | 'completed'
  | 'failed'
  | 'budget-exhausted'

export type NodeStatus =
  | 'pending'
  | 'ready'
  | 'dispatching'
  | 'running'
  | 'awaiting-input'
  | 'verifying'
  | 'succeeded'
  | 'failed'
  | 'cancelled'
  | 'skipped'
  | 'blocked'

export type ActionKind =
  | 'approve'
  | 'start'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'retry-node'
  | 'skip-node'
  | 'replan'
  | 'edit-plan'
  | 'delete'

export interface ActionView {
  kind: ActionKind
  enabled: boolean
  reason: string | null
  /** 该动作必须带 force + 逐字 acknowledge 才能执行（一次性超限重试） */
  force?: boolean
}

export interface NodeActionsView {
  nodeKey: string
  actions: ActionView[]
}

export interface ActionsView {
  orchestration: ActionView[]
  nodes: NodeActionsView[]
}

export interface AgentOption {
  id: string
  displayName: string
  ready: boolean
  /** 有桥接、可被编排派发；false 仍可保留配置，但计划里不可选 */
  orchestratable: boolean
}

export interface MetaView {
  statuses: string[]
  nodeStatuses: string[]
  roles: string[]
  acceptanceTypes: string[]
  reasonCodes: string[]
  planErrorCodes: string[]
  eventKinds: string[]
  agents: AgentOption[]
  /** Agent 池（编排选人的唯一候选集） */
  agentProfiles: AgentProfileView[]
  /** 默认上限：前端不复制常量 */
  defaults: MetaDefaults
  wakeHealth?: WakeHealthView
}

export interface MetaDefaults {
  backoffMs: number[]
  maxWallSecs: number
  nodeTimeoutSecs: number
  bridgeTimeoutSecs: number
  verifyWindowSecs: number
  gateTimeoutSecs: number
  maxParallel: number
  forkSessions: number
}

export interface WakeHealthView {
  lastSignalAt: string | null
  lastDrainAt: string | null
  lastError: string | null
  consecutiveErrors: number
  saturated: boolean
}

export interface ListItemView {
  id: string
  projectId: string
  projectName: string
  title: string
  mode: PlanMode
  /** 任务来源的工作流模板；null = 该行本身是编排 / 模板 */
  templateId: string | null
  /** 模板标题（模板已删除时为空字符串） */
  templateTitle: string
  /** 已有可执行计划：可作为任务的工作流模板 */
  hasPlan: boolean
  status: OrchestrationStatus
  /** 当前计划版本已获人工批准（批准后 status 仍停在 awaiting-approval，徽章需据此换档） */
  approved: boolean
  nodeCount: number
  succeededCount: number
  failedCount: number
  runningCount: number
  agents: string[]
  rollupCounts?: RollupCountsView
  gateOpen?: number
  priority?: number
  weight?: number
  /** 未开始执行或已结束：列表可直接删除（在途编排必须先取消） */
  deletable: boolean
  updatedAt: string
  startedAt: string | null
  endedAt: string | null
}

export interface RollupCountsView {
  running: number
  waitingGate: number
  blocked: number
  failed: number
  succeeded: number
  budgetExhausted: number
}

export interface RollupItemView {
  id: string
  status: OrchestrationStatus
  counts: RollupCountsView
  gateOpen: number
  updatedAt: string
  seq: number
}

export interface NodeView {
  key: string
  title: string
  role: string
  /** 执行载体 CLI（图标 / 兼容面） */
  agentId: string
  /** 池成员 id */
  agentRef: string
  /** 派发快照 */
  agent: AgentSnapshot | null
  matchReason: string
  status: NodeStatus
  attempt: number
  maxAttempts: number
  dependsOn: string[]
  writeScope: string[]
  acceptance: Plan['nodes'][number]['acceptance']
  runId: string | null
  retryable: boolean
  failureReason: string | null
  dispatchedAt: string | null
  startedAt: string | null
  endedAt: string | null
  worktreeState: string | null
  worktreePath: string | null
  worktreeBranch: string | null
  worktreeBase: string | null
  waitReason: string | null
  retryClass: 'never' | 'transient' | 'unknown' | null
  nextDueAt: number | null
  sessionRef: string | null
  checkpointRef: string | null
  contextMode: 'fresh' | 'fork' | null
  forkOf: string | null
  refs: { runId: string | null; commandId: number | null }
  explain?: ExplainView
}

export interface EvidenceView {
  nodeKey: string
  attempt: number
  kind: 'diff' | 'command' | 'verdict' | 'note'
  payload: Record<string, unknown>
  at: string
}

export interface OrchestrationView {
  orchestration: {
    id: string
    projectId: string
    projectName: string
    title: string
    goal: string
    mode: PlanMode
    /** 任务来源的工作流模板；null = 该行本身是编排 / 模板 */
    templateId: string | null
    templateTitle: string
    requireApproval: boolean
    orchestratorAgentId: string | null
    status: OrchestrationStatus
    planRev: number
    approved: boolean
    maxParallel: number
    budget: BudgetView
    plannerRunId: string | null
    plannerAgent: AgentSnapshot | null
    planError: PlanError[] | null
    plannerOutput: string | null
    failureReason: string | null
    createdAt: string
    updatedAt: string
    startedAt: string | null
    endedAt: string | null
    contextMode: 'fresh' | 'fork'
    forkSessions: { used: number; limit: number }
    scheduling: { priority: number; weight: number }
    realtimeDegraded: boolean
  }
  plan: Plan | null
  nodes: NodeView[]
  actions: ActionsView
  evidence: EvidenceView[]
  gates: GateView[]
  gatePolicy: GatePolicyView
  eventSeq: number
  degraded: boolean
  degradedReason: string | null
}

export interface BudgetDimensionView {
  limit: number
  used: number
  unit: 's' | 'count'
  source: 'plan' | 'default' | 'user'
}

export interface BudgetView {
  maxWallSeconds: number
  maxDispatches: number
  dimensions: Record<string, BudgetDimensionView>
}

export interface GateView {
  id: string
  gateId: string
  orchestrationId: string
  nodeKey: string
  attempt: number
  kind: string
  tool: string | null
  questionsSummary: string
  questionsSummarySkipped: boolean
  questionsDigest: string
  questions?: unknown
  status: 'open' | 'answered' | 'expired' | 'cancelled'
  deadlineAt: number
  replyState: 'pending' | 'acknowledged' | 'unconfirmed' | 'failed' | null
  replyError: string | null
  policy: string
  createdAt: string
  decidedAt: string | null
}

export interface GatePolicyView {
  policy: 'off' | 'readonly' | 'all'
  confirmedAt: string | null
  readonlyAllowVersion: number
}

export interface ExplainView {
  statusSource: string
  lastTransition: {
    kind: string
    to: string | null
    reason: string | null
    at: string
    seq: number
  } | null
  nextDueAt: number | null
  waitingOn: { kind: string; detail: string } | null
  capabilities: string[]
  missingCapabilities: string[]
  decision: { action: string; reason: string; at: string } | null
  retryClass: string | null
  contextMode: string
  forkSessions: { used: number; limit: number }
}

export interface EventView {
  seq: number
  kind: string
  nodeKey: string | null
  attempt: number | null
  payload: Record<string, unknown>
  at: string
}

export interface EventsResponse {
  events: EventView[]
  nextSeq: number
}

export type OrchestrationStatusColor = 'neutral' | 'info' | 'success' | 'warn' | 'danger' | 'active'

/** 状态 → 视觉档（token class 的唯一映射；未知状态显式标 neutral 而不是崩溃） */
export const STATUS_TONE: Record<string, OrchestrationStatusColor> = {
  draft: 'neutral',
  planning: 'info',
  'awaiting-approval': 'warn',
  running: 'active',
  pausing: 'warn',
  paused: 'warn',
  cancelling: 'warn',
  cancelled: 'neutral',
  completed: 'success',
  failed: 'danger',
  'budget-exhausted': 'danger',
  pending: 'neutral',
  ready: 'info',
  dispatching: 'info',
  'awaiting-input': 'warn',
  verifying: 'info',
  succeeded: 'success',
  skipped: 'neutral',
  blocked: 'warn',
}

export function statusTone(status: string): OrchestrationStatusColor {
  return STATUS_TONE[status] ?? 'neutral'
}

/** 终态判据（列表刷新 / 轮询停止共用） */
export function isTerminalStatus(status: string): boolean {
  return ['cancelled', 'completed', 'failed', 'budget-exhausted'].includes(status)
}

// ==================== Agent 池（编排选人） ====================

/** 池成员：CLI + 模型/思考等级 + 编排匹配语义 */
export interface AgentProfile {
  id: string
  name: string
  cli: string
  model: string | null
  thinkingLevel: string | null
  tags: string[]
  specialties: string[]
  description: string
  enabled: boolean
  createdAt: string
  updatedAt: string
}

/** 列表视图：池成员 + CLI 就绪态 + 可编排能力 */
export interface AgentProfileView extends AgentProfile {
  ready: boolean
  /** CLI 有桥接；false = 配置可保留，但编排节点不会列它 */
  orchestratable: boolean
  /** ACP adapter 已安装（非 ACP agent 等于 CLI 安装态） */
  adapterInstalled: boolean
  /** ACP adapter 精确版本 */
  adapterVersion: string | null
  /** cli-missing / adapter-missing / version-mismatch / disabled / ready */
  adapterState: string
  /** logged-in / logged-out / unknown */
  login: string
}

export interface AgentOrchestrationUsage {
  id: string
  title: string
  status: OrchestrationStatus
}

/** 创建 / 更新输入（id 与时间戳由后端持有） */
export interface AgentProfileInput {
  name: string
  cli: string
  model?: string | null
  thinkingLevel?: string | null
  tags: string[]
  specialties: string[]
  description: string
  enabled: boolean
}

/** `agent.profile.options`：无运行时的模型 / 思考等级能力 */
export interface AgentProfileOptions {
  cli: string
  installed: boolean
  bridgeCapable: boolean
  models: { value: string; label: string; source: string }[]
  thinkingLevels: string[]
}
/** ACP 适配器探测结果（与 Rust `run::acp::probe_via_host` 同形） */
export interface AcpCliState {
  cli: string
  displayName: string
  installed: boolean
  adapterName: string
  npmPackage: string
  pinnedVersion: string
  adapterInstalled: boolean
  adapterVersion: string | null
  versionMatched: boolean
  adapterEntry: string | null
  login: 'logged-in' | 'logged-out' | 'unknown'
  state: 'ready' | 'cli-missing' | 'adapter-missing' | 'version-mismatch' | 'disabled'
  lastProbeAt: string
  lastError: string | null
  source: string
}

export interface AcpState {
  enabled: boolean
  protocolVersion: number
  sidecar: { source: string; version: string }
  clis: Record<string, AcpCliState>
}
