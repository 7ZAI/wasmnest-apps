/**
 * 任务队列 / 定时任务 / 任务历史域共享 store。
 *
 * 队列按会话（运行）维度取数；`task:*` 事件只做刷新信号，命令返回仍是状态真源。
 */
import { signal } from "nsh";
import { describeHostError, type HostBridge } from "../../../../shared/nsh-sdk/index";
import type { Translate } from "../i18n";
import type { CommandAdapter } from "../platform/commands";

export interface QueueItem {
  id: string;
  session_id?: string;
  prompt: string;
  position: number;
  status: string;
  source?: string;
  created_at: string;
}

export interface TaskPreset {
  id: string;
  prompt: string;
  created_at: string;
}

export interface TaskHistoryRecord {
  id: string;
  description: string | null;
  status: string;
  agent: string | null;
  source: string | null;
  session_id: string | null;
  working_dir: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
}

export interface ScheduledJob {
  id: string;
  name: string;
  project_id: string;
  agent_id: string;
  config_id: string;
  trigger_at: string;
  prompts: string | string[];
  status: string;
  session_id: string | null;
  created_at: string;
  executed_at: string | null;
  error: string | null;
}

export interface TaskSessionSettings {
  auto_execute?: boolean;
  auto_answer?: boolean;
  [key: string]: unknown;
}

function taskPrompts(value: string | string[] | null | undefined): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value !== "string" || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === "string");
    }
  } catch {
    // 逗号分隔的旧值按单条处理
  }
  return [value];
}

export interface TasksStoreOptions {
  bridge: HostBridge;
  commands: CommandAdapter;
  t: Translate;
}

export function createTasksStore({ bridge, commands, t }: TasksStoreOptions) {
  const sessionId = signal("");
  const queue = signal<QueueItem[]>([]);
  const activeTask = signal<QueueItem | null>(null);
  const presets = signal<TaskPreset[]>([]);
  const history = signal<TaskHistoryRecord[]>([]);
  const historyTotal = signal(0);
  const scheduled = signal<ScheduledJob[]>([]);
  const autoExecute = signal(false);
  const autoAnswer = signal(false);
  const loading = signal(false);
  const error = signal<string | null>(null);

  async function loadQueue(target = sessionId()): Promise<void> {
    if (!target) {
      queue.set([]);
      activeTask.set(null);
      return;
    }
    try {
      const raw = await commands.invoke<{ tasks?: QueueItem[]; active_task?: QueueItem | null }>(
        "task.queue-list",
        { session_id: target },
      );
      queue.set(Array.isArray(raw?.tasks) ? raw.tasks! : []);
      activeTask.set(raw?.active_task ?? null);
    } catch (e) {
      queue.set([]);
      activeTask.set(null);
      error.set(describeHostError(e));
    }
  }

  async function loadSettings(target = sessionId()): Promise<void> {
    if (!target) return;
    try {
      const raw = await commands.invoke<Partial<TaskSessionSettings>>(
        "task.session-settings",
        { session_id: target },
      );
      autoExecute.set(raw?.auto_execute === true);
      autoAnswer.set(raw?.auto_answer === true);
    } catch (e) {
      console.warn("[BedCode] task.session-settings failed", e);
    }
  }

  async function loadHistory(target = sessionId(), offset = 0, limit = 50): Promise<void> {
    try {
      const raw = await commands.invoke<{
        tasks?: TaskHistoryRecord[];
        total?: number;
      }>("task.history-list", { session_id: target || undefined, offset, limit });
      history.set(Array.isArray(raw?.tasks) ? raw.tasks! : []);
      historyTotal.set(typeof raw?.total === "number" ? raw.total : 0);
    } catch (e) {
      history.set([]);
      historyTotal.set(0);
      error.set(describeHostError(e));
    }
  }

  async function loadPresets(): Promise<void> {
    try {
      const raw = await commands.invoke<{ presets?: TaskPreset[] }>("task.preset-list", {});
      presets.set(Array.isArray(raw?.presets) ? raw.presets! : []);
    } catch (e) {
      console.warn("[BedCode] task.preset-list failed", e);
    }
  }

  async function loadScheduled(): Promise<void> {
    try {
      const raw = await commands.invoke<{ jobs?: ScheduledJob[] }>("task.scheduled-list", {});
      scheduled.set(Array.isArray(raw?.jobs) ? raw.jobs! : []);
    } catch (e) {
      scheduled.set([]);
      error.set(describeHostError(e));
    }
  }

  async function loadAll(target: string): Promise<void> {
    sessionId.set(target);
    loading.set(true);
    error.set(null);
    try {
      await Promise.all([
        loadQueue(target),
        loadSettings(target),
        loadHistory(target),
        loadPresets(),
        loadScheduled(),
      ]);
    } finally {
      loading.set(false);
    }
  }

  async function addTask(prompt: string): Promise<{ ok: boolean; error?: string }> {
    const target = sessionId();
    if (!target) return { ok: false, error: t("task.noSession") };
    if (!prompt.trim()) return { ok: false, error: t("task.promptRequired") };
    try {
      await commands.invoke("task.queue-add", { session_id: target, prompt: prompt.trim() });
      await loadQueue();
      return { ok: true };
    } catch (e) {
      console.error("[BedCode] task.queue-add failed", e);
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function removeTask(taskId: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await commands.invoke("task.queue-remove", { session_id: sessionId(), task_id: taskId });
      await loadQueue();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function cancelTask(taskId: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await commands.invoke("task.queue-cancel", { session_id: sessionId(), task_id: taskId });
      await loadQueue();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function clearQueue(): Promise<{ ok: boolean; error?: string }> {
    try {
      await commands.invoke("task.queue-clear", { session_id: sessionId() });
      await loadQueue();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function updateTask(taskId: string, prompt: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await commands.invoke("task.queue-update", {
        session_id: sessionId(),
        task_id: taskId,
        prompt,
      });
      await loadQueue();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function moveTask(taskId: string, direction: -1 | 1): Promise<void> {
    const current = queue().map((item) => item.id);
    const index = current.indexOf(taskId);
    if (index < 0) return;
    const target = index + direction;
    if (target < 0 || target >= current.length) return;
    const next = [...current];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved!);
    try {
      await commands.invoke("task.queue-reorder", {
        session_id: sessionId(),
        task_ids: next,
      });
      await loadQueue();
    } catch (e) {
      error.set(describeHostError(e));
    }
  }

  async function setAuto(mode: "execute" | "answer", value: boolean): Promise<void> {
    try {
      await commands.invoke("task.set-auto-mode", {
        session_id: sessionId(),
        ...(mode === "execute" ? { auto_execute: value } : { auto_answer: value }),
      });
      if (mode === "execute") autoExecute.set(value);
      else autoAnswer.set(value);
    } catch (e) {
      error.set(describeHostError(e));
    }
  }

  async function enqueuePreset(presetId: string): Promise<void> {
    try {
      await commands.invoke("task.preset-enqueue", {
        session_id: sessionId(),
        preset_id: presetId,
      });
      await loadQueue();
    } catch (e) {
      error.set(describeHostError(e));
    }
  }

  async function createScheduled(input: {
    name: string;
    projectId: string;
    agentId: string;
    triggerAt: string;
    prompts: string[];
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      await commands.invoke("task.scheduled-create", {
        name: input.name,
        project_id: input.projectId,
        agent_id: input.agentId,
        trigger_at: input.triggerAt,
        prompts: input.prompts,
      });
      await loadScheduled();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function deleteScheduled(jobId: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await commands.invoke("task.scheduled-delete", { job_id: jobId });
      await loadScheduled();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: describeHostError(e) };
    }
  }

  async function resetScheduled(jobId: string): Promise<{ ok: boolean; error?: string }> {
    try {
      await commands.invoke("task.scheduled-reset", { job_id: jobId });
      await loadScheduled();
      return { ok: true };
    } catch (e) {
      return { ok: false, error: describeHostError(e) };
    }
  }

  return {
    bridge,
    t,
    sessionId,
    queue,
    activeTask,
    presets,
    history,
    historyTotal,
    scheduled,
    autoExecute,
    autoAnswer,
    loading,
    error,
    loadAll,
    loadQueue,
    loadHistory,
    loadScheduled,
    loadPresets,
    addTask,
    removeTask,
    cancelTask,
    clearQueue,
    updateTask,
    moveTask,
    setAuto,
    enqueuePreset,
    createScheduled,
    deleteScheduled,
    resetScheduled,
    taskPrompts,
  };
}

export type TasksStore = ReturnType<typeof createTasksStore>;