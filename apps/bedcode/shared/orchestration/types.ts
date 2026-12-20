/**
 * Agent 编排域类型（wire 形状与 Rust `orchestration::service` 的 JSON 输出对齐）。
 *
 * 页面只读这些字段：状态迁移由后端裁决，按钮可用性只读 `actions`，前端不推导。
 */

export type PlanMode = "manual" | "auto";

export interface PlanNode {
  key: string;
  title: string;
  role: string;
  agentRef: string;
  agent?: {
    profileId: string;
    name: string;
    cli: string;
    model: string | null;
    thinkingLevel: string | null;
  } | null;
  matchReason?: string;
  prompt?: string;
  dependsOn?: string[];
  writeScope?: string[];
  acceptance?: { type: string; command?: string[]; timeoutSec?: number | null };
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

export interface MetaView {
  statuses: string[];
  agents: AgentOption[];
  agentProfiles: Array<{
    id: string;
    name: string;
    cli: string;
    enabled: boolean;
    ready: boolean;
    orchestratable: boolean;
  }>;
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
  status: string;
  attempt: number;
  maxAttempts: number;
  failureReason: string | null;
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
  questionsSummary: string;
  questions?: unknown;
  status: string;
  replyState: string | null;
  replyError: string | null;
}

export interface OrchestrationView {
  orchestration: {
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
    failureReason: string | null;
    createdAt: string;
    updatedAt: string;
    startedAt: string | null;
    endedAt: string | null;
  };
  plan: Plan | null;
  nodes: NodeView[];
  actions: ActionsView;
  evidence: EvidenceView[];
  gates: GateView[];
  gatePolicy: { policy: string } | null;
  eventSeq: number;
  degraded: boolean;
  degradedReason: string | null;
}

export interface OrchestrationReceipt {
  id: string;
  status: string;
}