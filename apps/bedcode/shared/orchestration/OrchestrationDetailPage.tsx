/**
 * Agent 编排详情页：计划、节点执行流水线、动作、证据与门控。
 *
 * 动作可用性只读后端 `actions`；计划编辑用 JSON 文本（完整可视化 PlanEditor
 * 属后续迁移，页面底部显性列出）。门控答复支持后端给出的选项与自定义文本。
 */
import { signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import type { GateView, OrchestrationView, Plan } from "./types";
import { createOrchestrationStore } from "./store";
import { Button, Card, EmptyState, Notice, SectionHeader, TextField, Tag } from "../ui";

function statusTone(status: string): "ok" | "warn" | "bad" | "muted" {
  if (status === "succeeded" || status === "completed") return "ok";
  if (status === "failed" || status === "budget-exhausted" || status === "blocked") return "bad";
  if (["running", "dispatch", "dispatching", "verifying", "awaiting-input", "paused"].includes(status)) {
    return "warn";
  }
  return "muted";
}

function gateOptions(gate: GateView): Array<{ value: string; label: string }> {
  const raw = gate.questions;
  if (!Array.isArray(raw)) return [];
  const options: Array<{ value: string; label: string }> = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const entries = (item as Record<string, unknown>).options;
    if (!Array.isArray(entries)) continue;
    for (const [index, entry] of entries.entries()) {
      if (typeof entry === "string") {
        options.push({ value: entry, label: entry });
      } else if (entry && typeof entry === "object") {
        const record = entry as Record<string, unknown>;
        const value = String(record.value ?? record.id ?? record.label ?? index);
        options.push({ value, label: String(record.label ?? record.title ?? value) });
      }
    }
  }
  return options;
}

export function OrchestrationDetailPage(props: { store: BedcodeStore; orchestrationId: string }) {
  const store = props.store;
  const domain = createOrchestrationStore(store);
  const planText = signal("");
  const planError = signal<string | null>(null);
  const actionError = signal<string | null>(null);
  const gateBusy = signal<string | null>(null);

  queueMicrotask(async () => {
    await domain.loadMeta();
    await domain.loadDetail(props.orchestrationId);
    syncPlanText();
  });

  function syncPlanText(): void {
    const plan = domain.detail()?.plan;
    planText.set(plan ? JSON.stringify(plan, null, 2) : "");
  }

  const view = () => domain.detail();
  const action = (kind: string) =>
    view()?.actions.orchestration.find((item) => item.kind === kind) ?? null;
  const nodeActions = (nodeKey: string) =>
    view()?.actions.nodes.find((item) => item.nodeKey === nodeKey)?.actions ?? [];

  async function performAction(kind: string): Promise<void> {
    actionError.set(null);
    try {
      await domain.runAction(props.orchestrationId, kind);
      syncPlanText();
    } catch (e) {
      console.error(`[BedCode] orchestration.${kind} failed`, e);
      actionError.set(store.t("orchestration.detail.actionFailed"));
    }
  }

  async function savePlan(): Promise<void> {
    planError.set(null);
    let plan: Plan;
    try {
      plan = JSON.parse(planText()) as Plan;
    } catch {
      planError.set(store.t("orchestration.detail.planJsonInvalid"));
      return;
    }
    try {
      await domain.updatePlan(props.orchestrationId, plan);
      store.showToast(store.t("orchestration.detail.planSaved"), "success");
      syncPlanText();
    } catch (e) {
      console.error("[BedCode] orchestration.update-plan failed", e);
      planError.set(store.t("orchestration.detail.actionFailed"));
    }
  }

  async function answerGate(gate: GateView, option: string, text?: string): Promise<void> {
    gateBusy.set(gate.gateId);
    try {
      await domain.answerGate(props.orchestrationId, gate.gateId, option, text);
    } catch (e) {
      console.error("[BedCode] orchestration.gate-answer failed", e);
      actionError.set(store.t("orchestration.detail.actionFailed"));
    } finally {
      gateBusy.set(null);
    }
  }

  return (
    <Scroll class="flex-1">
      <View testID="bedcode-orchestration-detail" class="w-full gap-4 p-5">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              testID="orchestration-back"
              onPress={() => store.navigate("/orchestrations")}
            >
              {store.t("orchestration.detail.back")}
            </Button>
            <Text role="header" class="text-lg font-semibold text-foreground">
              {view()?.orchestration.title ?? store.t("orchestration.detail.loading")}
            </Text>
            <If when={view() !== null}>
              <Tag tone={statusTone(view()!.orchestration.status)}>
                {store.t(`orchestration.status.${view()!.orchestration.status}`)}
              </Tag>
              <Text class="text-xs text-muted-foreground" testID="orchestration-plan-rev">
                {store.t("orchestration.detail.planRev", { rev: view()!.orchestration.planRev })}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {view()!.orchestration.approved
                  ? store.t("orchestration.detail.approved")
                  : store.t("orchestration.detail.notApproved")}
              </Text>
            </If>
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              testID="orchestration-detail-refresh"
              onPress={() => void domain.loadDetail(props.orchestrationId).then(syncPlanText)}
            >
              {store.t("orchestration.list.refresh")}
            </Button>
          </View>
        </View>

        <If when={domain.detailLoading()}>
          <Text class="text-sm text-muted-foreground" testID="orchestration-detail-loading">
            {store.t("orchestration.detail.loading")}
          </Text>
        </If>
        <If when={domain.detailError() !== null}>
          <Notice tone="danger" testID="orchestration-detail-load-error">
            {store.t("orchestration.detail.loadFailed")}：{domain.detailError() ?? ""}
          </Notice>
        </If>
        <If when={actionError() !== null}>
          <Notice tone="danger" testID="orchestration-detail-action-error">{actionError() ?? ""}</Notice>
        </If>
        <If when={view()?.degraded === true}>
          <Notice tone="warning" testID="orchestration-detail-degraded">
            {view()?.degradedReason ?? ""}
          </Notice>
        </If>

        <If when={view() !== null}>
          <Card testID="orchestration-summary">
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="text-xs text-muted-foreground">
                {view()!.orchestration.projectName}
              </Text>
              <Text class="text-xs text-muted-foreground">
                {store.t(`orchestration.create.mode${view()!.orchestration.mode === "auto" ? "Auto" : "Manual"}`)}
              </Text>
              <If when={!!view()!.orchestration.templateTitle}>
                <Text class="text-xs text-muted-foreground" testID="orchestration-detail-template">
                  {store.t("orchestration.detail.template")}: {view()!.orchestration.templateTitle}
                </Text>
              </If>
              <If when={!!view()!.orchestration.failureReason}>
                <Text class="text-xs text-danger-ink">
                  {store.t(`orchestration.reason.${view()!.orchestration.failureReason}`)}
                </Text>
              </If>
            </View>
            <Text class="text-sm text-foreground">
              {store.t("orchestration.detail.goal")}：{view()!.orchestration.goal}
            </Text>
            <View class="flex-row flex-wrap gap-2" testID="orchestration-actions">
              <Each of={view()!.actions.orchestration} key={(item) => item.kind}>
                {(item) => (
                  <Button
                    size="sm"
                    variant={item().kind === "cancel" || item().kind === "delete" ? "danger" : "primary"}
                    disabled={!item().enabled || domain.actionBusy() !== null}
                    testID={`orchestration-${item().kind}`}
                    onPress={() => void performAction(item().kind)}
                    accessibilityLabel={
                      item().reason ? store.t(`orchestration.reason.${item().reason}`) : undefined
                    }
                  >
                    {store.t(`orchestration.action.${item().kind}`)}
                  </Button>
                )}
              </Each>
            </View>
          </Card>

          <Card testID="orchestration-plan">
            <SectionHeader title={store.t("orchestration.detail.plan")} />
            <If when={view()!.plan === null}>
              <EmptyState
                title={store.t("orchestration.detail.noPlan")}
                hint={
                  view()!.orchestration.mode === "auto"
                    ? store.t("orchestration.detail.noPlanAutoHint")
                    : store.t("orchestration.detail.noPlanHint")
                }
              />
            </If>
            <If when={view()!.plan !== null}>
              <Text class="text-xs text-muted-foreground">
                {view()!.plan?.title ?? ""} · {store.t("orchestration.detail.planRev", { rev: view()!.plan?.version ?? 0 })}
              </Text>
              <View class="gap-1" testID="orchestration-plan-nodes">
                <Each of={view()!.nodes} key={(node) => node.key}>
                  {(node) => (
                    <View
                      testID={`orchestration-node-${node().key}`}
                      class="gap-1 rounded-(--radius) border border-border px-3 py-2"
                    >
                      <View class="flex-row flex-wrap items-center gap-2">
                        <Text class="text-xs font-mono text-muted-foreground">{node().key}</Text>
                        <Text class="text-sm text-foreground">{node().title}</Text>
                        <Tag tone={statusTone(node().status)}>{store.t(`orchestration.nodeStatus.${node().status}`)}</Tag>
                        <Text class="text-xs text-muted-foreground">
                          {store.t("orchestration.detail.nodeAttempt", {
                            attempt: node().attempt,
                            max: node().maxAttempts,
                          })}
                        </Text>
                        <Text class="text-xs text-muted-foreground">{node().agentId || node().agentRef}</Text>
                      </View>
                      <If when={!!node().failureReason}>
                        <Text class="text-xs text-danger-ink">
                          {store.t(`orchestration.reason.${node().failureReason}`)}
                        </Text>
                      </If>
                      <View class="flex-row flex-wrap gap-1.5">
                        <Each of={nodeActions(node().key)} key={(item) => item.kind}>
                          {(item) => (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={!item().enabled || domain.actionBusy() !== null}
                              testID={`orchestration-node-${node().key}-${item().kind}`}
                              onPress={() => {
                                if (item().kind === "retry-node") void domain.retryNode(props.orchestrationId, node().key);
                                else if (item().kind === "skip-node") void domain.skipNode(props.orchestrationId, node().key);
                              }}
                            >
                              {store.t(`orchestration.action.${item().kind}`)}
                            </Button>
                          )}
                        </Each>
                      </View>
                    </View>
                  )}
                </Each>
              </View>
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
              <View class="flex-row justify-end">
                <Button size="sm" variant="primary" testID="orchestration-plan-save" onPress={() => void savePlan()}>
                  {store.t("orchestration.detail.editPlan")}
                </Button>
              </View>
            </If>
          </Card>

          <Card testID="orchestration-evidence">
            <SectionHeader title={store.t("orchestration.detail.evidence")} />
            <If when={view()!.evidence.length === 0}>
              <Text class="text-sm text-muted-foreground" testID="orchestration-evidence-empty">
                {store.t("orchestration.evidence.empty")}
              </Text>
            </If>
            <View class="gap-1">
              <Each of={view()!.evidence} key={(item) => `${item.nodeKey}-${item.attempt}-${item.at}`}>
                {(item) => (
                  <View class="rounded-(--radius) border border-border px-3 py-2">
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Text class="text-xs font-mono text-muted-foreground">{item().nodeKey}</Text>
                      <Text class="text-xs font-medium text-foreground">
                        {store.t(`orchestration.evidence.${item().kind}`)}
                      </Text>
                      <Text class="text-xs text-muted-foreground">{item().at}</Text>
                    </View>
                    <Text class="text-xs text-muted-foreground">
                      {JSON.stringify(item().payload)}
                    </Text>
                  </View>
                )}
              </Each>
            </View>
          </Card>

          <Card testID="orchestration-gates">
            <SectionHeader title={store.t("orchestration.gate.inbox")} />
            <If when={view()!.gates.length === 0}>
              <Text class="text-sm text-muted-foreground" testID="orchestration-gate-empty">
                {store.t("orchestration.gate.empty")}
              </Text>
            </If>
            <View class="gap-2">
              <Each of={view()!.gates} key={(gate) => gate.gateId}>
                {(gate) => (
                  <View testID={`orchestration-gate-${gate().gateId}`} class="gap-1 rounded-(--radius) border border-border px-3 py-2">
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Text class="text-xs font-mono text-muted-foreground">
                        {gate().nodeKey} · {gate().attempt}
                      </Text>
                      <Text class="text-xs font-medium text-foreground">
                        {store.t(`orchestration.gate.kind.${gate().kind}`)}
                      </Text>
                      <Text class="text-xs text-muted-foreground">
                        {store.t(`orchestration.gate.status.${gate().status}`)}
                      </Text>
                    </View>
                    <Text class="text-xs text-muted-foreground">{gate().questionsSummary}</Text>
                    <View class="flex-row flex-wrap gap-1.5">
                      <Each of={gateOptions(gate())} key={(option) => option.value}>
                        {(option) => (
                          <Button
                            size="sm"
                            variant="secondary"
                            disabled={gateBusy() === gate().gateId}
                            testID={`orchestration-gate-option-${gate().gateId}-${option().value}`}
                            onPress={() => void answerGate(gate(), option().value)}
                          >
                            {option().label}
                          </Button>
                        )}
                      </Each>
                    </View>
                  </View>
                )}
              </Each>
            </View>
          </Card>

          <Card testID="orchestration-unmigrated-detail">
            <SectionHeader title={store.t("orchestration.detail.unmigratedTitle")} />
            <Text class="text-xs text-muted-foreground">{store.t("orchestration.detail.unmigratedBody")}</Text>
          </Card>
        </If>
      </View>
    </Scroll>
  );
}

export type { OrchestrationView };