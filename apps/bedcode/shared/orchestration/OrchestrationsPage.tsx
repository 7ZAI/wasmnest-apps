/**
 * Agent 编排列表页：编排（工作流模板）/ 任务（模板派生执行）/ Agent 池三分区。
 *
 * 版式对齐 Tauri `OrchestrationListView.vue`：顶栏标题 + 计数 + 刷新 / 新建；
 * 分区页签；筛选条（项目 / 状态 / 清除 / 计数）；行卡片（标题 + 模式 + 无计划 +
 * 状态徽章 + 项目 / 来源模板 / 进度 / 失败 / 更新时间 + Agent + 删除 + 进度条）；
 * 空态（无编排 / 无任务 / 筛选无匹配）。创建 / 创建任务 / 删除均为弹窗。
 */
import { Scroll, signal, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import type { ListItemView, MetaView, OrchestrationReceipt } from "./types";
import { createOrchestrationStore } from "./store";
import { relativeTimeKey, statusTone, toneBar } from "./layout";
import { AgentPoolPanel, MetaChip, OrchestrationBadge } from "./components";
import {
  Button,
  ConfirmDialog,
  EmptyState,
  Modal,
  Notice,
  SelectField,
  Switch,
  Tabs,
  TextField,
} from "../ui";

interface ProjectOption {
  id: string;
  name: string;
}

type Tab = "list" | "tasks" | "pool";

export function OrchestrationsPage(props: { store: BedcodeStore }) {
  const store = props.store;
  const domain = createOrchestrationStore(store);
  const tab = signal<Tab>("list");
  const projects = signal<ProjectOption[]>([]);
  const filterProject = signal("");
  const filterStatus = signal("");
  const now = signal(Date.now());

  const createOpen = signal(false);
  const createBusy = signal(false);
  const createError = signal<string | null>(null);
  const formProject = signal("");
  const formTitle = signal("");
  const formGoal = signal("");
  const formMode = signal<"manual" | "auto">("manual");
  const formAgent = signal("");
  const formApproval = signal(true);

  const taskOpen = signal(false);
  const taskBusy = signal(false);
  const taskError = signal<string | null>(null);
  const taskTemplate = signal("");
  const taskTitle = signal("");
  const taskGoal = signal("");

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
    now.set(Date.now());
  });

  const templates = () => domain.items().filter((item) => !item.templateId);
  const tasks = () => domain.items().filter((item) => !!item.templateId);
  const tabItems = () => (tab() === "tasks" ? tasks() : templates());
  const filtered = () =>
    tabItems().filter((item) => {
      if (filterProject() && item.projectId !== filterProject()) return false;
      if (filterStatus() && item.status !== filterStatus()) return false;
      return true;
    });
  const hasFilters = () => !!filterProject() || !!filterStatus();
  const profiles = () => domain.meta()?.agentProfiles ?? [];
  const agentOptions = () =>
    profiles()
      .filter((agent) => agent.enabled && agent.ready && agent.orchestratable)
      .map((agent) => ({ value: agent.id, label: `${agent.name} · ${agent.cli}` }));
  const projectOptions = () => projects().map((project) => ({ value: project.id, label: project.name }));
  const statusOptions = () =>
    (domain.meta()?.statuses ?? []).map((status) => ({
      value: status,
      label: store.t(`orchestration.status.${status}`),
    }));
  const templateOptions = () =>
    templates()
      .filter((item) => item.hasPlan)
      .map((item) => ({ value: item.id, label: item.title }));

  function modeLabel(mode: string): string {
    const key = `orchestration.mode.${mode}`;
    const text = store.t(key);
    return text === key ? mode : text;
  }

  function relativeText(at: string): string {
    const label = relativeTimeKey(at, now());
    return label ? store.t(label.key, { n: label.n }) : at;
  }

  function progressPct(item: ListItemView): number {
    if (!item.nodeCount) return 0;
    return Math.round((item.succeededCount / item.nodeCount) * 100);
  }

  function openCreate(): void {
    formProject.set(projects()[0]?.id ?? "");
    formTitle.set("");
    formGoal.set("");
    formMode.set("manual");
    formAgent.set(agentOptions()[0]?.value ?? "");
    formApproval.set(true);
    createError.set(null);
    createOpen.set(true);
  }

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
      if (formMode() === "auto" && formAgent()) {
        try {
          await domain.plan(receipt.id, formAgent());
        } catch (e) {
          console.warn("[BedCode] auto plan failed to start", e);
        }
      }
      store.navigate(`/orchestrations/${receipt.id}`);
    } catch (e) {
      console.error("[BedCode] orchestration.create failed", e);
      createError.set(store.t("orchestration.create.failed"));
    } finally {
      createBusy.set(false);
    }
  }

  function openTaskCreate(): void {
    taskTemplate.set(templateOptions()[0]?.value ?? "");
    const selected = templates().find((item) => item.id === taskTemplate());
    taskTitle.set(selected?.title ?? "");
    taskGoal.set("");
    taskError.set(null);
    taskOpen.set(true);
  }

  async function submitTask(): Promise<void> {
    taskError.set(null);
    if (!taskTemplate()) {
      taskError.set(store.t("orchestration.tasks.templateRequired"));
      return;
    }
    if (!taskTitle().trim()) {
      taskError.set(store.t("orchestration.tasks.nameRequired"));
      return;
    }
    if (!taskGoal().trim()) {
      taskError.set(store.t("orchestration.tasks.goalRequired"));
      return;
    }
    taskBusy.set(true);
    try {
      const receipt = await domain.createTask({
        templateId: taskTemplate(),
        title: taskTitle().trim(),
        goal: taskGoal().trim(),
      });
      taskOpen.set(false);
      if (receipt.startError) {
        store.showToast(store.t("orchestration.tasks.startedWithWarning", { reason: receipt.startError }), "info");
      } else {
        store.showToast(store.t("orchestration.tasks.started"), "success");
      }
      store.navigate(`/orchestrations/${receipt.id}`);
    } catch (e) {
      console.error("[BedCode] orchestration.create-task failed", e);
      taskError.set(store.t("orchestration.tasks.createFailed"));
    } finally {
      taskBusy.set(false);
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

  function refresh(): void {
    void domain.loadList();
    now.set(Date.now());
  }

  function Row(props: { item: ListItemView }) {
    const item = () => props.item;
    return (
      <View
        testID={`orchestration-row-${item().id}`}
        class="gap-2 rounded-(--radius) border border-border bg-card p-4"
      >
        <View class="flex-row items-start gap-3">
          <View class="min-w-0 flex-1 gap-1.5" onPress={() => store.navigate(`/orchestrations/${item().id}`)}>
            <View class="flex-row flex-wrap items-center gap-2">
              <Text class="min-w-0 text-sm font-semibold text-foreground">{item().title}</Text>
              <If when={!item().templateId}>
                <MetaChip>
                  <Text class="text-xs text-muted-foreground">{modeLabel(item().mode)}</Text>
                </MetaChip>
              </If>
              <If when={!item().templateId && !item().hasPlan}>
                <MetaChip testID="orchestration-row-no-plan">
                  <Text class="text-xs text-muted-foreground">{store.t("orchestration.list.noPlanTag")}</Text>
                </MetaChip>
              </If>
              <OrchestrationBadge store={store} status={item().status} approved={item().approved} />
            </View>
            <View class="flex-row flex-wrap items-center gap-x-3 gap-y-1">
              <Text class="text-xs text-muted-foreground">{item().projectName}</Text>
              <If when={!!item().templateId}>
                <Text class="text-xs text-muted-foreground">
                  {store.t("orchestration.tasks.fromTemplate", {
                    title: item().templateTitle || item().templateId || "",
                  })}
                </Text>
              </If>
              <Text class="text-xs text-muted-foreground">
                {store.t("orchestration.list.progress", {
                  done: item().succeededCount,
                  total: item().nodeCount,
                })}
              </Text>
              <If when={item().failedCount > 0}>
                <Text class="text-xs text-danger-ink">
                  {store.t("orchestration.list.failedCount", { n: item().failedCount })}
                </Text>
              </If>
              <Text class="text-xs text-muted-foreground">
                {`${store.t("orchestration.list.updatedAt")} ${relativeText(item().updatedAt)}`}
              </Text>
            </View>
          </View>
          <View class="flex-row shrink-0 items-center gap-2">
            <If when={item().agents.length > 0}>
              <Text class="text-xs text-muted-foreground">{item().agents.join(", ")}</Text>
            </If>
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
        <If when={item().nodeCount > 0}>
          <View class="flex-row items-center gap-2">
            <View class="h-1 flex-1 overflow-hidden rounded-full bg-muted">
              <View
                class={`h-full rounded-full ${toneBar(statusTone(item().status))}`}
                style={{ width: `${progressPct(item())}%` as `${number}%` }}
              />
            </View>
            <Text class="text-xs tabular-nums text-muted-foreground">{`${progressPct(item())}%`}</Text>
          </View>
        </If>
      </View>
    );
  }

  const tabItemsForTest = () => tabItems().length;

  return (
    <Scroll class="flex-1">
      <View testID="bedcode-orchestrations" class="w-full gap-4 p-5">
        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text role="header" class="text-base font-semibold text-foreground">
              {tab() === "tasks"
                ? store.t("orchestration.tasks.title")
                : tab() === "pool"
                  ? store.t("orchestration.tabs.pool")
                  : store.t("orchestration.list.title")}
            </Text>
            <If when={tab() !== "pool" && tabItemsForTest() > 0}>
              <MetaChip>
                <Text class="text-xs tabular-nums text-muted-foreground">{String(tabItemsForTest())}</Text>
              </MetaChip>
            </If>
            <If when={domain.detailError() !== null}>
              <Text class="text-xs text-danger-ink">{store.t("orchestration.list.realtimeDegraded")}</Text>
            </If>
          </View>
          <View class="flex-row flex-wrap items-center gap-2">
            <If when={tab() !== "pool"}>
              <Button size="sm" variant="ghost" testID="orchestration-refresh" onPress={refresh}>
                {store.t("orchestration.list.refresh")}
              </Button>
              <Button
                size="sm"
                variant="primary"
                testID={tab() === "tasks" ? "task-create" : "orchestration-create"}
                onPress={() => (tab() === "tasks" ? openTaskCreate() : openCreate())}
              >
                {tab() === "tasks" ? store.t("orchestration.tasks.create") : store.t("orchestration.list.create")}
              </Button>
            </If>
          </View>
        </View>

        <Tabs
          value={tab()}
          onChange={(value) => tab.set(value as Tab)}
          accessibilityLabel={store.t("orchestration.tabs.label")}
          items={[
            { value: "list", label: store.t("orchestration.tabs.list"), testID: "orchestration-tab-list" },
            { value: "tasks", label: store.t("orchestration.tabs.tasks"), testID: "orchestration-tab-tasks" },
            { value: "pool", label: store.t("orchestration.tabs.pool"), testID: "orchestration-tab-pool" },
          ]}
        />

        <If when={tab() === "pool"}>
          <AgentPoolPanel store={store} profiles={profiles()} onRefresh={() => void domain.loadMeta()} />
        </If>

        <If when={tab() !== "pool"}>
          <View class="gap-3">
            <If when={tab() === "list"}>
              <Text class="text-xs text-muted-foreground">{store.t("orchestration.list.templateHint")}</Text>
            </If>
            <View class="flex-row flex-wrap items-center gap-2">
              <SelectField
                size="sm"
                class="min-w-44"
                label={store.t("orchestration.list.filterProject")}
                value={filterProject()}
                placeholder={store.t("orchestration.list.allProjects")}
                options={[{ value: "", label: store.t("orchestration.list.allProjects") }, ...projectOptions()]}
                onChange={filterProject.set}
                testID="orchestration-filter-project"
              />
              <SelectField
                size="sm"
                class="min-w-40"
                label={store.t("orchestration.list.filterStatus")}
                value={filterStatus()}
                placeholder={store.t("orchestration.list.allStatuses")}
                options={[{ value: "", label: store.t("orchestration.list.allStatuses") }, ...statusOptions()]}
                onChange={filterStatus.set}
                testID="orchestration-filter-status"
              />
              <If when={hasFilters()}>
                <Button
                  size="sm"
                  variant="ghost"
                  testID="orchestration-clear-filters"
                  onPress={() => {
                    filterProject.set("");
                    filterStatus.set("");
                  }}
                >
                  {store.t("orchestration.list.clearFilters")}
                </Button>
              </If>
              <View class="flex-1" />
              <If when={tabItemsForTest() > 0}>
                <Text class="text-xs tabular-nums text-muted-foreground">
                  {`${filtered().length} / ${tabItemsForTest()}`}
                </Text>
              </If>
            </View>

            <If when={domain.error() !== null}>
              <Notice tone="danger" testID="orchestration-list-error">
                {`${store.t("orchestration.list.loadFailed")}：${domain.error() ?? ""}`}
              </Notice>
            </If>
            <If when={actionError() !== null}>
              <Notice tone="danger" testID="orchestration-action-error">{actionError() ?? ""}</Notice>
            </If>
            <If when={domain.loading()}>
              <Text class="text-xs text-muted-foreground" testID="orchestration-loading">
                {store.t("orchestration.list.loading")}
              </Text>
            </If>

            <If when={!domain.loading() && tab() === "list" && templates().length === 0}>
              <EmptyState
                testID="orchestration-empty"
                title={store.t("orchestration.list.empty")}
                hint={store.t("orchestration.list.emptyHint")}
              />
            </If>
            <If when={!domain.loading() && tab() === "tasks" && tasks().length === 0}>
              <EmptyState
                testID="task-empty"
                title={store.t("orchestration.tasks.empty")}
                hint={store.t("orchestration.tasks.emptyHint")}
              />
            </If>
            <If
              when={
                !domain.loading() &&
                tabItemsForTest() > 0 &&
                filtered().length === 0
              }
            >
              <EmptyState testID="orchestration-no-matches" title={store.t("orchestration.list.noMatches")} />
            </If>

            <View class="gap-2">
              <Each of={filtered()} key={(item) => item.id}>
                {(item) => <Row item={item()} />}
              </Each>
            </View>
          </View>
        </If>
      </View>

      <If when={createOpen()}>
        <Modal
          title={store.t("orchestration.create.title")}
          testID="orchestration-create-form"
          onClose={() => createOpen.set(false)}
          footer={
            <View class="flex-row gap-2">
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
          }
        >
          <View class="gap-3">
            <SelectField
              label={store.t("orchestration.create.project")}
              value={formProject()}
              options={projectOptions()}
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
              <If when={agentOptions().length > 0}>
                <SelectField
                  label={store.t("orchestration.create.orchestrator")}
                  value={formAgent()}
                  options={agentOptions()}
                  onChange={formAgent.set}
                  testID="orchestration-create-agent"
                />
              </If>
              <If when={agentOptions().length === 0}>
                <Notice tone="warning" testID="orchestration-create-no-orchestrator">
                  {store.t("orchestration.create.noOrchestrator")}
                </Notice>
              </If>
              <Text class="text-xs text-muted-foreground">
                {store.t("orchestration.create.orchestratorHint")}
              </Text>
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-sm text-foreground">{store.t("orchestration.create.requireApproval")}</Text>
                <Switch
                  checked={formApproval()}
                  onChange={formApproval.set}
                  testID="orchestration-create-approval"
                  accessibilityLabel={store.t("orchestration.create.requireApproval")}
                />
              </View>
              <Text class="text-xs text-muted-foreground">
                {store.t("orchestration.create.requireApprovalHint")}
              </Text>
            </If>
            <If when={createError() !== null}>
              <Notice tone="danger" testID="orchestration-create-error">{createError() ?? ""}</Notice>
            </If>
          </View>
        </Modal>
      </If>

      <If when={taskOpen()}>
        <Modal
          title={store.t("orchestration.tasks.createTitle")}
          testID="task-create-form"
          onClose={() => taskOpen.set(false)}
          footer={
            <View class="flex-row gap-2">
              <Button size="sm" variant="ghost" onPress={() => taskOpen.set(false)}>
                {store.t("orchestration.tasks.cancel")}
              </Button>
              <Button
                size="sm"
                variant="primary"
                busy={taskBusy()}
                disabled={templateOptions().length === 0}
                testID="task-create-submit"
                onPress={() => void submitTask()}
              >
                {store.t("orchestration.tasks.submit")}
              </Button>
            </View>
          }
        >
          <View class="gap-3">
            <If when={templateOptions().length === 0}>
              <Notice tone="warning" testID="task-create-no-templates">
                {store.t("orchestration.tasks.noTemplates")}
              </Notice>
            </If>
            <If when={templateOptions().length > 0}>
              <SelectField
                label={store.t("orchestration.tasks.template")}
                value={taskTemplate()}
                options={templateOptions()}
                onChange={taskTemplate.set}
                testID="task-create-template"
              />
              <TextField
                label={store.t("orchestration.tasks.name")}
                value={taskTitle()}
                onChange={taskTitle.set}
                testID="task-create-name"
              />
              <TextField
                label={store.t("orchestration.tasks.goal")}
                value={taskGoal()}
                onChange={taskGoal.set}
                multiline
                testID="task-create-goal"
              />
              <Text class="text-xs text-muted-foreground">{store.t("orchestration.tasks.submitHint")}</Text>
            </If>
            <If when={taskError() !== null}>
              <Notice tone="danger" testID="task-create-error">{taskError() ?? ""}</Notice>
            </If>
          </View>
        </Modal>
      </If>

      <If when={removeTarget() !== null}>
        <ConfirmDialog
          title={store.t("orchestration.delete.title")}
          body={store.t("orchestration.delete.message", { title: removeTarget()?.title ?? "" })}
          cancelLabel={store.t("orchestration.delete.cancel")}
          confirmLabel={store.t("orchestration.delete.confirm")}
          onClose={() => removeTarget.set(null)}
          onConfirm={() => void confirmDelete()}
          testID="orchestration-delete-confirm"
        />
      </If>
    </Scroll>
  );
}

export type { MetaView, OrchestrationReceipt };