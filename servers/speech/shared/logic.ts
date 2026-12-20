/**
 * Speech 共享纯逻辑：表单/回执归一、错误分类、格式化、凭据密钥解析、分享导入补丁。
 */
import {
  DEFAULT_FORM,
  XFYUN_DEFAULT_ENDPOINT,
  applyProviderChange,
  buildPatch,
  formFromSettings,
  type Provider,
  type SettingsForm,
  type SpeechSettings,
} from "./form";
import {
  endpointProblem,
  validateApiKey,
  validateDraft,
  validateXfyunApiKey,
  validateXfyunAppId,
  type SpeechDraft,
} from "./validation";
import type { SpeechRemoteShare } from "./speechShare";

export type PlatformMode = "desktop" | "mobile";

export interface ChannelProbe {
  channel: "remote";
  available: boolean;
  reason?: string | null;
  provider?: string;
  readiness?: string;
  credentials?: { appId: boolean; apiKey: boolean };
  clockOk?: boolean;
  lastError?: string | null;
}

export interface ServiceError {
  kind: string;
  message: string;
}

export interface RecordEntry {
  id: string;
  createdAt: number;
  channel: string;
  provider?: string | null;
  modelId: string;
  language?: string | null;
  audioBytes: number;
  textChars: number;
  elapsedMs: number;
  errorKind?: string | null;
  callerTag?: string | null;
}

export interface NormalizedSpeechView {
  settings: SpeechSettings;
  hasKey: boolean;
  hasAppId: boolean;
  hasApiKey: boolean;
  readiness: string;
  readinessReasons: string[];
  credentialState: "set" | "unset" | "unreadable";
}

export interface JobView {
  jobId: string;
  state: "running" | "completed" | "failed" | "cancelled" | string;
  channel: "remote";
  provider?: string | null;
  modelId: string;
  language?: string | null;
  text?: string | null;
  partialText?: string | null;
  committedText?: string | null;
  tentativeText?: string | null;
  seq?: number;
  retryable?: boolean;
  replayAvailable?: boolean;
  noSpeech?: boolean;
  sessionState?: string | null;
  error?: { kind: string; message: string } | null;
  elapsedMs?: number;
  audioBytes?: number;
}

export interface CaptureState {
  bytes: number;
  level: number | null;
  truncated: boolean;
  provider: Provider | null;
  sessionState: string;
  partialText: string;
  committedText: string;
  tentativeText: string;
  seq: number;
  noSpeech: boolean;
  error: { kind: string; message: string } | null;
}

export const PULL_INTERVAL_MS = 100;
export const JOB_POLL_INTERVAL_MS = 600;
export const SHARE_VISIBLE_SECONDS = 60;
export const CREDENTIAL_KEY_STORAGE = "speech.credential-key.v1";

export const SPEECH_ERROR_KINDS = [
  "audio-too-large",
  "audio-invalid",
  "audio-unsupported-local",
  "no-channel",
  "invalid-settings",
  "provider-not-configured",
  "auth-failed",
  "rate-limited",
  "provider-error",
  "protocol-mismatch",
  "network",
  "internal",
  "local-unavailable-on-mobile",
  "provider-unsupported-on-mobile",
  "egress-denied",
  "clock-unavailable",
] as const;

export function isKnownErrorKind(kind: string): boolean {
  return (SPEECH_ERROR_KINDS as readonly string[]).includes(kind) || kind === "no-speech";
}

export function errorMessageKey(kind: string): string {
  return `errors.${isKnownErrorKind(kind) ? kind : "unknown"}`;
}

export function isNoSpeech(kind?: string | null): boolean {
  return kind === "no-speech";
}

export function classifyServiceError(value: unknown): ServiceError {
  if (typeof value === "string") {
    const head = value.split(":")[0]?.trim() ?? "";
    return { kind: isKnownErrorKind(head) ? head : "internal", message: value };
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.kind === "string") {
      return {
        kind: record.kind,
        message: typeof record.message === "string" ? record.message : "",
      };
    }
    const message = typeof record.message === "string" ? record.message : String(value);
    const head = message.split(":")[0]?.trim() ?? "";
    return { kind: isKnownErrorKind(head) ? head : "internal", message };
  }
  return { kind: "internal", message: String(value ?? "") };
}

export function failureOf(raw: unknown): ServiceError | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  if (record.ok !== false) return null;
  if (record.error && typeof record.error === "object") {
    return classifyServiceError(record.error);
  }
  return { kind: "internal", message: "command returned ok=false" };
}

export function normalizeProvider(provider: string | undefined | null): Provider {
  if (provider === "xfyun-rtasr" || provider === "xfyun-iat" || provider === "xfyun") {
    return "xfyun-rtasr";
  }
  return "openai";
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 把桌面 / 移动 `speech.settings-get` 回执归一为同一形状。 */
export function normalizeSettingsView(
  raw: unknown,
  desktop: boolean,
): NormalizedSpeechView | null {
  if (!isRecord(raw)) return null;
  if (raw.ok === false) return null;
  if (!isRecord(raw.settings)) return null;
  const settingsRaw = raw.settings as Record<string, unknown>;
  if (!isRecord(settingsRaw.remote)) return null;
  const remote = settingsRaw.remote as Record<string, unknown>;
  const normalizedRemote = {
    ...remote,
    provider: normalizeProvider(typeof remote.provider === "string" ? remote.provider : null),
    endpoint: typeof remote.endpoint === "string" ? remote.endpoint : "",
    adapter: typeof remote.adapter === "string" ? remote.adapter : "openai-compatible",
    model: typeof remote.model === "string" ? remote.model : "",
    language: typeof remote.language === "string" ? remote.language : "auto",
    contextPrompt: typeof remote.contextPrompt === "string" ? remote.contextPrompt : "",
    allowInsecure: remote.allowInsecure === true,
  } as unknown as SpeechSettings["remote"];
  const settings: SpeechSettings = { remote: normalizedRemote };
  if (desktop) {
    return {
      settings,
      hasKey: raw.hasKey === true,
      hasAppId: raw.hasAppId === true,
      hasApiKey: raw.hasApiKey === true,
      readiness: "unknown",
      readinessReasons: [],
      credentialState: raw.hasAppId === true || raw.hasApiKey === true ? "set" : "unset",
    };
  }
  const credentialState =
    raw.credentialState === "set" || raw.credentialState === "unreadable"
      ? raw.credentialState
      : "unset";
  let readiness = "not-configured";
  let reasons: string[] = [];
  const rawReadiness = raw.readiness;
  if (isRecord(rawReadiness)) {
    reasons = Array.isArray(rawReadiness.reasons)
      ? (rawReadiness.reasons as unknown[]).filter((item): item is string => typeof item === "string")
      : [];
    if (rawReadiness.ready === true) readiness = "ready";
    else if (reasons.includes("credential-unreadable")) readiness = "credential-unreadable";
    else if (reasons.includes("no-credential")) readiness = "missing-credentials";
    else if (reasons.includes("not-enabled")) readiness = "not-enabled";
    else readiness = "not-configured";
  } else if (typeof rawReadiness === "string") {
    readiness = rawReadiness;
  }
  return {
    settings,
    hasKey: credentialState === "set",
    hasAppId: credentialState === "set",
    hasApiKey: credentialState === "set",
    readiness,
    readinessReasons: reasons,
    credentialState,
  };
}

/** 桌面 `channels-probe` 的渠道数组；移动端返回 null（用 readiness 更新视图）。 */
export function normalizeChannels(raw: unknown): ChannelProbe[] | null {
  if (!isRecord(raw)) return null;
  if (raw.ok === false) return null;
  if (!Array.isArray(raw.channels)) return null;
  return (raw.channels as ChannelProbe[]).filter(
    (item) => isRecord(item) && item.channel === "remote",
  );
}

export function normalizeRecords(raw: unknown): RecordEntry[] | null {
  if (!Array.isArray(raw)) return null;
  return (raw as Record<string, unknown>[]).map((item) => ({
    id: typeof item.id === "string" ? item.id : "",
    createdAt: typeof item.createdAt === "number" ? item.createdAt : 0,
    channel: typeof item.channel === "string" ? item.channel : "remote",
    provider: typeof item.provider === "string" ? item.provider : null,
    modelId: typeof item.modelId === "string" ? item.modelId : "",
    language: typeof item.language === "string" ? item.language : null,
    audioBytes: typeof item.audioBytes === "number" ? item.audioBytes : 0,
    textChars: typeof item.textChars === "number" ? item.textChars : 0,
    elapsedMs: typeof item.elapsedMs === "number" ? item.elapsedMs : 0,
    errorKind: typeof item.errorKind === "string" ? item.errorKind : null,
    callerTag:
      typeof item.callerTag === "string"
        ? item.callerTag
        : typeof item.caller === "string"
          ? item.caller
          : null,
  }));
}

export function buildFormDraft(form: SettingsForm): SpeechDraft {
  return {
    enabled: form.remoteEnabled,
    provider: form.provider === "xfyun-rtasr" ? "xfyun-rtasr" : "openai-compatible",
    adapter: form.adapter,
    endpoint: form.endpoint,
    model: form.remoteModel,
    language: form.remoteLanguage,
    xfyunLanguage: form.xfyunLanguage,
    contextPrompt: form.contextPrompt,
    allowInsecure: form.allowInsecure,
  };
}

/** 移动端前置校验：草稿校验 + 凭据完整性/长度；返回 i18n key（null = 通过）。 */
export function validateMobileForm(
  form: SettingsForm,
  stored: { hasKey: boolean; hasAppId: boolean; hasApiKey: boolean },
): string | null {
  const issues = validateDraft(buildFormDraft(form));
  if (issues.length > 0) return issues[0].key;
  if (!form.remoteEnabled) return null;
  if (form.provider === "xfyun-rtasr") {
    const appId = form.xfyunAppId.trim();
    const apiKey = form.xfyunApiKey.trim();
    if (form.clearXfyunAppId || (!stored.hasAppId && !appId)) {
      return "validation.xfyunCredentialsRequired";
    }
    if (form.clearXfyunApiKey || (!stored.hasApiKey && !apiKey)) {
      return "validation.xfyunCredentialsRequired";
    }
    const appIdIssue = validateXfyunAppId(appId);
    if (appIdIssue) return appIdIssue;
    const keyIssue = validateXfyunApiKey(apiKey);
    if (keyIssue) return keyIssue;
    return null;
  }
  const apiKey = form.apiKey.trim();
  if (form.clearKey || (!stored.hasKey && !apiKey)) return "validation.apiKeyRequired";
  const issue = validateApiKey(apiKey);
  return issue;
}

/** 移动端 settings-set 补丁（含凭据写入意图与 nonce）。 */
export function buildMobilePatch(
  form: SettingsForm,
  randomHex: (bytes: number) => string,
): Record<string, unknown> {
  const xfyun = form.provider === "xfyun-rtasr";
  const patch: Record<string, unknown> = {
    remote: {
      enabled: form.remoteEnabled,
      provider: xfyun ? "xfyun-rtasr" : "openai-compatible",
      adapter: form.adapter || "openai-compatible",
      endpoint: form.endpoint.trim(),
      model: form.remoteModel.trim(),
      language: form.remoteLanguage,
      contextPrompt: form.contextPrompt.trim(),
      xfyun: { language: form.xfyunLanguage },
    },
    allowInsecure: form.allowInsecure,
  };
  if (form.clearKey) {
    patch.apiKey = "";
  } else if (!xfyun && form.apiKey.trim()) {
    patch.apiKey = form.apiKey.trim();
    patch.apiKeyNonce = randomHex(24);
  }
  const creds: Record<string, unknown> = {};
  if (form.clearXfyunAppId) creds.appId = "";
  else if (xfyun && form.xfyunAppId.trim()) {
    creds.appId = form.xfyunAppId.trim();
    creds.appIdNonce = randomHex(24);
  }
  if (form.clearXfyunApiKey) creds.apiKey = "";
  else if (xfyun && form.xfyunApiKey.trim()) {
    creds.apiKey = form.xfyunApiKey.trim();
    creds.apiKeyNonce = randomHex(24);
  }
  if (Object.keys(creds).length > 0) patch.xfyun = creds;
  return patch;
}

/** 桌面端 settings-set 补丁（保持既有字段与语义）。 */
export function buildDesktopPatch(form: SettingsForm): Record<string, unknown> {
  return buildPatch(form);
}

/** 导入分享载荷 → 移动端 settings-set 补丁（含凭据 nonce）。 */
export function buildShareSavePatch(
  share: SpeechRemoteShare,
  randomHex: (bytes: number) => string,
): Record<string, unknown> {
  const xfyun = share.provider === "xfyun-rtasr";
  const patch: Record<string, unknown> = {
    remote: {
      enabled: true,
      provider: share.provider,
      adapter: share.adapter,
      endpoint: share.endpoint,
      model: share.model,
      language: share.language,
      contextPrompt: share.contextPrompt,
      xfyun: {
        language:
          share.language === "zh" || share.language === "en" ? share.language : "auto",
      },
    },
    allowInsecure: share.allowInsecure,
  };
  if (xfyun) {
    const creds: Record<string, unknown> = {};
    if (share.appId) {
      creds.appId = share.appId;
      creds.appIdNonce = randomHex(24);
    }
    if (share.apiKey) {
      creds.apiKey = share.apiKey;
      creds.apiKeyNonce = randomHex(24);
    }
    if (Object.keys(creds).length > 0) patch.xfyun = creds;
  } else if (share.apiKey) {
    patch.apiKey = share.apiKey;
    patch.apiKeyNonce = randomHex(24);
  }
  return patch;
}

/** 设置页显示用：未保存配置远程分享时的阻塞原因 key（null = 可分享）。 */
export function shareBlockedReasonKey(view: NormalizedSpeechView | null): string | null {
  if (!view) return "shareNoConfig";
  if (!view.settings.remote.endpoint.trim()) return "shareNoEndpoint";
  if (view.settings.remote.provider === "xfyun-rtasr") {
    if (!view.hasAppId || !view.hasApiKey) return "shareNoXfyunCredentials";
  } else if (!view.hasKey) {
    return "shareNoKey";
  }
  return null;
}

/** 分享命令失败 → 展示文案 key + 参数（保留桌面既有语义）。 */
export function shareErrorKey(
  message: string,
): { key: string; message?: string } {
  if (message.includes("provider-unsupported-on-mobile")) return { key: "shareErrorUnsupported" };
  if (message.includes("provider-not-configured")) return { key: "shareErrorNotConfigured" };
  if (message.includes("invalid-settings")) {
    return { key: "shareErrorInvalid", message: message.replace(/^invalid-settings:\s*/, "") };
  }
  return { key: "shareErrorGeneric", message };
}

export function focusTargetForError(value: unknown): "endpoint" | "credentials" | "readiness" | null {
  const message =
    typeof value === "string" ? value : value instanceof Error ? value.message : String(value ?? "");
  if (message.includes("capture-already-running")) return null;
  if (message.includes("clock-unavailable")) return "readiness";
  if (message.includes("auth-failed")) return "credentials";
  if (message.includes("provider-not-configured")) {
    return /(appid|apikey|api key|credential)/i.test(message) ? "credentials" : "endpoint";
  }
  return null;
}

export function readinessLabelKey(readiness?: string): string {
  switch (readiness) {
    case "not-enabled":
      return "readinessNotEnabled";
    case "not-configured":
      return "readinessNotConfigured";
    case "missing-credentials":
      return "readinessMissingCredentials";
    case "clock-unavailable":
      return "readinessClockUnavailable";
    case "ready":
      return "readinessReady";
    case "last-failed":
      return "readinessLastFailed";
    case "credential-unreadable":
      return "readinessCredentialUnreadable";
    default:
      return "channelUnknown";
  }
}

export function sessionStateKey(state: string): string {
  const suffix = state.charAt(0).toUpperCase() + state.slice(1);
  return `sessionState${suffix}`;
}

export function providerLabelKey(provider?: string | null): string {
  return provider === "xfyun-iat" || provider === "xfyun-rtasr"
    ? "providerXfyun"
    : "providerOpenai";
}

export function jobStateLabelKey(state: string, noSpeech: boolean): string {
  if (noSpeech) return "jobNoSpeech";
  switch (state) {
    case "completed":
      return "jobCompleted";
    case "failed":
      return "jobFailed";
    case "cancelled":
      return "jobCancelled";
    default:
      return "jobRunning";
  }
}

export function jobResultText(job: JobView | null): string {
  if (!job) return "";
  if (job.state === "completed") return job.text ?? "";
  return job.partialText ?? "";
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ["KiB", "MiB", "GiB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unit]}`;
}

export function formatElapsed(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function formatTimestamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "—";
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`;
}

export function elapsedSeconds(ms?: number): string {
  return Number.isFinite(ms) ? ((ms ?? 0) / 1000).toFixed(1) : "0.0";
}

/* ==================== 移动端凭据密钥 ==================== */

export interface ResolvedCredentialKey {
  keyHex: string;
  persisted: boolean;
  replaced: boolean;
}

const CREDENTIAL_KEY_HEX_LENGTH = 64;

export function isCredentialKeyHex(value: string): boolean {
  return new RegExp(`^[0-9a-f]{${CREDENTIAL_KEY_HEX_LENGTH}}$`, "i").test(value);
}

export async function resolveCredentialKey(
  read: () => Promise<string | null>,
  write: (keyHex: string) => Promise<boolean>,
  generate: () => string,
): Promise<ResolvedCredentialKey> {
  let present = false;
  let storedKey: string | null = null;
  try {
    const raw = await read();
    if (raw !== null) {
      present = true;
      storedKey = isCredentialKeyHex(raw) ? raw.toLowerCase() : null;
    }
  } catch {
    present = false;
    storedKey = null;
  }
  if (storedKey) return { keyHex: storedKey, persisted: true, replaced: false };
  const generated = generate().trim().toLowerCase();
  if (!isCredentialKeyHex(generated)) {
    throw new Error("resolveCredentialKey: generated key is not 32 bytes of hex");
  }
  let persisted = false;
  try {
    persisted = await write(generated);
  } catch {
    persisted = false;
  }
  return { keyHex: generated, persisted, replaced: present };
}

export function randomHex(byteLength: number): string {
  if (!Number.isInteger(byteLength) || byteLength <= 0) {
    throw new Error(`randomHex: invalid byte length ${byteLength}`);
  }
  const webCrypto = globalThis.crypto;
  if (!webCrypto || typeof webCrypto.getRandomValues !== "function") {
    throw new Error("randomHex: crypto.getRandomValues is unavailable");
  }
  const bytes = new Uint8Array(byteLength);
  webCrypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** 空表单 / 默认表单导出，便于 store 初始化。 */
export function emptyForm(): SettingsForm {
  return { ...DEFAULT_FORM };
}

export function settingsFormFrom(view: NormalizedSpeechView | null): SettingsForm {
  if (!view) return emptyForm();
  return formFromSettings(view.settings);
}

export const SPEECH_DEFAULTS = {
  provider: "xfyun-rtasr" as Provider,
  xfyunEndpoint: XFYUN_DEFAULT_ENDPOINT,
};

export function applyProviderSelection(form: SettingsForm, provider: Provider): SettingsForm {
  const next = { ...form };
  applyProviderChange(next, provider);
  return next;
}

export function endpointIssue(endpoint: string, allowInsecure: boolean): string | null {
  return endpointProblem(endpoint, allowInsecure);
}
