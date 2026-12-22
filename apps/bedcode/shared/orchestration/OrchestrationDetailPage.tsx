/**
 * Agent 编排详情页：摘要 / 动作条 / 预算 / 门控策略 / 门控收件箱 / 检查点 /
 * 参与者 / 计划与节点卡（含解释面板）/ 工作流图 / 执行流水线 / 时间线 / 证据。
 *
 * 版式对齐 Tauri `OrchestrationDetailView.vue`。动作可用性只读后端 `actions`；
 * 计划编辑走 `orchestration.update-plan`（JSON 文本编辑，可视化 PlanEditor 未迁移，
 * 页面显式说明）；检查点默认关闭时后端返回 `checkpoint-disabled`，如实展示不伪造。
 */
import { Scroll, signal, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import type { EventView, GateView, NodeView, OrchestrationView, Plan } from "./types";
import { createOrchestrationStore } from "./store";
import { reasonKey } from "./layout";
import {
  BudgetBar,
  CheckpointPanel,
  EvidencePanel,
  ExecutionPipeline,
  ExplainPanel,
  GateInbox,
  MetaChip,
  OrchestrationBadge,
  OrchestrationTimeline,
  Participants,
  PlanNodeCard,
  WorkflowGraph,
} from "./components";
import { Button, ConfirmDialog, Notice, TextField } from "../ui";


export function OrchestrationDetailPage(props: { store: BedcodeStore; orchestrationId: string }) {
  const store = props.store;
  const domain = createOrchestrationStore(store);
  const id = () => props.orchestrationId;

  const events = signal<EventView[]>([]);
  const eventsTruncated = signal(false);
  const now = signal(Date.now());
  const selectedKey = signal("");
  const selectedAgent = signal("");
  const actionError = signal<string | null>(null);
  const gateBusy = signal(false);
  const editingPlan = signal(false);
  const planText = signal("");
  const planError = signal<string | null>(null);
  const deleteConfirm = signal(false);
  const deleting = signal(false);
  const gatePolicyConfirm = signal(false);
  const pendingPolicy = signal<"all" | null>(null);
  const forceRetry = signal<{ nodeKey: string; reason: string } | null>(null);

  const view = () => domain.detail();
  const summary = () => view()?.orchestration ?? null;
  const nodes = () => view()?.nodes ?? [];
  const profiles = () => domain.meta()?.agentProfiles ?? [];
  const plan = () => view()?.plan ?? null;

  async function loadEvents(): Promise<void> {
    try {
      const result = await domain.loadEvents(id(), 0, 500);
      const list = Array.isArray(result?.events) ? result.events : [];
      events.set(list);
      eventsTruncated.set(list.length >= 500);
    } catch (e) {
      console.warn("[BedCode] orchestration.events failed", e);
      events.set([]);
    }
  }

  function syncPlanText(): void {
    const current = plan();
    planText.set(
      current
        ? JSON.stringify(current, null, 2)
        : JSON.stringify(
            {
              version: 1,
              title: summary()?.title ?? "",
              goal: summary()?.goal ?? "",
              maxParallel: summary()?.maxParallel ?? 2,
              nodes: [],
            },
            null,
            2,
          ),
    );
  }

  async function refresh(): Promise<void> {
    await domain.loadDetail(id());
    await loadEvents();
    now.set(Date.now());
    syncPlanText();
  }

  queueMicrotask(async () => {
    await domain.loadMeta();
    await refresh();
  });

  function actionOf(kind: string) {
    return view()?.actions.orchestration.find((item) => item.kind === kind) ?? null;
  }
  function nodeActions(nodeKey: string) {
    return view()?.actions.nodes.find((item) => item.nodeKey === nodeKey)?.actions ?? [];
  }
  function actionLabel(kind: string): string {
    if (kind === "replan" && !plan()) return store.t("orchestration.detail.generatePlan");
    return store.t(`orchestration.action.${kind}`);
  }
  function actionHint(kind: string): string {
    const action = actionOf(kind);
    return action && !action.enabled && action.reason ? store.t(reasonKey(action.reason)) : "";
  }

  async function performAction(kind: string): Promise<void> {
    actionError.set(null);
    if (kind === "edit-plan") {
      editingPlan.set(true);
      syncPlanText();
      return;
    }
    if (kind === "delete") {
      deleteConfirm.set(true);
      return;
    }
    try {
      if (kind === "replan") {
        await domain.plan(id(), summary()?.orchestratorAgentId ?? undefined);
      } else {
        await domain.runAction(id(), kind);
      }
      await loadEvents();
      syncPlanText();
    } catch (e) {
      console.error(`[BedCode] orchestration.${kind} failed`, e);
      actionError.set(store.t("orchestration.detail.actionFailed"));
    }
  }

  async function savePlan(): Promise<void> {
    planError.set(null);
    let parsed: Plan;
    try {
      parsed = JSON.parse(planText()) as Plan;
    } catch {
      planError.set(store.t("orchestration.detail.planJsonInvalid"));
      return;
    }
    try {
      await domain.updatePlan(id(), parsed);
      editingPlan.set(false);
      syncPlanText();
      store.showToast(store.t("orchestration.detail.planSaved"), "success");
    } catch (e) {
      console.error("[BedCode] orchestration.update-plan failed", e);
      planError.set(store.t("orchestration.detail.actionFailed"));
    }
  }

  async function answerGate(gate: GateView, option: string, text: string): Promise<void> {
    if (gateBusy()) return;
    gateBusy.set(true);
    try {
      const result = await domain.answerGate(id(), gate.gateId, option, text);
      if (result.replyState === "failed" || result.replyState === "unconfirmed") {
        store.showToast(store.t(`orchestration.gate.reply.${result.replyState}`), "info");
      }
      await loadEvents();
    } catch (e) {
      console.error("[BedCode] orchestration.gate-answer failed", e);
      actionError.set(store.t("orchestration.detail.actionFailed"));
    } finally {
      gateBusy.set(false);
    }
  }

  async function submitGatePolicy(policy: "off" | "readonly" | "all"): Promise<void> {
    gateBusy.set(true);
    try {
      await domain.setGatePolicy(id(), policy, policy === "all" ? "enable-all-auto-approve" : undefined);
      gatePolicyConfirm.set(false);
      pendingPolicy.set(null);
    } catch (e) {
      console.error("[BedCode] set-gate-policy failed", e);
      actionError.set(store.t("orchestration.detail.actionFailed"));
    } finally {
      gateBusy.set(false);
    }
  }

  function applyGatePolicy(policy: "off" | "readonly" | "all"): void {
    if (policy === "all" && view()?.gatePolicy?.policy !== "all") {
      pendingPolicy.set("all");
      gatePolicyConfirm.set(true);
      return;
    }
    void submitGatePolicy(policy);
  }

  async function retryNode(nodeKey: string): Promise<void> {
    const action = nodeActions(nodeKey).find((item) => item.kind === "retry-node");
    if (action?.force) {
      forceRetry.set({ nodeKey, reason: action.reason ?? "" });
      return;
    }
    try {
      await domain.retryNode(id(), nodeKey);
      await loadEvents();
    } catch (e) {
      console.error("[BedCode] retry failed", e);
      actionError.set(store.t("orchestration.detail.actionFailed"));
    }
  }

  async function confirmForceRetry(): Promise<void> {
    const pending = forceRetry();
    if (!pending) return;
    try {
      await domain.retryNode(
        id(),
        pending.nodeKey,
        true,
        pending.reason ? `retry-despite-${pending.reason}` : "",
      );
      forceRetry.set(null);
      await loadEvents();
    } catch (e) {
      console.error("[BedCode] force retry failed", e);
      actionError.set(store.t("orchestration.detail.actionFailed"));
    }
  }

  async function skipNode(nodeKey: string): Promise<void> {
    try {
      await domain.skipNode(id(), nodeKey);
      await loadEvents();
    } catch (e) {
      console.error("[BedCode] skip failed", e);
      actionError.set(store.t("orchestration.detail.actionFailed"));
    }
  }

  async function cleanWorktree(nodeKey: string): Promise<void> {
    try {
      await domain.worktreeClean(id(), nodeKey);
      await loadEvents();
    } catch (e) {
      console.error("[BedCode] worktree clean failed", e);
      actionError.set(store.t("orchestration.detail.actionFailed"));
    }
  }

  async function submitDelete(): Promise<void> {
    if (deleting()) return;
    deleting.set(true);
    try {
      const result = await domain.deleteOrchestration(id());
      deleteConfirm.set(false);
      store.showToast(
        result.warnings.length > 0
          ? store.t("orchestration.delete.worktreeWarnings", { n: result.warnings.length })
          : store.t("orchestration.delete.success"),
        result.warnings.length > 0 ? "info" : "success",
      );
      store.navigate("/orchestrations");
    } catch (e) {
      console.error("[BedCode] delete failed", e);
      actionError.set(store.t("orchestration.delete.failed"));
    } finally {
      deleting.set(false);
    }
  }

  function modeLabel(mode: string): string {
    const key = `orchestration.mode.${mode}`;
    const text = store.t(key);
    return text === key ? mode : text;
  }

  const actionVariant = (kind: string): "primary" | "secondary" | "ghost" | "danger" => {
    if (kind === "cancel" || kind === "delete") return "danger";
    if (["approve", "start", "resume"].includes(kind)) return "primary";
    return "ghost";
  };

  const selectedNodes = () =>
    selectedAgent() ? nodes().filter((node) => (node.agentRef || node.agentId) === selectedAgent()) : nodes();

  return (
    <Scroll class="flex-1">
      <View testID="bedcode-orchestration-detail" class="w-full gap-4 p-5">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" testID="orchestration-back" onPress={() => store.navigate("/orchestrations")}>
              {store.t("orchestration.detail.back")}
            </Button>
            <Text role="header" class="text-base font-semibold text-foreground">
              {summary()?.title ?? store.t("orchestration.detail.loading")}
            </Text>
            <If when={summary() !== null}>
              <OrchestrationBadge
                store={store}
                status={summary()!.status}
                approved={summary()!.approved}
                testID="orchestration-detail-status"
              />
            </If>
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" testID="orchestration-detail-refresh" onPress={() => void refresh()}>
              {store.t("orchestration.list.refresh")}
            </Button>
          </View>
        </View>

        <If when={domain.detailLoading() && summary() === null}>
          <Text class="text-xs text-muted-foreground" testID="orchestration-detail-loading">
            {store.t("orchestration.detail.loading")}
          </Text>
        </If>
        <If when={domain.detailError() !== null}>
          <Notice tone="danger" testID="orchestration-detail-load-error">
            {`${store.t("orchestration.detail.loadFailed")}：${domain.detailError() ?? ""}`}
          </Notice>
        </If>
        <If when={actionError() !== null}>
          <Notice tone="danger" testID="orchestration-detail-action-error">{actionError() ?? ""}</Notice>
        </If>
        <If when={summary()?.status === "cancelling"}>
          <Notice tone="info" testID="orchestration-cancelling-banner">
            {store.t("orchestration.detail.cancelling")}
          </Notice>
        </If>
        <If when={view()?.degraded === true}>
          <Notice tone="warning" testID="orchestration-detail-degraded">
            {view()?.degradedReason ?? ""}
          </Notice>
        </If>

        <If when={summary() !== null}>
          <View class="gap-3 rounded-(--radius) border border-border bg-card p-4">
            <View class="flex-row flex-wrap items-start justify-between gap-3">
              <View class="min-w-0 flex-1 gap-2">
                <View class="flex-row flex-wrap items-center gap-1.5">
                  <MetaChip>
                    <Text class="text-xs text-muted-foreground">{store.t("orchestration.create.project")}</Text>
                    <Text class="text-xs font-mono text-foreground">{summary()!.projectName}</Text>
                  </MetaChip>
                  <MetaChip>
                    <Text class="text-xs text-muted-foreground">{store.t("orchestration.create.mode")}</Text>
                    <Text class="text-xs font-mono text-foreground">{modeLabel(summary()!.mode)}</Text>
                  </MetaChip>
                  <MetaChip testID="orchestration-orchestrator">
                    <Text class="text-xs text-muted-foreground">{store.t("orchestration.detail.orchestrator")}</Text>
                    <Text class="text-xs font-mono text-foreground">
                      {summary()!.orchestratorAgentId
                        ? profiles().find((entry) => entry.id === summary()!.orchestratorAgentId)?.name ??
                          summary()!.orchestratorAgentId
                        : store.t("orchestration.detail.noOrchestrator")}
                    </Text>
                  </MetaChip>
                  <MetaChip testID="orchestration-approval-policy">
                    <Text class="text-xs text-muted-foreground">{store.t("orchestration.detail.requireApproval")}</Text>
                    <Text class="text-xs font-mono text-foreground">
                      {summary()!.requireApproval
                        ? store.t("orchestration.detail.approvalOn")
                        : store.t("orchestration.detail.approvalOff")}
                    </Text>
                  </MetaChip>
                  <MetaChip>
                    <Text class="text-xs font-mono text-foreground">
                      {store.t("orchestration.detail.planRev", { rev: summary()!.planRev })}
                    </Text>
                  </MetaChip>
                  <MetaChip>
                    <Text class={`text-xs font-mono ${summary()!.approved ? "text-success-ink" : "text-muted-foreground"}`}>
                      {summary()!.approved
                        ? store.t("orchestration.detail.approved")
                        : store.t("orchestration.detail.notApproved")}
                    </Text>
                  </MetaChip>
                  <MetaChip>
                    <Text class="text-xs text-muted-foreground">{store.t("orchestration.detail.budget")}</Text>
                    <Text class="text-xs font-mono text-foreground">
                      {store.t("orchestration.detail.budgetValue", {
                        dispatches: summary()!.budget.maxDispatches,
                        seconds: summary()!.budget.maxWallSeconds,
                      })}
                    </Text>
                  </MetaChip>
                </View>
                <View class="gap-1">
                  <Text class="text-xs font-medium text-muted-foreground">
                    {store.t("orchestration.detail.goal")}
                  </Text>
                  <Text class="text-sm leading-5 text-foreground">{summary()!.goal}</Text>
                </View>
                <If when={!!summary()!.templateId}>
                  <Text class="text-xs text-muted-foreground" testID="orchestration-detail-template">
                    {`${store.t("orchestration.detail.template")}: ${
                      summary()!.templateTitle || summary()!.templateId || ""
                    }${summary()!.templateTitle ? "" : ` · ${store.t("orchestration.detail.templateMissing")}`}`}
                  </Text>
                </If>
              </View>
              <View class="flex-row flex-wrap items-center justify-end gap-2">
                <Each of={view()?.actions.orchestration ?? []} key={(item) => item.kind}>
                  {(item) => (
                    <Button
                      size="sm"
                      variant={actionVariant(item().kind)}
                      disabled={!item().enabled || domain.actionBusy() !== null}
                      accessibilityLabel={actionHint(item().kind) || actionLabel(item().kind)}
                      testID={`orchestration-${item().kind}`}
                      onPress={() => void performAction(item().kind)}
                    >
                      {actionLabel(item().kind)}
                    </Button>
                  )}
                </Each>
              </View>
            </View>
            <If when={!!summary()!.failureReason}>
              <Text class="text-xs text-danger-ink">
                {`${store.t("orchestration.detail.failure")}: ${store.t(reasonKey(summary()!.failureReason ?? ""))}`}
              </Text>
            </If>
          </View>

          <BudgetBar store={store} budget={summary()!.budget} />

          <View class="gap-2 rounded-(--radius) border border-border bg-card p-3" testID="orchestration-gate-policy">
            <View class="flex-row flex-wrap items-center gap-2">
              <Text role="header" class="text-sm font-semibold text-foreground">
                {store.t("orchestration.gate.policy")}
              </Text>
              <Text class="ml-auto text-xs font-mono text-muted-foreground">
                {store.t(`orchestration.gate.policyValue.${view()!.gatePolicy?.policy ?? "off"}`)}
              </Text>
            </View>
            <View class="flex-row flex-wrap gap-2">
              <Each of={["off", "readonly", "all"]} key={(policy) => policy}>
                {(policy) => (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={gateBusy()}
                    testID={`orchestration-gate-policy-${policy()}`}
                    onPress={() => applyGatePolicy(policy() as "off" | "readonly" | "all")}
                  >
                    {store.t(`orchestration.gate.policyValue.${policy()}`)}
                  </Button>
                )}
              </Each>
            </View>
            <Text class="text-xs text-muted-foreground">{store.t("orchestration.gate.policyHint")}</Text>
            <If when={gatePolicyConfirm()}>
              <View class="gap-2 rounded-(--radius) border border-border bg-background p-2.5" testID="orchestration-gate-policy-confirm">
                <Text class="text-xs text-(--text-secondary)">{store.t("orchestration.gate.policyConfirm")}</Text>
                <View class="flex-row gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    testID="orchestration-gate-policy-confirm-yes"
                    onPress={() => {
                      const policy = pendingPolicy();
                      if (policy) void submitGatePolicy(policy);
                    }}
                  >
                    {store.t("orchestration.gate.confirmYes")}
                  </Button>
                  <Button size="sm" variant="ghost" onPress={() => gatePolicyConfirm.set(false)}>
                    {store.t("orchestration.gate.confirmCancel")}
                  </Button>
                </View>
              </View>
            </If>
          </View>

          <GateInbox store={store} gates={view()?.gates ?? []} busy={gateBusy()} onAnswer={(gate, option, text) => void answerGate(gate, option, text)} />
          <CheckpointPanel
            store={store}
            id={id()}
            nodes={nodes()}
            api={{
              checkpointList: domain.checkpointList,
              checkpointDiff: domain.checkpointDiff,
              checkpointRollback: domain.checkpointRollback,
            }}
          />

          <If when={nodes().length > 0}>
            <View class="gap-2">
              <Text role="header" class="text-sm font-semibold text-foreground">
                {store.t("orchestration.detail.participants")}
              </Text>
              <Participants
                store={store}
                nodes={nodes()}
                profiles={profiles()}
                selectedAgent={selectedAgent()}
                onSelect={(agentId) => selectedAgent.set(selectedAgent() === agentId ? "" : agentId)}
              />
            </View>
          </If>

          <View class="gap-2">
            <View class="flex-row flex-wrap items-center gap-2">
              <Text role="header" class="text-sm font-semibold text-foreground">
                {store.t("orchestration.detail.plan")}
              </Text>
              <If when={!!plan()}>
                <Text class="text-xs font-mono text-muted-foreground">
                  {`${selectedNodes().length} / ${nodes().length}`}
                </Text>
              </If>
              <View class="flex-1" />
              <If when={!!selectedAgent()}>
                <Button size="sm" variant="secondary" onPress={() => selectedAgent.set("")}>
                  {store.t("orchestration.detail.clearAgentFilter")}
                </Button>
              </If>
            </View>

            <If when={summary()!.status === "planning"}>
              <View class="rounded-(--radius) border border-dashed border-border bg-card p-4" testID="orchestration-planning-hint">
                <Text class="text-xs text-muted-foreground">{store.t("orchestration.detail.planningHint")}</Text>
              </View>
            </If>

            <If when={editingPlan()}>
              <View class="gap-2 rounded-(--radius) border border-border bg-card p-3" testID="orchestration-plan-editor">
                <Text class="text-xs text-muted-foreground">
                  {`${store.t("orchestration.detail.editPlan")} · ${store.t("orchestration.detail.plan")}`}
                </Text>
                <TextField
                  label={store.t("orchestration.detail.editPlan")}
                  value={planText()}
                  onChange={planText.set}
                  multiline
                  testID="orchestration-plan-json"
                />
                <If when={planError() !== null}>
                  <Notice tone="danger" testID="orchestration-plan-error">{planError() ?? ""}</Notice>
                </If>
                <View class="flex-row justify-end gap-2">
                  <Button size="sm" variant="ghost" onPress={() => editingPlan.set(false)}>
                    {store.t("orchestration.create.cancel")}
                  </Button>
                  <Button size="sm" variant="primary" testID="orchestration-plan-save" onPress={() => void savePlan()}>
                    {store.t("orchestration.detail.editPlan")}
                  </Button>
                </View>
              </View>
            </If>

            <If when={!editingPlan() && !plan()}>
              <View class="gap-1 rounded-(--radius) border border-dashed border-border bg-card p-6" testID="orchestration-no-plan">
                <Text class="text-center text-sm text-foreground">{store.t("orchestration.detail.noPlan")}</Text>
                <Text class="text-center text-xs text-muted-foreground">
                  {summary()!.mode === "auto"
                    ? store.t("orchestration.detail.noPlanAutoHint")
                    : store.t("orchestration.detail.noPlanHint")}
                </Text>
              </View>
            </If>

            <If when={!editingPlan() && !!plan()}>
              <View class="gap-2">
                <If when={!!forceRetry()}>
                  <View class="gap-2 rounded-(--radius) border border-border bg-card p-3" testID="orchestration-retry-force-confirm">
                    <Text class="text-xs text-(--text-secondary)">
                      {store.t("orchestration.detail.retryForceConfirm", {
                        node: forceRetry()?.nodeKey ?? "",
                        reason: forceRetry()?.reason ? store.t(reasonKey(forceRetry()!.reason)) : "",
                      })}
                    </Text>
                    <View class="flex-row gap-2">
                      <Button size="sm" variant="ghost" testID="orchestration-retry-force-confirm-yes" onPress={() => void confirmForceRetry()}>
                        {store.t("orchestration.detail.retryForceConfirmYes")}
                      </Button>
                      <Button size="sm" variant="ghost" testID="orchestration-retry-force-cancel" onPress={() => forceRetry.set(null)}>
                        {store.t("orchestration.detail.retryForceCancel")}
                      </Button>
                    </View>
                  </View>
                </If>
                <Each of={selectedNodes()} key={(node) => node.key}>
                  {(node) => (
                    <View class="gap-1.5">
                      <PlanNodeCard
                        store={store}
                        node={node()}
                        profiles={profiles()}
                        actions={nodeActions(node().key)}
                        selected={selectedKey() === node().key}
                        testID={`orchestration-node-${node().key}`}
                        onSelect={() => selectedKey.set(selectedKey() === node().key ? "" : node().key)}
                        onRetry={() => void retryNode(node().key)}
                        onSkip={() => void skipNode(node().key)}
                        onCleanWorktree={() => void cleanWorktree(node().key)}
                      />
                      <If when={selectedKey() === node().key && !!node().explain}>
                        <ExplainPanel store={store} explain={node().explain!} nodeKey={node().key} />
                      </If>
                    </View>
                  )}
                </Each>
                <If when={selectedNodes().length === 0}>
                  <View class="rounded-(--radius) border border-dashed border-border bg-card p-6">
                    <Text class="text-center text-xs text-(--text-secondary)">
                      {selectedAgent()
                        ? store.t("orchestration.detail.noAgentNodes")
                        : store.t("orchestration.detail.noNodeActions")}
                    </Text>
                  </View>
                </If>
              </View>
            </If>

            <If when={!editingPlan() && (summary()!.planError?.length ?? 0) > 0}>
              <View class="gap-1 rounded-(--radius) border border-destructive/40 bg-danger-light p-3" testID="orchestration-plan-errors">
                <Text class="text-xs font-medium text-danger-ink">{store.t("orchestration.planEditor.errors")}</Text>
                <Each of={summary()!.planError ?? []} key={(error) => `${error.code}-${error.nodeKey ?? ""}`}>
                  {(error) => (
                    <Text class="text-xs text-foreground">
                      {`${error().nodeKey ? `${error().nodeKey}: ` : ""}${store.t(`orchestration.planError.${error().code}`)} — ${error().message}`}
                    </Text>
                  )}
                </Each>
                <If when={!!summary()!.plannerOutput}>
                  <Scroll class="max-h-[10rem] rounded-(--radius) bg-card p-2">
                    <Text class="text-xs font-mono text-(--text-secondary)" testID="orchestration-planner-output">
                      {summary()!.plannerOutput ?? ""}
                    </Text>
                  </Scroll>
                </If>
              </View>
            </If>
          </View>

          <If when={!!plan()}>
            <View class="gap-4" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
              <View class="min-w-0 gap-2">
                <View class="flex-row items-center gap-2">
                  <Text role="header" class="text-sm font-semibold text-foreground">
                    {store.t("orchestration.detail.workflow")}
                  </Text>
                  <Text class="text-xs font-mono text-muted-foreground">{String(nodes().length)}</Text>
                </View>
                <WorkflowGraph
                  store={store}
                  plan={plan()}
                  nodes={nodes()}
                  profiles={profiles()}
                  selectedKey={selectedKey()}
                  onSelect={(key) => selectedKey.set(selectedKey() === key ? "" : key)}
                />
              </View>
              <View class="min-w-0 gap-2">
                <View class="flex-row items-center gap-2">
                  <Text role="header" class="text-sm font-semibold text-foreground">
                    {store.t("orchestration.detail.pipeline")}
                  </Text>
                  <Text class="text-xs font-mono text-muted-foreground">{String(nodes().length)}</Text>
                </View>
                <ExecutionPipeline
                  store={store}
                  nodes={nodes()}
                  events={events()}
                  profiles={profiles()}
                  startedAt={summary()!.startedAt}
                  now={now()}
                  selectedKey={selectedKey()}
                  onSelect={(key) => selectedKey.set(selectedKey() === key ? "" : key)}
                />
              </View>
            </View>
          </If>

          <View class="gap-4" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))" }}>
            <View class="min-w-0 gap-2">
              <Text role="header" class="text-sm font-semibold text-foreground">
                {store.t("orchestration.detail.timeline")}
              </Text>
              <If when={eventsTruncated()}>
                <Text class="text-xs text-danger-ink" testID="orchestration-events-truncated">
                  {store.t("orchestration.detail.eventsTruncated")}
                </Text>
              </If>
              <OrchestrationTimeline store={store} events={events()} />
            </View>
            <View class="min-w-0 gap-2">
              <Text role="header" class="text-sm font-semibold text-foreground">
                {store.t("orchestration.detail.evidence")}
              </Text>
              <EvidencePanel store={store} evidence={view()?.evidence ?? []} />
            </View>
          </View>
        </If>
      </View>

      <If when={deleteConfirm()}>
        <ConfirmDialog
          title={store.t("orchestration.delete.title")}
          body={store.t("orchestration.delete.message", { title: summary()?.title ?? "" })}
          cancelLabel={store.t("orchestration.delete.cancel")}
          confirmLabel={store.t("orchestration.delete.confirm")}
          busy={deleting()}
          onClose={() => deleteConfirm.set(false)}
          onConfirm={() => void submitDelete()}
          testID="orchestration-detail-delete-confirm"
        />
      </If>
    </Scroll>
  );
}

export type { OrchestrationView, NodeView, EventView };