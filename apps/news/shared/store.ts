/**
 * News NSH signal store（桌面 / 移动共享）
 *
 * 所有数据经 `HostBridge`（`app.invoke` / `host.*` / 宿主事件）取回，不直接碰网络
 * 或文件；命令失败保留分类码与详情交给界面展示（fail-visible）。
 */
import { computed, signal, type Accessor, type Signal } from "nsh";
import type { HostBridge } from "../../../shared/nsh-sdk/index";
import type { HostPluginInfo } from "../../../shared/nsh-sdk/index";
import { errorKindText, parseError, type NewsError } from "./errors";
import { clampWeight } from "./format";
import { translate, normalizeLocale, type NewsLocale } from "./i18n";
import { createLifecycleGuard, isDeactivatedRejection } from "./lifecycle";
import {
  DEFAULT_QUOTA_SETTINGS,
  DEFAULT_REFRESH_INTERVAL_MINUTES,
  UNGROUPED_CIRCLE_ID,
  type AppView,
  type ClearMode,
  type ClearedStats,
  type CredentialSummary,
  type DetailEntry,
  type DetailMode,
  type FeedView,
  type FetchLogEntry,
  type HotBoard,
  type HotProvider,
  type NewsCircle,
  type NewsFeed,
  type NewsItem,
  type NewsOrigin,
  type NewsSettings,
  type NewsSource,
  type QuotaReport,
  type QuotaSettings,
  type QuotaStatus,
  type ReaderStats,
  type ReaderView,
  type RefreshOutcome,
  type SourceFetchResult,
} from "./types";
import { quotaFromSettings, validateQuotaForm } from "./validation";

export interface SourceDraft {
  id?: string;
  name: string;
  kind: string;
  url: string;
  circleId?: string | null;
  weight: number;
  enabled?: boolean;
  authId?: string | null;
}

export interface CircleDraft {
  id?: string;
  name: string;
  weight: number;
}

export interface CredentialDraft {
  id?: string;
  kind: string;
  label: string;
  cookie?: string;
  bearer?: string;
  csrfToken?: string;
}

export interface AiDraft {
  aiEnabled: boolean;
  aiBaseUrl: string;
  aiModel: string;
  aiApiKey?: string;
}

export type SettingsTab = "sources" | "circles" | "ai" | "log" | "data" | "about";

export type CopyResult = "copied" | "fallback";

export const SETTINGS_TABS: SettingsTab[] = ["sources", "circles", "ai", "log", "data", "about"];

const RELATIVE_CLOCK_MS = 60_000;
const TOAST_MS = 2600;
const AI_CHUNK = 5;

function nowMs(): number {
  return Date.now();
}

export function createNewsStore(bridge: HostBridge) {
  const locale = signal<NewsLocale>(normalizeLocale(bridge.params.locale));
  const t = (key: string, params?: Record<string, unknown>): string =>
    translate(locale(), key, params);

  // ==================== 主视图 / 信息流 ====================
  const view = signal<AppView>("today");
  const circleId = signal<string | null>(null);
  const circles = signal<NewsCircle[]>([]);
  const sources = signal<NewsSource[]>([]);
  const items = signal<NewsItem[]>([]);
  const windowHours = signal<number | null>(24);
  const generatedAt = signal(0);
  const now = signal(nowMs());
  const loading = signal(false);
  const refreshing = signal(false);
  const error = signal<string | null>(null);
  const readerEnabled = signal(true);
  const readerSettingsReady = signal(false);
  const lastKnownReaderEnabled = signal<boolean | null>(null);
  const readerSettingsWarning = signal<NewsError | null>(null);
  const page = signal<"settings" | null>(null);
  const lastOutcome = signal<RefreshOutcome | null>(null);
  const quota = signal<QuotaReport | null>(null);
  const quotaStatus = signal<QuotaStatus | null>(null);
  const quotaStatusError = signal<string | null>(null);
  const deferred = signal(0);

  // ==================== 详情 / 阅读 ====================
  const detailEntry = signal<DetailEntry | null>(null);
  const detailMode = signal<DetailMode>("summary");
  const detailLoading = signal(false);
  const readerStatus = signal<"idle" | "loading" | "ready" | "failed" | "disabled">("idle");
  const readerView = signal<ReaderView | null>(null);
  const readerError = signal<NewsError | null>(null);
  const readerStats = signal<ReaderStats | null>(null);

  // ==================== 热榜 ====================
  const hotProviders = signal<HotProvider[]>([]);
  const hotProvider = signal("");
  const hotBoard = signal<HotBoard | null>(null);
  const hotLoading = signal(false);
  const hotError = signal<NewsError | null>(null);

  // ==================== 设置页数据 ====================
  const settingsTab = signal<SettingsTab>("sources");
  const credentials = signal<CredentialSummary[]>([]);
  const newsSettings = signal<NewsSettings | null>(null);
  const fetchLog = signal<FetchLogEntry[]>([]);
  const settingsLoading = signal(false);
  const settingsBusy = signal(false);
  const settingsError = signal<string | null>(null);
  const autostartReadable = signal(false);
  const autostartEnabled = signal<boolean | null>(null);
  const aiProgress = signal<{ done: number; total: number } | null>(null);

  // ==================== 界面辅助 ====================
  const toast = signal("");
  const lastErrorText = signal("");
  const copyFallbackUrl = signal("");
  const active = signal(true);

  const failedSources: Accessor<SourceFetchResult[]> = computed(() =>
    (lastOutcome()?.results ?? []).filter(
      (result) => !result.ok && !result.skipped && !!result.errorKind,
    ),
  );
  const detailItem = computed<NewsItem | null>(() => {
    const entry = detailEntry();
    return entry && entry.kind === "item" ? entry.item : null;
  });

  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let clockTimer: ReturnType<typeof setInterval> | null = null;
  let detailSeq = 0;
  let hotSeq = 0;
  let readerSeq = 0;
  let autoReadItemId = "";
  const guard = createLifecycleGuard();
  const disposers: Array<() => void> = [];

  // ==================== 工具 ====================
  function clearTimer(handle: ReturnType<typeof setTimeout> | null): null {
    if (handle) clearTimeout(handle);
    return null;
  }

  function showToast(message: string): void {
    toast.set(message);
    toastTimer = clearTimer(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = null;
      toast.set("");
    }, TOAST_MS);
  }

  function reportError(errorValue: unknown): string {
    const parsed = parseError(errorValue);
    const base = t(`news.error.${parsed.code}`);
    const text = parsed.detail ? `${base}（${parsed.detail}）` : base;
    lastErrorText.set(text);
    showToast(text);
    return text;
  }

  function handleCommandError(errorValue: unknown): boolean {
    if (!guard.assertActive()) return true;
    if (isDeactivatedRejection(errorValue)) {
      guard.deactivate("command-rejected");
      return true;
    }
    return false;
  }

  function reportRoute(): void {
    const entry = detailEntry();
    let route = "/";
    if (page() === "settings") {
      route = "/settings";
    } else if (entry) {
      route =
        entry.kind === "item"
          ? `/item/${entry.item.id}`
          : `/hot/${entry.entry.rank}`;
    } else if (view() === "hot") {
      route = "/hot";
    } else if (view() === "saved") {
      route = "/saved";
    } else {
      route = circleId() ? `/today/${encodeURIComponent(circleId()!)}` : "/today";
    }
    bridge.reportRoute(route);
  }

  // ==================== 信息流 ====================
  function feedView(): FeedView {
    return view() === "saved" ? "saved" : "today";
  }

  async function load(): Promise<void> {
    if (!guard.isActive()) return;
    loading.set(true);
    error.set(null);
    try {
      const feed = await bridge.appInvoke<NewsFeed>("news.list-feed", {
        view: feedView(),
        circleId: circleId(),
        nowMs: nowMs(),
      });
      if (!guard.assertActive()) return;
      items.set(feed.items ?? []);
      windowHours.set(feed.windowHours);
      generatedAt.set(feed.generatedAt);
      quota.set(feed.quota ?? null);
      now.set(nowMs());
    } catch (e) {
      if (handleCommandError(e)) return;
      items.set([]);
      const parsed = parseError(e);
      error.set(parsed.detail ? `${parsed.code}: ${parsed.detail}` : parsed.code);
    } finally {
      if (guard.isActive()) loading.set(false);
    }
  }

  async function loadCircles(): Promise<void> {
    if (!guard.isActive()) return;
    try {
      const result = await bridge.appInvoke<{ circles: NewsCircle[] }>("news.list-circles");
      if (!guard.assertActive()) return;
      circles.set(result.circles ?? []);
    } catch {
      if (!guard.isActive()) return;
      circles.set([]);
    }
  }

  async function loadSources(): Promise<void> {
    if (!guard.isActive()) return;
    try {
      const result = await bridge.appInvoke<{ sources: NewsSource[] }>("news.list-sources");
      if (!guard.assertActive()) return;
      sources.set(result.sources ?? []);
    } catch {
      if (!guard.isActive()) return;
      sources.set([]);
    }
  }

  async function loadNewsSettings(): Promise<void> {
    if (!guard.isActive()) return;
    try {
      const settings = await bridge.appInvoke<NewsSettings>("news.get-settings");
      if (!guard.assertActive()) return;
      const enabled = !!settings.readerEnabled;
      readerEnabled.set(enabled);
      lastKnownReaderEnabled.set(enabled);
      readerSettingsWarning.set(null);
      newsSettings.set(settings);
    } catch (e) {
      if (handleCommandError(e)) return;
      readerEnabled.set(lastKnownReaderEnabled() ?? true);
      readerSettingsWarning.set(parseError(e));
    } finally {
      if (guard.isActive()) readerSettingsReady.set(true);
    }
  }

  async function loadQuotaStatus(): Promise<void> {
    if (!guard.isActive()) return;
    try {
      const status = await bridge.appInvoke<QuotaStatus>("news.quota-status", {
        nowMs: nowMs(),
      });
      if (!guard.assertActive()) return;
      quotaStatus.set(status);
      quotaStatusError.set(null);
    } catch (e) {
      if (handleCommandError(e)) return;
      quotaStatus.set(null);
      const parsed = parseError(e);
      quotaStatusError.set(parsed.detail ? `${parsed.code}: ${parsed.detail}` : parsed.code);
    }
  }

  async function setView(next: AppView): Promise<void> {
    if (next === "hot") {
      view.set("hot");
      page.set(null);
      closeDetail();
      reportRoute();
      await ensureHotLoaded();
      return;
    }
    view.set(next);
    page.set(null);
    closeDetail();
    if (next !== "today") circleId.set(null);
    reportRoute();
    await load();
  }

  async function selectCircle(id: string | null): Promise<void> {
    circleId.set(id);
    view.set("today");
    page.set(null);
    closeDetail();
    reportRoute();
    await load();
  }

  function dismissBanner(): void {
    lastOutcome.set(null);
    deferred.set(0);
  }

  function applyOutcome(outcome: RefreshOutcome): void {
    if (!guard.isActive()) return;
    lastOutcome.set(outcome);
    deferred.set(outcome.deferred ?? 0);
  }

  async function refresh(): Promise<RefreshOutcome | null> {
    if (!guard.isActive()) return null;
    refreshing.set(true);
    try {
      const outcome = await bridge.appInvoke<RefreshOutcome>("news.refresh-all", {
        nowMs: nowMs(),
      });
      if (!guard.assertActive()) return null;
      applyOutcome(outcome);
      await Promise.all([load(), loadSources(), loadCircles(), loadQuotaStatus()]);
      if (outcome.blocked) showToast(t("news.banner.blocked"));
      else if ((outcome.deferred ?? 0) > 0) {
        showToast(t("news.toast.refreshedPartial", { newItems: outcome.newItems, deferred: outcome.deferred }));
      } else {
        showToast(t("news.toast.refreshed", { newItems: outcome.newItems }));
      }
      return outcome;
    } catch (e) {
      if (handleCommandError(e)) return null;
      const parsed = parseError(e);
      error.set(parsed.detail ? `${parsed.code}: ${parsed.detail}` : parsed.code);
      return null;
    } finally {
      if (guard.isActive()) refreshing.set(false);
    }
  }

  async function refreshStale(): Promise<void> {
    if (!guard.isActive()) return;
    try {
      const outcome = await bridge.appInvoke<RefreshOutcome>("news.refresh-stale", {
        nowMs: nowMs(),
      });
      if (!guard.assertActive()) return;
      if (outcome.newItems > 0 || outcome.failed > 0 || (outcome.quotaDropped ?? 0) > 0) {
        applyOutcome(outcome);
        await load();
      }
      await Promise.all([loadSources(), loadQuotaStatus()]);
    } catch (e) {
      handleCommandError(e);
    }
  }

  // ==================== 详情 / 收藏 / 已读 ====================
  async function openDetail(
    entry: DetailEntry,
    returnFocus: { kind: "item"; itemId: string } | { kind: "hot"; rank: number },
  ): Promise<void> {
    const current = detailEntry();
    if (
      entry.kind === "item" &&
      current?.kind === "item" &&
      current.item.id === entry.item.id
    ) {
      return;
    }
    const seq = ++detailSeq;
    detailEntry.set(entry);
    detailMode.set("summary");
    copyFallbackUrl.set("");
    readerReset();
    reportRoute();
    if (entry.kind !== "item") return;

    const item = entry.item;
    if (!item.read) {
      updateItemLocal(item.id, { read: true });
      try {
        await bridge.appInvoke("news.mark-read", {
          itemId: item.id,
          read: true,
          nowMs: nowMs(),
        });
        if (!guard.assertActive()) return;
      } catch (e) {
        if (handleCommandError(e)) return;
        await load();
      }
    }
    if (returnFocus.kind === "item") autoReadItemId = item.id;
    detailLoading.set(true);
    try {
      const payload = await bridge.appInvoke<{
        item: NewsItem;
        origins: NewsOrigin[];
        sourceKind?: string;
      } | null>("news.get-item", { itemId: item.id, nowMs: nowMs() });
      if (!guard.assertActive() || seq !== detailSeq) return;
      const currentEntry = detailEntry();
      if (!currentEntry || currentEntry.kind !== "item" || currentEntry.item.id !== item.id) {
        return;
      }
      if (payload?.item) {
        const enriched: NewsItem = { ...payload.item, sourceKind: payload.sourceKind };
        detailEntry.set({
          kind: "item",
          item: enriched,
          origins: payload.origins ?? [],
        });
        if (
          isDesktop() &&
          readerEnabled() &&
          payload.sourceKind === "rss" &&
          autoReadItemId !== payload.item.id + ":opened"
        ) {
          autoReadItemId = payload.item.id + ":opened";
          await enterReader();
        }
      }
    } catch (e) {
      handleCommandError(e);
    } finally {
      if (guard.isActive() && seq === detailSeq) detailLoading.set(false);
    }
  }

  function openItem(item: NewsItem): Promise<void> {
    return openDetail(
      { kind: "item", item, origins: item.origins ?? [] },
      { kind: "item", itemId: item.id },
    );
  }

  function openHotEntry(entry: HotBoard["entries"][number]): Promise<void> {
    return openDetail(
      {
        kind: "hot",
        entry,
        providerName: t(`news.hot.provider.${hotProvider()}`),
      },
      { kind: "hot", rank: entry.rank },
    );
  }

  function closeDetail(): void {
    detailSeq += 1;
    detailLoading.set(false);
    if (!detailEntry()) return;
    detailEntry.set(null);
    detailMode.set("summary");
    readerReset();
    copyFallbackUrl.set("");
    reportRoute();
  }

  function updateItemLocal(itemId: string, patch: Partial<NewsItem>): void {
    items.set(items().map((item) => (item.id === itemId ? { ...item, ...patch } : item)));
    const entry = detailEntry();
    if (entry && entry.kind === "item" && entry.item.id === itemId) {
      detailEntry.set({ ...entry, item: { ...entry.item, ...patch } });
    }
  }

  async function toggleFavorite(): Promise<void> {
    const entry = detailEntry();
    const item = entry && entry.kind === "item" ? entry.item : null;
    if (!item || !guard.isActive()) return;
    const next = !item.favorite;
    try {
      await bridge.appInvoke("news.set-favorite", {
        itemId: item.id,
        favorite: next,
        nowMs: nowMs(),
      });
      if (!guard.assertActive()) return;
      updateItemLocal(item.id, { favorite: next });
      if (view() === "saved" && !next) {
        items.set(items().filter((row) => row.id !== item.id));
      }
    } catch (e) {
      if (handleCommandError(e)) return;
      reportError(e);
    }
  }

  async function toggleRead(): Promise<void> {
    const entry = detailEntry();
    const item = entry && entry.kind === "item" ? entry.item : null;
    if (!item || !guard.isActive()) return;
    const next = !item.read;
    try {
      await bridge.appInvoke("news.mark-read", {
        itemId: item.id,
        read: next,
        nowMs: nowMs(),
      });
      if (!guard.assertActive()) return;
      updateItemLocal(item.id, { read: next });
    } catch (e) {
      if (handleCommandError(e)) return;
      reportError(e);
    }
  }

  // ==================== 正文阅读（仅桌面） ====================
  function isDesktop(): boolean {
    return bridge.params.platform !== "android" && bridge.params.platform !== "ios";
  }

  function applyReaderView(next: ReaderView): void {
    readerView.set(next);
    if (next.state === "failed") {
      readerStatus.set("failed");
      readerError.set({ code: next.errorKind ?? "unknown", detail: next.errorDetail ?? "" });
      return;
    }
    readerStatus.set("ready");
    readerError.set(
      next.stale
        ? { code: next.errorKind ?? "unknown", detail: next.errorDetail ?? "" }
        : null,
    );
  }

  function readerReset(): void {
    readerSeq += 1;
    readerStatus.set("idle");
    readerView.set(null);
    readerError.set(null);
  }

  async function enterReader(): Promise<void> {
    const entry = detailEntry();
    if (!entry || entry.kind !== "item") return;
    if (!isDesktop()) return;
    detailMode.set("reader");
    reportRoute();
    await openReaderContent(entry.item.id);
  }

  async function openReaderContent(itemId: string, force = false): Promise<void> {
    if (!guard.isActive()) return;
    const seq = ++readerSeq;
    readerStatus.set("loading");
    readerView.set(null);
    readerError.set(null);
    try {
      const payload: Record<string, unknown> = { itemId, nowMs: nowMs() };
      if (force) payload.force = true;
      const next = await bridge.appInvoke<ReaderView>("news.read-item", payload);
      if (!guard.assertActive() || seq !== readerSeq) return;
      applyReaderView(next);
    } catch (e) {
      if (!guard.assertActive() || seq !== readerSeq) return;
      if (isDeactivatedRejection(e)) {
        guard.deactivate("command-rejected");
        return;
      }
      const parsed = parseError(e);
      readerError.set(parsed);
      readerStatus.set(parsed.code === "reader.disabled" ? "disabled" : "failed");
    }
  }

  async function archiveReader(itemId: string): Promise<void> {
    if (!guard.isActive()) return;
    try {
      const next = await bridge.appInvoke<ReaderView>("news.archive-item-content", {
        itemId,
        nowMs: nowMs(),
      });
      if (!guard.assertActive()) return;
      applyReaderView(next);
      if (next.archived) showToast(t("news.toast.readerArchived"));
    } catch (e) {
      if (!guard.assertActive()) return;
      if (isDeactivatedRejection(e)) {
        guard.deactivate("command-rejected");
        return;
      }
      readerStatus.set("failed");
      readerError.set(parseError(e));
    }
  }

  function backToSummary(): void {
    if (!detailEntry()) return;
    detailMode.set("summary");
    readerReset();
    reportRoute();
  }

  async function loadReaderStats(): Promise<void> {
    if (!guard.isActive()) return;
    try {
      readerStats.set(await bridge.appInvoke<ReaderStats>("news.reader-stats"));
    } catch {
      if (!guard.isActive()) return;
      readerStats.set(null);
    }
  }

  async function clearReaderCache(mode: ClearMode): Promise<ClearedStats | null> {
    try {
      const result = await bridge.appInvoke<ClearedStats>("news.clear-reader-cache", { mode });
      await loadReaderStats();
      showToast(
        t("news.settings.reader.cleared", {
          count: result?.removed ?? 0,
          bytes: `${result?.bytes ?? 0} B`,
        }),
      );
      return result;
    } catch (e) {
      reportError(e);
      return null;
    }
  }

  // ==================== 热榜 ====================
  async function loadHotProviders(): Promise<void> {
    try {
      const result = await bridge.appInvoke<{ providers: HotProvider[] }>("news.list-hot-providers");
      if (!guard.assertActive()) return;
      hotProviders.set(result.providers ?? []);
      if (!hotProvider() && result.providers?.length) {
        hotProvider.set(result.providers[0].id);
      }
    } catch (e) {
      if (!guard.assertActive()) return;
      if (isDeactivatedRejection(e)) {
        guard.deactivate("command-rejected");
        return;
      }
      hotError.set(parseError(e));
    }
  }

  async function loadHotBoard(id: string, force: boolean): Promise<void> {
    if (!id || !guard.isActive()) return;
    const seq = ++hotSeq;
    hotLoading.set(true);
    hotError.set(null);
    try {
      const result = await bridge.appInvoke<HotBoard>("news.get-hot-board", {
        provider: id,
        force,
        nowMs: nowMs(),
      });
      if (!guard.assertActive() || seq !== hotSeq) return;
      hotBoard.set(result);
    } catch (e) {
      if (!guard.assertActive() || seq !== hotSeq) return;
      if (isDeactivatedRejection(e)) {
        guard.deactivate("command-rejected");
        return;
      }
      hotError.set(parseError(e));
    } finally {
      if (guard.isActive() && seq === hotSeq) hotLoading.set(false);
    }
  }

  async function ensureHotLoaded(): Promise<void> {
    if (!guard.isActive()) return;
    if (!hotProviders().length) {
      hotLoading.set(true);
      await loadHotProviders();
      if (!hotProvider()) {
        hotLoading.set(false);
        return;
      }
    }
    await loadHotBoard(hotProvider(), false);
  }

  async function selectHotProvider(id: string): Promise<void> {
    if (!id || !guard.isActive()) return;
    hotProvider.set(id);
    hotBoard.set(null);
    await loadHotBoard(id, false);
  }

  async function refreshHot(): Promise<void> {
    if (!guard.isActive()) return;
    await loadHotBoard(hotProvider(), true);
  }

  // ==================== 复制 / 外链 ====================
  async function copyLink(url: string): Promise<CopyResult> {
    if (!guard.isActive()) return "fallback";
    try {
      await bridge.appInvoke("news.copy-link", { url });
      showToast(t("news.toast.copied"));
      return "copied";
    } catch (e) {
      if (parseError(e).code !== "port.unsupported" && parseError(e).code !== "unknown") {
        // 后端剪贴板真的失败：继续尝试宿主剪贴板通道
      }
    }
    try {
      await bridge.clipboardWrite(url);
      showToast(t("news.toast.copied"));
      return "copied";
    } catch {
      copyFallbackUrl.set(url);
      showToast(t("news.toast.copyFailed"));
      return "fallback";
    }
  }

  async function openExternal(url: string): Promise<void> {
    try {
      await bridge.openExternalUrl(url);
      if (!guard.assertActive()) return;
      showToast(t("news.toast.openedBrowser"));
    } catch {
      if (!guard.assertActive()) return;
      showToast(t("news.toast.openBrowserFailed"));
    }
  }

  function closeCopyFallback(): void {
    copyFallbackUrl.set("");
  }

  // ==================== 设置页：取数 ====================
  async function loadCredentials(): Promise<void> {
    const result = await bridge.appInvoke<{ credentials: CredentialSummary[] }>(
      "news.list-credentials",
    );
    credentials.set(result.credentials ?? []);
  }

  async function loadLog(): Promise<void> {
    const result = await bridge.appInvoke<{ entries: FetchLogEntry[] }>("news.list-fetch-log", {
      limit: 200,
    });
    fetchLog.set(result.entries ?? []);
  }

  async function loadAutostart(): Promise<void> {
    try {
      const list = await bridge.pluginListLoaded();
      const entry = Array.isArray(list)
        ? (list as HostPluginInfo[]).find((item) => item.id === "com.wasmnest.news")
        : undefined;
      const autostart = (entry as unknown as { autostart?: unknown } | undefined)?.autostart;
      if (typeof autostart === "boolean") {
        autostartReadable.set(true);
        autostartEnabled.set(autostart);
      } else {
        autostartReadable.set(false);
        autostartEnabled.set(null);
      }
    } catch {
      autostartReadable.set(false);
      autostartEnabled.set(null);
    }
  }

  async function loadSettingsData(): Promise<void> {
    if (!guard.isActive()) return;
    settingsLoading.set(true);
    settingsError.set(null);
    try {
      const tasks: Array<Promise<unknown>> = [
        loadSources(),
        loadCircles(),
        loadCredentials(),
        loadLog(),
        loadAutostart(),
      ];
      if (isDesktop()) tasks.splice(4, 0, loadReaderStats());
      const results = await Promise.allSettled(tasks);
      const failure = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failure) {
        const parsed = parseError(failure.reason);
        settingsError.set(parsed.detail ? `${parsed.code}: ${parsed.detail}` : parsed.code);
      }
    } finally {
      if (guard.isActive()) settingsLoading.set(false);
    }
  }

  async function guardAction<T>(action: () => Promise<T>): Promise<T | undefined> {
    settingsBusy.set(true);
    settingsError.set(null);
    lastErrorText.set("");
    try {
      return await action();
    } catch (e) {
      const parsed = parseError(e);
      const text = parsed.detail ? `${parsed.code}: ${parsed.detail}` : parsed.code;
      settingsError.set(text);
      reportError(e);
      return undefined;
    } finally {
      if (guard.isActive()) settingsBusy.set(false);
    }
  }

  async function reloadDerived(): Promise<void> {
    await Promise.all([loadCircles(), loadSources(), load(), loadQuotaStatus()]);
  }

  async function addSource(draft: SourceDraft): Promise<boolean> {
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.add-source", {
        name: draft.name.trim(),
        kind: draft.kind,
        url: draft.url.trim(),
        circleId: draft.circleId ?? undefined,
        weight: clampWeight(draft.weight),
        authId: draft.authId ?? undefined,
        nowMs: nowMs(),
      });
      await reloadDerived();
      return true;
    });
    if (ok) showToast(t("news.toast.saved"));
    return !!ok;
  }

  async function updateSource(draft: SourceDraft): Promise<boolean> {
    if (!draft.id) {
      reportError("invalid.argument: source id is required");
      return false;
    }
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.update-source", {
        id: draft.id,
        name: draft.name.trim(),
        url: draft.url.trim(),
        circleId: draft.circleId ?? null,
        weight: clampWeight(draft.weight),
        enabled: draft.enabled ?? true,
        authId: draft.authId ?? null,
        nowMs: nowMs(),
      });
      await reloadDerived();
      return true;
    });
    if (ok) showToast(t(draft.enabled === false ? "news.toast.sourceDisabled" : "news.toast.saved"));
    return !!ok;
  }

  async function deleteSource(id: string): Promise<boolean> {
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.delete-source", { id });
      await reloadDerived();
      return true;
    });
    if (ok) showToast(t("news.toast.deleted"));
    return !!ok;
  }

  async function retrySource(id: string): Promise<SourceFetchResult | null> {
    const result = await guardAction(async () => {
      const outcome = await bridge.appInvoke<SourceFetchResult>("news.refresh-source", {
        sourceId: id,
        nowMs: nowMs(),
      });
      await Promise.all([loadSources(), loadLog(), load()]);
      return outcome;
    });
    if (result) {
      if (result.ok) showToast(t("news.toast.refreshed", { newItems: result.newItems }));
      else if (result.errorKind) showToast(errorKindText(t, result.errorKind));
      else if (result.skipped) showToast(t("news.error.refresh.debounced"));
    }
    return result ?? null;
  }

  async function addCircle(name: string, weight: number): Promise<boolean> {
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.add-circle", {
        name: name.trim(),
        weight: clampWeight(weight),
        nowMs: nowMs(),
      });
      await reloadDerived();
      return true;
    });
    if (ok) showToast(t("news.toast.saved"));
    return !!ok;
  }

  async function updateCircle(id: string, name: string, weight: number): Promise<boolean> {
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.update-circle", {
        id,
        name: name.trim(),
        weight: clampWeight(weight),
      });
      await reloadDerived();
      return true;
    });
    if (ok) showToast(t("news.toast.saved"));
    return !!ok;
  }

  async function deleteCircle(id: string): Promise<boolean> {
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.delete-circle", { id });
      await reloadDerived();
      return true;
    });
    if (ok) showToast(t("news.toast.deleted"));
    return !!ok;
  }

  async function saveCredential(draft: CredentialDraft): Promise<boolean> {
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.save-credential", {
        id: draft.id,
        kind: draft.kind,
        label: draft.label.trim(),
        secret: {
          cookie: draft.cookie?.trim() || undefined,
          bearer: draft.bearer?.trim() || undefined,
          csrfToken: draft.csrfToken?.trim() || undefined,
        },
        nowMs: nowMs(),
      });
      await Promise.all([loadCredentials(), loadSources()]);
      return true;
    });
    if (ok) showToast(t("news.toast.saved"));
    return !!ok;
  }

  async function deleteCredential(id: string): Promise<boolean> {
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.delete-credential", { id, nowMs: nowMs() });
      await Promise.all([loadCredentials(), loadSources()]);
      return true;
    });
    if (ok) showToast(t("news.toast.deleted"));
    return !!ok;
  }

  async function loadSettingsAfterWrite(): Promise<void> {
    await loadNewsSettings();
  }

  async function saveAi(patch: AiDraft): Promise<boolean> {
    const ok = await guardAction(async () => {
      const payload: Record<string, unknown> = {
        aiEnabled: patch.aiEnabled,
        aiBaseUrl: patch.aiBaseUrl.trim(),
        aiModel: patch.aiModel.trim(),
      };
      const key = patch.aiApiKey?.trim();
      if (key) payload.aiApiKey = key;
      await bridge.appInvoke("news.set-settings", payload);
      await loadSettingsAfterWrite();
      return true;
    });
    if (ok) showToast(t("news.settings.ai.saved"));
    return !!ok;
  }

  async function saveReaderEnabled(enabled: boolean): Promise<boolean> {
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.set-settings", { readerEnabled: enabled });
      await loadSettingsAfterWrite();
      return true;
    });
    return !!ok;
  }

  async function saveRefreshInterval(minutes: number): Promise<boolean> {
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.set-settings", { refreshIntervalMinutes: minutes });
      await loadSettingsAfterWrite();
      return true;
    });
    return !!ok;
  }

  async function saveQuota(quotaDraft: Partial<Record<keyof QuotaSettings, number | null>>): Promise<boolean> {
    const violation = validateQuotaForm(quotaDraft);
    if (violation) {
      settingsError.set(
        t("news.settings.quota.invalid", {
          field: t(violation.labelKey),
          min: violation.min,
          max: violation.max,
        }),
      );
      return false;
    }
    const normalized = quotaDraft as QuotaSettings;
    const ok = await guardAction(async () => {
      await bridge.appInvoke("news.set-settings", { quota: normalized });
      await loadSettingsAfterWrite();
      return true;
    });
    if (ok) showToast(t("news.settings.quota.saved"));
    return !!ok;
  }

  async function summarize(itemIds: string[]): Promise<void> {
    const total = itemIds.length;
    if (total === 0) return;
    aiProgress.set({ done: 0, total });
    let okCount = 0;
    let failedCount = 0;
    try {
      for (let start = 0; start < total; start += AI_CHUNK) {
        const chunk = itemIds.slice(start, start + AI_CHUNK);
        const part = await bridge.appInvoke<{
          results: Array<{ itemId: string; ok: boolean; errorKind?: string }>;
          okCount: number;
          failedCount: number;
        }>("news.ai-summarize", { itemIds: chunk, nowMs: nowMs() });
        okCount += part.okCount ?? 0;
        failedCount += part.failedCount ?? 0;
        aiProgress.set({ done: Math.min(total, start + chunk.length), total });
      }
      showToast(t("news.toast.aiDone", { ok: okCount }));
      resultText.set(t("news.settings.ai.result", { ok: okCount, failed: failedCount }));
    } catch (e) {
      reportError(e);
    } finally {
      aiProgress.set(null);
    }
  }

  const resultText = signal("");

  async function summarizeToday(): Promise<void> {
    const itemsToday = items();
    if (!itemsToday.length) {
      await load();
    }
    const ids = items()
      .slice(0, 20)
      .map((item) => item.id);
    await summarize(ids);
  }

  async function exportJson(): Promise<string | null> {
    const result = await guardAction(async () => {
      const response = await bridge.appInvoke<{ json: string }>("news.export-json", {
        nowMs: nowMs(),
      });
      return response?.json ?? "";
    });
    return result ?? null;
  }

  async function copyExport(json: string): Promise<boolean> {
    try {
      await bridge.clipboardWrite(json);
      showToast(t("news.settings.data.exported"));
      return true;
    } catch (e) {
      reportError(e);
      return false;
    }
  }

  async function saveExportToFile(json: string, defaultName: string): Promise<boolean> {
    try {
      const result = await bridge.saveFile({
        content: json,
        title: t("news.settings.data.export"),
        defaultName,
        filters: ["json"],
      });
      if (!result.saved) return false;
      showToast(t("news.settings.data.exported"));
      return true;
    } catch (e) {
      reportError(e);
      return false;
    }
  }

  // ==================== 设置页导航 / 返回 ====================
  async function openSettings(tab?: SettingsTab): Promise<void> {
    if (tab) settingsTab.set(tab);
    page.set("settings");
    closeDetail();
    reportRoute();
    await loadSettingsData();
  }

  function closeSettings(): void {
    page.set(null);
    reportRoute();
  }

  function handleBack(): boolean {
    if (copyFallbackUrl()) {
      copyFallbackUrl.set("");
      return true;
    }
    if (detailEntry()) {
      if (detailMode() === "reader") {
        backToSummary();
      } else {
        closeDetail();
      }
      return true;
    }
    if (page() === "settings") {
      closeSettings();
      return true;
    }
    return false;
  }

  // ==================== 事件 / 生命周期 ====================
  function startClock(): void {
    if (clockTimer) return;
    clockTimer = setInterval(() => now.set(nowMs()), RELATIVE_CLOCK_MS);
  }

  function stopClock(): void {
    if (clockTimer) clearInterval(clockTimer);
    clockTimer = null;
  }

  function attachBridgeEvents(): void {
    disposers.push(
      bridge.onLocaleChange((next) => locale.set(normalizeLocale(next))),
    );
    disposers.push(
      bridge.onBackRequest((requestId) => {
        const consumed = handleBack();
        void bridge.backResult(requestId, consumed).catch(() => {});
      }),
    );
    disposers.push(
      bridge.onActiveChange((isActive) => {
        active.set(isActive);
        if (isActive) {
          startClock();
          now.set(nowMs());
          void refreshStale();
        } else {
          stopClock();
        }
      }),
    );
    disposers.push(
      bridge.onPluginEvent("plugin:news:refreshed", () => {
        void onPluginRefreshed();
      }),
    );
  }

  async function onPluginRefreshed(): Promise<void> {
    if (!guard.isActive()) return;
    await Promise.all([load(), loadSources(), loadCircles(), loadQuotaStatus()]);
  }

  async function init(): Promise<void> {
    attachBridgeEvents();
    reportRoute();
    startClock();
    await Promise.all([
      load(),
      loadCircles(),
      loadSources(),
      loadNewsSettings(),
      loadQuotaStatus(),
    ]);
    if (guard.isActive() && active()) void refreshStale();
  }

  function dispose(): void {
    toastTimer = clearTimer(toastTimer);
    stopClock();
    for (const off of disposers) off();
    disposers.length = 0;
    guard.deactivate("unmount");
  }

  return {
    // state
    locale,
    t,
    view,
    circleId,
    circles,
    sources,
    items,
    windowHours,
    generatedAt,
    now,
    loading,
    refreshing,
    error,
    readerEnabled,
    readerSettingsReady,
    readerSettingsWarning,
    page,
    lastOutcome,
    quota,
    quotaStatus,
    quotaStatusError,
    deferred,
    failedSources,
    detailEntry,
    detailItem,
    detailMode,
    detailLoading,
    readerStatus,
    readerView,
    readerError,
    readerStats,
    hotProviders,
    hotProvider,
    hotBoard,
    hotLoading,
    hotError,
    settingsTab,
    credentials,
    newsSettings,
    fetchLog,
    settingsLoading,
    settingsBusy,
    settingsError,
    autostartReadable,
    autostartEnabled,
    aiProgress,
    resultText,
    toast,
    lastErrorText,
    copyFallbackUrl,
    // actions
    init,
    dispose,
    load,
    setView,
    selectCircle,
    refresh,
    refreshStale,
    dismissBanner,
    openItem,
    openHotEntry,
    closeDetail,
    enterReader,
    backToSummary,
    retryReader: (itemId: string) => openReaderContent(itemId, true),
    archiveReader,
    toggleFavorite,
    toggleRead,
    copyLink,
    openExternal,
    closeCopyFallback,
    ensureHotLoaded,
    selectHotProvider,
    refreshHot,
    loadSettingsData,
    loadLog,
    openSettings,
    closeSettings,
    setSettingsTab: (tab: SettingsTab) => settingsTab.set(tab),
    addSource,
    updateSource,
    deleteSource,
    retrySource,
    addCircle,
    updateCircle,
    deleteCircle,
    saveCredential,
    deleteCredential,
    saveAi,
    saveReaderEnabled,
    saveRefreshInterval,
    saveQuota,
    clearReaderCache,
    summarizeToday,
    exportJson,
    copyExport,
    saveExportToFile,
    handleBack,
    showToast,
    reportError,
    isDesktop,
    onPluginRefreshed,
  };
}

export type NewsStore = ReturnType<typeof createNewsStore>;
export { DEFAULT_QUOTA_SETTINGS, DEFAULT_REFRESH_INTERVAL_MINUTES, UNGROUPED_CIRCLE_ID };
export type { NewsError };
