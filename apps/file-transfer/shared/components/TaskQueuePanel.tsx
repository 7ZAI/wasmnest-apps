/** Transfer queue, receiving tasks and history panel shared by both surfaces. */
import { List, Text, View } from "nsh";
import type { FileTransferStore } from "../store";
import type { HistoryEntry, ReceivingTask, Task, TaskStateName } from "../types";
import { isTerminalState } from "../types";
import { historyReason, reasonText } from "../taskReason";
import { displayName, formatBytes, formatClock, formatEta, formatSpeed, progressPercent } from "../format";
import { Button, Card, DirectionGlyph, EmptyState, Hint, ProgressBar, Segmented, Tag } from "../ui";

function DirectionChip(props: { direction: "upload" | "download" }) {
  return (
    <View class="h-7 w-7 items-center justify-center rounded-full bg-accent">
      <DirectionGlyph direction={props.direction === "upload" ? "up" : "down"} color="foreground" />
    </View>
  );
}

const STATE_KEYS: Record<TaskStateName, string> = {
  transferring: "transfer.task.state.transferring",
  pending: "transfer.task.state.queued",
  paused: "transfer.task.state.paused",
  completed: "transfer.task.state.completed",
  failed: "transfer.task.state.failed",
  rejected: "transfer.task.state.rejected",
  cancelled: "transfer.task.state.cancelled",
  interrupted: "transfer.task.state.interrupted",
};

function toneForState(state: string): "ok" | "warn" | "bad" | "muted" | "info" {
  if (state === "transferring" || state === "running") return "info";
  if (state === "completed") return "ok";
  if (state === "paused" || state === "pending") return "warn";
  if (state === "failed" || state === "rejected") return "bad";
  return "muted";
}

function isAwaitingPeer(task: Task): boolean {
  return task.direction === "upload" && task.state === "pending";
}
function taskStateLabel(store: FileTransferStore, task: Task): string {
  return isAwaitingPeer(task)
    ? store.t("transfer.task.state.awaitingPeer")
    : store.t(STATE_KEYS[task.state]);
}
function progressTone(state: string): "active" | "ok" | "bad" | "muted" {
  if (state === "completed") return "ok";
  if (state === "failed" || state === "rejected") return "bad";
  if (state === "cancelled" || state === "interrupted") return "muted";
  return "active";
}

function TaskRow(props: { store: FileTransferStore; task: Task }) {
  const store = props.store;
  const task = props.task;
  const percent = progressPercent(task.offset, task.size) ?? (task.state === "completed" ? 100 : 0);
  const speed = task.rateBps ?? 0;
  const eta =
    speed > 0 && task.size > 0 && task.state === "transferring"
      ? formatEta((task.size - task.offset) / speed, store.t)
      : "";
  const canRetry =
    task.state === "failed" || task.state === "rejected" || task.state === "interrupted";
  const canPause = task.state === "transferring" && task.initiator === "me";
  const canResume = task.state === "paused";
  return (
    <Card testID={`ft-task-${task.id}`} class="gap-2">
      <View class="flex-row flex-wrap items-center gap-2">
        <DirectionChip direction={task.direction} />
        <Text class="flex-1 min-w-0 text-sm font-medium text-foreground">
          {task.remotePath || displayName(task.remotePath)}
        </Text>
        <Tag tone={toneForState(task.state)} testID="ft-task-state">
          {taskStateLabel(store, task)}
        </Tag>
      </View>
      <If when={isAwaitingPeer(task)}>
        <Hint>{store.t("transfer.task.awaitingPeerHint")}</Hint>
      </If>
      <If when={!isAwaitingPeer(task)}>
        <ProgressBar percent={percent} tone={progressTone(task.state)} />
        <View class="flex-row flex-wrap items-center gap-2">
          <Hint>
            {formatBytes(task.offset, store.t)} / {formatBytes(task.size, store.t)}
          </Hint>
          <If when={speed > 0}>
            <Hint>{formatSpeed(speed, store.t)}</Hint>
          </If>
          <If when={eta !== ""}>
            <Hint>{eta}</Hint>
          </If>
          <If when={task.peer.name !== ""}>
            <Hint>{task.peer.name}</Hint>
          </If>
        </View>
        <If when={reasonText(task.state, task.reason, store.t) !== ""}>
          <Text class="text-xs text-danger-ink">{reasonText(task.state, task.reason, store.t)}</Text>
        </If>
      </If>
      <View class="flex-row flex-wrap items-center gap-1.5">
        <If when={canResume}>
          <Button size="sm" variant="secondary" testID={`ft-task-resume-${task.id}`} onPress={() => void store.resumeTask(task.id)}>
            {store.t("transfer.task.resume")}
          </Button>
        </If>
        <If when={canPause}>
          <Button size="sm" variant="secondary" testID={`ft-task-pause-${task.id}`} onPress={() => void store.pauseTask(task.id)}>
            {store.t("transfer.task.pause")}
          </Button>
        </If>
        <If when={canRetry}>
          <Button size="sm" variant="secondary" testID={`ft-task-retry-${task.id}`} onPress={() => void store.retryTask(task.id)}>
            {store.t("transfer.task.retry")}
          </Button>
        </If>
        <If when={!isTerminalState(task.state)}>
          <Button size="sm" variant="danger" testID={`ft-task-cancel-${task.id}`} onPress={() => void store.cancelTask(task.id)}>
            {store.t("transfer.task.cancel")}
          </Button>
        </If>
      </View>
    </Card>
  );
}

function ReceivingRow(props: { store: FileTransferStore; task: ReceivingTask }) {
  const store = props.store;
  const task = props.task;
  const state = task.state === "running" ? "transferring" : task.state;
  const percent =
    progressPercent(task.offset, task.size) ?? (task.state === "completed" ? 100 : 0);
  const speed = task.rateBps ?? 0;
  const eta =
    speed > 0 && task.size > 0 && state === "transferring"
      ? formatEta((task.size - task.offset) / speed, store.t)
      : "";
  return (
    <Card testID={`ft-receiving-${task.sessionId}`} class="gap-2">
      <View class="flex-row flex-wrap items-center gap-2">
        <DirectionChip direction="download" />
        <Text class="flex-1 min-w-0 text-sm font-medium text-foreground">
          {task.remotePath || displayName(task.remotePath)}
        </Text>
        <Tag tone={toneForState(state)}>
          {state === "transferring"
            ? store.t("transfer.task.receiving")
            : store.t(STATE_KEYS[(state as TaskStateName) ?? "transferring"] ?? "transfer.task.receiving")}
        </Tag>
      </View>
      <ProgressBar percent={percent} tone={progressTone(state)} />
      <View class="flex-row flex-wrap items-center gap-2">
        <Hint>
          {formatBytes(task.offset, store.t)} / {formatBytes(task.size, store.t)}
        </Hint>
        <If when={speed > 0}>
          <Hint>{formatSpeed(speed, store.t)}</Hint>
        </If>
        <If when={eta !== ""}>
          <Hint>{eta}</Hint>
        </If>
        <If when={!!task.peerName}>
          <Hint>{task.peerName}</Hint>
        </If>
      </View>
      <View class="flex-row flex-wrap items-center gap-1.5">
        <If when={state === "transferring"}>
          <Button size="sm" variant="secondary" testID={`ft-receiving-pause-${task.sessionId}`} onPress={() => void store.pauseTask(task.sessionId)}>
            {store.t("transfer.task.pause")}
          </Button>
        </If>
        <If when={state === "paused"}>
          <Button size="sm" variant="secondary" testID={`ft-receiving-resume-${task.sessionId}`} onPress={() => void store.resumeTask(task.sessionId)}>
            {store.t("transfer.task.resume")}
          </Button>
        </If>
        <If when={task.state === "completed"}>
          <Button size="sm" variant="secondary" testID={`ft-receiving-open-${task.sessionId}`} onPress={() => void store.openFolder(task.relPath ?? "")}>
            {store.t("transfer.v2.history.openFolder")}
          </Button>
        </If>
        <If when={!["completed", "failed", "rejected", "cancelled"].includes(task.state)}>
          <Button size="sm" variant="danger" testID={`ft-receiving-cancel-${task.sessionId}`} onPress={() => void store.cancelReceiving(task.sessionId)}>
            {store.t("transfer.task.cancel")}
          </Button>
        </If>
      </View>
    </Card>
  );
}

function HistoryRow(props: { store: FileTransferStore; entry: HistoryEntry }) {
  const store = props.store;
  const entry = props.entry;
  const resultKey = `transfer.history.results.${entry.state}`;
  const reason = historyReason(entry.state, entry.reason, store.t);
  const canRetry =
    entry.retryable === true &&
    (entry.state === "failed" || entry.state === "rejected" || entry.state === "interrupted");
  return (
    <Card testID={`ft-history-${entry.id}`} class="gap-1.5">
      <View class="flex-row flex-wrap items-center gap-2">
        <DirectionChip direction={entry.direction} />
        <Text class="flex-1 min-w-0 text-sm font-medium text-foreground">
          {displayName(entry.fileName)}
        </Text>
        <Tag tone={toneForState(entry.state)}>{store.t(resultKey)}</Tag>
      </View>
      <View class="flex-row flex-wrap items-center gap-2">
        <Hint>{formatClock(entry.updatedAt)}</Hint>
        <Hint>{formatBytes(entry.size, store.t)}</Hint>
        <If when={entry.peerName !== ""}>
          <Hint>{entry.peerName}</Hint>
        </If>
      </View>
      <If when={reason !== ""}>
        <Text class="text-xs text-danger-ink">{reason}</Text>
      </If>
      <View class="flex-row flex-wrap items-center gap-1.5">
        <If when={entry.direction === "download" && entry.state === "completed"}>
          <Button
            size="sm"
            variant="secondary"
            testID={`ft-history-open-${entry.id}`}
            onPress={() => void store.openFolder(entry.localPath ?? entry.relPath ?? "")}
          >
            {store.t("transfer.v2.history.openFolder")}
          </Button>
        </If>
        <If when={canRetry}>
          <Button
            size="sm"
            variant="secondary"
            testID={`ft-history-retry-${entry.id}`}
            onPress={() => void store.retryTask(entry.id)}
          >
            {store.t("transfer.task.retry")}
          </Button>
        </If>
      </View>
    </Card>
  );
}

const QUEUE_TABS: Array<{ value: "all" | "sending" | "receiving" | "history"; key: string }> = [
  { value: "all", key: "transfer.queue.all" },
  { value: "sending", key: "transfer.queue.sending" },
  { value: "receiving", key: "transfer.queue.receiving" },
  { value: "history", key: "transfer.queue.history" },
];

export function TaskQueuePanel(props: { store: FileTransferStore }) {
  const store = props.store;
  const tab = () => store.queueTab();
  const sendingTasks = () => store.tasks().filter((task) => task.direction === "upload");
  const allSpeed = () => store.totalSpeed();

  return (
    <View class="flex-1 min-h-0 gap-2" testID="ft-queue-panel">
      <View class="flex-row flex-wrap items-center gap-2">
        <Text role="header" class="text-sm font-semibold text-foreground">
          {store.t("transfer.queue.title")}
        </Text>
        <If when={allSpeed() > 0}>
          <Tag tone="info">{formatSpeed(allSpeed(), store.t)}</Tag>
        </If>
        <View class="flex-1" />
        <If when={store.tasks().some((task) => task.state === "paused")}>
          <Button size="sm" variant="primary" testID="ft-resume-all" onPress={() => void store.resumeAll()}>
            {store.t("transfer.task.resumeAll")}
          </Button>
        </If>
      </View>
      <Segmented
        testID="ft-queue-tabs"
        value={tab()}
        options={QUEUE_TABS.map((item) => ({
          value: item.value,
          label: store.t(item.key),
          testID: `ft-queue-tab-${item.value}`,
        }))}
        onChange={(value) => store.queueTab.set(value)}
      />

      <If when={tab() === "history"}>
        <View class="flex-row items-center gap-2">
          <Text class="flex-1 text-xs text-muted-foreground">
            {store.t("transfer.history.title")}
          </Text>
          <If when={store.history().length > 0}>
            <Button
              size="sm"
              variant="danger"
              testID="ft-clear-history"
              onPress={() => store.historyClearConfirm.set(true)}
            >
              {store.t("transfer.history.clear")}
            </Button>
          </If>
        </View>
        <List
          testID="ft-history-list"
          class="flex-1 min-h-0"
          each={store.history()}
          keyExtractor={(entry) => entry.id}
          estimatedItemSize={126}
          contentClass="gap-2 py-1"
          empty={
            <EmptyState
              testID="ft-queue-empty-history"
              title={store.t("transfer.history.empty")}
            />
          }
        >
          {(entry) => <HistoryRow store={store} entry={entry()} />}
        </List>
      </If>

      <If when={tab() === "receiving"}>
        <List
          testID="ft-receiving-list"
          class="flex-1 min-h-0"
          each={store.receiving()}
          keyExtractor={(task) => task.sessionId}
          estimatedItemSize={132}
          contentClass="gap-2 py-1"
          header={
            <If when={store.queuedPulls().length > 0}>
              <View class="gap-1.5">
                <Each of={store.queuedPulls()} key={(pull, index) => `${index}-${pull.nodeId}-${pull.relPath}`}>
                  {(pull) => (
                    <Card testID="ft-queued-pull" class="gap-1">
                      <View class="flex-row items-center gap-2">
                        <Text class="flex-1 min-w-0 text-sm text-foreground">
                          {displayName(pull().relPath)}
                        </Text>
                        <Tag tone="warn">{store.t("transfer.task.state.queued")}</Tag>
                      </View>
                      <Hint>{store.t("transfer.queue.queuedHint")}</Hint>
                    </Card>
                  )}
                </Each>
              </View>
            </If>
          }
          empty={
            store.queuedPulls().length === 0 ? (
              <EmptyState
                testID="ft-queue-empty-receiving"
                title={store.t("transfer.task.receivingEmpty")}
              />
            ) : (
              <View />
            )
          }
        >
          {(task) => <ReceivingRow store={store} task={task()} />}
        </List>
      </If>

      <If when={tab() === "all" || tab() === "sending"}>
        <List
          testID="ft-task-list"
          class="flex-1 min-h-0"
          each={tab() === "sending" ? sendingTasks() : store.tasks()}
          keyExtractor={(task) => task.id}
          estimatedItemSize={132}
          contentClass="gap-2 py-1"
          header={
            <If when={tab() === "all" && store.queuedPulls().length > 0}>
              <View class="gap-1.5">
                <Each of={store.queuedPulls()} key={(pull, index) => `${index}-${pull.nodeId}-${pull.relPath}`}>
                  {(pull) => (
                    <Card testID="ft-queued-pull" class="gap-1">
                      <View class="flex-row items-center gap-2">
                        <Text class="flex-1 min-w-0 text-sm text-foreground">
                          {displayName(pull().relPath)}
                        </Text>
                        <Tag tone="warn">{store.t("transfer.task.state.queued")}</Tag>
                      </View>
                      <Hint>{store.t("transfer.queue.queuedHint")}</Hint>
                    </Card>
                  )}
                </Each>
              </View>
            </If>
          }
          empty={
            <EmptyState
              testID="ft-queue-empty-tasks"
              title={store.t("transfer.task.empty")}
            />
          }
        >
          {(task) => <TaskRow store={store} task={task()} />}
        </List>
        <If when={tab() === "all" && store.receiving().length > 0}>
          <Text class="text-xs text-muted-foreground">{store.t("transfer.queue.receiving")}</Text>
          <View class="gap-1.5">
            <Each of={store.receiving()} key={(task) => task.sessionId}>
              {(task) => <ReceivingRow store={store} task={task()} />}
            </Each>
          </View>
        </If>
      </If>
    </View>
  );
}
