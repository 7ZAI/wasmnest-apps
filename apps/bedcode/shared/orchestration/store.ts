/**
 * Agent 编排域共享 store：meta / 列表 / 详情 / 动作。
 *
 * 数据面只经插件命令 `orchestration.*`；状态迁移与动作可用性由后端裁决，
 * 前端只回显 `actions` 并转发动作命令。编排能力仅桌面端提供。
 */
import { signal } from "nsh";
import type { BedcodeStore } from "../store";
import { describeHostError } from "../../../../shared/nsh-sdk/index";
import type {
  ListItemView,
  MetaView,
  OrchestrationReceipt,
  OrchestrationView,
  Plan,
} from "./types";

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

  async function updatePlan(id: string, plan: Plan): Promise<void> {
    actionBusy.set("update-plan");
    try {
      await commands.invoke<OrchestrationReceipt>("orchestration.update-plan", { id, plan });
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
  ): Promise<void> {
    actionBusy.set(`gate-${gateId}`);
    try {
      await commands.invoke("orchestration.gate-answer", {
        id,
        gateId,
        option,
        ...(text ? { text } : {}),
      });
      await loadDetail(id);
    } finally {
      actionBusy.set(null);
    }
  }

  async function retryNode(id: string, nodeKey: string): Promise<void> {
    await runAction(id, "retry-node", { nodeKey });
  }

  async function skipNode(id: string, nodeKey: string): Promise<void> {
    await runAction(id, "skip-node", { nodeKey });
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
    loadDetail,
    create,
    runAction,
    updatePlan,
    deleteOrchestration,
    answerGate,
    retryNode,
    skipNode,
  };
}

export type OrchestrationStore = ReturnType<typeof createOrchestrationStore>;