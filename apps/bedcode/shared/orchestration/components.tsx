/**
 * 编排域展示组件：状态徽章 / 预算条 / 参与者 / 节点卡 / 门控 / 检查点 / 证据 /
 * 时间线 / 执行流水线 / 工作流图 / Agent 池。版式对齐 Tauri `components/orchestration/*`。
 *
 * 只读后端 wire 数据；颜色与圆角只用本 app 语义 token；图用绝对定位节点 + 正交连线自绘。
 */
import type { JSX } from "nsh";
import { Scroll, signal, Text, View } from "nsh";
import type { BedcodeStore } from "../store";
import { Button, EmptyState, Hint, Tag, TextField } from "../ui";
import type {
  AgentProfileView,
  BudgetView,
  CheckpointRowView,
  EventView,
  EvidenceView,
  ExplainView,
  GateView,
  NodeView,
  Plan,
} from "./types";
import {
  badgeTone,
  eventTone,
  formatClock,
  formatDateTime,
  layoutWorkflow,
  NODE_HEIGHT,
  NODE_WIDTH,
  pipelineLanes,
  reasonKey,
  statusTone,
  toneBar,
  toneDot,
  toneTag,
  toneText,
  type Tone,
} from "./layout";

type Store = BedcodeStore;

function agentDisplay(
  node: NodeView,
  profiles: AgentProfileView[],
): { cli: string; name: string } {
  if (node.agent) return { cli: node.agent.cli, name: node.agent.name };
  const profile = profiles.find((entry) => entry.id === node.agentRef);
  if (profile) return { cli: profile.cli, name: profile.name };
  return { cli: node.agentId || "unknown", name: node.agentId || node.agentRef || node.key };
}

function agentNameOf(nodeKey: string, nodes: NodeView[], profiles: AgentProfileView[]): string {
  const node = nodes.find((entry) => entry.key === nodeKey);
  return node ? agentDisplay(node, profiles).name : "";
}

/** 状态徽章：浅底 + ink 文字 + 小圆点；awaiting-approval 已批准时换成功档。 */
export function OrchestrationBadge(props: {
  store: Store;
  status: string;
  approved?: boolean;
  kind?: "orchestration" | "node";
  testID?: string;
}) {
  const store = props.store;
  const isNode = props.kind === "node";
  const tone = () => badgeTone(props.status, props.approved ?? false, isNode);
  const approvedWaiting = () =>
    !isNode && props.status === "awaiting-approval" && (props.approved ?? false);
  const label = () =>
    approvedWaiting()
      ? store.t("orchestration.detail.approved")
      : store.t(isNode ? `orchestration.nodeStatus.${props.status}` : `orchestration.status.${props.status}`);
  return (
    <View
      testID={props.testID}
      class={`flex-row items-center gap-1.5 rounded-full border px-1.5 py-0.5 ${toneTag(tone())}`}
    >
      <View class={`h-1.5 w-1.5 shrink-0 rounded-full ${toneDot(tone())}`} />
      <Text class="text-xs font-medium">{label()}</Text>
    </View>
  );
}

/** 轻量 meta chip（模式 / 无计划 / 计划版本 / 预算 / 已批准）。 */
export function MetaChip(props: { children?: JSX.Element | string; testID?: string; class?: string }) {
  return (
    <View
      testID={props.testID}
      class={`flex-row items-center gap-1 rounded-full border border-border-strong bg-muted px-2 py-0.5 ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

// ==================== 预算条 ====================

export function BudgetBar(props: { store: Store; budget: BudgetView }) {
  const store = props.store;
  const rows = () =>
    Object.entries(props.budget.dimensions ?? {}).map(([key, dim]) => ({
      key,
      label: store.t(`orchestration.budget.dimension.${key}`),
      unit: store.t(`orchestration.budget.unit.${dim.unit}`),
      used: dim.used,
      limit: dim.limit,
      percent: dim.limit > 0 ? Math.min(100, Math.round((dim.used / dim.limit) * 100)) : 0,
    }));
  return (
    <View class="gap-2 rounded-(--radius) border border-border bg-card p-3" testID="orchestration-budget">
      <Text role="header" class="text-sm font-semibold text-foreground">
        {store.t("orchestration.budget.title")}
      </Text>
      <View class="flex-row flex-wrap gap-2">
        <Each of={rows()} key={(row) => row.key}>
          {(row) => (
            <View class="min-w-40 flex-1 gap-1" testID="orchestration-budget-dimension">
              <View class="flex-row items-center justify-between gap-2">
                <Text class="text-xs text-muted-foreground">{row().label}</Text>
                <Text class="text-xs tabular-nums text-muted-foreground">
                  {`${row().used} / ${row().limit} ${row().unit}`}
                </Text>
              </View>
              <View class="h-1.5 overflow-hidden rounded-full bg-muted" role="progressbar">
                <View
                  class={`h-full rounded-full ${row().percent >= 100 ? "bg-destructive" : "bg-primary"}`}
                  style={{ width: `${row().percent}%` }}
                />
              </View>
            </View>
          )}
        </Each>
      </View>
    </View>
  );
}

// ==================== 参与者（按 Agent 汇总） ====================

interface Participant {
  agentId: string;
  cli: string;
  name: string;
  total: number;
  succeeded: number;
  active: number;
  failed: number;
}

export function Participants(props: {
  store: Store;
  nodes: NodeView[];
  profiles: AgentProfileView[];
  selectedAgent: string;
  onSelect: (agentId: string) => void;
}) {

  const participants = (): Participant[] => {
    const order: string[] = [];
    const map = new Map<string, Participant>();
    for (const node of props.nodes) {
      const display = agentDisplay(node, props.profiles);
      const key = display.cli;
      let entry = map.get(key);
      if (!entry) {
        entry = { agentId: key, cli: display.cli, name: display.name, total: 0, succeeded: 0, active: 0, failed: 0 };
        map.set(key, entry);
        order.push(key);
      }
      entry.total += 1;
      if (node.status === "succeeded") entry.succeeded += 1;
      if (node.status === "failed") entry.failed += 1;
      if (["dispatching", "running", "awaiting-input", "verifying"].includes(node.status)) {
        entry.active += 1;
      }
    }
    return order.map((id) => map.get(id)!).filter(Boolean);
  };
  return (
    <View class="flex-row flex-wrap items-center gap-2" testID="orchestration-participants">
      <Each of={participants()} key={(p) => p.agentId}>
        {(p) => (
          <Button
            size="sm"
            variant={props.selectedAgent === p().agentId ? "primary" : "secondary"}
            selected={props.selectedAgent === p().agentId}
            testID="orchestration-participant"
            onPress={() => props.onSelect(p().agentId)}
          >
            {`${p().name} ${p().succeeded}/${p().total}`}
          </Button>
        )}
      </Each>
      <If when={participants().length === 0}>
        <Text class="text-xs text-muted-foreground">—</Text>
      </If>
    </View>
  );
}

// ==================== 计划节点卡 ====================

export function PlanNodeCard(props: {
  store: Store;
  node: NodeView;
  profiles: AgentProfileView[];
  actions: Array<{ kind: string; enabled: boolean; reason: string | null; force?: boolean }>;
  selected: boolean;
  testID?: string;
  onSelect: () => void;
  onRetry: () => void;
  onSkip: () => void;
  onCleanWorktree: () => void;
}) {
  const store = props.store;
  const display = () => agentDisplay(props.node, props.profiles);
  const retry = () => props.actions.find((action) => action.kind === "retry-node");
  const skip = () => props.actions.find((action) => action.kind === "skip-node");
  const acceptance = () => {
    const value = props.node.acceptance;
    if (!value) return store.t("orchestration.planEditor.acceptanceNone");
    if (value.type === "command") return (value.command ?? []).join(" ");
    if (value.type === "verdict") return store.t("orchestration.planEditor.acceptanceVerdict");
    return store.t("orchestration.planEditor.acceptanceNone");
  };
  const actionHint = (action: { enabled: boolean; reason: string | null } | undefined, fallback: string) =>
    action && !action.enabled && action.reason ? store.t(reasonKey(action.reason)) : store.t(fallback);
  return (
    <View
      testID={props.testID ?? "orchestration-plan-node"}
      class={`relative overflow-hidden rounded-(--radius) border bg-card p-3 pl-4 ${
        props.selected ? "border-primary" : "border-border"
      }`}
      onPress={props.onSelect}
    >
      <View
        class={`absolute left-0 top-0 bottom-0 w-[3px] ${toneBar(statusTone(props.node.status))}`}
      />
      <View class="flex-row flex-wrap items-center gap-2">
        <View class="rounded-(--radius) border border-border bg-background px-1.5 py-0.5">
          <Text class="text-xs font-mono text-muted-foreground">{props.node.key}</Text>
        </View>
        <Text class="min-w-0 flex-1 truncate text-sm font-medium text-foreground">
          {props.node.title}
        </Text>
        <OrchestrationBadge store={store} status={props.node.status} kind="node" />
        <Text class="text-xs tabular-nums text-muted-foreground">
          {store.t("orchestration.detail.nodeAttempt", {
            attempt: props.node.attempt,
            max: props.node.maxAttempts,
          })}
        </Text>
      </View>

      <View class="mt-2 flex-row flex-wrap items-center gap-3">
        <Text class="text-xs font-medium text-foreground">{display().name}</Text>
        <Text class="text-xs text-muted-foreground">{store.t(`orchestration.role.${props.node.role}`)}</Text>
        <If when={!!props.node.worktreeState}>
          <View class="rounded-full border border-border bg-background px-1.5 py-0.5">
            <Text class="text-xs text-muted-foreground">
              {store.t(`orchestration.worktree.state.${props.node.worktreeState}`)}
            </Text>
          </View>
        </If>
        <If when={props.node.dependsOn.length > 0}>
          <Text class="text-xs text-muted-foreground">{props.node.dependsOn.join(", ")}</Text>
        </If>
      </View>

      <If when={!!props.node.matchReason}>
        <Text class="mt-1.5 text-xs leading-5 text-muted-foreground">
          {`${store.t("orchestration.detail.matchReason")}: ${props.node.matchReason}`}
        </Text>
      </If>

      <View class="mt-2 flex-row flex-wrap gap-x-6 gap-y-1">
        <Text class="text-xs text-muted-foreground">
          {`${store.t("orchestration.detail.scope")}: ${
            props.node.writeScope.length ? props.node.writeScope.join(", ") : store.t("orchestration.detail.readOnly")
          }`}
        </Text>
        <Text class="text-xs text-muted-foreground">
          {`${store.t("orchestration.detail.acceptance")}: ${acceptance()}`}
        </Text>
        <If when={!!props.node.failureReason}>
          <Text class="text-xs text-danger-ink">
            {`${store.t("orchestration.detail.failure")}: ${store.t(reasonKey(props.node.failureReason ?? ""))}`}
          </Text>
        </If>
      </View>

      <View class="mt-2.5 flex-row flex-wrap items-center gap-2">
        <If when={!!retry()}>
          <Button
            size="sm"
            variant="ghost"
            disabled={!retry()!.enabled}
            accessibilityLabel={actionHint(retry(), retry()!.force ? "orchestration.detail.retryForce" : "orchestration.detail.retry")}
            testID={retry()!.force ? "orchestration-retry-force" : "orchestration-node-retry"}
            onPress={props.onRetry}
          >
            {retry()!.force ? store.t("orchestration.detail.retryForce") : store.t("orchestration.detail.retry")}
          </Button>
        </If>
        <If when={!!skip()}>
          <Button
            size="sm"
            variant="ghost"
            disabled={!skip()!.enabled}
            accessibilityLabel={actionHint(skip(), "orchestration.detail.skip")}
            testID="orchestration-node-skip"
            onPress={props.onSkip}
          >
            {store.t("orchestration.detail.skip")}
          </Button>
        </If>
        <If
          when={
            !!props.node.worktreeState &&
            ["succeeded", "failed", "cancelled", "skipped"].includes(props.node.status)
          }
        >
          <Button size="sm" variant="ghost" testID="orchestration-worktree-clean" onPress={props.onCleanWorktree}>
            {store.t("orchestration.detail.cleanWorktree")}
          </Button>
        </If>
      </View>
    </View>
  );
}

// ==================== 解释面板 ====================

export function ExplainPanel(props: { store: Store; explain: ExplainView; nodeKey: string }) {
  const store = props.store;
  const nextDue = () =>
    props.explain.nextDueAt === null ? store.t("orchestration.explain.none") : formatDateTime(new Date(props.explain.nextDueAt).toISOString());
  const waiting = () =>
    props.explain.waitingOn
      ? `${store.t(`orchestration.wait.${props.explain.waitingOn.kind}`)} · ${props.explain.waitingOn.detail}`
      : store.t("orchestration.explain.none");
  const transition = () =>
    props.explain.lastTransition
      ? `${props.explain.lastTransition.kind}${props.explain.lastTransition.to ? ` → ${props.explain.lastTransition.to}` : ""}`
      : store.t("orchestration.explain.none");
  const row = (label: string, value: string) => (
    <View class="flex-row gap-1.5">
      <Text class="shrink-0 text-xs text-muted-foreground">{label}</Text>
      <Text class="min-w-0 flex-1 truncate text-xs text-(--text-secondary)">{value}</Text>
    </View>
  );
  return (
    <View
      class="gap-1 rounded-(--radius) border border-border bg-background p-2.5"
      testID="orchestration-explain"
    >
      <View class="flex-row flex-wrap gap-x-4 gap-y-1">
        {row(store.t("orchestration.explain.statusSource"), props.explain.statusSource)}
        {row(store.t("orchestration.explain.nextDue"), nextDue())}
        {row(store.t("orchestration.explain.waitingOn"), waiting())}
        {row(store.t("orchestration.explain.lastTransition"), transition())}
      </View>
      {row(
        store.t("orchestration.explain.capabilities"),
        props.explain.capabilities.length
          ? props.explain.capabilities.join(", ")
          : store.t("orchestration.explain.none"),
      )}
      <If when={!!props.explain.decision}>
        {row(
          store.t("orchestration.explain.decision"),
          `${props.explain.decision?.action ?? ""} · ${props.explain.decision?.reason ?? ""} · ${props.explain.decision?.at ?? ""}`,
        )}
      </If>
    </View>
  );
}

// ==================== 门控收件箱 ====================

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

function GateCard(props: {
  store: Store;
  gate: GateView;
  busy: boolean;
  onAnswer: (option: string, text: string) => void;
}) {
  const store = props.store;
  const custom = signal("");
  const statusToneClass = () => {
    if (props.gate.status === "expired") return "text-danger-ink";
    if (props.gate.replyState === "failed") return "text-danger-ink";
    if (props.gate.replyState === "unconfirmed") return "text-warning-ink";
    return "text-muted-foreground";
  };
  return (
    <View
      class="gap-1.5 rounded-(--radius) border border-border bg-card p-3"
      testID={`orchestration-gate-${props.gate.gateId}`}
    >
      <View class="flex-row flex-wrap items-center gap-2">
        <View class="rounded-(--radius) border border-border bg-background px-1.5 py-0.5">
          <Text class="text-xs font-mono text-muted-foreground">
            {`${props.gate.nodeKey} · ${props.gate.attempt}`}
          </Text>
        </View>
        <Text class="text-xs font-medium text-foreground">
          {store.t(`orchestration.gate.kind.${props.gate.kind}`)}
        </Text>
        <Text class={`ml-auto text-xs ${statusToneClass()}`}>
          {store.t(`orchestration.gate.status.${props.gate.status}`)}
        </Text>
      </View>
      <If when={!!props.gate.questionsSummary}>
        <Text class="text-xs leading-5 text-muted-foreground">{props.gate.questionsSummary}</Text>
      </If>
      <If when={props.gate.replyState === "unconfirmed" || props.gate.replyState === "failed"}>
        <Text class={`text-xs ${statusToneClass()}`}>
          {store.t(`orchestration.gate.reply.${props.gate.replyState}`)}
        </Text>
      </If>
      <View class="flex-row flex-wrap items-center gap-2">
        <Each of={gateOptions(props.gate)} key={(option) => option.value}>
          {(option) => (
            <Button
              size="sm"
              variant="secondary"
              disabled={props.busy}
              testID={`orchestration-gate-option-${props.gate.gateId}-${option().value}`}
              onPress={() => props.onAnswer(option().value, "")}
            >
              {option().label}
            </Button>
          )}
        </Each>
      </View>
      <View class="flex-row flex-1 items-center gap-2">
        <View class="flex-1">
          <TextField
            value={custom()}
            onChange={custom.set}
            placeholder={store.t("orchestration.gate.customAnswer")}
            accessibilityLabel={store.t("orchestration.gate.customAnswer")}
            disabled={props.busy}
            testID="orchestration-gate-custom"
          />
        </View>
        <Button
          size="sm"
          variant="ghost"
          disabled={props.busy || !custom().trim()}
          testID="orchestration-gate-answer"
          onPress={() => props.onAnswer(custom().trim(), custom().trim())}
        >
          {store.t("orchestration.gate.submit")}
        </Button>
      </View>
    </View>
  );
}

export function GateInbox(props: {
  store: Store;
  gates: GateView[];
  busy: boolean;
  onAnswer: (gate: GateView, option: string, text: string) => void;
}) {
  const store = props.store;
  const pending = () => props.gates.filter((gate) => gate.status === "open" || gate.status === "expired");
  return (
    <View class="gap-2" testID="orchestration-gate-inbox">
      <View class="flex-row items-center gap-2">
        <Text role="header" class="text-sm font-semibold text-foreground">
          {store.t("orchestration.gate.inbox")}
        </Text>
        <View class="rounded-full border border-border bg-background px-2 py-0.5">
          <Text class="text-xs tabular-nums text-muted-foreground">{String(pending().length)}</Text>
        </View>
      </View>
      <If when={pending().length === 0}>
        <View class="rounded-(--radius) border border-dashed border-border bg-card p-4">
          <Text class="text-center text-xs text-muted-foreground">
            {store.t("orchestration.gate.empty")}
          </Text>
        </View>
      </If>
      <Each of={pending()} key={(gate) => gate.gateId}>
        {(gate) => (
          <GateCard
            store={store}
            gate={gate()}
            busy={props.busy}
            onAnswer={(option, text) => props.onAnswer(gate(), option, text)}
          />
        )}
      </Each>
    </View>
  );
}

// ==================== 检查点 ====================

export function CheckpointPanel(props: {
  store: Store;
  id: string;
  nodes: NodeView[];
  api: {
    checkpointList: (id: string) => Promise<CheckpointRowView[]>;
    checkpointDiff: (id: string, nodeKey: string, attempt?: number) => Promise<{ stat: string; files: string[] }>;
    checkpointRollback: (id: string, nodeKey: string, attempt?: number) => Promise<void>;
  };
}) {
  const store = props.store;
  const rows = signal<CheckpointRowView[]>([]);
  const error = signal<string | null>(null);
  const diff = signal<{ nodeKey: string; stat: string; files: string[]; error?: string } | null>(null);
  const pending = signal<CheckpointRowView | null>(null);

  const load = async () => {
    try {
      const loaded = await props.api.checkpointList(props.id);
      rows.set(loaded);
      error.set(null);
    } catch (cause) {
      rows.set(
        props.nodes
          .filter((node) => node.checkpointRef)
          .map((node) => ({ nodeKey: node.key, attempt: node.attempt, ref: node.checkpointRef as string })),
      );
      error.set(cause instanceof Error ? cause.message : String(cause));
    }
  };
  queueMicrotask(load);

  return (
    <View class="gap-1.5 rounded-(--radius) border border-border bg-card p-3" testID="orchestration-checkpoint">
      <View class="flex-row flex-wrap items-center gap-2">
        <Text role="header" class="text-sm font-semibold text-foreground">
          {store.t("orchestration.checkpoint.title")}
        </Text>
        <Text class="ml-auto text-xs tabular-nums text-muted-foreground">{String(rows().length)}</Text>
      </View>
      <If when={!!error()}>
        <Text class="text-xs text-warning-ink" testID="orchestration-checkpoint-error">
          {error()}
        </Text>
      </If>
      <If when={!error() && rows().length === 0}>
        <Text class="text-xs text-muted-foreground">{store.t("orchestration.checkpoint.empty")}</Text>
      </If>
      <Each of={rows()} key={(row) => `${row.nodeKey}:${row.attempt}`}>
        {(row) => (
          <View class="flex-row flex-wrap items-center gap-2">
            <View class="rounded-(--radius) border border-border px-1.5 py-0.5">
              <Text class="text-xs font-mono text-muted-foreground">
                {`${row().nodeKey} · ${row().attempt}`}
              </Text>
            </View>
            <Text class="min-w-0 flex-1 truncate text-xs font-mono text-muted-foreground">
              {row().ref}
            </Text>
            <Button
              size="sm"
              variant="ghost"
              testID="orchestration-checkpoint-diff"
              onPress={() => {
                void props.api
                  .checkpointDiff(props.id, row().nodeKey, row().attempt)
                  .then((result) => {
                    diff.set({ nodeKey: row().nodeKey, stat: result.stat ?? "", files: result.files ?? [] });
                  })
                  .catch((cause) => {
                    diff.set({
                      nodeKey: row().nodeKey,
                      stat: "",
                      files: [],
                      error: cause instanceof Error ? cause.message : String(cause),
                    });
                  });
              }}
            >
              {store.t("orchestration.checkpoint.diff")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              testID="orchestration-checkpoint-rollback"
              onPress={() => pending.set(row())}
            >
              {store.t("orchestration.checkpoint.rollback")}
            </Button>
          </View>
        )}
      </Each>
      <If when={!!diff()}>
        <View class="rounded-(--radius) border border-border bg-background p-2.5">
          <Text class="text-xs text-(--text-secondary)">{diff()?.nodeKey ?? ""}</Text>
          <If when={!!diff()?.error}>
            <Text class="text-xs text-warning-ink">{diff()?.error}</Text>
          </If>
          <If when={!diff()?.error}>
            <Text class="text-xs font-mono text-(--text-secondary)">
              {diff()?.stat || (diff()?.files ?? []).join("\n")}
            </Text>
          </If>
        </View>
      </If>
      <If when={!!pending()}>
        <View
          class="gap-1.5 rounded-(--radius) border border-border bg-background p-2.5"
          testID="orchestration-checkpoint-rollback-confirm"
        >
          <Text class="text-xs text-(--text-secondary)">
            {store.t("orchestration.checkpoint.rollbackConfirm", {
              node: pending()?.nodeKey ?? "",
              attempt: pending()?.attempt ?? 0,
            })}
          </Text>
          <View class="flex-row gap-2">
            <Button
              size="sm"
              variant="ghost"
              onPress={() => {
                const row = pending();
                if (!row) return;
                void props.api
                  .checkpointRollback(props.id, row.nodeKey, row.attempt)
                  .then(() => {
                    pending.set(null);
                    void load();
                  })
                  .catch((cause) => {
                    error.set(cause instanceof Error ? cause.message : String(cause));
                    pending.set(null);
                  });
              }}
            >
              {store.t("orchestration.checkpoint.confirmYes")}
            </Button>
            <Button size="sm" variant="ghost" onPress={() => pending.set(null)}>
              {store.t("orchestration.checkpoint.confirmCancel")}
            </Button>
          </View>
        </View>
      </If>
    </View>
  );
}

// ==================== 证据面板 ====================

export function EvidencePanel(props: { store: Store; evidence: EvidenceView[] }) {
  const store = props.store;
  const groups = () => {
    const map = new Map<string, { key: string; nodeKey: string; attempt: number; items: EvidenceView[] }>();
    for (const item of props.evidence) {
      const key = `${item.nodeKey}#${item.attempt}`;
      let group = map.get(key);
      if (!group) {
        group = { key, nodeKey: item.nodeKey, attempt: item.attempt, items: [] };
        map.set(key, group);
      }
      group.items.push(item);
    }
    return [...map.values()];
  };
  const kindLabel = (kind: string) => {
    const key = `orchestration.evidence.${kind}`;
    const text = store.t(key);
    return text === key ? kind : text;
  };
  const files = (item: EvidenceView): string[] =>
    Array.isArray(item.payload.files) ? (item.payload.files as string[]) : [];
  const violations = (item: EvidenceView): string[] =>
    Array.isArray(item.payload.scopeViolations) ? (item.payload.scopeViolations as string[]) : [];
  const payloadText = (item: EvidenceView): string => {
    if (item.kind === "command") {
      const exit = item.payload.exitCode ?? store.t("orchestration.evidence.signal");
      return `${store.t("orchestration.evidence.exitCode")}: ${String(exit)}`;
    }
    if (item.kind === "verdict") {
      return `${store.t("orchestration.evidence.verdict")}: ${String(item.payload.verdict ?? "—")}`;
    }
    return JSON.stringify(item.payload);
  };
  return (
    <View class="rounded-(--radius) border border-border bg-card p-3" testID="orchestration-evidence">
      <If when={groups().length === 0}>
        <View class="items-center justify-center gap-2 py-10">
          <Text class="text-xs text-muted-foreground">{store.t("orchestration.evidence.empty")}</Text>
        </View>
      </If>
      <Scroll class="max-h-[18rem]">
        <View class="gap-2">
          <Each of={groups()} key={(group) => group.key}>
            {(group) => (
              <View class="gap-2 rounded-(--radius) border border-border bg-card p-2">
                <View class="flex-row items-center gap-2">
                  <Text class="text-xs font-mono text-foreground">{group().nodeKey}</Text>
                  <Text class="text-xs font-mono text-muted-foreground">{`#${group().attempt}`}</Text>
                  <Text class="ml-auto text-xs tabular-nums text-muted-foreground">
                    {String(group().items.length)}
                  </Text>
                </View>
                <Each of={group().items} key={(item) => `${item.nodeKey}-${item.attempt}-${item.at}-${item.kind}`}>
                  {(item) => (
                    <View class="rounded-(--radius) bg-muted p-2.5">
                      <Text class="text-xs text-(--text-secondary)">{kindLabel(item().kind)}</Text>
                      <If when={item().kind === "diff"}>
                        <Each of={files(item())} key={(file) => file}>
                          {(file) => <Text class="text-xs font-mono text-muted-foreground">{file()}</Text>}
                        </Each>
                        <Each of={violations(item())} key={(file) => file}>
                          {(file) => <Text class="text-xs font-mono text-danger-ink">{file()}</Text>}
                        </Each>
                      </If>
                      <If when={item().kind !== "diff"}>
                        <Text class="text-xs font-mono text-(--text-secondary)">{payloadText(item())}</Text>
                      </If>
                    </View>
                  )}
                </Each>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}

// ==================== 时间线 ====================

export function OrchestrationTimeline(props: { store: Store; events: EventView[] }) {
  const store = props.store;
  const ordered = () => [...props.events].sort((a, b) => a.seq - b.seq);
  const active = new Set(["dispatched", "node_running", "awaiting_input", "verifying"]);
  const label = (kind: string) => {
    const key = `orchestration.event.${kind}`;
    const text = store.t(key);
    return text === key ? kind : text;
  };
  return (
    <View class="rounded-(--radius) border border-border bg-card p-3" testID="orchestration-timeline">
      <If when={ordered().length === 0}>
        <View class="items-center justify-center py-10">
          <Text class="text-xs text-muted-foreground">{store.t("orchestration.timeline.empty")}</Text>
        </View>
      </If>
      <Scroll class="max-h-[18rem]">
        <View>
          <Each of={ordered()} key={(event) => String(event.seq)}>
            {(event) => (
              <View class="flex-row items-start gap-2.5 py-1.5">
                <View
                  class={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${toneDot(eventTone(event().kind))}`}
                />
                <Text class="w-16 shrink-0 text-xs font-mono text-muted-foreground">
                  {formatClock(event().at)}
                </Text>
                <Text class="min-w-0 flex-1 text-xs leading-5 text-foreground">
                  {`${label(event().kind)}${event().nodeKey ? ` · ${event().nodeKey}${event().attempt ? ` #${event().attempt}` : ""}` : ""}${active.has(event().kind) ? "" : ""}`}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}

// ==================== 工作流图（自绘） ====================

function toneNode(tone: Tone): string {
  switch (tone) {
    case "info":
      return "border border-info/45 bg-info-light";
    case "success":
      return "border border-success/45 bg-success-light";
    case "warn":
      return "border border-warning/45 bg-warning-light";
    case "danger":
      return "border border-destructive/45 bg-danger-light";
    default:
      return "border border-border bg-card";
  }
}

export function WorkflowGraph(props: {
  store: Store;
  plan: Plan | null;
  nodes: NodeView[];
  profiles: AgentProfileView[];
  selectedKey: string;
  onSelect: (key: string) => void;
}) {
  const store = props.store;
  const layout = () => layoutWorkflow(props.plan);
  const statusOf = (key: string): string =>
    props.nodes.find((node) => node.key === key)?.status ?? "pending";
  const titleOf = (key: string): string =>
    props.nodes.find((node) => node.key === key)?.title ?? key;
  const roleOf = (key: string): string => props.nodes.find((node) => node.key === key)?.role ?? "";
  const legend: Array<{ state: string }> = [
    { state: "pending" },
    { state: "running" },
    { state: "succeeded" },
    { state: "failed" },
  ];
  const edgeActive = (from: string, to: string): boolean =>
    !!props.selectedKey && (from === props.selectedKey || to === props.selectedKey);

  return (
    <View class="overflow-hidden rounded-(--radius) border border-border bg-card" testID="orchestration-workflow">
      <If when={layout().nodes.length === 0}>
        <View class="items-center justify-center py-10">
          <Text class="text-xs text-muted-foreground">{store.t("orchestration.detail.noPlan")}</Text>
        </View>
      </If>
      <If when={layout().nodes.length > 0}>
        <Scroll class="max-h-[22rem]">
          <View
            style={{
              position: "relative",
              width: layout().width,
              height: layout().height,
            }}
          >
            <Each of={layout().edges} key={(edge) => `${edge.from}->${edge.to}`}>
              {(edge) => {
                const from = layout().nodes.find((node) => node.key === edge().from);
                const to = layout().nodes.find((node) => node.key === edge().to);
                if (!from || !to) return <View />;
                const x1 = from.x + from.width;
                const y1 = from.y + from.height / 2;
                const x2 = to.x;
                const y2 = to.y + to.height / 2;
                const midX = (x1 + x2) / 2;
                const color = edgeActive(edge().from, edge().to) ? "bg-primary" : "bg-border-strong";
                return (
                  <View>
                    <View
                      class={color}
                      style={{ position: "absolute", left: x1, top: y1 - 1, width: Math.max(0, midX - x1), height: 2 }}
                    />
                    <View
                      class={color}
                      style={{
                        position: "absolute",
                        left: midX - 1,
                        top: Math.min(y1, y2),
                        width: 2,
                        height: Math.abs(y2 - y1),
                      }}
                    />
                    <View
                      class={color}
                      style={{ position: "absolute", left: midX, top: y2 - 1, width: Math.max(0, x2 - midX), height: 2 }}
                    />
                  </View>
                );
              }}
            </Each>
            <Each of={layout().nodes} key={(position) => position.key}>
              {(position) => (
                <View
                  testID="orchestration-workflow-node"
                  class={`flex-col justify-center gap-1 rounded-(--radius) px-3 ${toneNode(
                    statusTone(statusOf(position().key)),
                  )} ${props.selectedKey === position().key ? "border-primary" : ""}`}
                  style={{
                    position: "absolute",
                    left: position().x,
                    top: position().y,
                    width: NODE_WIDTH,
                    height: NODE_HEIGHT,
                  }}
                  onPress={() => props.onSelect(position().key)}
                >
                  <Text class="truncate text-sm font-medium text-foreground">{titleOf(position().key)}</Text>
                  <View class="flex-row items-center gap-1.5">
                    <View class={`h-1.5 w-1.5 shrink-0 rounded-full ${toneDot(statusTone(statusOf(position().key)))}`} />
                    <Text class="text-xs text-muted-foreground">
                      {`${agentNameOf(position().key, props.nodes, props.profiles)} · ${store.t(`orchestration.role.${roleOf(position().key)}`)}`}
                    </Text>
                  </View>
                </View>
              )}
            </Each>
          </View>
        </Scroll>
        <View class="flex-row flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-3 py-2">
          <Text class="text-xs text-muted-foreground">{store.t("orchestration.detail.legend")}</Text>
          <Each of={legend} key={(item) => item.state}>
            {(item) => (
              <View class="flex-row items-center gap-1">
                <View class={`h-1.5 w-1.5 rounded-full ${toneDot(statusTone(item().state))}`} />
                <Text class="text-xs text-muted-foreground">
                  {store.t(`orchestration.nodeStatus.${item().state}`)}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  );
}

// ==================== 执行流水线 ====================

export function ExecutionPipeline(props: {
  store: Store;
  nodes: NodeView[];
  events: EventView[];
  profiles: AgentProfileView[];
  startedAt: string | null;
  now: number;
  selectedKey: string;
  onSelect: (key: string) => void;
}) {
  const store = props.store;
  const layout = () =>
    pipelineLanes(
      props.nodes.map((node) => ({
        key: node.key,
        title: node.title,
        status: node.status,
        attempt: node.attempt,
        dispatchedAt: node.dispatchedAt,
        startedAt: node.startedAt,
        endedAt: node.endedAt,
      })),
      props.events,
      props.startedAt,
      props.now,
    );
  const stageTone: Record<string, Tone> = {
    ready: "info",
    dispatching: "info",
    running: "info",
    "awaiting-input": "warn",
    verifying: "info",
  };
  const nodeByKey = (key: string) => props.nodes.find((node) => node.key === key);
  const segmentsFor = (lane: { nodeKey: string; segments: Array<{ stage: string; startMs: number; endMs: number }> }) => {
    const node = nodeByKey(lane.nodeKey);
    const neverStarted =
      !!node && ["pending", "blocked"].includes(node.status) && !node.dispatchedAt && !node.startedAt;
    return neverStarted ? [] : lane.segments;
  };
  const segStyle = (startMs: number, endMs: number) => {
    const duration = Math.max(1, layout().durationMs);
    const left = `${((startMs - layout().startMs) / duration) * 100}%` as `${number}%`;
    const width = `${Math.max(0.4, ((endMs - startMs) / duration) * 100)}%` as `${number}%`;
    return { left, width };
  };
  const statusLabel = (status: string) => {
    const key = `orchestration.nodeStatus.${status}`;
    const text = store.t(key);
    return text === key ? status : text;
  };
  const durationText = () => {
    const seconds = layout().durationMs / 1000;
    return seconds >= 10 ? seconds.toFixed(0) : seconds.toFixed(1);
  };
  const progressText = () =>
    store.t("orchestration.list.progress", {
      done: props.nodes.filter((node) => node.status === "succeeded").length,
      total: props.nodes.length,
    });

  return (
    <View class="overflow-hidden rounded-(--radius) border border-border bg-card" testID="orchestration-pipeline">
      <If when={layout().lanes.length === 0}>
        <View class="items-center justify-center py-10">
          <Text class="text-xs text-muted-foreground">{store.t("orchestration.detail.noPlan")}</Text>
        </View>
      </If>
      <If when={layout().lanes.length > 0}>
        <View class="gap-1 p-2">
          <Each of={layout().lanes} key={(lane) => lane.nodeKey}>
            {(lane) => (
              <View
                class={`flex-row items-center gap-2 rounded-(--radius) px-2 py-1.5 ${
                  props.selectedKey === lane().nodeKey ? "bg-accent" : ""
                }`}
                testID="orchestration-pipeline-lane"
                onPress={() => props.onSelect(lane().nodeKey)}
              >
                <Text class="w-32 shrink-0 truncate text-xs text-foreground">
                  {`${agentNameOf(lane().nodeKey, props.nodes, props.profiles)} · ${lane().title}`}
                </Text>
                <View class="relative h-3 flex-1 overflow-hidden rounded-full bg-muted">
                  <Each of={segmentsFor(lane())} key={(segment) => `${segment.stage}-${segment.startMs}`}>
                    {(segment) => (
                      <View
                        class={`absolute top-0 bottom-0 rounded-full ${toneBar(stageTone[segment().stage] ?? "neutral")}`}
                        style={segStyle(segment().startMs, segment().endMs)}
                      />
                    )}
                  </Each>
                </View>
                <Text class={`w-16 shrink-0 text-right text-xs ${toneText(statusTone(lane().result ?? lane().status))}`}>
                  {statusLabel(lane().result ?? lane().status)}
                </Text>
              </View>
            )}
          </Each>
        </View>
        <View class="flex-row flex-wrap items-center justify-between gap-2 border-t border-border px-3 py-2">
          <Text class="text-xs font-mono text-muted-foreground" testID="orchestration-pipeline-progress">
            {progressText()}
          </Text>
          <Text class="text-xs font-mono text-muted-foreground">
            {store.t("orchestration.pipeline.duration", { seconds: durationText() })}
          </Text>
        </View>
      </If>
    </View>
  );
}

// ==================== Agent 池（只读展示 + 刷新） ====================

export function AgentPoolPanel(props: {
  store: Store;
  profiles: AgentProfileView[];
  onRefresh: () => void;
}) {
  const store = props.store;
  return (
    <View class="gap-3" testID="orchestration-pool">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <View class="gap-0.5">
          <Text role="header" class="text-base font-semibold text-foreground">
            {store.t("orchestration.pool.title")}
          </Text>
          <Text class="text-xs text-muted-foreground">{store.t("orchestration.pool.subtitle")}</Text>
        </View>
        <Button size="sm" variant="ghost" testID="orchestration-pool-refresh-cli" onPress={props.onRefresh}>
          {store.t("orchestration.pool.refreshCli")}
        </Button>
      </View>
      <If when={props.profiles.length === 0}>
        <EmptyState
          testID="orchestration-pool-empty"
          title={store.t("orchestration.pool.emptyTitle")}
          hint={store.t("orchestration.pool.emptyHint")}
        />
      </If>
      <View class="flex-row flex-wrap gap-3">
        <Each of={props.profiles} key={(profile) => profile.id}>
          {(profile) => (
            <View
              testID="orchestration-pool-card"
              class={`min-w-60 flex-1 gap-2 rounded-(--radius) border bg-card p-3 ${
                profile().enabled ? "border-border" : "border-border-strong opacity-70"
              }`}
            >
              <View class="flex-row items-center gap-2">
                <Text class="min-w-0 flex-1 truncate text-sm font-semibold text-foreground">
                  {profile().name}
                </Text>
                <Tag tone={profile().enabled ? "ok" : "warn"}>
                  {profile().enabled ? store.t("orchestration.pool.enabled") : store.t("orchestration.pool.disabled")}
                </Tag>
              </View>
              <View class="flex-row flex-wrap items-center gap-2">
                <Text class="text-xs font-mono text-muted-foreground">{profile().cli}</Text>
                <If when={!!profile().model}>
                  <Text class="text-xs font-mono text-muted-foreground">{profile().model ?? ""}</Text>
                </If>
                <If when={!profile().ready}>
                  <Tag tone="warn">{store.t("orchestration.pool.cliNotInstalled")}</Tag>
                </If>
                <If when={profile().ready && !profile().orchestratable}>
                  <Tag tone="warn">{store.t("orchestration.pool.noBridgeTag")}</Tag>
                </If>
              </View>
              <If when={!!profile().description}>
                <Text class="text-xs leading-5 text-muted-foreground">{profile().description}</Text>
              </If>
            </View>
          )}
        </Each>
      </View>
      <Hint>{store.t("orchestration.pool.subtitle")}</Hint>
    </View>
  );
}

