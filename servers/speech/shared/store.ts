/**
 * Speech 服务状态：远端设置表单、探测、分享二维码、桌面诊断录音与记录；
 * 移动端额外处理凭据密钥初始化与分享载荷导入（页内录音受平台前置限制）。
 */
import { computed, signal, type Accessor, type Signal } from "nsh";
import {
  createHostBridge,
  describeHostError,
  parseHostError,
  type HostBridge,
} from "../../../shared/nsh-sdk/index";
import {
  DEFAULT_FORM,
  applyProviderChange,
  formFromSettings,
  validateForm,
  type FormError,
  type Provider,
  type SettingsForm,
  type SpeechSettings,
} from "./form";
import { parseSpeechShare, type SpeechRemoteShare } from "./speechShare";
import {
  CREDENTIAL_KEY_STORAGE,
  JOB_POLL_INTERVAL_MS,
  PULL_INTERVAL_MS,
  SHARE_VISIBLE_SECONDS,
  buildDesktopPatch,
  buildMobilePatch,
  buildShareSavePatch,
  classifyServiceError,
  failureOf,
  focusTargetForError,
  normalizeChannels,
  normalizeRecords,
  normalizeSettingsView,
  randomHex,
  resolveCredentialKey,
  shareBlockedReasonKey,
  validateMobileForm,
  type CaptureState,
  type ChannelProbe,
  type JobView,
  type NormalizedSpeechView,
  type RecordEntry,
  type ServiceError,
} from "./logic";
import { createTranslator, normalizeLocale, type SpeechLocale, type Translate } from "./i18n";

export interface RemoteShareView {
  uri: string;
  provider: "openai-compatible" | "xfyun-rtasr";
  endpoint: string;
  model: string;
  language: string;
  insecureHttp: boolean;
  generatedAt: number;
}

export interface CaptureView extends Partial<Omit<JobView, "jobId">> {
  offset?: number;
  bytes?: number;
  level?: { rms: number; peak: number; windowSamples: number } | null;
  truncated?: boolean;
  autoFinished?: boolean;
  jobId?: string;
  provider?: Provider | null;
  sessionState?: string;
  partialText?: string;
  committedText?: string;
  tentativeText?: string;
  seq?: number;
  noSpeech?: boolean;
  error?: { kind: string; message: string } | null;
}

export type SettingsFocus = "endpoint" | "credentials" | "readiness" | null;

export interface SpeechStore {
  bridge: HostBridge;
  desktop: boolean;
  locale: Signal<SpeechLocale>;
  active: Signal<boolean>;
  t: Translate;

  view: Accessor<NormalizedSpeechView | null>;
  form: Signal<SettingsForm>;
  formError: Signal<string | null>;
  channels: Accessor<ChannelProbe[]>;
  remoteChannel: Accessor<ChannelProbe | null>;
  readiness: Accessor<string>;
  records: Accessor<RecordEntry[]>;
  recordsError: Signal<ServiceError | null>;
  error: Signal<ServiceError | null>;
  loading: Accessor<boolean>;
  busy: Accessor<boolean>;
  saved: Signal<boolean>;

  remoteShare: Signal<RemoteShareView | null>;
  shareBusy: Signal<boolean>;
  shareError: Signal<string | null>;
  shareSeconds: Signal<number>;
  shareBlockedKey: Accessor<string | null>;

  job: Signal<JobView | null>;
  recording: Signal<boolean>;
  capture: Signal<CaptureState>;
  settingsFocus: Signal<SettingsFocus>;

  credentialInitError: Signal<string | null>;
  credentialKeyPersisted: Signal<boolean>;
  credentialKeyReplaced: Signal<boolean>;

  pendingImport: Signal<SpeechRemoteShare | null>;
  importError: Signal<ServiceError | null>;
  imported: Signal<boolean>;
  importing: Accessor<boolean>;

  updateForm: (patch: Partial<SettingsForm>) => void;
  setProvider: (provider: Provider) => void;
  loadAll: () => Promise<void>;
  loadRecords: () => Promise<void>;
  probeChannels: () => Promise<void>;
  save: () => Promise<boolean>;
  createShare: () => Promise<boolean>;
  clearShare: () => void;
  startCapture: () => Promise<void>;
  stopCapture: () => Promise<void>;
  abortCapture: () => Promise<void>;
  retryJob: () => Promise<void>;
  clearReplay: () => Promise<void>;
  cancelJob: () => Promise<void>;
  parseImport: (text: string) => void;
  confirmImport: () => Promise<boolean>;
  cancelImport: () => void;
  start: () => void;
  stop: () => void;
  pausePolling: () => void;
  resumePolling: () => void;
}

function toServiceError(error: unknown): ServiceError {
  const parsed = parseHostError(error);
  if (parsed.code !== "ERR_HOST_CALL" && parsed.code !== "ERR_NSH_HOST_ERROR") {
    return { kind: parsed.code, message: describeHostError(error) };
  }
  const described = describeHostError(error);
  if (described.startsWith("ERR_")) return { kind: described, message: described };
  return classifyServiceError(described);
}

const EMPTY_CAPTURE: CaptureState = {
  bytes: 0,
  level: null,
  truncated: false,
  provider: null,
  sessionState: "idle",
  partialText: "",
  committedText: "",
  tentativeText: "",
  seq: 0,
  noSpeech: false,
  error: null,
};

export function createSpeechStore(
  bridge: HostBridge = createHostBridge(),
  mode?: "desktop" | "mobile",
): SpeechStore {
  const desktop =
    mode !== undefined
      ? mode === "desktop"
      : bridge.params.platform !== "ios" && bridge.params.platform !== "android";
  const locale = signal<SpeechLocale>(normalizeLocale(bridge.params.locale));
  const active = signal<boolean>(true);
  const t = createTranslator(() => locale());

  const view = signal<NormalizedSpeechView | null>(null);
  const form = signal<SettingsForm>({ ...DEFAULT_FORM });
  const formError = signal<string | null>(null);
  const channels = signal<ChannelProbe[]>([]);
  const records = signal<RecordEntry[]>([]);
  const recordsError = signal<ServiceError | null>(null);
  const error = signal<ServiceError | null>(null);
  const loading = signal(false);
  const busy = signal(false);
  const saved = signal(false);

  const remoteShare = signal<RemoteShareView | null>(null);
  const shareBusy = signal(false);
  const shareError = signal<string | null>(null);
  const shareSeconds = signal<number>(SHARE_VISIBLE_SECONDS);

  const job = signal<JobView | null>(null);
  const recording = signal(false);
  const capture = signal<CaptureState>({ ...EMPTY_CAPTURE });
  const captureToken = signal<string | null>(null);
  const settingsFocus = signal<SettingsFocus>(null);

  const credentialInitError = signal<string | null>(null);
  const credentialKeyPersisted = signal<boolean>(true);
  const credentialKeyReplaced = signal<boolean>(false);

  const pendingImport = signal<SpeechRemoteShare | null>(null);
  const importError = signal<ServiceError | null>(null);
  const imported = signal<boolean>(false);
  const importing = signal<boolean>(false);

  let captureTimer: number | null = null;
  let jobTimer: number | null = null;
  let shareTimer: number | null = null;
  let savedTimer: number | null = null;
  let capturePullPromise: Promise<void> | null = null;
  let startCapturePromise: Promise<void> | null = null;
  let captureGeneration = 0;
  let disposed = false;
  let lastCaptureSeq = 0;
  let jobPollingId: string | null = null;

  const remoteChannel = computed<ChannelProbe | null>(() => {
    if (desktop) return channels().find((channel) => channel.channel === "remote") ?? null;
    const current = view();
    if (!current) return null;
    return {
      channel: "remote",
      available: current.readiness === "ready",
      readiness: current.readiness,
      reason: current.readinessReasons.join(", "),
      provider: form().provider,
    };
  });
  const readiness = computed(() => remoteChannel()?.readiness ?? "unknown");
  const shareBlockedKey = computed(() => shareBlockedReasonKey(view()));
  const importingAccessor = computed(() => importing());

  function applyView(next: NormalizedSpeechView): void {
    view.set(next);
    form.set(formFromSettings(next.settings));
  }

  function updateForm(patch: Partial<SettingsForm>): void {
    form.set({ ...form(), ...patch });
    formError.set(null);
    saved.set(false);
  }

  function setProvider(provider: Provider): void {
    const next = { ...form() };
    applyProviderChange(next, provider);
    if (!desktop && provider === "xfyun-rtasr" && next.endpoint === "wss://rtasr.xfyun.cn/v1/ws") {
      // 移动端讯飞通道只接受 ws://；桌面默认 wss:// 在移动端会被校验拒绝。
      next.endpoint = "ws://rtasr.xfyun.cn/v1/ws";
    }
    form.set(next);
    formError.set(null);
    saved.set(false);
    clearShare();
  }

  async function loadAll(): Promise<void> {
    loading.set(true);
    error.set(null);
    try {
      const [settingsRaw, probeRaw, recordsRaw] = await Promise.all([
        bridge.appInvoke("speech.settings-get"),
        bridge.appInvoke("speech.channels-probe"),
        bridge.appInvoke("speech.records-list", { limit: 50 }),
      ]);
      if (!desktop) {
        const failed = failureOf(settingsRaw);
        if (failed) {
          error.set(failed);
          return;
        }
      }
      const normalized = normalizeSettingsView(settingsRaw, desktop);
      if (!normalized) {
        error.set({ kind: "internal", message: "unexpected payload from speech.settings-get" });
        return;
      }
      applyView(normalized);
      if (desktop) {
        const normalizedChannels = normalizeChannels(probeRaw);
        if (normalizedChannels === null) {
          error.set({ kind: "internal", message: "unexpected payload from speech.channels-probe" });
        } else {
          channels.set(normalizedChannels);
        }
      } else {
        const failedProbe = failureOf(probeRaw);
        if (failedProbe) {
          error.set(failedProbe);
        } else {
          applyMobileProbe(probeRaw);
        }
      }
      const normalizedRecords = normalizeRecords(recordsRaw);
      if (normalizedRecords === null) {
        recordsError.set({ kind: "internal", message: "unexpected payload from speech.records-list" });
      } else {
        records.set(normalizedRecords);
      }
    } catch (cause) {
      error.set(toServiceError(cause));
    } finally {
      loading.set(false);
    }
  }

  function applyMobileProbe(raw: unknown): void {
    if (!raw || typeof raw !== "object") return;
    const record = raw as Record<string, unknown>;
    const current = view();
    if (!current) return;
    let nextReadiness = current.readiness;
    let reasons = current.readinessReasons;
    const rawReadiness = record.readiness;
    if (rawReadiness && typeof rawReadiness === "object") {
      const r = rawReadiness as Record<string, unknown>;
      reasons = Array.isArray(r.reasons)
        ? (r.reasons as unknown[]).filter((item): item is string => typeof item === "string")
        : [];
      if (r.ready === true) nextReadiness = "ready";
      else if (reasons.includes("credential-unreadable")) nextReadiness = "credential-unreadable";
      else if (reasons.includes("no-credential")) nextReadiness = "missing-credentials";
      else if (reasons.includes("not-enabled")) nextReadiness = "not-enabled";
      else nextReadiness = "not-configured";
    } else if (typeof rawReadiness === "string") {
      nextReadiness = rawReadiness;
    }
    const credentialState =
      record.credentialState === "set" || record.credentialState === "unreadable"
        ? record.credentialState
        : current.credentialState;
    view.set({
      ...current,
      readiness: nextReadiness,
      readinessReasons: reasons,
      credentialState,
      hasKey: credentialState === "set",
      hasAppId: credentialState === "set",
      hasApiKey: credentialState === "set",
    });
  }

  async function loadRecords(): Promise<void> {
    recordsError.set(null);
    try {
      const raw = await bridge.appInvoke("speech.records-list", { limit: 50 });
      const normalized = normalizeRecords(raw);
      if (normalized === null) {
        recordsError.set({ kind: "internal", message: "unexpected payload from speech.records-list" });
        return;
      }
      records.set(normalized);
    } catch (cause) {
      recordsError.set(toServiceError(cause));
    }
  }

  async function probeChannels(): Promise<void> {
    try {
      const raw = await bridge.appInvoke("speech.channels-probe");
      if (desktop) {
        const normalized = normalizeChannels(raw);
        if (normalized === null) {
          error.set({ kind: "internal", message: "unexpected payload from speech.channels-probe" });
          return;
        }
        channels.set(normalized);
      } else {
        const failed = failureOf(raw);
        if (failed) {
          error.set(failed);
          return;
        }
        applyMobileProbe(raw);
      }
    } catch (cause) {
      error.set(toServiceError(cause));
    }
  }

  async function save(): Promise<boolean> {
    const current = form();
    let invalid: string | null = null;
    if (desktop) {
      invalid = validateForm(current, view()?.hasKey === true, {
        appId: view()?.hasAppId === true,
        apiKey: view()?.hasApiKey === true,
      });
      formError.set(invalid);
    } else {
      invalid = validateMobileForm(current, {
        hasKey: view()?.hasKey === true,
        hasAppId: view()?.hasAppId === true,
        hasApiKey: view()?.hasApiKey === true,
      });
      formError.set(invalid);
    }
    if (invalid) return false;
    busy.set(true);
    error.set(null);
    saved.set(false);
    try {
      const patch = desktop ? buildDesktopPatch(current) : buildMobilePatch(current, randomHex);
      const raw = await bridge.appInvoke("speech.settings-set", patch);
      const failed = failureOf(raw);
      if (failed) {
        error.set(failed);
        return false;
      }
      const normalized = normalizeSettingsView(raw, desktop);
      if (!normalized) {
        error.set({ kind: "internal", message: "unexpected payload from speech.settings-set" });
        return false;
      }
      applyView(normalized);
      saved.set(true);
      if (savedTimer !== null) clearTimeout(savedTimer);
      savedTimer = setTimeout(() => {
        saved.set(false);
        savedTimer = null;
      }, 4000);
      await probeChannels();
      return true;
    } catch (cause) {
      error.set(toServiceError(cause));
      return false;
    } finally {
      busy.set(false);
    }
  }

  function stopShareTimer(): void {
    if (shareTimer !== null) {
      clearInterval(shareTimer);
      shareTimer = null;
    }
  }

  function clearShare(): void {
    stopShareTimer();
    remoteShare.set(null);
    shareError.set(null);
    shareSeconds.set(SHARE_VISIBLE_SECONDS);
  }

  function startShareCountdown(): void {
    stopShareTimer();
    shareSeconds.set(SHARE_VISIBLE_SECONDS);
    shareTimer = setInterval(() => {
      const next = shareSeconds() - 1;
      shareSeconds.set(next);
      if (next <= 0) clearShare();
    }, 1000);
  }

  async function createShare(): Promise<boolean> {
    shareBusy.set(true);
    shareError.set(null);
    remoteShare.set(null);
    stopShareTimer();
    try {
      const share = await bridge.appInvoke<RemoteShareView>("speech.share-create");
      if (
        !share ||
        typeof share !== "object" ||
        typeof share.uri !== "string" ||
        !share.uri
      ) {
        throw new Error("internal: unexpected payload from speech.share-create");
      }
      remoteShare.set(share);
      startShareCountdown();
      return true;
    } catch (cause) {
      shareError.set(describeHostError(cause));
      return false;
    } finally {
      shareBusy.set(false);
    }
  }

  /* ==================== 桌面诊断录音 ==================== */

  function clearCaptureTimer(): void {
    if (captureTimer !== null) {
      clearInterval(captureTimer);
      captureTimer = null;
    }
  }

  function clearJobTimer(): void {
    if (jobTimer !== null) {
      clearInterval(jobTimer);
      jobTimer = null;
    }
  }

  function startCaptureTimer(): void {
    clearCaptureTimer();
    captureTimer = setInterval(() => {
      if (!active()) return;
      void pullCapture();
    }, PULL_INTERVAL_MS);
  }

  function resetCaptureView(): void {
    capture.set({ ...EMPTY_CAPTURE });
    lastCaptureSeq = 0;
  }

  function applyCaptureView(next: CaptureView): void {
    const current = capture();
    const updated: CaptureState = {
      ...current,
      bytes: typeof next.bytes === "number" ? next.bytes : current.bytes,
      level: next.level ? next.level.rms : null,
      truncated: current.truncated || next.truncated === true,
    };
    if (!next.provider) {
      capture.set(updated);
      return;
    }
    updated.provider = next.provider as Provider;
    updated.sessionState = next.sessionState ?? "streaming";
    updated.error = next.error ?? null;
    updated.noSpeech = next.noSpeech === true;
    const seq = next.seq ?? 0;
    if (seq > lastCaptureSeq) {
      lastCaptureSeq = seq;
      updated.partialText = next.partialText ?? "";
      updated.committedText = next.committedText ?? "";
      updated.tentativeText = next.tentativeText ?? "";
      updated.seq = seq;
    }
    capture.set(updated);
  }

  async function startCapture(): Promise<void> {
    if (!desktop || startCapturePromise) return;
    error.set(null);
    settingsFocus.set(null);
    resetCaptureView();
    const generation = ++captureGeneration;
    const operation = (async () => {
      try {
        const started = await bridge.appInvoke<{
          provider?: Provider;
          sessionState?: string;
          sessionId?: string;
        }>("speech.capture-start");
        if (disposed || generation !== captureGeneration) {
          await bridge.appInvoke("speech.capture-abort").catch(() => undefined);
          return;
        }
        captureToken.set(started?.sessionId ?? null);
        capture.set({
          ...capture(),
          provider: started?.provider ?? null,
          sessionState: started?.sessionState ?? "idle",
        });
        recording.set(true);
        if (active()) startCaptureTimer();
      } catch (cause) {
        if (!disposed && generation === captureGeneration) {
          recording.set(false);
          error.set(toServiceError(cause));
          settingsFocus.set(focusTargetForError(cause));
        }
      } finally {
        startCapturePromise = null;
      }
    })();
    startCapturePromise = operation;
    await operation;
  }

  function pullCapture(): Promise<void> {
    if (capturePullPromise) return capturePullPromise;
    if (!recording() || !active()) return Promise.resolve();
    const generation = captureGeneration;
    const operation = (async () => {
      try {
        const pulled = await bridge.appInvoke<CaptureView>("speech.capture-pull");
        if (disposed || generation !== captureGeneration || !recording()) return;
        if (!pulled || typeof pulled !== "object") {
          throw new Error("internal: unexpected payload from speech.capture-pull");
        }
        applyCaptureView(pulled);
        if (pulled.autoFinished && pulled.jobId) {
          if (
            !pulled.channel ||
            !pulled.modelId ||
            !pulled.state ||
            pulled.elapsedMs === undefined
          ) {
            recording.set(false);
            clearCaptureTimer();
            error.set({
              kind: "internal",
              message: "auto-finished capture returned incomplete job metadata",
            });
            return;
          }
          recording.set(false);
          clearCaptureTimer();
          job.set({ ...pulled, jobId: pulled.jobId, channel: pulled.channel, modelId: pulled.modelId, state: pulled.state });
          startJobPolling(pulled.jobId);
          await loadRecords();
          return;
        }
        if (pulled.sessionState === "failed" || pulled.sessionState === "cancelled") {
          recording.set(false);
          clearCaptureTimer();
          void finishFailedCapture(generation);
        }
      } catch (cause) {
        if (!disposed && generation === captureGeneration && recording()) {
          recording.set(false);
          clearCaptureTimer();
          error.set(toServiceError(cause));
          await abortCaptureSilently();
        }
      } finally {
        capturePullPromise = null;
      }
    })();
    capturePullPromise = operation;
    return operation;
  }

  async function abortCaptureSilently(): Promise<void> {
    recording.set(false);
    captureGeneration += 1;
    clearCaptureTimer();
    try {
      await bridge.appInvoke("speech.capture-abort");
    } catch {
      // 静默清理：错误已由调用方上报。
    }
  }

  async function finishFailedCapture(generation: number): Promise<void> {
    try {
      const result = await bridge.appInvoke<JobView>("speech.capture-stop");
      if (disposed || generation !== captureGeneration) return;
      if (result?.jobId) {
        job.set({ ...result, state: result.state ?? "running" });
        startJobPolling(result.jobId);
        await loadRecords();
      }
    } catch (cause) {
      const text = describeHostError(cause);
      if (text.includes("capture-not-running")) return;
      if (!disposed) error.set(toServiceError(cause));
    }
  }

  async function stopCapture(): Promise<void> {
    if (!recording()) return;
    recording.set(false);
    captureGeneration += 1;
    clearCaptureTimer();
    try {
      const result = await bridge.appInvoke<JobView>("speech.capture-stop");
      if (disposed) return;
      if (!result || typeof result !== "object") {
        throw new Error("internal: unexpected payload from speech.capture-stop");
      }
      job.set({ ...result, state: result.state ?? "running" });
      if (result.jobId) startJobPolling(result.jobId);
      await loadRecords();
    } catch (cause) {
      if (!disposed) error.set(toServiceError(cause));
    }
  }

  async function abortCapture(): Promise<void> {
    recording.set(false);
    captureGeneration += 1;
    clearCaptureTimer();
    try {
      await bridge.appInvoke("speech.capture-abort");
    } catch (cause) {
      if (!disposed) error.set(toServiceError(cause));
    }
  }

  function startJobPolling(jobId: string): void {
    jobPollingId = jobId;
    clearJobTimer();
    const poll = async () => {
      try {
        const current = await bridge.appInvoke<JobView>("speech.job-result", { jobId });
        if (disposed) return;
        job.set(current);
        if (current.state !== "running") {
          clearJobTimer();
          jobPollingId = null;
          await loadRecords();
        }
      } catch (cause) {
        clearJobTimer();
        jobPollingId = null;
        error.set(toServiceError(cause));
      }
    };
    void poll();
    jobTimer = setInterval(() => {
      if (!active()) return;
      void poll();
    }, JOB_POLL_INTERVAL_MS);
  }

  async function retryJob(): Promise<void> {
    const sessionId = captureToken();
    if (!sessionId || job()?.retryable !== true) return;
    try {
      const next = await bridge.appInvoke<JobView>("speech.replay-retry", { sessionId });
      if (disposed) return;
      job.set(next);
      if (next.jobId) startJobPolling(next.jobId);
    } catch (cause) {
      if (!disposed) error.set(toServiceError(cause));
    }
  }

  async function clearReplay(): Promise<void> {
    try {
      await bridge.appInvoke(
        "speech.replay-clear",
        captureToken() ? { sessionId: captureToken() } : {},
      );
      const current = job();
      if (current) job.set({ ...current, retryable: false, replayAvailable: false });
    } catch (cause) {
      if (!disposed) error.set(toServiceError(cause));
    }
  }

  async function cancelJob(): Promise<void> {
    const id = job()?.jobId;
    if (!id) return;
    try {
      await bridge.appInvoke("speech.job-cancel", { jobId: id });
      const next = await bridge.appInvoke<JobView>("speech.job-result", { jobId: id });
      job.set(next);
    } catch (cause) {
      error.set(toServiceError(cause));
    }
  }

  /* ==================== 移动端凭据密钥与导入 ==================== */

  async function initMobileCredentialKey(): Promise<void> {
    try {
      const resolved = await resolveCredentialKey(
        async () => {
          const raw = await bridge.storageGet<string>(CREDENTIAL_KEY_STORAGE);
          return typeof raw === "string" ? raw : null;
        },
        async (keyHex) => {
          const outcome = await bridge.storageSet(CREDENTIAL_KEY_STORAGE, keyHex);
          return outcome?.ok !== false;
        },
        () => randomHex(32),
      );
      credentialKeyPersisted.set(resolved.persisted);
      credentialKeyReplaced.set(resolved.replaced);
      const reply = await bridge.appInvoke<Record<string, unknown>>("speech.crypto-init", {
        keyHex: resolved.keyHex,
      });
      const failed = failureOf(reply);
      if (failed) credentialInitError.set(failed.message || failed.kind);
    } catch (cause) {
      credentialInitError.set(describeHostError(cause));
    }
  }

  function parseImport(text: string): void {
    importError.set(null);
    imported.set(false);
    const result = parseSpeechShare(text);
    if (!result.ok) {
      importError.set({
        kind: result.reason,
        message: result.reason,
      });
      pendingImport.set(null);
      return;
    }
    pendingImport.set(result.share);
  }

  function cancelImport(): void {
    pendingImport.set(null);
    importError.set(null);
  }

  async function confirmImport(): Promise<boolean> {
    const share = pendingImport();
    if (!share || importing()) return false;
    importing.set(true);
    importError.set(null);
    try {
      const raw = await bridge.appInvoke(
        "speech.settings-set",
        buildShareSavePatch(share, randomHex),
      );
      const failed = failureOf(raw);
      if (failed) {
        importError.set(failed);
        return false;
      }
      const normalized = normalizeSettingsView(raw, false);
      if (!normalized) {
        importError.set({ kind: "internal", message: "unexpected payload from speech.settings-set" });
        return false;
      }
      applyView(normalized);
      pendingImport.set(null);
      imported.set(true);
      await probeChannels();
      return true;
    } catch (cause) {
      importError.set(toServiceError(cause));
      return false;
    } finally {
      importing.set(false);
    }
  }

  function pausePolling(): void {
    clearCaptureTimer();
    clearJobTimer();
  }

  function resumePolling(): void {
    if (!desktop) return;
    if (recording()) startCaptureTimer();
    const current = job();
    if (current?.state === "running" && jobPollingId) startJobPolling(jobPollingId);
  }

  function start(): void {
    if (desktop) {
      void loadAll();
    } else {
      void (async () => {
        await initMobileCredentialKey();
        await loadAll();
      })();
    }
  }

  function stop(): void {
    disposed = true;
    active.set(false);
    captureGeneration += 1;
    clearCaptureTimer();
    clearJobTimer();
    stopShareTimer();
    if (savedTimer !== null) {
      clearTimeout(savedTimer);
      savedTimer = null;
    }
    if (recording()) {
      recording.set(false);
      void bridge.appInvoke("speech.capture-abort").catch(() => undefined);
    }
  }

  return {
    bridge,
    desktop,
    locale,
    active,
    t,
    view,
    form,
    formError,
    channels,
    remoteChannel,
    readiness,
    records,
    recordsError,
    error,
    loading,
    busy,
    saved,
    remoteShare,
    shareBusy,
    shareError,
    shareSeconds,
    shareBlockedKey,
    job,
    recording,
    capture,
    settingsFocus,
    credentialInitError,
    credentialKeyPersisted,
    credentialKeyReplaced,
    pendingImport,
    importError,
    imported,
    importing: importingAccessor,
    updateForm,
    setProvider,
    loadAll,
    loadRecords,
    probeChannels,
    save,
    createShare,
    clearShare,
    startCapture,
    stopCapture,
    abortCapture,
    retryJob,
    clearReplay,
    cancelJob,
    parseImport,
    confirmImport,
    cancelImport,
    start,
    stop,
    pausePolling,
    resumePolling,
  };
}
