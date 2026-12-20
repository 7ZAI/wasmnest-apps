/**
 * Agent 编排列表页：编排（工作流模板）与任务（模板派生执行）两个分区。
 *
 * 主流程：加载 meta / 项目 / 列表；新建手动编排（项目、标题、目标、模式、
 * 编排 Agent、执行前批准）；打开详情；删除可删除的编排。Agent 池、预算上限、
 * 检查点与工作树管理仍属后续迁移，页面底部显性列出，不伪装已交付。
 */
import { signal } from "nsh";
import { Scroll, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import type { ListItemView, MetaView, OrchestrationReceipt } from "../orchestration/types";
import { createOrchestrationStore } from "../orchestration/store";
import { Button, Card, ConfirmDialog, EmptyState, Notice, SectionHeader, SelectField, TextField } from "../ui";

interface ProjectOption {
  id: string;
  name: string;
}

function statusTextClass(status: string): string {
  if (status === "completed") return "text-success-ink";
  if (status === "failed" || status === "budget-exhausted") return "text-danger-ink";
  if (["running", "planning", "awaiting-approval", "pausing", "paused", "cancelling"].includes(status)) {
    return "text-warning-ink";
  }
  return "text-muted-foreground";
}

function statusTone(status: string): "ok" | "warn" | "bad" | "muted" {
  if (status === "completed") return "ok";
  if (status === "failed" || status === "budget-exhausted") return "bad";
  if (["running", "planning", "awaiting-approval", "pausing", "paused", "cancelling"].includes(status)) {
    return "warn";
  }
  return "muted";
}

export function OrchestrationsPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const domain = createOrchestrationStore(store);
  const tab = signal<"list" | "tasks">("list");
  const projects = signal<ProjectOption[]>([]);
  const createOpen = signal(false);
  const createBusy = signal(false);
  const createError = signal<string | null>(null);
  const formProject = signal("");
  const formTitle = signal("");
  const formGoal = signal("");
  const formMode = signal<"manual" | "auto">("manual");
  const formAgent = signal("");
  const formApproval = signal(true);
  const removeTarget = signal<ListItemView | null>(null);
  const actionError = signal<string | null>(null);

  queueMicrotask(async () => {
    await domain.loadMeta();
    try {
      const raw = await store.commands.invoke<{ projects?: ProjectOption[] }>("project.list", {});
      projects.set(Array.isArray(raw?.projects) ? raw.projects : []);
    } catch (e) {
      console.warn("[BedCode] orchestration projects load failed", e);
    }
    await domain.loadList();
  });

  const templates = () => domain.items().filter((item) => !item.templateId);
  const tasks = () => domain.items().filter((item) => !!item.templateId);
  const current = () => (tab() === "tasks" ? tasks() : templates());
  const agentOptions = () =>
    (domain.meta()?.agentProfiles ?? [])
      .filter((agent) => agent.enabled && agent.ready && agent.orchestratable)
      .map((agent) => ({ value: agent.id, label: `${agent.name} · ${agent.cli}` }));

  async function submitCreate(): Promise<void> {
    createError.set(null);
    if (!formProject()) {
      createError.set(store.t("orchestration.create.projectRequired"));
      return;
    }
    if (!formTitle().trim() || !formGoal().trim()) {
      createError.set(store.t("orchestration.create.required"));
      return;
    }
    if (formMode() === "auto" && !formAgent()) {
      createError.set(store.t("orchestration.create.orchestratorRequired"));
      return;
    }
    createBusy.set(true);
    try {
      const receipt = await domain.create({
        projectId: formProject(),
        title: formTitle().trim(),
        goal: formGoal().trim(),
        mode: formMode(),
        ...(formMode() === "auto" ? { orchestratorAgentId: formAgent() } : {}),
        requireApproval: formApproval(),
      });
      createOpen.set(false);
      formTitle.set("");
      formGoal.set("");
      store.navigate(`/orchestrations/${receipt.id}`);
    } catch (e) {
      console.error("[BedCode] orchestration.create failed", e);
      createError.set(store.t("orchestration.create.failed"));
    } finally {
      createBusy.set(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    const target = removeTarget();
    if (!target) return;
    actionError.set(null);
    try {
      const result = await domain.deleteOrchestration(target.id);
      removeTarget.set(null);
      store.showToast(
        result.warnings.length > 0
          ? store.t("orchestration.delete.worktreeWarnings", { n: result.warnings.length })
          : store.t("orchestration.delete.success"),
        result.warnings.length > 0 ? "info" : "success",
      );
    } catch (e) {
      console.error("[BedCode] orchestration.delete failed", e);
      actionError.set(store.t("orchestration.delete.failed"));
    }
  }

  return (
    <Scroll class="flex-1">
      <View testID="bedcode-orchestrations" class="w-full gap-4 p-5">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <Text role="header" class="text-lg font-semibold text-foreground">
            {store.t("orchestration.list.title")}
          </Text>
          <View class="flex-row flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" testID="orchestration-refresh" onPress={() => void domain.loadList()}>
              {store.t("orchestration.list.refresh")}
            </Button>
            <Button size="sm" variant="primary" testID="orchestration-create" onPress={() => createOpen.set(true)}>
              {store.t("orchestration.list.create")}
            </Button>
          </View>
        </View>

        <View class="flex-row gap-1" role="tablist" accessibilityLabel={store.t("orchestration.tabs.label")}>
          <Button
            size="sm"
            variant={tab() === "list" ? "primary" : "ghost"}
            selected={tab() === "list"}
            testID="orchestration-tab-list"
            onPress={() => tab.set("list")}
          >
            {store.t("orchestration.tabs.list")}（{templates().length}）
          </Button>
          <Button
            size="sm"
            variant={tab() === "tasks" ? "primary" : "ghost"}
            selected={tab() === "tasks"}
            testID="orchestration-tab-tasks"
            onPress={() => tab.set("tasks")}
          >
            {store.t("orchestration.tabs.tasks")}（{tasks().length}）
          </Button>
        </View>

        <If when={domain.error() !== null}>
          <Notice tone="danger" testID="orchestration-list-error">
            {store.t("orchestration.list.loadFailed")}：{domain.error() ?? ""}
          </Notice>
        </If>
        <If when={actionError() !== null}>
          <Notice tone="danger" testID="orchestration-action-error">{actionError() ?? ""}</Notice>
        </If>
        <If when={domain.loading()}>
          <Text class="text-sm text-muted-foreground" testID="orchestration-loading">
            {store.t("orchestration.list.loading")}
          </Text>
        </If>
        <If when={!domain.loading() && current().length === 0}>
          <EmptyState
            testID="orchestration-empty"
            title={store.t("orchestration.list.empty")}
            hint={store.t("orchestration.list.emptyHint")}
          />
        </If>

        <View class="gap-2">
          <Each of={current()} key={(item) => item.id}>
            {(item) => (
              <Card testID={`orchestration-row-${item().id}`}>
                <View class="flex-row flex-wrap items-start justify-between gap-2">
                  <View class="min-w-0 flex-1 gap-1">
                    <View class="flex-row flex-wrap items-center gap-2">
                      <Text class="text-sm font-semibold text-foreground">{item().title}</Text>
                      <Text class={`text-xs font-medium ${statusTextClass(item().status)}`}>
                        {store.t(`orchestration.status.${item().status}`)}
                      </Text>
                      <If when={item().approved}>
                        <Text class="text-xs text-success-ink">{store.t("orchestration.detail.approved")}</Text>
                      </If>
                      <If when={!item().hasPlan}>
                        <Text class="text-xs text-muted-foreground">{store.t("orchestration.list.noPlanTag")}</Text>
                      </If>
                    </View>
                    <Text class="text-xs text-muted-foreground">
                      {item().projectName} · {store.t(`orchestration.create.mode${item().mode === "auto" ? "Auto" : "Manual"}`)}
                      {item().templateId
                        ? ` · ${store.t("orchestration.detail.template")}: ${item().templateTitle}`
                        : ""}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {store.t("orchestration.list.progress", {
                        done: item().succeededCount,
                        total: item().nodeCount,
                      })}
                      {item().failedCount > 0
                        ? ` · ${store.t("orchestration.list.failedCount", { n: item().failedCount })}`
                        : ""}
                      {item().runningCount > 0 ? ` · ${store.t("orchestration.detail.participantActive", { n: item().runningCount })}` : ""}
                    </Text>
                  </View>
                  <View class="flex-row flex-wrap items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      testID={`orchestration-open-${item().id}`}
                      onPress={() => store.navigate(`/orchestrations/${item().id}`)}
                    >
                      {store.t("orchestration.detail.open")}
                    </Button>
                    <If when={item().deletable}>
                      <Button
                        size="sm"
                        variant="danger"
                        testID={`orchestration-delete-${item().id}`}
                        onPress={() => removeTarget.set(item())}
                      >
                        {store.t("orchestration.list.delete")}
                      </Button>
                    </If>
                  </View>
                </View>
              </Card>
            )}
          </Each>
        </View>

        <Card testID="orchestration-unmigrated">
          <SectionHeader title={store.t("orchestration.list.unmigratedTitle")} />
          <Text class="text-xs text-muted-foreground">{store.t("orchestration.list.unmigratedBody")}</Text>
        </Card>
      </View>

      <If when={createOpen()}>
        <Card testID="orchestration-create-form">
          <SectionHeader title={store.t("orchestration.create.title")} />
          <SelectField
            label={store.t("orchestration.create.project")}
            value={formProject()}
            options={projects().map((project) => ({ value: project.id, label: project.name }))}
            onChange={formProject.set}
            testID="orchestration-create-project"
          />
          <TextField
            label={store.t("orchestration.create.name")}
            value={formTitle()}
            onChange={formTitle.set}
            testID="orchestration-create-title"
          />
          <TextField
            label={store.t("orchestration.create.goal")}
            value={formGoal()}
            onChange={formGoal.set}
            multiline
            testID="orchestration-create-goal"
          />
          <SelectField
            label={store.t("orchestration.create.mode")}
            value={formMode()}
            options={[
              { value: "manual", label: store.t("orchestration.create.modeManual") },
              { value: "auto", label: store.t("orchestration.create.modeAuto") },
            ]}
            onChange={(value) => formMode.set(value === "auto" ? "auto" : "manual")}
            testID="orchestration-create-mode"
          />
          <If when={formMode() === "auto"}>
            <SelectField
              label={store.t("orchestration.create.orchestrator")}
              value={formAgent()}
              options={agentOptions()}
              onChange={formAgent.set}
              testID="orchestration-create-agent"
            />
            <Text class="text-xs text-muted-foreground">{store.t("orchestration.create.orchestratorHint")}</Text>
          </If>
          <View class="flex-row items-center justify-between gap-2">
            <Text class="text-sm text-foreground">{store.t("orchestration.create.requireApproval")}</Text>
            <Button
              size="sm"
              variant={formApproval() ? "primary" : "secondary"}
              testID="orchestration-create-approval"
              onPress={() => formApproval.set(!formApproval())}
            >
              {formApproval()
                ? store.t("orchestration.detail.approvalOn")
                : store.t("orchestration.detail.approvalOff")}
            </Button>
          </View>
          <If when={createError() !== null}>
            <Notice tone="danger" testID="orchestration-create-error">{createError() ?? ""}</Notice>
          </If>
          <View class="flex-row justify-end gap-2">
            <Button size="sm" variant="ghost" onPress={() => createOpen.set(false)}>
              {store.t("orchestration.create.cancel")}
            </Button>
            <Button
              size="sm"
              variant="primary"
              busy={createBusy()}
              testID="orchestration-create-submit"
              onPress={() => void submitCreate()}
            >
              {store.t("orchestration.create.submit")}
            </Button>
          </View>
        </Card>
      </If>

      <If when={removeTarget() !== null}>
        <ConfirmDialog
          title={store.t("orchestration.list.delete")}
          body={store.t("orchestration.delete.confirm", { title: removeTarget()?.title ?? "" })}
          cancelLabel={store.t("orchestration.create.cancel")}
          confirmLabel={store.t("orchestration.list.delete")}
          onClose={() => removeTarget.set(null)}
          onConfirm={confirmDelete}
          testID="orchestration-delete-confirm"
        />
      </If>
    </Scroll>
  );
}

export type { MetaView, OrchestrationReceipt };