/**
 * Agent 编排域共享 store：meta / 列表 / 详情 / 动作 / 门控 / 检查点 / 解释 / 事件。
 *
 * 数据面只经插件命令 `orchestration.*`；状态迁移与动作可用性由后端裁决，
 * 前端只回显 `actions` 并转发动作命令。编排能力仅桌面端提供。
 */
import { signal } from "nsh";
import type { BedcodeStore } from "../store";
import { describeHostError } from "../../../../shared/nsh-sdk/index";
import type {
  CheckpointRowView,
  EventsResponse,
  ExplainView,
  GateView,
  ListItemView,
  MetaView,
  OrchestrationReceipt,
  OrchestrationView,
  Plan,
  RollupItemView,
  WorktreeRowView,
} from "./types";

interface RollupResponse {
  orchestrations?: RollupItemView[];
}

interface InboxResponse {
  gates?: GateView[];
}

interface CheckpointListResponse {
  checkpoints?: CheckpointRowView[];
}

interface ExplainResponse {
  id: string;
  nodes?: Array<{ nodeKey: string; explain: ExplainView }>;
}

interface WorktreeListResponse {
  orchestrationId: string;
  maxCount: number;
  maxBytes: number;
  worktrees?: WorktreeRowView[];
}

export function createOrchestrationStore(store: BedcodeStore) {
  const meta = signal<MetaView | null>(null);
  const items = signal<ListItemView[]>([]);
  const loading = signal(false);
  const error = signal<string | null>(null);
  const detail = signal<OrchestrationView | null>(null);
  const detailLoading = signal(false);
  const detailError = signal<string | null>(null);
  const actionBusy = signal<string | null>(null);

  const commands = store.commands;

  async function loadMeta(): Promise<void> {
    try {
      meta.set(await commands.invoke<MetaView>("orchestration.meta", {}));
    } catch (e) {
      console.error("[BedCode] orchestration.meta failed", e);
      meta.set(null);
      error.set(describeHostError(e));
    }
  }

  async function loadList(projectId?: string): Promise<void> {
    loading.set(true);
    error.set(null);
    try {
      const raw = await commands.invoke<{ orchestrations?: ListItemView[] }>(
        "orchestration.list",
        projectId ? { projectId } : {},
      );
      items.set(Array.isArray(raw?.orchestrations) ? raw.orchestrations : []);
    } catch (e) {
      console.error("[BedCode] orchestration.list failed", e);
      items.set([]);
      error.set(describeHostError(e));
    } finally {
      loading.set(false);
    }
  }

  /** 轻量 rollup：取回按优先级（待答门控 / 失败 / 运行中 / 最近更新）排好的 id 顺序。 */
  async function loadRollup(projectId?: string): Promise<RollupItemView[]> {
    try {
      const raw = await commands.invoke<RollupResponse>(
        "orchestration.rollup",
        projectId ? { projectId } : {},
      );
      return Array.isArray(raw?.orchestrations) ? raw.orchestrations : [];
    } catch (e) {
      console.warn("[BedCode] orchestration.rollup failed", e);
      return [];
    }
  }

  async function loadDetail(id: string): Promise<void> {
    detailLoading.set(true);
    detailError.set(null);
    try {
      detail.set(await commands.invoke<OrchestrationView>("orchestration.get", { id }));
    } catch (e) {
      console.error("[BedCode] orchestration.get failed", e);
      detail.set(null);
      detailError.set(describeHostError(e));
    } finally {
      detailLoading.set(false);
    }
  }

  async function loadEvents(
    id: string,
    afterSeq: number,
    limit: number,
  ): Promise<EventsResponse> {
    return commands.invoke<EventsResponse>("orchestration.events", { id, afterSeq, limit });
  }

  async function create(input: {
    projectId: string;
    title: string;
    goal: string;
    mode: "manual" | "auto";
    orchestratorAgentId?: string;
    requireApproval: boolean;
  }): Promise<OrchestrationReceipt> {
    const receipt = await commands.invoke<OrchestrationReceipt>("orchestration.create", input);
    await loadList();
    return receipt;
  }

  async function createTask(input: {
    templateId: string;
    title: string;
    goal: string;
  }): Promise<OrchestrationReceipt> {
    const receipt = await commands.invoke<OrchestrationReceipt>("orchestration.create-task", input);
    await loadList();
    return receipt;
  }

  async function plan(id: string, agentProfileId?: string): Promise<void> {
    actionBusy.set("replan");
    try {
      await commands.invoke<OrchestrationReceipt>("orchestration.plan", {
        id,
        ...(agentProfileId ? { agentProfileId } : {}),
      });
      await loadDetail(id);
    } finally {
      actionBusy.set(null);
    }
  }

  async function runAction(
    id: string,
    action: string,
    args: Record<string, unknown> = {},
  ): Promise<void> {
    actionBusy.set(action);
    try {
      await commands.invoke<OrchestrationReceipt>(`orchestration.${action}`, { id, ...args });
      await loadDetail(id);
    } finally {
      actionBusy.set(null);
    }
  }

  async function updatePlan(id: string, planValue: Plan): Promise<void> {
    actionBusy.set("update-plan");
    try {
      await commands.invoke<OrchestrationReceipt>("orchestration.update-plan", {
        id,
        plan: planValue,
      });
      await loadDetail(id);
    } finally {
      actionBusy.set(null);
    }
  }

  async function deleteOrchestration(id: string): Promise<{ warnings: string[] }> {
    const result = await commands.invoke<{ warnings?: string[] }>("orchestration.delete", { id });
    await loadList();
    return { warnings: Array.isArray(result?.warnings) ? result.warnings : [] };
  }

  async function answerGate(
    id: string,
    gateId: string,
    option: string,
    text?: string,
  ): Promise<{ replyState: string | null }> {
    actionBusy.set(`gate-${gateId}`);
    try {
      const result = await commands.invoke<{ gate?: { replyState?: string | null } }>(
        "orchestration.gate-answer",
        { id, gateId, option, ...(text ? { text } : {}) },
      );
      await loadDetail(id);
      return { replyState: result?.gate?.replyState ?? null };
    } finally {
      actionBusy.set(null);
    }
  }

  async function retryNode(id: string, nodeKey: string, force = false, acknowledge?: string): Promise<void> {
    await runAction(id, "retry-node", {
      nodeKey,
      ...(force ? { force: true } : {}),
      ...(acknowledge ? { acknowledge } : {}),
    });
  }

  async function skipNode(id: string, nodeKey: string): Promise<void> {
    await runAction(id, "skip-node", { nodeKey });
  }

  async function setGatePolicy(
    id: string,
    policy: "off" | "readonly" | "all",
    confirm?: string,
  ): Promise<void> {
    actionBusy.set("gate-policy");
    try {
      await commands.invoke("orchestration.set-gate-policy", {
        id,
        policy,
        ...(confirm ? { confirm } : {}),
      });
      await loadDetail(id);
    } finally {
      actionBusy.set(null);
    }
  }

  async function setLimits(id: string, limits: Record<string, unknown>): Promise<void> {
    actionBusy.set("set-limits");
    try {
      await commands.invoke("orchestration.set-limits", { id, limits });
      await loadDetail(id);
    } finally {
      actionBusy.set(null);
    }
  }

  async function setScheduling(id: string, priority: number, weight: number): Promise<void> {
    actionBusy.set("set-scheduling");
    try {
      await commands.invoke("orchestration.set-scheduling", { id, priority, weight });
      await loadDetail(id);
    } finally {
      actionBusy.set(null);
    }
  }

  async function inbox(projectId?: string): Promise<GateView[]> {
    try {
      const raw = await commands.invoke<InboxResponse>(
        "orchestration.inbox",
        projectId ? { projectId } : {},
      );
      return Array.isArray(raw?.gates) ? raw.gates : [];
    } catch (e) {
      console.warn("[BedCode] orchestration.inbox failed", e);
      return [];
    }
  }

  async function checkpointList(id: string): Promise<CheckpointRowView[]> {
    const raw = await commands.invoke<CheckpointListResponse>("orchestration.checkpoint-list", { id });
    return Array.isArray(raw?.checkpoints) ? raw.checkpoints : [];
  }

  async function checkpointDiff(
    id: string,
    nodeKey: string,
    attempt?: number,
  ): Promise<{ stat: string; files: string[] }> {
    return commands.invoke<{ stat: string; files: string[] }>("orchestration.checkpoint-diff", {
      id,
      nodeKey,
      ...(attempt !== undefined ? { attempt } : {}),
    });
  }

  async function checkpointRollback(id: string, nodeKey: string, attempt?: number): Promise<void> {
    await commands.invoke("orchestration.checkpoint-rollback", {
      id,
      nodeKey,
      ...(attempt !== undefined ? { attempt } : {}),
      confirm: true,
    });
  }

  async function worktreeList(id: string): Promise<WorktreeListResponse> {
    return commands.invoke<WorktreeListResponse>("orchestration.worktree-list", { id });
  }

  async function worktreeClean(id: string, nodeKey: string): Promise<void> {
    await commands.invoke("orchestration.worktree-clean", { id, nodeKey });
    await loadDetail(id);
  }

  async function explain(id: string, nodeKey?: string): Promise<ExplainResponse> {
    return commands.invoke<ExplainResponse>("orchestration.explain", {
      id,
      ...(nodeKey ? { nodeKey } : {}),
    });
  }

  return {
    meta,
    items,
    loading,
    error,
    detail,
    detailLoading,
    detailError,
    actionBusy,
    loadMeta,
    loadList,
    loadRollup,
    loadDetail,
    loadEvents,
    create,
    createTask,
    plan,
    runAction,
    updatePlan,
    deleteOrchestration,
    answerGate,
    retryNode,
    skipNode,
    setGatePolicy,
    setLimits,
    setScheduling,
    inbox,
    checkpointList,
    checkpointDiff,
    checkpointRollback,
    worktreeList,
    worktreeClean,
    explain,
  };
}

export type OrchestrationStore = ReturnType<typeof createOrchestrationStore>;