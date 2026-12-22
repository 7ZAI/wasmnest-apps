/**
 * 设置页（主面内自绘二级面，桌面 / 移动共用；A7：不再依赖宿主 routes/settings 贡献面）。
 *
 * 六页签：源 / 圈子 / AI 摘要 / 抓取记录 / 数据 / 关于。源、圈子、凭据的新增与编辑
 * 一律走弹层；删除与清缓存走确认框。
 */
import { appInfo, effect, Scroll, signal, Text, View } from "nsh";
import { errorKindText } from "../errors";
import { clockLabel, durationLabel, maskLabel, stampLabel, weightLabel } from "../format";
import type { CircleDraft, CredentialDraft, NewsStore, SettingsTab, SourceDraft } from "../store";
import { SETTINGS_TABS } from "../store";
import {
  DEFAULT_QUOTA_SETTINGS,
  DEFAULT_REFRESH_INTERVAL_MINUTES,
  QUOTA_FIELD_RANGES,
  REFRESH_INTERVAL_OPTIONS,
  UNGROUPED_CIRCLE_ID,
  type ClearMode,
  type QuotaField,
  type QuotaSettings,
} from "../types";
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Hint,
  Notice,
  NumberField,
  Switch,
  TextField,
} from "../ui";
import { ChevronLeftGlyph } from "../ui/glyph";
import { bytesLabel, quotaFromSettings } from "../validation";
import { CircleFormModal, CredentialFormModal, SourceFormModal } from "./forms";

const QUOTA_FIELDS: QuotaField[] = [
  "ingestDailyLimit",
  "todayTotalLimit",
  "perCircleLimit",
  "perSourceLimit",
];
const QUOTA_LABEL_KEYS: Record<QuotaField, string> = {
  ingestDailyLimit: "news.settings.quota.ingestDaily",
  todayTotalLimit: "news.settings.quota.todayTotal",
  perCircleLimit: "news.settings.quota.perCircle",
  perSourceLimit: "news.settings.quota.perSource",
};

interface PendingConfirm {
  title: string;
  body: string;
  confirmLabel: string;
  testID: string;
  run: () => Promise<void>;
}

export function SettingsPane(props: { store: NewsStore }) {
  const store = props.store;

  const sourceDraft = signal<SourceDraft | null>(null);
  const circleDraft = signal<CircleDraft | null>(null);
  const credentialDraft = signal<CredentialDraft | null>(null);
  const pendingConfirm = signal<PendingConfirm | null>(null);
  const clearingMode = signal<ClearMode | null>(null);
  const exportedJson = signal("");

  // AI 草稿：设置变化时同步（保存后重新载入）
  const aiEnabled = signal(false);
  const aiBaseUrl = signal("");
  const aiModel = signal("");
  const aiApiKey = signal("");
  effect(() => {
    const current = store.newsSettings();
    if (!current) return;
    aiEnabled.set(current.aiEnabled);
    aiBaseUrl.set(current.aiBaseUrl);
    aiModel.set(current.aiModel);
  });

  // 配额草稿
  const quotaDraft = signal<QuotaSettings>({ ...DEFAULT_QUOTA_SETTINGS });
  effect(() => {
    const current = store.newsSettings();
    if (!current) return;
    quotaDraft.set(quotaFromSettings(current));
  });

  const tabItems = () =>
    SETTINGS_TABS.map((tab) => ({
      value: tab,
      label: store.t(`news.settings.tab.${tab}`),
      testID: `news-settings-tab-${tab}`,
    }));

  const circleName = (id: string | undefined | null): string => {
    if (!id) return store.t("news.view.ungrouped");
    return (
      store.circles().find((circle) => circle.id === id)?.name ?? store.t("news.view.ungrouped")
    );
  };

  const currentRefreshInterval = () =>
    store.newsSettings()?.refreshIntervalMinutes ?? DEFAULT_REFRESH_INTERVAL_MINUTES;

  const aiKeyMask = () => {
    const current = store.newsSettings();
    if (!current || !current.aiApiKeyLen) return "";
    return maskLabel(current.aiApiKeyTail, current.aiApiKeyLen);
  };

  const autostartLabel = () => {
    if (!store.autostartReadable()) return store.t("news.settings.autostart.unknown");
    return store.autostartEnabled()
      ? store.t("news.settings.autostart.on")
      : store.t("news.settings.autostart.off");
  };

  function requestConfirm(confirm: PendingConfirm): void {
    pendingConfirm.set(confirm);
  }

  async function runConfirm(): Promise<void> {
    const current = pendingConfirm();
    pendingConfirm.set(null);
    if (current) await current.run();
  }

  function openEditSource(sourceId: string): void {
    const source = store.sources().find((item) => item.id === sourceId);
    if (!source) return;
    sourceDraft.set({
      id: source.id,
      name: source.name,
      kind: source.kind,
      url: source.url,
      circleId: source.circleId ?? null,
      weight: source.weight,
      enabled: source.enabled,
      authId: source.authId ?? null,
    });
  }

  async function toggleSource(sourceId: string): Promise<void> {
    const source = store.sources().find((item) => item.id === sourceId);
    if (!source) return;
    await store.updateSource({
      id: source.id,
      name: source.name,
      kind: source.kind,
      url: source.url,
      circleId: source.circleId ?? null,
      weight: source.weight,
      enabled: !source.enabled,
      authId: source.authId ?? null,
    });
  }

  function requestDeleteSource(sourceId: string): void {
    const source = store.sources().find((item) => item.id === sourceId);
    if (!source) return;
    requestConfirm({
      title: store.t("news.settings.sources.delete"),
      body: store.t("news.settings.sources.deleteConfirm", { name: source.name }),
      confirmLabel: store.t("news.settings.sources.delete"),
      testID: "news-source-delete-confirm",
      run: async () => {
        await store.deleteSource(sourceId);
      },
    });
  }

  function requestDeleteCircle(circleId: string): void {
    const circle = store.circles().find((item) => item.id === circleId);
    if (!circle) return;
    requestConfirm({
      title: store.t("news.settings.circles.delete"),
      body: store.t("news.settings.circles.deleteConfirm", { name: circle.name }),
      confirmLabel: store.t("news.settings.circles.delete"),
      testID: "news-circle-delete-confirm",
      run: async () => {
        await store.deleteCircle(circleId);
      },
    });
  }

  function requestDeleteCredential(credentialId: string): void {
    const credential = store.credentials().find((item) => item.id === credentialId);
    if (!credential) return;
    requestConfirm({
      title: store.t("news.settings.credentials.delete"),
      body: store.t("news.settings.credentials.deleteConfirm", { label: credential.label }),
      confirmLabel: store.t("news.settings.credentials.delete"),
      testID: "news-credential-delete-confirm",
      run: async () => {
        await store.deleteCredential(credentialId);
      },
    });
  }

  function requestClearReader(mode: ClearMode): void {
    clearingMode.set(mode);
  }

  async function confirmClearReader(): Promise<void> {
    const mode = clearingMode();
    clearingMode.set(null);
    if (mode) await store.clearReaderCache(mode);
  }

  async function runExport(): Promise<void> {
    const json = await store.exportJson();
    if (json !== null) exportedJson.set(json);
  }

  const tabButton = (
    item: { value: SettingsTab; label: string; testID?: string },
    vertical: boolean,
  ) => (
    <View
      testID={item.testID}
      role="tab"
      accessibilityLabel={item.label}
      accessibilityState={{ selected: store.settingsTab() === item.value }}
      onPress={() => store.setSettingsTab(item.value)}
      class={
        vertical
          ? `relative h-[34px] w-full flex-row items-center rounded-(--radius) px-2.5 ${
              store.settingsTab() === item.value ? "bg-accent" : "bg-transparent hover:bg-muted"
            }`
          : "relative h-11 shrink-0 flex-row items-center px-1"
      }
    >
      <If when={vertical && store.settingsTab() === item.value}>
        <View class="absolute left-0 w-[2px] rounded-full bg-info" style={{ top: 7, bottom: 7 }} />
      </If>
      <Text
        class={`text-sm ${
          store.settingsTab() === item.value
            ? "font-semibold text-foreground"
            : vertical
              ? "font-medium text-muted-foreground"
              : "text-muted-foreground"
        }`}
      >
        {item.label}
      </Text>
      <If when={!vertical && store.settingsTab() === item.value}>
        <View class="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-info" />
      </If>
    </View>
  );

  return (
    <View class="h-full overflow-hidden" testID="news-settings">
      <View class="h-[52px] shrink-0 flex-row items-center gap-3.5 bg-muted px-6">
        <Button
          size="sm"
          variant="ghost"
          testID="news-settings-back"
          onPress={() => store.closeSettings()}
          class="-ml-1 px-1"
        >
          <View class="flex-row items-center gap-1">
            <ChevronLeftGlyph />
            <Text class="text-sm font-medium">{store.t("news.toolbar.back")}</Text>
          </View>
        </Button>
        <Text role="header" class="font-semibold text-foreground" style={{ fontSize: 15 }}>
          {store.t("news.settings.title")}
        </Text>
        <View class="flex-1" />
        <If when={store.settingsBusy()}>
          <Text class="text-xs text-muted-foreground" testID="news-settings-busy">
            {store.t("news.loading")}
          </Text>
        </If>
      </View>

      <View
        class={
          store.isDesktop()
            ? "flex-row flex-1 overflow-hidden"
            : "flex-col flex-1 overflow-hidden"
        }
      >
        <If when={store.isDesktop()}>
          <Scroll
            class="w-[168px] shrink-0"
            contentClass="flex-col gap-0.5 bg-muted px-3 py-4"
            role="tablist"
            accessibilityLabel={store.t("news.settings.title")}
            testID="news-settings-tabs"
          >
            <Each of={tabItems()} key={(item) => item.value}>
              {(item) => tabButton(item(), true)}
            </Each>
          </Scroll>
        </If>

        <If when={!store.isDesktop()}>
          <View
            class="shrink-0 flex-row flex-wrap gap-4 bg-muted px-3"
            role="tablist"
            accessibilityLabel={store.t("news.settings.title")}
            testID="news-settings-tabs"
          >
            <Each of={tabItems()} key={(item) => item.value}>
              {(item) => tabButton(item(), false)}
            </Each>
          </View>
        </If>

        <Scroll
          class="flex-1"
          contentClass={store.isDesktop() ? "px-6 pt-5 pb-12" : "px-3 pt-3 pb-9"}
        >
          <View class="mx-auto w-full max-w-[760px] gap-3">
      <If when={store.settingsError() !== null}>
        <Notice tone="danger" testID="news-settings-error">
          {store.settingsError() ?? ""}
        </Notice>
      </If>

      <If when={store.settingsTab() === "sources"}>
        <View class="gap-3" testID="news-settings-pane-sources">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-sm font-medium text-foreground">{store.t("news.settings.tab.sources")}</Text>
            <View class="flex-1" />
            <Button
              size="sm"
              variant="primary"
              testID="news-add-source"
              onPress={() => sourceDraft.set({ name: "", kind: "rss", url: "", circleId: null, weight: 1, enabled: true })}
            >
              {store.t("news.settings.sources.add")}
            </Button>
          </View>

          <If when={store.sources().length === 0 && !store.settingsLoading()}>
            <EmptyState testID="news-sources-empty" title={store.t("news.settings.sources.empty")} />
          </If>

          <View class="gap-2">
            <Each of={store.sources()} key={(source) => source.id}>
              {(source) => (
                <Card testID={`news-source-${source().id}`} class="gap-2 p-4">
                  <View class="flex-row flex-wrap items-center gap-1.5">
                    <Text class="text-sm font-medium text-foreground">{source().name}</Text>
                    <Text class="text-xs text-muted-foreground">
                      {store.t(`news.settings.sources.kind.${source().kind}`)}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {source().enabled
                        ? store.t("news.settings.sources.enabled")
                        : store.t("news.settings.sources.disabled")}
                    </Text>
                    <If when={source().experimental}>
                      <Text class="text-xs text-warning-ink">
                        {store.t("news.settings.sources.experimental")}
                      </Text>
                    </If>
                    <If when={!!source().authId && !source().hasCredential}>
                      <Text class="text-xs text-danger-ink">
                        {store.t("news.settings.sources.credentialMissing")}
                      </Text>
                    </If>
                  </View>
                  <Text class="text-xs text-muted-foreground">{source().url}</Text>
                  <Text class="text-xs text-muted-foreground">
                    {`${circleName(source().circleId)} · ${store.t("news.settings.sources.weight")} ${weightLabel(source().weight)}`}
                  </Text>
                  <View class="flex-row flex-wrap items-center gap-1.5">
                    <Text class="text-xs text-muted-foreground" testID={`news-source-state-${source().id}`}>
                      {source().state.lastOkAt
                        ? store.t("news.settings.sources.lastOk", {
                            time: stampLabel(source().state.lastOkAt ?? 0),
                          })
                        : store.t("news.settings.sources.neverFetched")}
                    </Text>
                    <If when={(source().state.failCount ?? 0) > 0}>
                      <Text class="text-xs text-danger-ink">
                        {store.t("news.settings.sources.failing", { count: source().state.failCount })}
                      </Text>
                    </If>
                    <If when={source().state.nextRetryAt}>
                      <Text class="text-xs text-warning-ink">
                        {store.t("news.settings.sources.nextRetry", {
                          time: stampLabel(source().state.nextRetryAt ?? 0),
                        })}
                      </Text>
                    </If>
                    <If when={!!source().state.lastErrorKind}>
                      <Text class="text-xs text-danger-ink">
                        {errorKindText(store.t, source().state.lastErrorKind)}
                      </Text>
                    </If>
                  </View>
                  <View class="flex-row flex-wrap gap-1.5">
                    <Button
                      size="sm"
                      variant="link"
                      testID={`news-source-retry-${source().id}`}
                      onPress={() => void store.retrySource(source().id)}
                    >
                      {store.t("news.settings.sources.retry")}
                    </Button>
                    <Button
                      size="sm"
                      variant="link"
                      testID={`news-source-edit-${source().id}`}
                      onPress={() => openEditSource(source().id)}
                    >
                      {store.t("news.settings.sources.edit")}
                    </Button>
                    <Button
                      size="sm"
                      variant="link"
                      testID={`news-source-toggle-${source().id}`}
                      onPress={() => void toggleSource(source().id)}
                    >
                      {source().enabled
                        ? store.t("news.settings.sources.disabled")
                        : store.t("news.settings.sources.enabled")}
                    </Button>
                    <Button
                      size="sm"
                      variant="link"
                      class="text-danger-ink"
                      testID={`news-source-delete-${source().id}`}
                      onPress={() => requestDeleteSource(source().id)}
                    >
                      {store.t("news.settings.sources.delete")}
                    </Button>
                  </View>
                </Card>
              )}
            </Each>
          </View>

          <View class="flex-row flex-wrap items-center gap-2 border-t border-border pt-3">
            <Text class="text-sm font-medium text-foreground">
              {store.t("news.settings.credentials.title")}
            </Text>
            <View class="flex-1" />
            <Button
              size="sm"
              variant="secondary"
              testID="news-add-credential"
              onPress={() => credentialDraft.set({ kind: "x-graphql", label: "" })}
            >
              {store.t("news.settings.credentials.add")}
            </Button>
          </View>

          <If when={store.credentials().length > 0}>
            <View class="gap-2" testID="news-credential-list">
              <Each of={store.credentials()} key={(credential) => credential.id}>
                {(credential) => (
                  <Card testID={`news-credential-${credential().id}`} class="flex-row flex-wrap items-center gap-2 p-4">
                    <Text class="text-sm text-foreground">{credential().label}</Text>
                    <Text class="text-xs text-muted-foreground">
                      {store.t(`news.settings.sources.kind.${credential().kind}`)}
                    </Text>
                    <Text class="text-xs text-muted-foreground">
                      {store.t("news.settings.credentials.masked", {
                        mask: maskLabel(credential().tail, credential().len),
                      })}
                    </Text>
                    <View class="flex-1" />
                    <Button
                      size="sm"
                      variant="danger"
                      testID={`news-credential-delete-${credential().id}`}
                      onPress={() => requestDeleteCredential(credential().id)}
                    >
                      {store.t("news.settings.credentials.delete")}
                    </Button>
                  </Card>
                )}
              </Each>
            </View>
          </If>
          <Hint>{store.t("news.settings.credentials.plaintext")}</Hint>
        </View>
      </If>

      <If when={store.settingsTab() === "circles"}>
        <View class="gap-3" testID="news-settings-pane-circles">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-sm font-medium text-foreground">{store.t("news.settings.tab.circles")}</Text>
            <View class="flex-1" />
            <Button
              size="sm"
              variant="primary"
              testID="news-add-circle"
              onPress={() => circleDraft.set({ name: "", weight: 1 })}
            >
              {store.t("news.settings.circles.add")}
            </Button>
          </View>

          <If when={store.circles().length === 0}>
            <EmptyState testID="news-circles-empty" title={store.t("news.settings.circles.empty")} />
          </If>

          <View class="gap-2" testID="news-circle-list">
            <Each of={store.circles()} key={(circle) => circle.id}>
              {(circle) => (
                <Card testID={`news-circle-row-${circle().id}`} class="flex-row flex-wrap items-center gap-2 p-4">
                  <Text class="text-sm font-medium text-foreground">{circle().name}</Text>
                  <Text class="text-xs text-muted-foreground">
                    {store.t("news.settings.circles.sources", { count: circle().sourceCount })}
                  </Text>
                  <Text class="text-xs text-muted-foreground">
                    {`${store.t("news.settings.circles.weight")} ${weightLabel(circle().weight)}`}
                  </Text>
                  <View class="flex-1" />
                  <Button
                    size="sm"
                    variant="secondary"
                    testID={`news-circle-edit-${circle().id}`}
                    onPress={() => circleDraft.set({ id: circle().id, name: circle().name, weight: circle().weight })}
                  >
                    {store.t("news.settings.circles.edit")}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    testID={`news-circle-delete-${circle().id}`}
                    onPress={() => requestDeleteCircle(circle().id)}
                  >
                    {store.t("news.settings.circles.delete")}
                  </Button>
                </Card>
              )}
            </Each>
          </View>
        </View>
      </If>

      <If when={store.settingsTab() === "ai"}>
        <View class="gap-3" testID="news-settings-pane-ai">
          <Switch
            checked={aiEnabled()}
            testID="news-ai-enabled"
            accessibilityLabel={store.t("news.settings.ai.enabled")}
            onChange={aiEnabled.set}
          >
            {store.t("news.settings.ai.enabled")}
          </Switch>

          <TextField
            label={store.t("news.settings.ai.baseUrl")}
            value={aiBaseUrl()}
            onChange={aiBaseUrl.set}
            testID="news-ai-base-url"
          />
          <TextField
            label={store.t("news.settings.ai.model")}
            value={aiModel()}
            onChange={aiModel.set}
            testID="news-ai-model"
          />
          <TextField
            label={store.t("news.settings.ai.apiKey")}
            value={aiApiKey()}
            onChange={aiApiKey.set}
            masked
            testID="news-ai-key"
            hint={store.t("news.settings.ai.keyHint")}
          />
          <If when={!!aiKeyMask()}>
            <Text class="text-xs text-muted-foreground" testID="news-ai-key-mask">
              {store.t("news.settings.ai.keySaved", { mask: aiKeyMask() })}
            </Text>
          </If>
          <Hint>{store.t("news.settings.ai.plaintext")}</Hint>

          <View class="flex-row flex-wrap gap-2">
            <Button
              size="sm"
              variant="primary"
              testID="news-ai-save"
              busy={store.settingsBusy()}
              onPress={() =>
                void store.saveAi({
                  aiEnabled: aiEnabled(),
                  aiBaseUrl: aiBaseUrl(),
                  aiModel: aiModel(),
                  aiApiKey: aiApiKey(),
                })
              }
            >
              {store.t("news.settings.ai.save")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              testID="news-ai-summarize"
              disabled={!aiEnabled()}
              onPress={() => void store.summarizeToday()}
            >
              {store.t("news.settings.ai.summarizeToday")}
            </Button>
          </View>

          <If when={!aiEnabled()}>
            <Notice testID="news-ai-disabled">{store.t("news.settings.ai.disabled")}</Notice>
          </If>
          <If when={store.aiProgress() !== null}>
            <Text class="text-xs text-muted-foreground" testID="news-ai-progress">
              {store.t("news.settings.ai.summarizing", {
                done: store.aiProgress()?.done ?? 0,
                total: store.aiProgress()?.total ?? 0,
              })}
            </Text>
          </If>
          <If when={store.resultText().length > 0}>
            <Text class="text-xs text-foreground" testID="news-ai-result">
              {store.resultText()}
            </Text>
          </If>
        </View>
      </If>

      <If when={store.settingsTab() === "log"}>
        <View class="gap-3" testID="news-settings-pane-log">
          <View class="flex-row flex-wrap items-center gap-2">
            <Text class="text-sm font-medium text-foreground">{store.t("news.settings.log.title")}</Text>
            <View class="flex-1" />
            <Button size="sm" variant="secondary" testID="news-log-refresh" onPress={() => void store.loadLog()}>
              {store.t("news.toolbar.refresh")}
            </Button>
          </View>
          <If when={store.fetchLog().length === 0}>
            <EmptyState testID="news-log-empty" title={store.t("news.settings.log.empty")} />
          </If>
          <View class="gap-1.5" testID="news-log-table">
            <Each of={store.fetchLog()} key={(entry) => entry.id}>
              {(entry) => (
                <View
                  testID={`news-log-row-${entry().id}`}
                  class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-border bg-card px-3 py-2"
                >
                  <Text class="text-xs font-medium text-foreground">{entry().sourceName}</Text>
                  <Text class="text-xs text-muted-foreground">{stampLabel(entry().startedAt)}</Text>
                  <Text class="text-xs text-muted-foreground">{durationLabel(entry().durationMs)}</Text>
                  <Text class="text-xs text-muted-foreground">
                    {store.t("news.settings.log.items")}: {entry().itemCount ?? 0}
                  </Text>
                  <Text class={`text-xs ${entry().ok ? "text-success-ink" : "text-danger-ink"}`}>
                    {entry().ok
                      ? store.t("news.settings.log.ok")
                      : `${store.t("news.settings.log.failed")}${
                          entry().errorKind ? ` · ${errorKindText(store.t, entry().errorKind)}` : ""
                        }`}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </If>

      <If when={store.settingsTab() === "data"}>
        <View class="gap-3" testID="news-settings-pane-data">
          <Text class="text-sm font-medium text-foreground">{store.t("news.settings.data.title")}</Text>
          <Hint>{store.t("news.settings.data.subtitle")}</Hint>

          <View class="gap-1.5">
            <Text class="text-xs font-medium text-foreground">{store.t("news.settings.refresh.title")}</Text>
            <Hint>{store.t("news.settings.refresh.hint")}</Hint>
            <View class="flex-row flex-wrap gap-1.5">
              <Each of={REFRESH_INTERVAL_OPTIONS} key={(minutes) => String(minutes)}>
                {(minutes) => (
                  <Button
                    size="sm"
                    variant={currentRefreshInterval() === minutes() ? "primary" : "secondary"}
                    selected={currentRefreshInterval() === minutes()}
                    testID={`news-refresh-interval-${minutes()}`}
                    onPress={() => void store.saveRefreshInterval(minutes())}
                  >
                    {minutes() >= 60
                      ? store.t("news.settings.refresh.hours", { hours: minutes() / 60 })
                      : store.t("news.settings.refresh.minutes", { count: minutes() })}
                  </Button>
                )}
              </Each>
            </View>
          </View>

          <If when={store.isDesktop()}>
            <View class="gap-1.5 border-t border-border pt-3" testID="news-reader-settings">
              <Switch
                checked={store.readerEnabled()}
                testID="news-reader-enabled"
                accessibilityLabel={store.t("news.settings.reader.enabled")}
                onChange={(checked) => void store.saveReaderEnabled(checked)}
              >
                {store.t("news.settings.reader.enabled")}
              </Switch>
              <Hint>{store.t("news.settings.reader.hint")}</Hint>
              <Text class="text-xs text-muted-foreground" testID="news-reader-usage">
                {`${store.t("news.settings.reader.usage", {
                  cachedCount: store.readerStats()?.cachedCount ?? 0,
                  archivedCount: store.readerStats()?.archivedCount ?? 0,
                })} · ${store.t("news.settings.reader.bytes", {
                  bytes: bytesLabel(store.readerStats()?.cachedBytes ?? 0),
                })}`}
              </Text>
              <View class="flex-row flex-wrap gap-1.5">
                <Button size="sm" variant="secondary" testID="news-reader-clear-cache" onPress={() => requestClearReader("unarchived")}>
                  {store.t("news.settings.reader.clearCache")}
                </Button>
                <Button size="sm" variant="danger" testID="news-reader-clear-all" onPress={() => requestClearReader("all")}>
                  {store.t("news.settings.reader.clearAll")}
                </Button>
              </View>
            </View>
          </If>

          <View class="gap-1.5 border-t border-border pt-3" testID="news-quota-settings">
            <Text class="text-xs font-medium text-foreground">{store.t("news.settings.quota.title")}</Text>
            <If when={store.quotaStatus()}>
              <Text class="text-xs text-muted-foreground" testID="news-quota-settings-count">
                {store.t("news.quota.newToday", {
                  count: store.quotaStatus()?.newToday ?? 0,
                  limit: store.quotaStatus()?.ingestLimit ?? 0,
                })}
              </Text>
            </If>
            <Hint>{store.t("news.settings.quota.hint")}</Hint>
            <Each of={QUOTA_FIELDS} key={(field) => field}>
              {(field) => (
                <View class="gap-1">
                  <Text class="text-xs text-muted-foreground">{store.t(QUOTA_LABEL_KEYS[field()])}</Text>
                  <NumberField
                    value={quotaDraft()[field()] ?? 0}
                    min={QUOTA_FIELD_RANGES[field()].min}
                    max={QUOTA_FIELD_RANGES[field()].max}
                    step={1}
                    accessibilityLabel={store.t(QUOTA_LABEL_KEYS[field()])}
                    testID={`news-quota-${field()}`}
                    onChange={(value) =>
                      quotaDraft.set({ ...quotaDraft(), [field()]: value })
                    }
                  />
                </View>
              )}
            </Each>
            <View class="flex-row flex-wrap gap-1.5">
              <Button size="sm" variant="primary" testID="news-quota-save" onPress={() => void store.saveQuota(quotaDraft())}>
                {store.t("news.settings.quota.save")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                testID="news-quota-reset"
                onPress={() => quotaDraft.set({ ...DEFAULT_QUOTA_SETTINGS })}
              >
                {store.t("news.settings.quota.reset")}
              </Button>
            </View>
          </View>

          <View class="gap-1.5 border-t border-border pt-3">
            <Text class="text-xs font-medium text-foreground">{store.t("news.settings.autostart.title")}</Text>
            <Text class="text-xs text-muted-foreground" testID="news-autostart">
              {autostartLabel()}
            </Text>
            <Hint>
              {`${store.t(
                store.isDesktop()
                  ? "news.settings.autostart.pathDesktop"
                  : "news.settings.autostart.pathMobile",
              )} · ${store.t("news.settings.autostart.note")}`}
            </Hint>
          </View>

          <View class="gap-1.5 border-t border-border pt-3">
            <Text class="text-xs font-medium text-foreground">{store.t("news.settings.data.export")}</Text>
            <Hint>{store.t("news.settings.data.exportHint")}</Hint>
            <View class="flex-row flex-wrap gap-1.5">
              <Button size="sm" variant="secondary" testID="news-export" onPress={() => void runExport()}>
                {store.t("news.settings.data.export")}
              </Button>
              <If when={exportedJson().length > 0}>
                <Button
                  size="sm"
                  variant="secondary"
                  testID="news-export-download"
                  onPress={() => void store.saveExportToFile(exportedJson(), "wasmnest-news-export.json")}
                >
                  {store.t("news.settings.data.download")}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  testID="news-export-copy"
                  onPress={() => void store.copyExport(exportedJson())}
                >
                  {store.t("news.settings.data.copy")}
                </Button>
              </If>
            </View>
            <If when={exportedJson().length > 0}>
              <Text class="text-xs text-muted-foreground" testID="news-exported">
                {store.t("news.settings.data.exported")}
              </Text>
              <TextField
                multiline
                value={exportedJson()}
                onChange={() => {}}
                testID="news-export-json"
                accessibilityLabel={store.t("news.settings.data.exported")}
              />
            </If>
          </View>

          <Text class="text-xs text-muted-foreground" testID="news-data-summary">
            {store.t("news.settings.data.summary", {
              sources: store.sources().length,
              circles: store.circles().length,
            })}
          </Text>
        </View>
      </If>

      <If when={store.settingsTab() === "about"}>
        <View class="flex-1 gap-2 overflow-hidden" testID="news-settings-pane-about">
          <Text role="header" class="text-base font-semibold text-foreground">
            {store.t("news.settings.about.name")}
          </Text>
          <Text class="text-sm text-muted-foreground">{store.t("news.settings.about.tagline")}</Text>
          <Text class="text-xs text-muted-foreground" testID="news-about-version">
            {store.t("news.settings.about.version", { version: appInfo().version ?? "—" })}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {`${store.t("news.settings.about.appId")}: com.wasmnest.news`}
          </Text>
          <Text class="text-xs text-muted-foreground">
            {store.t("news.settings.about.dataBody")}
          </Text>
          <Text class="text-xs text-muted-foreground">{store.t("news.settings.about.noNotifications")}</Text>
          <Text class="text-xs text-muted-foreground">{store.t("news.settings.about.differences")}</Text>
        </View>
      </If>

          </View>
        </Scroll>
      </View>

      <If when={sourceDraft() !== null}>
        <SourceFormModal
          store={store}
          draft={sourceDraft()!}
          onCancel={() => sourceDraft.set(null)}
          onSaved={() => sourceDraft.set(null)}
        />
      </If>

      <If when={circleDraft() !== null}>
        <CircleFormModal
          store={store}
          draft={circleDraft()!}
          onCancel={() => circleDraft.set(null)}
          onSaved={() => circleDraft.set(null)}
        />
      </If>

      <If when={credentialDraft() !== null}>
        <CredentialFormModal
          store={store}
          draft={credentialDraft()!}
          onCancel={() => credentialDraft.set(null)}
          onSaved={() => credentialDraft.set(null)}
        />
      </If>

      <If when={pendingConfirm() !== null}>
        <ConfirmDialog
          title={pendingConfirm()!.title}
          body={pendingConfirm()!.body}
          cancelLabel={store.t("news.settings.sourceForm.cancel")}
          confirmLabel={pendingConfirm()!.confirmLabel}
          busy={store.settingsBusy()}
          onClose={() => pendingConfirm.set(null)}
          onConfirm={() => void runConfirm()}
          testID={pendingConfirm()!.testID}
        />
      </If>

      <If when={clearingMode() !== null}>
        <ConfirmDialog
          title={store.t("news.settings.reader.clearCache")}
          body={store.t(
            clearingMode() === "all"
              ? "news.settings.reader.clearAllConfirm"
              : "news.settings.reader.clearCacheConfirm",
          )}
          cancelLabel={store.t("news.settings.reader.cancel")}
          confirmLabel={store.t("news.settings.reader.confirm")}
          onClose={() => clearingMode.set(null)}
          onConfirm={() => void confirmClearReader()}
          testID="news-reader-clear-confirm"
        />
      </If>
    </View>
  );
}

export { UNGROUPED_CIRCLE_ID, clockLabel };
