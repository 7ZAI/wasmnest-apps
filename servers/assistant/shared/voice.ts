/**
 * 助手语音输入前端适配（桌面 · NSH 版）
 *
 * 采集、录音上限、实时文本与终态判定都在插件与语音服务的流式链路；本模块只发
 * 用户动作命令、按 100ms 周期拉取实时文本、订阅后端 `voice:state` 事件，并维护
 * 「识别结果文本」。结果由输入区在终态变化时填入输入框（可编辑、不自动发送）。
 */
import { signal, type Accessor, type Signal } from "nsh";
import {
  ASSISTANT_VOICE_CANCEL_COMMAND,
  ASSISTANT_VOICE_PREVIEW_COMMAND,
  ASSISTANT_VOICE_RETRY_COMMAND,
  ASSISTANT_VOICE_START_COMMAND,
  ASSISTANT_VOICE_STATE_EVENT,
  ASSISTANT_VOICE_STATUS_COMMAND,
  ASSISTANT_VOICE_STOP_COMMAND,
  type AssistantInvoke,
  type VoicePhase,
  type VoiceView,
} from "./types";
import type { AssistantEventSource } from "./env";

/** 实时文本拉取周期：首字可见目标 ≤ 800 ms。 */
export const PREVIEW_INTERVAL_MS = 100;

/** 转写终态轮询周期：事件推送为主，轮询只做事件丢失时的兜底。 */
export const RESULT_POLL_INTERVAL_MS = 300;

export type { VoicePhase, VoiceView };

export interface VoiceInputOptions {
  invoke: AssistantInvoke;
  /** 插件事件面（`bridge.onPluginEvent` 包装）；缺省时仅靠轮询推进 */
  events?: AssistantEventSource;
  /** 稳定错误码 + 后端技术明细（调用方负责本地化） */
  onError: (code: string, message: string, errorKind?: string | null) => void;
  /** 正常收尾但没有识别到语音 */
  onNoSpeech?: () => void;
}

export interface VoiceInputController {
  phase: Accessor<VoicePhase>;
  /** 后端视图里的已录秒数（1 Hz 事件驱动，不做本地业务计时） */
  elapsedSeconds: Accessor<number>;
  audioBytes: Accessor<number>;
  view: Accessor<VoiceView | null>;
  /** 录音中的整段实时文本（已定稿 + 未定稿） */
  partialText: Accessor<string>;
  /** 终态识别结果（completed 的最终文本 / failed 保留的已识别文本；可空串） */
  resultText: Accessor<string>;
  /** 失败会话是否可用服务侧音频缓存重试 */
  retryable: Accessor<boolean>;
  toggle: () => Promise<void>;
  cancel: () => Promise<void>;
  refresh: () => Promise<void>;
  retry: () => Promise<void>;
  dispose: () => void;
}

const TERMINAL_PHASES: ReadonlySet<VoicePhase> = new Set([
  "completed",
  "failed",
  "cancelled",
]);

export class VoiceCommandError extends Error {
  code: string;
  kind: string | null;

  constructor(code: string, message: string, kind: string | null = null) {
    super(message);
    this.name = "VoiceCommandError";
    this.code = code;
    this.kind = kind;
  }
}

function normalizePhase(value: unknown): VoicePhase | null {
  if (typeof value !== "string") return null;
  if (
    value === "idle" ||
    value === "starting" ||
    value === "recording" ||
    value === "transcribing" ||
    value === "completed" ||
    value === "failed" ||
    value === "cancelled"
  ) {
    return value;
  }
  return "idle";
}

export function asVoiceView(value: unknown): VoiceView | null {
  if (!value || typeof value !== "object") return null;
  const view = value as VoiceView;
  const phase = normalizePhase(view.phase);
  if (!phase) return null;
  return { ...view, phase };
}

function failureOf(error: unknown): VoiceCommandError {
  if (error instanceof VoiceCommandError) return error;
  if (error instanceof Error) {
    const text = error.message || "voice-failed";
    const separator = text.indexOf(":");
    const head = separator > 0 ? text.slice(0, separator).trim() : text;
    if (head.startsWith("voice-") || head === "replay-unavailable") {
      return new VoiceCommandError(head, text);
    }
    return new VoiceCommandError("voice-failed", text);
  }
  if (typeof error === "string") {
    const separator = error.indexOf(":");
    const head = separator > 0 ? error.slice(0, separator).trim() : error;
    return new VoiceCommandError(
      head.startsWith("voice-") || head === "replay-unavailable" ? head : "voice-failed",
      error,
    );
  }
  return new VoiceCommandError("voice-failed", String(error));
}

function assertVoiceOk<
  T extends { ok?: boolean; code?: string | null; message?: string | null },
>(result: T): T {
  if (result && result.ok === false) {
    const code = result.code || "voice-failed";
    throw new VoiceCommandError(code, result.message || code);
  }
  return result;
}

function trimmed(value: string | null | undefined): string {
  return (value ?? "").trim();
}

/** 稳定错误码 → i18n 键（`assistant.voice.error.*`）。 */
const CODE_MESSAGE_KEYS: Record<string, string> = {
  "voice-already-recording": "assistant.voice.error.alreadyRecording",
  "voice-not-recording": "assistant.voice.error.notRecording",
  "voice-service-not-ready": "assistant.voice.error.serviceNotReady",
  "voice-service-unavailable": "assistant.voice.error.serviceUnavailable",
  "voice-result-timeout": "assistant.voice.error.resultTimeout",
  "voice-job-failed": "assistant.voice.error.jobFailed",
  "voice-wait-unsupported": "assistant.voice.error.waitUnsupported",
  "voice-not-retryable": "assistant.voice.error.notRetryable",
  "replay-unavailable": "assistant.voice.error.replayUnavailable",
  "voice-mic-permission": "assistant.voice.error.micPermission",
  "voice-mic-unavailable": "assistant.voice.error.micUnavailable",
  "voice-mic-unsupported": "assistant.voice.error.micUnsupported",
  "voice-mic-failed": "assistant.voice.error.micFailed",
  "voice-no-audio": "assistant.voice.error.noSpeech",
};

/** 语音服务错误分类 → i18n 键（比 code 更具体，优先采用）。 */
const KIND_MESSAGE_KEYS: Record<string, string> = {
  "auth-failed": "assistant.voice.error.kind.authFailed",
  "rate-limited": "assistant.voice.error.kind.rateLimited",
  network: "assistant.voice.error.kind.network",
  "provider-error": "assistant.voice.error.kind.providerError",
  "protocol-mismatch": "assistant.voice.error.kind.protocolMismatch",
  "provider-not-configured": "assistant.voice.error.kind.providerNotConfigured",
  "clock-unavailable": "assistant.voice.error.kind.clockUnavailable",
  "capture-not-running": "assistant.voice.error.kind.captureNotRunning",
};

/** 语音失败 → 用户文案：服务分类优先，其次错误码，兜底通用语 + 技术明细。 */
export function formatVoiceError(
  code: string,
  message: string,
  errorKind: string | null | undefined,
  t: (key: string) => string,
): string {
  const kindKey = errorKind ? KIND_MESSAGE_KEYS[errorKind] : undefined;
  const key = kindKey ?? CODE_MESSAGE_KEYS[code];
  return key ? t(key) : `${t("assistant.voice.error.fallback")}${message ? `：${message}` : ""}`;
}

export function createVoiceInput(options: VoiceInputOptions): VoiceInputController {
  const phase: Signal<VoicePhase> = signal<VoicePhase>("idle");
  const elapsedSeconds = signal(0);
  const audioBytes = signal(0);
  const view = signal<VoiceView | null>(null);
  const partialText = signal("");
  const resultText = signal("");
  const retryable = signal(false);

  let disposed = false;
  let emittedErrorKey = "";
  let previewTimer: ReturnType<typeof setInterval> | null = null;
  let previewPending = false;
  let resultTimer: ReturnType<typeof setInterval> | null = null;
  let resultPending = false;
  let lastSeq = 0;

  function clearPreviewTimer(): void {
    if (previewTimer !== null) {
      clearInterval(previewTimer);
      previewTimer = null;
    }
  }

  function clearResultTimer(): void {
    if (resultTimer !== null) {
      clearInterval(resultTimer);
      resultTimer = null;
    }
  }

  function clearTimers(): void {
    clearPreviewTimer();
    clearResultTimer();
  }

  async function pollResult(): Promise<void> {
    if (resultPending) return;
    if (phase() !== "transcribing" && phase() !== "starting") return;
    resultPending = true;
    try {
      const result = assertVoiceOk(
        await options.invoke<VoiceView>(ASSISTANT_VOICE_STATUS_COMMAND, {}),
      );
      if (disposed) return;
      const next = asVoiceView(result);
      if (next) apply(next);
    } catch {
      // 状态查询失败交由后端 tick 与事件继续推进；下一次轮询仍会重试
    } finally {
      resultPending = false;
    }
  }

  function startResultTimer(): void {
    clearResultTimer();
    resultTimer = setInterval(() => {
      void pollResult();
    }, RESULT_POLL_INTERVAL_MS);
  }

  function resultOf(next: VoiceView): string {
    return trimmed(next.text) || trimmed(next.partialText) || trimmed(next.committedText) || "";
  }

  function apply(next: VoiceView): VoicePhase {
    const nextPhase = normalizePhase(next.phase);
    if (!nextPhase) return phase();

    const seq = next.seq;
    const seqExempt =
      nextPhase === "idle" ||
      nextPhase === "completed" ||
      nextPhase === "failed" ||
      nextPhase === "cancelled";
    if (!seqExempt && seq !== undefined && seq < lastSeq) return phase();
    if (seq !== undefined) lastSeq = Math.max(lastSeq, seq);

    const previousPhase = phase();
    view.set(next);
    phase.set(nextPhase);
    elapsedSeconds.set(Math.max(0, Math.floor((next.elapsedMs ?? 0) / 1000)));
    audioBytes.set(Math.max(0, next.audioBytes ?? 0));
    retryable.set(next.retryable === true);

    if (next.partialText !== undefined) partialText.set(next.partialText ?? "");

    if (nextPhase === "recording") {
      if (previousPhase !== "recording") startPreviewTimer();
    } else {
      clearPreviewTimer();
    }
    if (nextPhase === "transcribing") {
      if (previousPhase !== "transcribing") startResultTimer();
    } else if (nextPhase !== "starting") {
      clearResultTimer();
    }

    if (nextPhase === "completed") {
      clearTimers();
      resultText.set(resultOf(next));
      if (!resultText() && next.noSpeech) options.onNoSpeech?.();
      return nextPhase;
    }

    if (nextPhase === "failed") {
      clearTimers();
      const code = next.code || "voice-failed";
      const message = next.message || code;
      const key = `${code}|${message}`;
      if (key !== emittedErrorKey) {
        emittedErrorKey = key;
        options.onError(code, message, next.errorKind ?? null);
      }
      resultText.set(resultOf(next));
      return nextPhase;
    }

    if (nextPhase === "cancelled" || nextPhase === "idle") {
      clearTimers();
      if (previousPhase !== "idle") {
        partialText.set("");
        resultText.set("");
      }
    }
    return nextPhase;
  }

  function fail(error: unknown): void {
    const failure = failureOf(error);
    clearTimers();
    phase.set("idle");
    elapsedSeconds.set(0);
    audioBytes.set(0);
    options.onError(failure.code, failure.message, failure.kind);
  }

  async function preview(): Promise<void> {
    if (previewPending || phase() !== "recording") return;
    previewPending = true;
    try {
      const result = assertVoiceOk(
        await options.invoke<VoiceView>(ASSISTANT_VOICE_PREVIEW_COMMAND),
      );
      if (disposed) return;
      apply(result);
    } catch {
      if (disposed) return;
      clearPreviewTimer();
      await refresh();
    } finally {
      previewPending = false;
    }
  }

  function startPreviewTimer(): void {
    clearPreviewTimer();
    previewTimer = setInterval(() => {
      void preview();
    }, PREVIEW_INTERVAL_MS);
  }

  async function start(): Promise<void> {
    if (phase() !== "idle" && !TERMINAL_PHASES.has(phase())) return;
    phase.set("starting");
    resultText.set("");
    retryable.set(false);
    lastSeq = 0;
    partialText.set("");
    try {
      const result = assertVoiceOk(
        await options.invoke<VoiceView>(ASSISTANT_VOICE_START_COMMAND, {}),
      );
      if (disposed) return;
      apply(result);
    } catch (error) {
      if (!disposed) fail(error);
    }
  }

  async function retry(): Promise<void> {
    if (phase() !== "failed" || view()?.retryable !== true) return;
    resultText.set("");
    try {
      const result = assertVoiceOk(
        await options.invoke<VoiceView>(ASSISTANT_VOICE_RETRY_COMMAND, {}),
      );
      if (disposed) return;
      const applied = apply(result);
      if (applied === "transcribing") startResultTimer();
    } catch (error) {
      if (disposed) return;
      const failure = failureOf(error);
      options.onError(failure.code, failure.message, failure.kind);
    }
  }

  async function stop(): Promise<void> {
    if (phase() !== "recording") return;
    clearPreviewTimer();
    phase.set("transcribing");
    try {
      const result = assertVoiceOk(
        await options.invoke<VoiceView>(ASSISTANT_VOICE_STOP_COMMAND, {}),
      );
      if (disposed) return;
      const applied = apply(result);
      if (applied === "transcribing" || applied === "starting") startResultTimer();
    } catch (error) {
      if (!disposed) fail(error);
    }
  }

  async function toggle(): Promise<void> {
    if (phase() === "recording") {
      await stop();
      return;
    }
    if (phase() === "starting" || phase() === "transcribing") {
      await cancel();
      return;
    }
    if (phase() === "idle" || TERMINAL_PHASES.has(phase())) {
      await start();
    }
  }

  async function cancel(): Promise<void> {
    clearTimers();
    phase.set("idle");
    elapsedSeconds.set(0);
    audioBytes.set(0);
    partialText.set("");
    resultText.set("");
    try {
      await options.invoke(ASSISTANT_VOICE_CANCEL_COMMAND, {});
    } catch {
      // 取消是清理路径：后端没有在录时无需打扰用户
    }
  }

  async function refresh(): Promise<void> {
    if (TERMINAL_PHASES.has(phase())) return;
    try {
      const result = assertVoiceOk(
        await options.invoke<VoiceView>(ASSISTANT_VOICE_STATUS_COMMAND, {}),
      );
      if (disposed) return;
      const next = asVoiceView(result);
      if (!next) return;
      apply(next);
    } catch {
      // 挂载对齐失败不改变可用性；下一次用户动作会重新取权威状态
    }
  }

  const unsubscribe = options.events?.on(ASSISTANT_VOICE_STATE_EVENT, (payload) => {
    if (disposed) return;
    const next = asVoiceView(payload);
    if (next) apply(next);
  });
  void refresh();

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    clearTimers();
    unsubscribe?.();
    if (phase() === "recording" || phase() === "starting" || phase() === "transcribing") {
      void options.invoke(ASSISTANT_VOICE_CANCEL_COMMAND, {}).catch(() => undefined);
    }
  }

  return {
    phase,
    elapsedSeconds,
    audioBytes,
    view,
    partialText,
    resultText,
    retryable,
    toggle,
    cancel,
    refresh,
    retry,
    dispose,
  };
}
