/**
 * 平台热榜面板：平台 chips + 榜单列表 + 失败 / 过期提示。
 */
import { List, signal, Text, View } from "nsh";
import type { ListRef } from "nsh";
import { errorKindText } from "../errors";
import { clockLabel } from "../format";
import type { NewsStore } from "../store";
import { Button, EmptyState, Notice } from "../ui";

export function HotPane(props: { store: NewsStore }) {
  const store = props.store;
  const entries = () => store.hotBoard()?.entries ?? [];
  const providerLabel = (id: string, requiresAuth: boolean, available: boolean): string => {
    const name = store.t(`news.hot.provider.${id}`);
    if (!requiresAuth) return name;
    return available
      ? `${name} · ${store.t("news.hot.authReady")}`
      : `${name} · ${store.t("news.hot.authMissing")}`;
  };
  const boardError = () => {
    const err = store.hotError();
    if (!err) return "";
    const base = store.t(`news.error.${err.code}`);
    return err.detail ? `${base}（${err.detail}）` : base;
  };
  const listRef = signal<ListRef | null>(null);
  const scrollOffset = signal(0);
  const showBackToTop = () => scrollOffset() > 240;
  const backToTop = () => listRef()?.scrollTo({ y: 0, animated: true });
  const failedBoard = () => (store.hotBoard()?.state === "failed" ? store.hotBoard() : null);
  const failedKind = () => {
    const board = failedBoard();
    return board?.errorKind ? errorKindText(store.t, board.errorKind) : store.t("news.error.unknown");
  };

  return (
    <View class="flex-1 gap-2 overflow-hidden p-3" testID="news-hot">
      <View class="flex-row flex-wrap items-baseline gap-2">
        <Text role="header" class="text-base font-semibold text-foreground">
          {store.t("news.hot.title")}
        </Text>
        <Text class="text-xs text-muted-foreground">{store.t("news.hot.hint")}</Text>
        <View class="flex-1" />
        <Button
          size="sm"
          variant="secondary"
          testID="news-hot-refresh"
          busy={store.hotLoading()}
          disabled={store.hotLoading()}
          onPress={() => void store.refreshHot()}
        >
          {store.hotLoading() ? store.t("news.hot.refreshing") : store.t("news.hot.refresh")}
        </Button>
        <If when={showBackToTop()}>
          <Button size="sm" variant="ghost" testID="news-hot-back-to-top" onPress={backToTop}>
            {store.t("news.toolbar.backToTop")}
          </Button>
        </If>
        <Button
          size="sm"
          variant="ghost"
          testID="news-hot-open-settings"
          onPress={() => void store.openSettings("sources")}
        >
          {store.t("news.hot.openSettings")}
        </Button>
      </View>

      <View class="flex-row flex-wrap gap-1.5" testID="news-hot-providers">
        <Each of={store.hotProviders()} key={(provider) => provider.id}>
          {(provider) => (
            <Button
              size="sm"
              variant={store.hotProvider() === provider().id ? "primary" : "secondary"}
              selected={store.hotProvider() === provider().id}
              testID={`news-hot-provider-${provider().id}`}
              accessibilityLabel={providerLabel(provider().id, provider().requiresAuth, provider().available)}
              onPress={() => void store.selectHotProvider(provider().id)}
            >
              {providerLabel(provider().id, provider().requiresAuth, provider().available)}
            </Button>
          )}
        </Each>
      </View>

      <If when={store.hotBoard() !== null}>
        <View class="flex-row flex-wrap items-center gap-2">
          <If when={!!clockLabel(store.hotBoard()?.fetchedAt ?? 0)}>
            <Text class="text-xs text-muted-foreground" testID="news-hot-updated">
              {store.t("news.hot.updated", { time: clockLabel(store.hotBoard()?.fetchedAt ?? 0) })}
            </Text>
          </If>
          <If when={store.hotBoard()?.stale === true}>
            <Text class="text-xs text-warning-ink" testID="news-hot-stale">
              {store.t("news.hot.stale")}
              {store.hotBoard()?.errorKind
                ? ` · ${errorKindText(store.t, store.hotBoard()!.errorKind!)}`
                : ""}
            </Text>
          </If>
        </View>
      </If>

      <If when={store.hotError() !== null}>
        <Notice tone="danger" testID="news-hot-error" class="flex-row flex-wrap items-center gap-2">
          <Text class="text-xs text-danger-ink">{`${store.t("news.hot.errorTitle")}：${boardError()}`}</Text>
          <Button size="sm" variant="ghost" testID="news-hot-retry" onPress={() => void store.refreshHot()}>
            {store.t("news.hot.retry")}
          </Button>
        </Notice>
      </If>

      <If when={failedBoard() !== null && store.hotError() === null}>
        <Notice
          tone="danger"
          testID="news-hot-error"
          class="flex-col items-start gap-1"
        >
          <Text class="text-xs font-medium text-danger-ink">{store.t("news.hot.errorTitle")}</Text>
          <Text class="text-xs text-danger-ink" testID="news-hot-error-kind">{failedKind()}</Text>
          <If when={!!failedBoard()?.errorDetail}>
            <Text class="text-xs text-muted-foreground" testID="news-hot-error-detail">
              {failedBoard()?.errorDetail ?? ""}
            </Text>
          </If>
          <If when={failedBoard()?.errorKind === "auth.required" || failedBoard()?.errorKind === "auth.expired"}>
            <Text class="text-xs text-warning-ink" testID="news-hot-auth-hint">
              {store.t("news.hot.authHint")}
            </Text>
            <Button
              size="sm"
              variant="ghost"
              testID="news-hot-open-settings-auth"
              onPress={() => void store.openSettings("sources")}
            >
              {store.t("news.hot.openSettings")}
            </Button>
          </If>
          <Button size="sm" variant="ghost" testID="news-hot-retry" onPress={() => void store.refreshHot()}>
            {store.t("news.hot.retry")}
          </Button>
        </Notice>
      </If>

      <If when={store.hotLoading() && entries().length === 0}>
        <Text class="text-sm text-muted-foreground" testID="news-hot-loading">
          {store.t("news.toolbar.refreshing")}
        </Text>
      </If>

      <If when={!store.hotLoading() && entries().length === 0 && failedBoard() === null}>
        <View class="flex-1 items-center justify-center p-6">
          <EmptyState
            testID="news-hot-empty"
            title={store.t("news.hot.empty")}
            hint={store.t("news.hot.emptyBody")}
          >
            <Button size="sm" variant="secondary" testID="news-hot-empty-retry" onPress={() => void store.refreshHot()}>
              {store.t("news.hot.retry")}
            </Button>
          </EmptyState>
        </View>
      </If>

      <If when={entries().length > 0}>
        <List
          class="flex-1"
          testID="news-hot-list"
          ref={(node) => listRef.set(node)}
          each={entries()}
          keyExtractor={(entry) => String(entry.rank)}
          estimatedItemSize={64}
          contentClass="gap-1.5"
          refreshing={store.hotLoading()}
          onRefresh={() => void store.refreshHot()}
          onScroll={(event) => scrollOffset.set(event.offset.y)}
        >
          {(entry) => (
            <View
              testID={`news-hot-row-${entry().rank}`}
              onPress={() => void store.openHotEntry(entry())}
              class="flex-row items-start gap-2 rounded-(--radius) border border-border bg-card px-3 py-2 transition-colors duration-150 ease-out motion-reduce:transition-none hover:bg-muted"
            >
              <Text class="w-6 text-sm font-semibold text-muted-foreground">{entry().rank}</Text>
              <View class="flex-1 gap-0.5">
                <Text class="text-sm text-foreground">{entry().title}</Text>
                <If when={!!entry().metric}>
                  <Text class="text-xs text-muted-foreground">{entry().metric ?? ""}</Text>
                </If>
              </View>
            </View>
          )}
        </List>
      </If>

      <Text class="text-xs text-muted-foreground" testID="news-hot-source-note">
        {store.t("news.hot.sourceNote")}
      </Text>
    </View>
  );
}
