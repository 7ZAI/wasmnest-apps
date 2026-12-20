/**
 * AI Chatbox 共享 signal store（桌面 / 移动共用）
 *
 * 所有业务访问经 `HostBridge`：命令走 `appInvoke`，配置走 `app.storage.*`，
 * 流式事件走 `onPluginEvent("ai-chatbox:stream:<id>")`。请求构建与返回解析在
 * `adapters/`；本模块只负责状态、生命周期与失败可见。
 */
import { computed, signal, type Accessor, type Signal } from "nsh";
import type { HostBridge } from "../../../shared/nsh-sdk/index";
import {
  buildCompleteRequest,
  buildModelsRequest,
  buildStreamRequest,
  getAdapter,
  parseModelsResponse,
  parseStreamEvent,
} from "./adapters/registry";
import { SseBuffer } from "./adapters/sse";
import { mergeUsage } from "./adapters/usage";
import type { AdapterMessage, StreamEvent, ThinkingOptions } from "./adapters/types";
import { isValidBaseUrl } from "./adapters/utils";
import {
  normalizePluginConfig,
  normalizeProvider,
  parseModelKey,
  parseStoredProviders,
  modelKey,
} from "./config";
import {
  classifyError,
  errorDisplayText,
  isRateLimitError,
  lastErrorFrom,
  parseErrorStatus,
  rawErrorText,
} from "./errors";
import { normalizeLocale, translate, type AiLocale } from "./i18n";
import { createLifecycleGuard } from "./lifecycle";
import {
  COMMANDS,
  DEFAULT_PLUGIN_CONFIG,
  PLACEHOLDER_TITLE,
  PROVIDER_PRESETS,
  STORAGE_ACTIVE_MODEL,
  STORAGE_ACTIVE_PROVIDER,
  STORAGE_PLUGIN_CONFIG,
  STORAGE_PROVIDERS,
  STORAGE_SIDEBAR_COLLAPSED,
  STREAM_EVENT_PREFIX,
  generateId,
  isPlaceholderTitle,
  nowIso,
  type ApiProvider,
  type ChatMessage,
  type ConversationMeta,
  type PluginConfig,
  type ProviderPreset,
  type Usage,
} from "./types";

export interface RateLimitRetryState {
  attempt: number;
  maxRetries: number;
  countdownSec: number;
  status: number | null;
}

export type ConfigView = "settings" | "templates" | "form";
export type AppPage = "chat" | "settings";

export type ConfirmState =
  | { kind: "delete-conversation"; id: string; title: string }
  | { kind: "delete-provider"; id: string; name: string };

export type UpdateStatus = "idle" | "checking" | "ok" | "available" | "error";

export interface ModelOption {
  value: string;
  label: string;
}

const TOAST_MS = 2200;

/** 移动端平台判定（布局与触控目标差异） */
export function isMobilePlatform(platform: string): boolean {
  const p = platform.toLowerCase();
  return p === "android" || p === "ios" || p === "harmonyos" || p === "iphone" || p === "ipad";
}

export function createAiChatStore(bridge: HostBridge) {
  const isMobile = isMobilePlatform(bridge.params.platform);
  const locale = signal<AiLocale>(normalizeLocale(bridge.params.locale));
  const t = (key: string, params?: Record<string, unknown>): string =>
    translate(locale(), key, params);

  // ==================== 配置状态 ====================
  const providers = signal<ApiProvider[]>([]);
  const activeProviderId = signal("");
  const activeModel = signal("");
  const configLoading = signal(false);
  const pluginConfig = signal<PluginConfig>({ ...DEFAULT_PLUGIN_CONFIG });
  const pluginConfigLoaded = signal(false);
  const settingsError = signal("");

  // ==================== 会话 / 消息 ====================
  const conversations = signal<ConversationMeta[]>([]);
  const currentConvId = signal("");
  const messages = signal<ChatMessage[]>([]);
  const loadingHistory = signal(false);
  const sending = signal(false);
  const streamingContent = signal("");
  const streamingReasoning = signal("");
  const lastError = signal("");
  const dismissedError = signal("");
  const rateLimitRetry = signal<RateLimitRetryState | null>(null);

  // ==================== 界面状态 ====================
  const page = signal<AppPage>("chat");
  const configView = signal<ConfigView>("settings");
  const editingProviderId = signal<string | null>(null);
  const selectedPreset = signal<ProviderPreset | null>(null);
  const sidebarCollapsed = signal(false);
  const drawerOpen = signal(false);
  const confirmState = signal<ConfirmState | null>(null);
  const toast = signal("");
  const updateStatus = signal<UpdateStatus>("idle");
  const updateVersion = signal<string | null>(null);
  const active = signal(true);

  const disposers: Array<() => void> = [];
  const guard = createLifecycleGuard();
  let disposed = false;
  let initialized = false;
  let toastTimer: number | null = null;

  // ==================== 流式内部状态 ====================
  let streamEnded = false;
  let streamDispose: (() => void) | null = null;
  let rateLimitAttempt = 0;
  let retryFireTimer: number | null = null;
  let retryCountdownTimer: number | null = null;
  let pendingContent = "";
  let pendingReasoning = "";
  let rafId: number | null = null;
  const hasRaf = typeof requestAnimationFrame === "function";

  // ==================== 派生状态 ====================
  const activeProvider = computed(
    () => providers().find((p) => p.id === activeProviderId()) ?? null,
  );
  const hasProvider = computed(() => providers().length > 0);
  const currentConversation = computed(
    () => conversations().find((c) => c.id === currentConvId()) ?? null,
  );
  const isStreaming = computed(
    () => sending() && (streamingContent() !== "" || streamingReasoning() !== ""),
  );
  const showReasoning = computed(
    () => pluginConfigLoaded() && pluginConfig().showReasoning,
  );
  const editingProvider = computed(() => {
    const id = editingProviderId();
    return id ? (providers().find((p) => p.id === id) ?? null) : null;
  });
  const editingMode = computed<"add" | "edit">(() =>
    editingProviderId() !== null ? "edit" : "add",
  );
  const modelOptions = computed<ModelOption[]>(() =>
    providers().flatMap((p) =>
      p.models.map((m) => ({ value: modelKey(p.id, m), label: `${p.name} / ${m}` })),
    ),
  );
  const currentModelKey = computed(() =>
    activeProviderId() && activeModel()
      ? modelKey(activeProviderId(), activeModel())
      : "",
  );
  const canRegenerate = computed(() => {
    const list = messages();
    return (
      !sending() &&
      list.length > 0 &&
      list[list.length - 1].role === "assistant"
    );
  });
  const currentTitle = computed(() => {
    const conv = currentConversation();
    if (!conv) return t("title");
    return isPlaceholderTitle(conv.title) ? t("newConversation") : conv.title;
  });
  const lastErrorText = computed(() => errorDisplayText(t, lastError()));
  const visibleErrorText = computed(() => {
    const err = lastError();
    if (!err || err === dismissedError()) return "";
    return errorDisplayText(t, err);
  });
  const messageErrorText = computed(() => {
    const list = messages();
    const last = list[list.length - 1];
    if (!last || last.role !== "assistant" || last.content) return "";
    return errorDisplayText(t, lastError());
  });

  // ==================== 工具 ====================
  function clearTimer(handle: number | null): null {
    if (handle !== null) clearTimeout(handle);
    return null;
  }

  function showToast(message: string): void {
    toast.set(message);
    if (toastTimer !== null) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      if (guard.isActive()) toast.set("");
    }, TOAST_MS);
  }

  function reportFailure(error: unknown): void {
    console.error("[AI Chatbox]", error);
    if (!guard.isActive()) return;
    lastError.set(lastErrorFrom(error));
  }

  function conversationDisplayTitle(title: string): string {
    return isPlaceholderTitle(title) ? t("newConversation") : title;
  }

  function routeString(): string {
    if (page() !== "settings") return "/";
    if (configView() === "settings") return "/settings";
    if (configView() === "templates") return "/settings/templates";
    const id = editingProviderId();
    return id ? `/settings/provider/${encodeURIComponent(id)}` : "/settings/add";
  }

  function reportRoute(): void {
    bridge.reportRoute(routeString());
  }

  // ==================== 供应商配置 ====================
  async function writeStorage(key: string, value: unknown): Promise<void> {
    try {
      await bridge.storageSet(key, value);
    } catch (error) {
      reportFailure(error);
    }
  }

  async function loadAiConfig(): Promise<void> {
    configLoading.set(true);
    try {
      const [rawProviders, rawActiveId, rawModel] = await Promise.all([
        bridge.storageGet<unknown>(STORAGE_PROVIDERS),
        bridge.storageGet<unknown>(STORAGE_ACTIVE_PROVIDER),
        bridge.storageGet<unknown>(STORAGE_ACTIVE_MODEL),
      ]);
      if (!guard.isActive()) return;
      const list = parseStoredProviders(rawProviders);
      const wantedId = typeof rawActiveId === "string" ? rawActiveId : "";
      const restoredId = list.some((p) => p.id === wantedId)
        ? wantedId
        : (list[0]?.id ?? "");
      let modelValue = typeof rawModel === "string" && rawModel ? rawModel : "";
      if (!modelValue) {
        modelValue = list[0]?.activeModel || list[0]?.models[0] || "";
      }
      const restored = list.find((p) => p.id === restoredId);
      if (restored && modelValue && !restored.models.includes(modelValue)) {
        modelValue = restored.activeModel || restored.models[0] || "";
      }
      if (!restored) modelValue = "";
      providers.set(list);
      activeProviderId.set(restoredId);
      activeModel.set(modelValue);
    } catch (error) {
      reportFailure(error);
    } finally {
      if (guard.isActive()) configLoading.set(false);
    }
  }

  async function saveProviders(): Promise<void> {
    await writeStorage(STORAGE_PROVIDERS, providers());
    if (activeProviderId() && !providers().some((p) => p.id === activeProviderId())) {
      activeProviderId.set(providers()[0]?.id ?? "");
      await writeStorage(STORAGE_ACTIVE_PROVIDER, activeProviderId());
    }
  }

  function isFormProvider(input: ProviderPreset | ApiProvider): input is ApiProvider {
    return "activeModel" in input;
  }

  async function addProvider(
    input?: ProviderPreset | ApiProvider,
  ): Promise<ApiProvider> {
    const formObject = input != null && isFormProvider(input);
    let provider: ApiProvider;
    if (formObject) {
      provider = normalizeProvider(input as ApiProvider);
    } else {
      const preset = input as ProviderPreset | undefined;
      const models = preset?.models ? [...preset.models] : [];
      provider = {
        id: generateId(),
        name: preset?.name || "",
        apiKey: "",
        baseUrl: preset?.baseUrl || "",
        apiStyle: "openai",
        models,
        activeModel: models[0] || "",
        presetId: preset?.id,
      };
    }
    providers.set([...providers(), provider]);
    await saveProviders();
    if (!activeProviderId()) await setActiveProvider(provider.id);
    return provider;
  }

  async function updateProvider(provider: ApiProvider): Promise<void> {
    const list = providers();
    const idx = list.findIndex((p) => p.id === provider.id);
    if (idx === -1) return;
    const next = list.slice();
    next[idx] = { ...provider };
    providers.set(next);
    await saveProviders();
    if (activeProviderId() === provider.id) {
      const model = provider.activeModel || provider.models[0] || "";
      activeModel.set(model);
      await writeStorage(STORAGE_ACTIVE_MODEL, model);
    }
  }

  async function removeProvider(id: string): Promise<void> {
    providers.set(providers().filter((p) => p.id !== id));
    await saveProviders();
    if (activeProviderId() === id) {
      const first = providers()[0] ?? null;
      activeProviderId.set(first?.id ?? "");
      activeModel.set(first?.activeModel || first?.models[0] || "");
      await writeStorage(STORAGE_ACTIVE_PROVIDER, activeProviderId());
      await writeStorage(STORAGE_ACTIVE_MODEL, activeModel());
    }
  }

  async function setActiveProvider(id: string): Promise<void> {
    activeProviderId.set(id);
    await writeStorage(STORAGE_ACTIVE_PROVIDER, id);
    const p = providers().find((x) => x.id === id);
    if (p) {
      const model = p.activeModel || p.models[0] || "";
      activeModel.set(model);
      await writeStorage(STORAGE_ACTIVE_MODEL, model);
    }
  }

  async function setActiveModel(key: string): Promise<void> {
    const parsed = parseModelKey(key);
    if (!parsed) return;
    if (parsed.providerId !== activeProviderId()) {
      await setActiveProvider(parsed.providerId);
    }
    activeModel.set(parsed.model);
    await writeStorage(STORAGE_ACTIVE_MODEL, parsed.model);
    const p = activeProvider();
    if (p) {
      await updateProvider({ ...p, activeModel: parsed.model });
    }
  }

  function buildRequestProvider(overrideModel?: string): ApiProvider | null {
    const p = activeProvider();
    if (!p) return null;
    return {
      ...p,
      model: overrideModel || activeModel() || p.activeModel || p.models[0] || "",
    };
  }

  async function fetchModels(provider: ApiProvider): Promise<string[]> {
    if (!isValidBaseUrl(provider.baseUrl)) {
      throw new Error("invalid base url");
    }
    const request = buildModelsRequest(provider);
    const result = await bridge.appInvoke<{ status?: number; body?: string }>(
      COMMANDS.fetchModels,
      { request },
    );
    const status = Number(result?.status ?? 0);
    const body = String(result?.body ?? "");
    if (status !== 200) {
      throw new Error(`API error ${status}: ${body}`);
    }
    return parseModelsResponse(provider.apiStyle, body);
  }

  async function testConnection(provider: ApiProvider): Promise<string> {
    if (!isValidBaseUrl(provider.baseUrl)) {
      throw new Error("invalid base url");
    }
    const request = buildCompleteRequest(provider, [{ role: "user", content: "ping" }]);
    const result = await bridge.appInvoke<{ status?: number; body?: string }>(
      COMMANDS.chatComplete,
      { request },
    );
    const status = Number(result?.status ?? 0);
    const body = String(result?.body ?? "");
    if (status !== 200) {
      throw new Error(`API error ${status}: ${body}`);
    }
    return getAdapter(provider.apiStyle).parseCompleteResponse(body);
  }

  // ==================== 插件配置 ====================
  async function loadPluginConfig(): Promise<void> {
    try {
      const raw = await bridge.storageGet<unknown>(STORAGE_PLUGIN_CONFIG);
      if (!guard.isActive()) return;
      pluginConfig.set(normalizePluginConfig(raw));
    } catch (error) {
      reportFailure(error);
    } finally {
      if (guard.isActive()) pluginConfigLoaded.set(true);
    }
  }

  async function savePluginConfig(next: PluginConfig): Promise<void> {
    const normalized = normalizePluginConfig(next);
    pluginConfig.set(normalized);
    try {
      await bridge.storageSet(STORAGE_PLUGIN_CONFIG, { ...normalized });
      if (guard.isActive()) settingsError.set("");
    } catch (error) {
      console.error("[AI Chatbox] Failed to save plugin config:", error);
      if (guard.isActive()) settingsError.set(t("storageFailed"));
    }
  }

  async function loadSidebarCollapsed(): Promise<void> {
    try {
      const saved = await bridge.storageGet<unknown>(STORAGE_SIDEBAR_COLLAPSED);
      if (guard.isActive() && typeof saved === "boolean") sidebarCollapsed.set(saved);
    } catch (error) {
      console.error("[AI Chatbox] Failed to load sidebar state:", error);
    }
  }

  function toggleSidebar(): void {
    const next = !sidebarCollapsed();
    sidebarCollapsed.set(next);
    void writeStorage(STORAGE_SIDEBAR_COLLAPSED, next);
  }

  // ==================== 页面 / 返回键 ====================
  function openSettings(initialView: "settings" | "templates" = "settings"): void {
    page.set("settings");
    configView.set(initialView === "templates" ? "templates" : "settings");
    editingProviderId.set(null);
    selectedPreset.set(null);
    drawerOpen.set(false);
    reportRoute();
  }

  function closeSettings(): void {
    page.set("chat");
    configView.set("settings");
    editingProviderId.set(null);
    selectedPreset.set(null);
    reportRoute();
  }

  function configGoBack(): void {
    if (page() !== "settings") return;
    if (configView() === "settings") {
      closeSettings();
      return;
    }
    if (configView() === "templates") {
      configView.set("settings");
      editingProviderId.set(null);
      selectedPreset.set(null);
      reportRoute();
      return;
    }
    configView.set(editingProviderId() !== null ? "settings" : "templates");
    editingProviderId.set(null);
    selectedPreset.set(null);
    reportRoute();
  }

  function openTemplates(): void {
    configView.set("templates");
    editingProviderId.set(null);
    selectedPreset.set(null);
    reportRoute();
  }

  function choosePreset(preset: ProviderPreset | null): void {
    editingProviderId.set(null);
    selectedPreset.set(preset);
    configView.set("form");
    reportRoute();
  }

  function startEditProvider(id: string): void {
    editingProviderId.set(id);
    selectedPreset.set(null);
    configView.set("form");
    reportRoute();
  }

  async function saveProviderFromForm(provider: ApiProvider): Promise<void> {
    if (editingProviderId() !== null) {
      await updateProvider(provider);
    } else {
      await addProvider(provider);
    }
    if (!guard.isActive()) return;
    configView.set("settings");
    editingProviderId.set(null);
    selectedPreset.set(null);
    reportRoute();
  }

  function setDrawerOpen(open: boolean): void {
    drawerOpen.set(open);
  }

  function askDeleteConversation(id: string): void {
    const conv = conversations().find((c) => c.id === id);
    if (!conv) return;
    confirmState.set({
      kind: "delete-conversation",
      id,
      title: conversationDisplayTitle(conv.title),
    });
  }

  function askDeleteProvider(id: string): void {
    const provider = providers().find((p) => p.id === id);
    if (!provider) return;
    confirmState.set({ kind: "delete-provider", id, name: provider.name });
  }

  function dismissConfirm(): void {
    confirmState.set(null);
  }

  async function confirmDelete(): Promise<void> {
    const state = confirmState();
    if (!state) return;
    confirmState.set(null);
    if (state.kind === "delete-conversation") {
      await deleteConversation(state.id);
      return;
    }
    await removeProvider(state.id);
    if (!guard.isActive()) return;
    configView.set("settings");
    editingProviderId.set(null);
    selectedPreset.set(null);
    reportRoute();
  }

  function handleBack(): boolean {
    if (confirmState() !== null) {
      confirmState.set(null);
      return true;
    }
    if (isMobile && drawerOpen()) {
      drawerOpen.set(false);
      return true;
    }
    if (page() === "settings") {
      configGoBack();
      return true;
    }
    return false;
  }

  // ==================== 会话 / 消息 ====================
  function withMessageKeys(list: ChatMessage[]): ChatMessage[] {
    return list.map((m) => (m.key ? m : { ...m, key: generateId() }));
  }

  async function loadConversations(): Promise<void> {
    loadingHistory.set(true);
    try {
      const result = await bridge.appInvoke<{ conversations?: ConversationMeta[] }>(
        COMMANDS.listConversations,
        {},
      );
      if (!guard.isActive()) return;
      if (result && Array.isArray(result.conversations)) {
        conversations.set(result.conversations);
      }
    } catch (error) {
      reportFailure(error);
    } finally {
      if (guard.isActive()) loadingHistory.set(false);
    }
  }

  async function loadMessages(convId: string): Promise<void> {
    try {
      const result = await bridge.appInvoke<{ messages?: ChatMessage[] }>(
        COMMANDS.getMessages,
        { conversationId: convId },
      );
      if (!guard.isActive()) return;
      messages.set(Array.isArray(result?.messages) ? withMessageKeys(result.messages) : []);
    } catch (error) {
      reportFailure(error);
      if (!guard.isActive()) return;
      messages.set([]);
    }
    currentConvId.set(convId);
  }

  async function saveConversation(conv: ConversationMeta): Promise<void> {
    try {
      await bridge.appInvoke(COMMANDS.saveConversation, { conversation: conv });
    } catch (error) {
      reportFailure(error);
    }
  }

  async function saveMessage(
    convId: string,
    msg: ChatMessage,
    replaceLastAssistant = false,
  ): Promise<void> {
    try {
      await bridge.appInvoke(COMMANDS.saveMessage, {
        conversationId: convId,
        role: msg.role,
        content: msg.content,
        timestamp: msg.timestamp,
        model: msg.model || null,
        usage: msg.usage || null,
        reasoning: msg.reasoning || null,
        replaceLastAssistant,
      });
    } catch (error) {
      reportFailure(error);
    }
  }

  async function newConversation(): Promise<void> {
    if (sending()) return;
    const provider = activeProvider();
    const conv: ConversationMeta = {
      id: generateId(),
      title: PLACEHOLDER_TITLE,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      providerId: activeProviderId(),
      providerName: provider?.name || "",
      model: activeModel() || provider?.activeModel || "",
    };
    conversations.set([conv, ...conversations()]);
    await saveConversation(conv);
    if (!guard.isActive()) return;
    await loadMessages(conv.id);
  }

  async function renameConversation(convId: string, title: string): Promise<void> {
    const trimmed = title.trim();
    if (!trimmed) return;
    const list = conversations();
    const idx = list.findIndex((c) => c.id === convId);
    if (idx === -1) return;
    const updated: ConversationMeta = { ...list[idx], title: trimmed, updatedAt: nowIso() };
    const next = list.slice();
    next[idx] = updated;
    conversations.set(next);
    await saveConversation(updated);
  }

  async function deleteConversation(convId: string): Promise<boolean> {
    try {
      await bridge.appInvoke(COMMANDS.deleteConversation, { conversationId: convId });
    } catch (error) {
      reportFailure(error);
      return false;
    }
    if (!guard.isActive()) return false;
    conversations.set(conversations().filter((c) => c.id !== convId));
    if (currentConvId() === convId) {
      currentConvId.set("");
      messages.set([]);
    }
    return true;
  }

  async function switchConversation(convId: string): Promise<void> {
    if (sending()) return;
    if (convId === currentConvId()) return;
    await loadMessages(convId);
  }

  // ==================== 流式发送 ====================
  function clearRateLimitTimers(): void {
    retryFireTimer = clearTimer(retryFireTimer);
    if (retryCountdownTimer !== null) {
      clearInterval(retryCountdownTimer);
      retryCountdownTimer = null;
    }
  }

  function flushStreamingState(): void {
    rafId = null;
    if (!pendingContent && !pendingReasoning) return;
    const content = streamingContent() + pendingContent;
    const reasoning = streamingReasoning() + pendingReasoning;
    pendingContent = "";
    pendingReasoning = "";
    streamingContent.set(content);
    streamingReasoning.set(reasoning);
    const list = messages();
    const last = list[list.length - 1];
    if (last && last.role === "assistant") {
      messages.set([...list.slice(0, -1), { ...last, content, reasoning }]);
    }
  }

  function scheduleFlush(): void {
    if (hasRaf) {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        flushStreamingState();
      });
    } else {
      flushStreamingState();
    }
  }

  function flushStreamingNow(): void {
    if (hasRaf && rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    flushStreamingState();
  }

  function buildRequestMessages(): AdapterMessage[] {
    const result: AdapterMessage[] = [];
    for (const m of messages()) {
      if (!m.content) continue;
      result.push({ role: m.role, content: m.content });
    }
    return result;
  }

  async function touchConversationMeta(): Promise<void> {
    const conv = currentConversation();
    if (!conv) return;
    const provider = activeProvider();
    const updated: ConversationMeta = {
      ...conv,
      updatedAt: nowIso(),
      providerId: provider ? provider.id : conv.providerId,
      providerName: provider ? provider.name : conv.providerName,
      model: activeModel() || conv.model,
    };
    conversations.set(
      conversations().map((c) => (c.id === updated.id ? updated : c)),
    );
    await saveConversation(updated);
  }

  async function finishStream(
    completed: boolean,
    errorText?: string,
    usage?: Usage,
    replaceAssistantRow = false,
  ): Promise<void> {
    if (streamEnded) return;
    streamEnded = true;
    clearRateLimitTimers();
    rateLimitRetry.set(null);
    flushStreamingNow();
    streamDispose?.();
    streamDispose = null;
    sending.set(false);
    streamingContent.set("");
    streamingReasoning.set("");
    if (!guard.isActive()) return;

    const list = messages();
    const last = list[list.length - 1];
    if (last && last.role === "assistant") {
      let updated = last;
      if (usage) updated = { ...updated, usage };
      if (errorText) {
        lastError.set(classifyError(errorText) ?? errorText);
      }
      if (usage) {
        messages.set([...list.slice(0, -1), updated]);
      }
      if (
        completed ||
        updated.content.trim() ||
        updated.reasoning?.trim() ||
        replaceAssistantRow
      ) {
        await saveMessage(currentConvId(), updated, replaceAssistantRow);
      }
    }
    if (completed) await touchConversationMeta();
  }

  function sendMessage(content: string, replaceLast = false): Promise<void> {
    const provider = buildRequestProvider();
    if (!provider) {
      lastError.set("pleaseConfigure");
      return Promise.resolve();
    }
    if (sending()) return Promise.resolve();
    if (!provider.apiKey.trim()) {
      lastError.set("apiKeyRequired");
      return Promise.resolve();
    }
    if (!isValidBaseUrl(provider.baseUrl)) {
      lastError.set("baseUrlInvalid");
      return Promise.resolve();
    }

    return (async () => {
      if (!currentConvId()) {
        await newConversation();
        if (!guard.isActive()) return;
      }
      const conv = currentConversation();
      if (!conv) return;

      if (!replaceLast) {
        const userMsg: ChatMessage = {
          key: generateId(),
          role: "user",
          content,
          timestamp: nowIso(),
        };
        messages.set([...messages(), userMsg]);
        await saveMessage(conv.id, userMsg);
        if (!guard.isActive()) return;
        if (isPlaceholderTitle(conv.title)) {
          const title = content.slice(0, 30) + (content.length > 30 ? "…" : "");
          const updated: ConversationMeta = { ...conv, title };
          conversations.set(
            conversations().map((c) => (c.id === conv.id ? updated : c)),
          );
          await saveConversation(updated);
          if (!guard.isActive()) return;
        }
      }

      const assistantMsg: ChatMessage = {
        key: generateId(),
        role: "assistant",
        content: "",
        timestamp: nowIso(),
        model: provider.model,
      };
      messages.set([...messages(), assistantMsg]);
      lastError.set("");
      dismissedError.set("");
      sending.set(true);
      streamingContent.set("");
      streamingReasoning.set("");
      streamEnded = false;
      pendingContent = "";
      pendingReasoning = "";
      rateLimitAttempt = 0;

      const requestMessages = buildRequestMessages();
      const activeProviderRef: ApiProvider = provider;

      function rateLimitParams() {
        const pc = pluginConfig();
        return {
          maxRetries: pc.rateLimitMaxRetries,
          initialDelayMs: pc.rateLimitInitialDelayMs,
          maxDelayMs: pc.rateLimitMaxDelayMs,
        };
      }

      function nothingReceived(): boolean {
        return (
          !streamingContent() &&
          !streamingReasoning() &&
          !pendingContent &&
          !pendingReasoning
        );
      }

      function startStream(): void {
        const streamId = generateId();
        const sse = new SseBuffer();
        let usageAcc: Usage | undefined;
        const pc = pluginConfig();
        const thinkingOptions: ThinkingOptions = {
          thinkingMode: pc.thinkingMode,
          reasoningEffort: pc.reasoningEffort,
        };
        const request = buildStreamRequest(
          activeProviderRef,
          requestMessages,
          streamId,
          thinkingOptions,
        );

        const applyStreamEvent = (ev: StreamEvent): void => {
          if (ev.chunk) {
            pendingContent += ev.chunk;
            scheduleFlush();
          }
          if (ev.reasoning) {
            pendingReasoning += ev.reasoning;
            scheduleFlush();
          }
          if (ev.usage) usageAcc = mergeUsage(usageAcc, ev.usage);
          if (ev.done) {
            void finishStream(true, undefined, usageAcc, replaceLast);
          }
        };

        streamDispose = bridge.onPluginEvent(STREAM_EVENT_PREFIX + streamId, (payload) => {
          if (streamEnded || !guard.isActive()) return;
          if (!payload || typeof payload !== "object") return;
          const data = payload as { chunk?: unknown; error?: unknown; done?: unknown };
          if (typeof data.chunk === "string") {
            for (const chunkData of sse.push(data.chunk)) {
              if (streamEnded) break;
              const ev = parseStreamEvent(activeProviderRef.apiStyle, chunkData);
              if (ev) applyStreamEvent(ev);
            }
          } else if (typeof data.error === "string" && data.error) {
            handleStreamError(data.error);
          } else if (data.done) {
            for (const chunkData of sse.flush()) {
              if (streamEnded) break;
              const ev = parseStreamEvent(activeProviderRef.apiStyle, chunkData);
              if (ev) applyStreamEvent(ev);
            }
            void finishStream(true, undefined, usageAcc, replaceLast);
          }
        });

        bridge
          .appInvoke(COMMANDS.chatStream, { streamId, request })
          .catch((error: unknown) => {
            if (streamEnded || !guard.isActive()) return;
            handleStreamError(rawErrorText(error));
          });
      }

      function handleStreamError(errorText: string): void {
        if (!isRateLimitError(errorText) || !nothingReceived()) {
          void finishStream(false, errorText, undefined, replaceLast);
          return;
        }
        const { maxRetries } = rateLimitParams();
        if (maxRetries <= 0 || rateLimitAttempt >= maxRetries) {
          if (rateLimitAttempt > 0) {
            console.error("[AI Chatbox] Rate limit persists after retries:", errorText);
            void finishStream(false, "rateLimitExhausted", undefined, replaceLast);
          } else {
            void finishStream(false, errorText, undefined, replaceLast);
          }
          return;
        }
        scheduleRateLimitRetry(errorText);
      }

      function scheduleRateLimitRetry(errorText: string): void {
        rateLimitAttempt += 1;
        const { maxRetries, initialDelayMs, maxDelayMs } = rateLimitParams();
        const delayMs = Math.min(initialDelayMs * 2 ** (rateLimitAttempt - 1), maxDelayMs);

        streamDispose?.();
        streamDispose = null;
        rateLimitRetry.set({
          attempt: rateLimitAttempt,
          maxRetries,
          countdownSec: Math.ceil(delayMs / 1000),
          status: parseErrorStatus(errorText),
        });
        const deadline = Date.now() + delayMs;
        retryCountdownTimer = setInterval(() => {
          const state = rateLimitRetry();
          if (!state) return;
          rateLimitRetry.set({
            ...state,
            countdownSec: Math.max(0, Math.ceil((deadline - Date.now()) / 1000)),
          });
        }, 500);
        retryFireTimer = setTimeout(() => {
          clearRateLimitTimers();
          rateLimitRetry.set(null);
          pendingContent = "";
          pendingReasoning = "";
          if (!guard.isActive() || streamEnded) return;
          startStream();
        }, delayMs);
      }

      startStream();
    })();
  }

  function stopGeneration(): void {
    if (!sending()) return;
    void finishStream(false);
  }

  function abortRateLimitRetry(): void {
    if (!rateLimitRetry()) return;
    void finishStream(false, "rateLimitAborted");
  }

  async function regenerate(): Promise<void> {
    if (sending()) return;
    const list = messages();
    let idx = -1;
    for (let i = list.length - 1; i >= 0; i--) {
      if (list[i].role === "user") {
        idx = i;
        break;
      }
    }
    if (idx === -1) return;
    const content = list[idx].content;
    messages.set(list.slice(0, idx + 1));
    await sendMessage(content, true);
  }

  function deleteMessage(message: ChatMessage): void {
    const idx = messages().findIndex((m) =>
      message.key ? m.key === message.key : m === message,
    );
    if (idx === -1) return;
    messages.set([...messages().slice(0, idx), ...messages().slice(idx + 1)]);
  }

  // ==================== 复制 / 更新检查 ====================
  async function copyText(text: string): Promise<void> {
    try {
      const result = await bridge.clipboardWrite(text);
      if (!result || result.ok !== true) {
        throw new Error("host.clipboard_write failed");
      }
      if (!guard.isActive()) return;
      showToast(t("copied"));
    } catch (error) {
      console.error("[AI Chatbox] Clipboard write failed:", error);
      if (!guard.isActive()) return;
      showToast(t("copyFailed"));
    }
  }

  async function checkUpdate(): Promise<void> {
    if (updateStatus() === "checking") return;
    updateStatus.set("checking");
    updateVersion.set(null);
    try {
      const info = await bridge.checkForUpdate();
      if (!guard.isActive()) return;
      if (info.available) {
        updateStatus.set("available");
        updateVersion.set(info.latest_version);
      } else {
        updateStatus.set("ok");
      }
    } catch (error) {
      console.error("[AI Chatbox] Update check failed:", error);
      if (guard.isActive()) updateStatus.set("error");
    }
  }

  // ==================== 宿主事件与生命周期 ====================
  function attachBridgeEvents(): void {
    disposers.push(
      bridge.onLocaleChange((next) => locale.set(normalizeLocale(next))),
    );
    disposers.push(
      bridge.onBackRequest((requestId) => {
        const consumed = handleBack();
        void bridge.backResult(requestId, consumed).catch((error) => {
          console.error("[AI Chatbox] backResult failed:", error);
        });
      }),
    );
    disposers.push(
      bridge.onActiveChange((isActive) => {
        active.set(isActive);
        if (!isActive && sending()) {
          void finishStream(false);
        } else if (!isActive) {
          clearRateLimitTimers();
        }
      }),
    );
  }

  async function init(): Promise<void> {
    if (initialized || disposed) return;
    initialized = true;
    attachBridgeEvents();
    reportRoute();
    await Promise.all([
      loadAiConfig(),
      loadPluginConfig(),
      loadConversations(),
      loadSidebarCollapsed(),
    ]);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    toastTimer = clearTimer(toastTimer);
    clearRateLimitTimers();
    if (hasRaf && rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    streamDispose?.();
    streamDispose = null;
    for (const off of disposers) off();
    disposers.length = 0;
    guard.deactivate("unmount");
  }

  return {
    // identity / platform
    isMobile,
    locale,
    t,
    // config state
    providers,
    activeProviderId,
    activeProvider,
    activeModel,
    configLoading,
    hasProvider,
    pluginConfig,
    pluginConfigLoaded,
    showReasoning,
    settingsError,
    // derived config
    editingProvider,
    editingMode,
    modelOptions,
    currentModelKey,
    // conversation state
    conversations,
    currentConvId,
    currentConversation,
    currentTitle,
    messages,
    loadingHistory,
    sending,
    isStreaming,
    streamingContent,
    streamingReasoning,
    lastError,
    lastErrorText,
    visibleErrorText,
    messageErrorText,
    rateLimitRetry,
    canRegenerate,
    // ui state
    page,
    configView,
    editingProviderId,
    selectedPreset,
    sidebarCollapsed,
    drawerOpen,
    confirmState,
    toast,
    updateStatus,
    updateVersion,
    active,
    // config actions
    loadAiConfig,
    savePluginConfig,
    addProvider,
    updateProvider,
    removeProvider,
    setActiveProvider,
    setActiveModel,
    buildRequestProvider,
    fetchModels,
    testConnection,
    toggleSidebar,
    // page / back / confirm
    openSettings,
    closeSettings,
    configGoBack,
    openTemplates,
    choosePreset,
    startEditProvider,
    saveProviderFromForm,
    setDrawerOpen,
    askDeleteConversation,
    askDeleteProvider,
    dismissConfirm,
    confirmDelete,
    // conversation actions
    loadConversations,
    newConversation,
    renameConversation,
    deleteConversation,
    switchConversation,
    sendMessage,
    stopGeneration,
    abortRateLimitRetry,
    regenerate,
    deleteMessage,
    conversationDisplayTitle,
    // misc
    dismissError: () => dismissedError.set(lastError()),
    copyText,
    checkUpdate,
    init,
    dispose,
  };
}

export type AiChatStore = ReturnType<typeof createAiChatStore>;
