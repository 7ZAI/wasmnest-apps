/**
 * Agent 编排域类型（wire 形状与 Rust `orchestration::service` 的 JSON 输出对齐）。
 *
 * 页面只读这些字段：状态迁移由后端裁决，按钮可用性只读 `actions`，前端不推导。
 */

export type PlanMode = "manual" | "auto";

export type AcceptanceView = {
  type: string;
  command?: string[];
  timeoutSec?: number | null;
};

export interface AgentSnapshot {
  profileId: string;
  name: string;
  cli: string;
  model: string | null;
  thinkingLevel: string | null;
}

export interface PlanNode {
  key: string;
  title: string;
  role: string;
  agentRef: string;
  agent?: AgentSnapshot | null;
  matchReason?: string;
  prompt?: string;
  dependsOn?: string[];
  writeScope?: string[];
  acceptance?: AcceptanceView;
  maxAttempts?: number;
}

export interface Plan {
  version: number;
  title: string;
  goal: string;
  maxParallel: number;
  nodes: PlanNode[];
}

export interface ActionView {
  kind: string;
  enabled: boolean;
  reason: string | null;
  /** 该动作必须带 force + 逐字 acknowledge 才能执行（一次性超限重试） */
  force?: boolean;
}

export interface NodeActionsView {
  nodeKey: string;
  actions: ActionView[];
}

export interface ActionsView {
  orchestration: ActionView[];
  nodes: NodeActionsView[];
}

export interface AgentOption {
  id: string;
  displayName: string;
  ready: boolean;
  orchestratable: boolean;
}

export interface AgentProfileView {
  id: string;
  name: string;
  cli: string;
  model: string | null;
  thinkingLevel: string | null;
  tags: string[];
  specialties: string[];
  description: string;
  enabled: boolean;
  ready: boolean;
  orchestratable: boolean;
  adapterInstalled: boolean;
  adapterVersion: string | null;
  adapterState: string;
  login: string;
}

export interface MetaView {
  statuses: string[];
  nodeStatuses?: string[];
  roles?: string[];
  acceptanceTypes?: string[];
  reasonCodes?: string[];
  eventKinds?: string[];
  agents: AgentOption[];
  agentProfiles: AgentProfileView[];
  defaults: Record<string, unknown>;
}

export interface ListItemView {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  mode: PlanMode;
  templateId: string | null;
  templateTitle: string;
  hasPlan: boolean;
  status: string;
  approved: boolean;
  nodeCount: number;
  succeededCount: number;
  failedCount: number;
  runningCount: number;
  agents: string[];
  gateOpen?: number;
  deletable: boolean;
  updatedAt: string;
  startedAt: string | null;
  endedAt: string | null;
}

export interface NodeView {
  key: string;
  title: string;
  role: string;
  agentId: string;
  agentRef: string;
  agent: AgentSnapshot | null;
  matchReason: string;
  status: string;
  attempt: number;
  maxAttempts: number;
  dependsOn: string[];
  writeScope: string[];
  acceptance: AcceptanceView | null;
  runId: string | null;
  retryable: boolean;
  failureReason: string | null;
  dispatchedAt: string | null;
  startedAt: string | null;
  endedAt: string | null;
  worktreeState: string | null;
  worktreePath: string | null;
  worktreeBranch: string | null;
  worktreeBase: string | null;
  waitReason: string | null;
  retryClass: string | null;
  nextDueAt: number | null;
  sessionRef: string | null;
  checkpointRef: string | null;
  contextMode: string | null;
  forkOf: string | null;
  refs: { runId: string | null; commandId: number | null };
  explain?: ExplainView;
}

export interface EvidenceView {
  nodeKey: string;
  attempt: number;
  kind: string;
  payload: Record<string, unknown>;
  at: string;
}

export interface GateView {
  id: string;
  gateId: string;
  orchestrationId: string;
  nodeKey: string;
  attempt: number;
  kind: string;
  tool?: string | null;
  questionsSummary: string;
  questions?: unknown;
  status: string;
  replyState: string | null;
  replyError: string | null;
  policy?: string;
  createdAt?: string;
}

export interface GatePolicyView {
  policy: "off" | "readonly" | "all";
  confirmedAt: string | null;
  readonlyAllowVersion: number;
}

export interface BudgetDimensionView {
  limit: number;
  used: number;
  unit: "s" | "count" | string;
  source: string;
}

export interface BudgetView {
  maxWallSeconds: number;
  maxDispatches: number;
  dimensions: Record<string, BudgetDimensionView>;
}

export interface ExplainView {
  statusSource: string;
  lastTransition: {
    kind: string;
    to: string | null;
    reason: string | null;
    at: string;
    seq: number;
  } | null;
  nextDueAt: number | null;
  waitingOn: { kind: string; detail: string } | null;
  capabilities: string[];
  missingCapabilities: string[];
  decision: { action: string; reason: string; at: string } | null;
  retryClass: string | null;
  contextMode: string;
  forkSessions: { used: number; limit: number };
}

export interface EventView {
  seq: number;
  kind: string;
  nodeKey: string | null;
  attempt: number | null;
  payload: Record<string, unknown>;
  at: string;
}

export interface EventsResponse {
  events: EventView[];
  nextSeq: number;
}

export interface RollupCountsView {
  running: number;
  waitingGate: number;
  blocked: number;
  failed: number;
  succeeded: number;
  budgetExhausted: number;
}

export interface RollupItemView {
  id: string;
  status: string;
  counts: RollupCountsView;
  gateOpen: number;
  updatedAt: string;
  seq: number;
}

export interface CheckpointRowView {
  nodeKey: string;
  attempt: number;
  ref: string;
}

export interface WorktreeRowView {
  nodeKey: string;
  path: string | null;
  branch: string | null;
  state: string | null;
  base: string | null;
}

export interface OrchestrationSummaryView {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  goal: string;
  mode: PlanMode;
  templateId: string | null;
  templateTitle: string;
  requireApproval: boolean;
  orchestratorAgentId: string | null;
  status: string;
  planRev: number;
  approved: boolean;
  maxParallel: number;
  budget: BudgetView;
  plannerRunId: string | null;
  plannerAgent: AgentSnapshot | null;
  planError: Array<{ nodeKey?: string | null; code: string; message: string }> | null;
  plannerOutput: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  startedAt: string | null;
  endedAt: string | null;
  contextMode: string;
  forkSessions: { used: number; limit: number };
  scheduling: { priority: number; weight: number };
  realtimeDegraded: boolean;
}

export interface OrchestrationView {
  orchestration: OrchestrationSummaryView;
  plan: Plan | null;
  nodes: NodeView[];
  actions: ActionsView;
  evidence: EvidenceView[];
  gates: GateView[];
  gatePolicy: GatePolicyView | null;
  eventSeq: number;
  degraded: boolean;
  degradedReason: string | null;
}

export interface OrchestrationReceipt {
  id: string;
  status: string;
  startError?: string | null;
  planError?: Array<{ nodeKey?: string | null; code: string; message: string }> | null;
}