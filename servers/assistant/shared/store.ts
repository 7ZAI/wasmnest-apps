/**
 * Nest 助手主会话状态（NSH signal store）
 *
 * 持有 NestChatSession（纯逻辑）、界面状态（会话列表 / 设置 / 记忆 / 审计 /
 * 输入错误 / 首次声明 / 语音 / 附件）与公共操作；组件只读 accessor 并调用
 * 动作，不直接碰会话内部数组。会话内部可变数组通过 revision 信号触发刷新。
 */
import { computed, signal, type Accessor, type Signal } from "nsh";
import { describeHostError, parseHostError } from "../../../shared/nsh-sdk/index";
import { ChatPreconditionError, NestChatSession } from "./chat/session";
import { ensureEncryptionKey, isMissingCryptoError } from "./crypto";
import { deriveMascotState, type MascotState } from "./ui/mascot-state";
import { createTranslator, normalizeLocale, type AssistantLocale, type Translate } from "./i18n";
import type { AssistantEnv } from "./env";
import { readProviderSecret } from "./env";
import {
  createAttachments,
  describeRejections,
  type AttachmentsController,
} from "./attachments";
import {
  createVoiceInput,
  formatVoiceError,
  type VoiceInputController,
} from "./voice";
import {
  deleteProvider as deleteProviderOp,
  setDefaultProvider as setDefaultProviderOp,
  upsertProvider as upsertProviderOp,
} from "./provider-ops";
import type { ConfirmationDecision, ToolCardState } from "./tools/types";
import {
  ASSISTANT_CLEAR_DATA_COMMAND,
  ASSISTANT_EXPORT_COMMAND,
  ASSISTANT_PROVIDERS_LIST_COMMAND,
  ASSISTANT_SETTINGS_GET_COMMAND,
  ASSISTANT_SETTINGS_SET_COMMAND,
  FIRST_RUN_NOTICE_SETTING,
  composeMessageText,
  type ChatMessage,
  type ConversationRecord,
  type MemoryFact,
  type ProviderRecord,
  type RejectedAttachment,
} from "./types";
import type { PromptLang } from "./prompt/system";

/** 把宿主 / 业务错误转成可读文案（宿主 envelope 只保留 code） */
export function hostErrorText(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message
    try {
      const parsed = parseHostError(error)
      if (parsed.code === "ERR_HOST_CALL") return message;
      if (parsed.code === "ERR_NSH_HOST_ERROR") {
        const inner = describeHostError(error);
        return inner === "ERR_NSH_HOST_ERROR" ? message : inner;
      }
      if (parsed.code) {
        const name =
          typeof parsed.params?.name === "string" ? ` (${parsed.params.name})` : "";
        return `${parsed.code}${name}`;
      }
    } catch {
      // fall through
    }
    return message;
  }
  if (typeof error === "string") return error;
  return describeHostError(error);
}

export interface ChatStoreOptions {
  env: AssistantEnv;
  locale?: string;
  platform?: string;
  features: { voice: boolean; attachments: boolean };
  log?: (level: "info" | "warn" | "error", message: string) => void;
}

export interface ChatStore {
  t: Translate;
  locale: Signal<AssistantLocale>;
  language: Accessor<PromptLang>;
  setLocale: (locale: string) => void;

  booting: Accessor<boolean>;
  bootError: Signal<string | null>;
  providers: Accessor<ProviderRecord[]>;
  keySet: Accessor<Record<string, boolean>>;
  conversations: Accessor<ConversationRecord[]>;
  archived: Accessor<ConversationRecord[]>;
  currentId: Accessor<string | null>;
  messages: Accessor<ChatMessage[]>;
  streaming: Accessor<boolean>;
  toolCards: Accessor<ToolCardState[]>;
  memoryFacts: Accessor<MemoryFact[]>;
  memoryNotice: Accessor<string>;
  composerError: Signal<string>;
  noticeVisible: Signal<boolean>;
  activeModelLabel: Accessor<string>;
  mascotState: Accessor<MascotState>;
  motionEnabled: Signal<boolean>;
  settingsError: Signal<string>;
  settingsNotice: Signal<string>;

  sidebarOpen: Signal<boolean>;
  settingsOpen: Signal<boolean>;
  memoryOpen: Signal<boolean>;
  auditOpen: Signal<boolean>;

  attachments: AttachmentsController | null;
  attachmentsEnabled: Accessor<boolean>;
  voice: VoiceInputController | null;
  voiceEnabled: Accessor<boolean>;

  start: () => Promise<void>;
  dispose: () => void;
  send: (text: string) => Promise<void>;
  stop: () => void;
  retry: () => Promise<void>;
  confirmTool: (id: string, decision: ConfirmationDecision) => void;
  openConversation: (id: string) => Promise<void>;
  newConversation: () => Promise<void>;
  archiveConversation: (id: string) => Promise<void>;
  restoreConversation: (id: string) => Promise<void>;
  renameConversation: (id: string, title: string) => Promise<void>;
  dismissNotice: () => Promise<void>;
  pickAttachments: () => Promise<void>;
  removeAttachment: (id: string) => void;
  voiceToggle: () => void;
  voiceRetry: () => void;
  refreshProviders: () => Promise<void>;
  upsertProvider: (
    provider: ProviderRecord,
    apiKey: string,
  ) => Promise<{ ok: true } | { ok: false; error: string }>;
  deleteProvider: (id: string) => Promise<void>;
  setDefaultProvider: (id: string) => Promise<void>;
  exportData: () => Promise<void>;
  clearData: () => Promise<void>;
}

export function createChatStore(options: ChatStoreOptions): ChatStore {
  const { env, features } = options;
  const locale = signal<AssistantLocale>(normalizeLocale(options.locale ?? env.bridge.params.locale));
  const t = createTranslator(() => locale());
  const language = computed<PromptLang>(() => (locale() === "en" ? "en" : "zh-CN"));

  const booting = signal(true);
  const bootError = signal<string | null>(null);
  const providers = signal<ProviderRecord[]>([]);
  const keySet = signal<Record<string, boolean>>({});
  const conversations = signal<ConversationRecord[]>([]);
  const archived = signal<ConversationRecord[]>([]);
  const messages = signal<ChatMessage[]>([]);
  const streaming = signal(false);
  const toolCards = signal<ToolCardState[]>([]);
  const memoryFacts = signal<MemoryFact[]>([]);
  const memoryNotice = signal("");
  const currentId = signal<string | null>(null);
  const composerError = signal("");
  const noticeVisible = signal(false);
  const motionEnabled = signal(true);
  const settingsError = signal("");
  const settingsNotice = signal("");

  const sidebarOpen = signal(false);
  const settingsOpen = signal(false);
  const memoryOpen = signal(false);
  const auditOpen = signal(false);

  let session: NestChatSession | null = null;
  let disposed = false;

  function bump(): void {
    if (disposed || !session) return;
    messages.set(session.messages.map((message) => ({ ...message })));
    streaming.set(session.streaming);
    toolCards.set(
      session.toolCards.map((card) => ({
        ...card,
        ...(card.confirmation ? { confirmation: { ...card.confirmation } } : {}),
      })),
    );
    currentId.set(session.currentId);
    memoryFacts.set(session.currentMemoryFacts.map((fact) => ({ ...fact })));
    memoryNotice.set(session.memoryNotice);
  }

  function syncConversations(): void {
    if (!session) return;
    conversations.set(session.conversations.map((item) => ({ ...item })));
    archived.set(session.archivedConversations.map((item) => ({ ...item })));
  }

  const activeModelLabel = computed(() => {
    const list = providers();
    const provider = list.find((item) => item.isDefault) ?? list[0];
    if (!provider) return "";
    const name = provider.name.trim();
    const model = provider.model.trim();
    if (name && model) return `${name} · ${model}`;
    return name || model;
  });

  const mascotState = computed<MascotState>(() =>
    deriveMascotState({
      error: composerError() || undefined,
      toolStates: toolCards().map((card) => card.state),
      streaming: streaming(),
    }),
  );

  const attachmentsEnabled = () => features.attachments;
  const attachments = features.attachments ? createAttachments(env.invoke) : null;

  const voice = features.voice
    ? createVoiceInput({
        invoke: env.invoke,
        events: env.events,
        onError: (code, message, errorKind) => {
          composerError.set(formatVoiceError(code, message, errorKind, t));
        },
        onNoSpeech: () => {
          composerError.set(t("assistant.voice.error.noSpeech"));
        },
      })
    : null;

  const voiceEnabled = () => features.voice;

  async function refreshProviders(): Promise<void> {
    if (!session) {
      const res = await env.invoke<{ providers?: ProviderRecord[] }>(
        ASSISTANT_PROVIDERS_LIST_COMMAND,
      );
      providers.set(Array.isArray(res?.providers) ? res.providers : []);
    } else {
      await session.refreshProviders();
      providers.set([...session.providers]);
    }
    await refreshKeySet();
  }

  async function refreshKeySet(): Promise<void> {
    const list = session ? session.providers : providers();
    const next: Record<string, boolean> = {};
    await Promise.all(
      list.map(async (provider) => {
        try {
          next[provider.id] = (await readProviderSecret(env.invoke, provider.id)) !== null;
        } catch {
          next[provider.id] = false;
        }
      }),
    );
    keySet.set(next);
  }

  async function checkFirstRunNotice(): Promise<void> {
    try {
      const res = await env.invoke<{ value: string | null }>(ASSISTANT_SETTINGS_GET_COMMAND, {
        key: FIRST_RUN_NOTICE_SETTING,
      });
      noticeVisible.set(res?.value !== "1");
    } catch {
      noticeVisible.set(true);
    }
  }

  async function loadPreferences(): Promise<void> {
    try {
      const saved = await env.prefs.read();
      if (!disposed) motionEnabled.set(saved?.motionEnabled ?? true);
    } catch {
      // 读取失败使用默认动效
    }
  }

  async function bootstrap(): Promise<void> {
    try {
      const crypto = await ensureEncryptionKey(env.invoke);
      if (disposed) return;
      if (!crypto?.ok) {
        bootError.set(t("assistant.crypto.errorRuntime"));
        booting.set(false);
        return;
      }
    } catch (error) {
      if (disposed) return;
      bootError.set(
        isMissingCryptoError(error)
          ? t("assistant.crypto.errorPlatform")
          : hostErrorText(error),
      );
      booting.set(false);
      return;
    }
    if (session) return;
    session = new NestChatSession({
      invoke: env.invoke,
      subscribe: env.subscribe,
      lang: language(),
      apps: env.apps,
      platform: options.platform,
      log: (level, msg) => options.log?.(level, msg),
      onChange: bump,
    });
    bump();
    try {
      await session.refreshProviders();
      if (disposed) return;
      providers.set([...session.providers]);
      await refreshKeySet();
      if (disposed) return;
      await session.ensureDefaultCompanion();
      if (disposed) return;
      await session.refreshConversations();
      if (disposed) return;
      syncConversations();
      const savedPrefs = await env.prefs.read().catch(() => null);
      const savedId = savedPrefs?.lastConversationId;
      const all = [...session.conversations, ...session.archivedConversations];
      const preferred = savedId ? all.find((item) => item.id === savedId) : undefined;
      const latest = preferred ?? session.conversations[0] ?? session.archivedConversations[0];
      if (latest) {
        await session.openConversation(latest.id);
        if (disposed) return;
        bump();
        syncConversations();
        await env.prefs.write({ lastConversationId: latest.id }).catch(() => undefined);
      }
      await checkFirstRunNotice();
    } catch (error) {
      if (!disposed) composerError.set(hostErrorText(error));
    } finally {
      if (!disposed) booting.set(false);
    }
  }

  async function start(): Promise<void> {
    await loadPreferences();
    if (disposed) return;
    await bootstrap();
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    voice?.dispose();
    session?.dispose();
    session = null;
  }

  async function send(text: string): Promise<void> {
    if (!session) return;
    composerError.set("");
    const content = composeMessageText(text, attachments?.items() ?? []);
    if (!content.trim()) return;
    try {
      await session.send(content);
      attachments?.clear();
      syncConversations();
    } catch (error) {
      composerError.set(
        error instanceof ChatPreconditionError ? error.message : hostErrorText(error),
      );
    } finally {
      if (session) providers.set([...session.providers]);
      bump();
    }
  }

  function stop(): void {
    session?.stop();
    bump();
  }

  async function retry(): Promise<void> {
    composerError.set("");
    try {
      await session?.retry();
      bump();
    } catch (error) {
      composerError.set(hostErrorText(error));
    }
  }

  function confirmTool(id: string, decision: ConfirmationDecision): void {
    session?.resolveToolConfirmation(id, decision);
    bump();
  }

  async function openConversation(id: string): Promise<void> {
    if (!session) return;
    try {
      await session.openConversation(id);
      if (disposed) return;
      bump();
      syncConversations();
      sidebarOpen.set(false);
      await env.prefs.write({ lastConversationId: id }).catch(() => undefined);
    } catch (error) {
      composerError.set(hostErrorText(error));
    }
  }

  async function newConversation(): Promise<void> {
    if (!session) return;
    try {
      const id = await session.createConversation("task", t("assistant.chat.taskTitle"));
      await openConversation(id);
    } catch (error) {
      composerError.set(hostErrorText(error));
    }
  }

  async function archiveConversation(id: string): Promise<void> {
    if (!session) return;
    try {
      await session.archiveConversation(id, true);
      if (session.currentId === id) session.currentId = null;
      syncConversations();
      bump();
    } catch (error) {
      composerError.set(hostErrorText(error));
    }
  }

  async function restoreConversation(id: string): Promise<void> {
    if (!session) return;
    try {
      await session.archiveConversation(id, false);
      syncConversations();
    } catch (error) {
      composerError.set(hostErrorText(error));
    }
  }

  async function renameConversation(id: string, title: string): Promise<void> {
    if (!session) return;
    const trimmed = title.trim();
    if (!trimmed) return;
    try {
      await session.renameConversation(id, trimmed);
      syncConversations();
    } catch (error) {
      composerError.set(hostErrorText(error));
    }
  }

  async function dismissNotice(): Promise<void> {
    noticeVisible.set(false);
    try {
      await env.invoke(ASSISTANT_SETTINGS_SET_COMMAND, {
        key: FIRST_RUN_NOTICE_SETTING,
        value: "1",
      });
    } catch {
      // 写失败也隐藏当前卡片；下次挂载重新检查并点名
    }
  }

  async function pickAttachments(): Promise<void> {
    if (!attachments) return;
    composerError.set("");
    try {
      const rejected: RejectedAttachment[] = await attachments.pick();
      if (rejected.length > 0) composerError.set(describeRejections(rejected, t));
    } catch (error) {
      composerError.set(hostErrorText(error));
    }
  }

  function removeAttachment(id: string): void {
    attachments?.remove(id);
  }

  function voiceToggle(): void {
    void voice?.toggle();
  }

  function voiceRetry(): void {
    void voice?.retry();
  }

  async function upsertProvider(
    provider: ProviderRecord,
    apiKey: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    settingsError.set("");
    try {
      await upsertProviderOp(env.invoke, provider, apiKey);
      await refreshProviders();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: hostErrorText(error) };
    }
  }

  async function deleteProvider(id: string): Promise<void> {
    settingsError.set("");
    try {
      await deleteProviderOp(env.invoke, id);
      await refreshProviders();
    } catch (error) {
      settingsError.set(hostErrorText(error));
    }
  }

  async function setDefaultProvider(id: string): Promise<void> {
    settingsError.set("");
    try {
      await setDefaultProviderOp(env.invoke, id);
      await refreshProviders();
    } catch (error) {
      settingsError.set(hostErrorText(error));
    }
  }

  async function exportData(): Promise<void> {
    settingsError.set("");
    settingsNotice.set("");
    try {
      const data = await env.invoke<unknown>(ASSISTANT_EXPORT_COMMAND, {});
      const content = JSON.stringify(data, null, 2);
      const saved = await env.bridge.hostCall<{ saved?: boolean; path?: string }>(
        "host.save_file",
        {
          title: t("assistant.settings.export"),
          defaultName: "nest-assistant-export.json",
          filters: ["json"],
          content,
        },
      );
      if (saved?.saved) {
        settingsNotice.set(t("assistant.settings.exportSaved", { path: saved.path ?? "" }));
      } else {
        settingsNotice.set(t("assistant.settings.exportCancelled"));
      }
    } catch (error) {
      settingsError.set(t("assistant.settings.exportFailed", { message: hostErrorText(error) }));
    }
  }

  async function clearData(): Promise<void> {
    settingsError.set("");
    settingsNotice.set("");
    if (!session) return;
    try {
      await env.invoke(ASSISTANT_CLEAR_DATA_COMMAND, {});
      await session.ensureDefaultCompanion();
      await session.refreshConversations();
      const next = session.conversations[0] ?? session.archivedConversations[0];
      if (next) await session.openConversation(next.id);
      syncConversations();
      bump();
      settingsNotice.set(t("assistant.settings.clearDataDone"));
    } catch (error) {
      settingsError.set(
        t("assistant.settings.clearDataFailed", { message: hostErrorText(error) }),
      );
    }
  }

  function setLocale(next: string): void {
    const normalized = normalizeLocale(next);
    locale.set(normalized);
    session?.setLanguage(normalized === "en" ? "en" : "zh-CN");
  }

  return {
    t,
    locale,
    language,
    setLocale,
    booting,
    bootError,
    providers,
    keySet,
    conversations,
    archived,
    currentId,
    messages,
    streaming,
    toolCards,
    memoryFacts,
    memoryNotice,
    composerError,
    noticeVisible,
    activeModelLabel,
    mascotState,
    motionEnabled,
    settingsError,
    settingsNotice,
    sidebarOpen,
    settingsOpen,
    memoryOpen,
    auditOpen,
    attachments,
    attachmentsEnabled,
    voice,
    voiceEnabled,
    start,
    dispose,
    send,
    stop,
    retry,
    confirmTool,
    openConversation,
    newConversation,
    archiveConversation,
    restoreConversation,
    renameConversation,
    dismissNotice,
    pickAttachments,
    removeAttachment,
    voiceToggle,
    voiceRetry,
    refreshProviders,
    upsertProvider,
    deleteProvider,
    setDefaultProvider,
    exportData,
    clearData,
  };
}
