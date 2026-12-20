/**
 * 双端命令适配层
 *
 * 桌面端插件命令面是 `session.* / project.* / run.* / task.* / agent.*`；
 * 移动端插件只提供 `bedcode.*` 消费面（远端 HTTP / 链路命令）。共享页面只
 * 经本适配层调用命令，命令名的端差异收敛在这里：
 *
 * - 桌面：命令名原样透传。
 * - 移动：映射到移动端 manifest 声明的 `bedcode.*` 命令，并把移动端 HTTP
 *   信封 `{ code, message, data }` 归一成桌面命令的返回形状。
 * - 移动端没有等价能力的命令：`supports()` 返回 false，`invoke()` 抛
 *   `PlatformCommandUnavailableError`（fail-visible，不静默吞掉）。
 */
import type { HostBridge } from "../../../../shared/nsh-sdk/index";

/** 移动端 manifest 声明的命令（`apps/bedcode/mobile/plugin.json`）。 */
export const MOBILE_COMMANDS: ReadonlySet<string> = new Set([
  "bedcode.prewarm",
  "bedcode.subscribe",
  "bedcode.unsubscribe",
  "bedcode.unsubscribe-all",
  "bedcode.remove",
  "bedcode.send-input",
  "bedcode.ack-rendered",
  "bedcode.get-state",
  "bedcode.request-pairing",
  "bedcode.verify-pairing-code",
  "bedcode.authenticate-with-qr",
  "bedcode.authenticate-with-biometric",
  "bedcode.list-sessions",
  "bedcode.start-session",
  "bedcode.stop-session",
  "bedcode.remove-session",
  "bedcode.send-http-input",
  "bedcode.list-projects",
  "bedcode.list-runs",
  "bedcode.start-run",
  "bedcode.list-agents",
  "bedcode.tunnel-connect",
  "bedcode.tunnel-close",
  "bedcode.tunnel-status",
  "bedcode.peer-targets",
  "bedcode.forget-peer",
  "bedcode.set-allow-wan",
  "bedcode.task-queue-list",
  "bedcode.task-queue-add",
  "bedcode.task-queue-remove",
  "bedcode.task-queue-cancel",
  "bedcode.task-queue-clear",
  "bedcode.task-queue-update",
  "bedcode.task-queue-reorder",
  "bedcode.task-session-settings",
  "bedcode.task-set-auto-mode",
  "bedcode.task-history-list",
  "bedcode.task-preset-list",
  "bedcode.task-preset-enqueue",
  "bedcode.task-scheduled-list",
  "bedcode.task-scheduled-create",
  "bedcode.task-scheduled-delete",
  "bedcode.task-scheduled-reset",
]);

/** 桌面命令 → 移动端命令。缺失 = 移动端没有该能力。 */
const MOBILE_COMMAND_MAP: Readonly<Record<string, string>> = {
  "project.list": "bedcode.list-projects",
  "run.list": "bedcode.list-runs",
  "run.start": "bedcode.start-run",
  "agent.list-agents": "bedcode.list-agents",
  "session.get": "bedcode.list-sessions",
  "session.close": "bedcode.stop-session",
  "session.subscribe": "bedcode.subscribe",
  "session.unsubscribe": "bedcode.unsubscribe",
  "session.prewarm": "bedcode.prewarm",
  "session.input": "bedcode.send-input",
  "session.output.ack": "bedcode.ack-rendered",
  "task.queue-list": "bedcode.task-queue-list",
  "task.queue-add": "bedcode.task-queue-add",
  "task.queue-remove": "bedcode.task-queue-remove",
  "task.queue-cancel": "bedcode.task-queue-cancel",
  "task.queue-clear": "bedcode.task-queue-clear",
  "task.queue-update": "bedcode.task-queue-update",
  "task.queue-reorder": "bedcode.task-queue-reorder",
  "task.session-settings": "bedcode.task-session-settings",
  "task.set-auto-mode": "bedcode.task-set-auto-mode",
  "task.history-list": "bedcode.task-history-list",
  "task.preset-list": "bedcode.task-preset-list",
  "task.preset-enqueue": "bedcode.task-preset-enqueue",
  "task.scheduled-list": "bedcode.task-scheduled-list",
  "task.scheduled-create": "bedcode.task-scheduled-create",
  "task.scheduled-delete": "bedcode.task-scheduled-delete",
  "task.scheduled-reset": "bedcode.task-scheduled-reset",
};

/** 移动端 HTTP 命令返回的信封。 */
interface MobileEnvelope<T> {
  code?: number;
  message?: string;
  data?: T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object";
}

/** 业务信封 code 非 0 → 抛出带服务端 message 的错误（与旧移动 `ensureCommandOk` 同口径）。 */
function unwrapEnvelope<T>(raw: unknown, command: string): T {
  if (!isRecord(raw)) return raw as T;
  const envelope = raw as MobileEnvelope<T>;
  if (typeof envelope.code === "number" && envelope.code !== 0) {
    throw new Error(envelope.message || `${command} failed (code ${envelope.code})`);
  }
  return (envelope.data ?? undefined) as T;
}

function asArray<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value as T[]) : [];
}

/** 移动端没有对应能力的命令。 */
export class PlatformCommandUnavailableError extends Error {
  readonly command: string;

  constructor(command: string) {
    super(`command not available on this platform: ${command}`);
    this.name = "PlatformCommandUnavailableError";
    this.command = command;
  }
}

export interface CommandAdapter {
  readonly mobile: boolean;
  /** 当前平台是否具备该共享命令的能力。 */
  supports(command: string): boolean;
  /** 调用共享命令；不支持时抛 `PlatformCommandUnavailableError`。 */
  invoke<T = unknown>(command: string, args?: unknown): Promise<T>;
  /** 插件事件订阅（桌面 / 移动共用 HostBridge 的 topic 语义）。 */
  on(topic: string, handler: (data: unknown) => void): () => void;
}

export function createCommandAdapter(bridge: HostBridge, mobile: boolean): CommandAdapter {
  async function invokeDesktop<T>(command: string, args?: unknown): Promise<T> {
    return bridge.appInvoke<T>(command, args ?? {});
  }

  async function invokeMobile<T>(command: string, args?: unknown): Promise<T> {
    // 已经是移动端原生命令（移动专属页面直接使用）→ 原样透传，不做信封归一。
    if (command.startsWith("bedcode.")) {
      return bridge.appInvoke<T>(command, args ?? {});
    }
    const mapped = MOBILE_COMMAND_MAP[command];
    if (!mapped) throw new PlatformCommandUnavailableError(command);
    const raw = await bridge.appInvoke<unknown>(mapped, args ?? {});
    return normalizeMobileResult<T>(command, raw, args);
  }

  return {
    mobile,
    supports(command: string): boolean {
      return !mobile || command.startsWith("bedcode.") || !!MOBILE_COMMAND_MAP[command];
    },
    invoke<T = unknown>(command: string, args?: unknown): Promise<T> {
      return mobile ? invokeMobile<T>(command, args) : invokeDesktop<T>(command, args);
    },
    on(topic: string, handler: (data: unknown) => void): () => void {
      return bridge.onPluginEvent(topic, handler);
    },
  };
}

/**
 * 移动端命令返回形状 → 共享域 store 期望的桌面形状。
 *
 * 只做字段搬运，不做业务推导：项目 / 运行 / Agent 列表从 HTTP `data` 解包；
 * `session.get` 在会话列表中按 id 取一条；其余命令原样返回。
 */
function normalizeMobileResult<T>(command: string, raw: unknown, args: unknown): T {
  switch (command) {
    case "project.list": {
      const data = unwrapEnvelope<{ projects?: unknown[] }>(raw, command);
      return { projects: asArray(data?.projects) } as T;
    }
    case "run.list": {
      const data = unwrapEnvelope<{ runs?: unknown[] }>(raw, command);
      return { runs: asArray(data?.runs) } as T;
    }
    case "agent.list-agents": {
      const data = unwrapEnvelope<{ agents?: unknown[] }>(raw, command);
      return { agents: asArray(data?.agents) } as T;
    }
    case "run.start": {
      const data = unwrapEnvelope<Record<string, unknown>>(raw, command);
      return (data ?? null) as T;
    }
    case "session.get": {
      const data = unwrapEnvelope<{ sessions?: unknown[] }>(raw, command);
      const sessions = asArray<Record<string, unknown>>(data?.sessions);
      const sessionId = (args as { sessionId?: unknown } | null)?.sessionId;
      const wanted = sessions.find((session) => session.id === sessionId);
      return (wanted ?? null) as T;
    }
    case "session.close": {
      return unwrapEnvelope<T>(raw, command);
    }
    default:
      return unwrapEnvelope<T>(raw, command);
  }
}