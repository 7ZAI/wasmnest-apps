/**
 * 平台热榜面板：平台 chips + 榜单列表 + 失败 / 过期提示。
 *
 * 版式对齐 Tauri `HotBoardPanel.vue`：桌面内容列 760px 居中、平台 chip 为
 * 28px 药丸（需要登录的用虚线边框 + 状态点）、榜单行是无边框块面。
 */
import { List, Scroll, signal, Text, View } from "nsh";
import type { ListRef } from "nsh";
import { errorKindText } from "../errors";
import { clockLabel } from "../format";
import type { NewsStore } from "../store";
import { Button, EmptyState, Notice } from "../ui";
import { RefreshGlyph } from "../ui/glyph";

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

  const head = () => (
    <View class="gap-2.5 pt-4">
      <View class="flex-row items-center justify-between gap-3">
        <View class="flex-row items-baseline gap-2.5">
          <Text role="header" class="text-base font-semibold text-foreground">
            {store.t("news.hot.title")}
          </Text>
          <If when={entries().length > 0}>
            <Text class="text-xs text-muted-foreground">
              {store.t("news.hot.count", { count: entries().length })}
            </Text>
          </If>
        </View>
        <View class="flex-row items-center gap-2">
          <If when={showBackToTop()}>
            <Button size="sm" variant="link" testID="news-hot-back-to-top" onPress={backToTop}>
              {store.t("news.toolbar.backToTop")}
            </Button>
          </If>
          <Button
            size="sm"
            variant="link"
            testID="news-hot-open-settings"
            onPress={() => void store.openSettings("sources")}
          >
            {store.t("news.hot.openSettings")}
          </Button>
          <View
            class={`h-8 w-8 items-center justify-center rounded-(--radius) ${
              store.hotLoading() ? "opacity-40" : ""
            }`}
          >
            <View
              testID="news-hot-refresh"
              role="button"
              accessibilityLabel={
                store.hotLoading() ? store.t("news.hot.refreshing") : store.t("news.hot.refresh")
              }
              onPress={() => {
                if (!store.hotLoading()) void store.refreshHot();
              }}
            >
              <RefreshGlyph />
            </View>
          </View>
        </View>
      </View>

      <Text class="text-xs text-muted-foreground">{store.t("news.hot.hint")}</Text>

      <View class="flex-row flex-wrap gap-1.5" testID="news-hot-providers">
        <Each of={store.hotProviders()} key={(provider) => provider.id}>
          {(provider) => (
            <View
              testID={`news-hot-provider-${provider().id}`}
              role="tab"
              accessibilityLabel={providerLabel(
                provider().id,
                provider().requiresAuth,
                provider().available,
              )}
              accessibilityState={{ selected: store.hotProvider() === provider().id }}
              onPress={() => void store.selectHotProvider(provider().id)}
              class={`h-7 flex-row items-center rounded-full px-2.5 transition-colors duration-150 ease-out motion-reduce:transition-none hover:bg-muted ${
                store.hotProvider() === provider().id
                  ? "border border-border-strong bg-accent"
                  : "border border-transparent bg-card"
              } ${provider().requiresAuth && !provider().available ? "border-dashed" : ""}`}
            >
              <Text
                class={`text-xs ${
                  store.hotProvider() === provider().id
                    ? "font-semibold text-foreground"
                    : "text-muted-foreground"
                }`}
              >
                {providerLabel(provider().id, provider().requiresAuth, provider().available)}
              </Text>
              <If when={provider().requiresAuth && !provider().available}>
                <View class="ml-1 h-[5px] w-[5px] rounded-full bg-warning" />
              </If>
            </View>
          )}
        </Each>
      </View>

      <If when={store.hotBoard() !== null && store.hotBoard()?.stale === true}>
        <View class="flex-row flex-wrap items-baseline gap-2 rounded-(--radius-card) bg-card px-2.5 py-2" testID="news-hot-stale">
          <Text class="text-xs font-semibold text-muted-foreground">{store.t("news.hot.stale")}</Text>
          <If when={!!store.hotBoard()?.errorKind}>
            <Text class="text-xs text-muted-foreground">
              {`· ${errorKindText(store.t, store.hotBoard()!.errorKind!)}`}
            </Text>
          </If>
        </View>
      </If>

      <If when={!!clockLabel(store.hotBoard()?.fetchedAt ?? 0)}>
        <Text class="text-xs text-muted-foreground" testID="news-hot-updated">
          {store.t("news.hot.updated", { time: clockLabel(store.hotBoard()?.fetchedAt ?? 0) })}
        </Text>
      </If>

      <If when={store.hotError() !== null}>
        <Notice tone="danger" testID="news-hot-error" class="flex-row flex-wrap items-center gap-2">
          <Text class="text-xs text-danger-ink">
            {`${store.t("news.hot.errorTitle")}：${boardError()}`}
          </Text>
          <Button size="sm" variant="link" testID="news-hot-retry" onPress={() => void store.refreshHot()}>
            {store.t("news.hot.retry")}
          </Button>
        </Notice>
      </If>
    </View>
  );

  const failure = () => (
    <View class="gap-1.5 rounded-(--radius-card) bg-card p-4" testID="news-hot-error">
      <Text class="text-sm font-semibold text-foreground">{store.t("news.hot.errorTitle")}</Text>
      <Text class="text-xs text-muted-foreground" testID="news-hot-error-kind">
        {failedKind()}
      </Text>
      <If when={!!failedBoard()?.errorDetail}>
        <Text class="text-xs text-muted-foreground" testID="news-hot-error-detail">
          {failedBoard()?.errorDetail ?? ""}
        </Text>
      </If>
      <If
        when={
          failedBoard()?.errorKind === "auth.required" || failedBoard()?.errorKind === "auth.expired"
        }
      >
        <Text class="text-xs text-muted-foreground" testID="news-hot-auth-hint">
          {store.t("news.hot.authHint")}
        </Text>
      </If>
      <View class="mt-1 flex-row items-center gap-3">
        <Button size="sm" variant="primary" testID="news-hot-retry" onPress={() => void store.refreshHot()}>
          {store.t("news.hot.retry")}
        </Button>
        <If
          when={
            failedBoard()?.errorKind === "auth.required" || failedBoard()?.errorKind === "auth.expired"
          }
        >
          <Button
            size="sm"
            variant="link"
            testID="news-hot-open-settings-auth"
            onPress={() => void store.openSettings("sources")}
          >
            {store.t("news.hot.openSettings")}
          </Button>
        </If>
      </View>
    </View>
  );

  const empty = () => (
    <EmptyState
      testID="news-hot-empty"
      title={store.t("news.hot.empty")}
      hint={store.t("news.hot.emptyBody")}
      class="rounded-(--radius-card) bg-card p-4"
    >
      <Button
        size="sm"
        variant="link"
        testID="news-hot-empty-retry"
        onPress={() => void store.refreshHot()}
        class="self-start"
      >
        {store.t("news.hot.retry")}
      </Button>
    </EmptyState>
  );

  const skeleton = () => (
    <View class="gap-2 pt-1" testID="news-hot-loading">
      <View class="h-[56px] rounded-(--radius-card) bg-card" />
      <View class="h-[56px] rounded-(--radius-card) bg-card" />
      <View class="h-[56px] rounded-(--radius-card) bg-card" />
      <View class="h-[56px] rounded-(--radius-card) bg-card" />
    </View>
  );

  const sourceNote = () => (
    <Text class="pt-1 text-xs text-muted-foreground" testID="news-hot-source-note">
      {store.t("news.hot.sourceNote")}
    </Text>
  );

  return (
    <View
      class={`flex-1 overflow-hidden ${store.isDesktop() ? "px-6 pb-14" : "px-3 pb-9"}`}
      testID="news-hot"
    >
      <View class={`mx-auto w-full flex-1 ${store.isDesktop() ? "max-w-[760px]" : ""}`}>
        <If when={failedBoard() !== null && store.hotError() === null}>
          <Scroll class="flex-1" contentClass="pb-8">
            {head()}
            {failure()}
            {sourceNote()}
          </Scroll>
        </If>

        <If when={failedBoard() === null || store.hotError() !== null}>
          <If when={store.hotLoading() && entries().length === 0}>
            <Scroll class="flex-1" contentClass="pb-8">
              {head()}
              {skeleton()}
              {sourceNote()}
            </Scroll>
          </If>

          <If when={!store.hotLoading() && entries().length === 0 && failedBoard() === null}>
            <Scroll class="flex-1" contentClass="pb-8">
              {head()}
              {empty()}
              {sourceNote()}
            </Scroll>
          </If>

          <If when={entries().length > 0}>
            <List
              class="flex-1"
              testID="news-hot-list"
              ref={(node) => listRef.set(node)}
              each={entries()}
              keyExtractor={(entry) => String(entry.rank)}
              estimatedItemSize={64}
              contentClass="gap-1.5 pb-10"
              header={head()}
              footer={sourceNote()}
              refreshing={store.hotLoading()}
              onRefresh={() => void store.refreshHot()}
              onScroll={(event) => scrollOffset.set(event.offset.y)}
            >
              {(entry) => (
                <View
                  testID={`news-hot-row-${entry().rank}`}
                  onPress={() => void store.openHotEntry(entry())}
                  class="w-full flex-row items-start gap-2.5 rounded-(--radius-card) bg-card px-3 py-2.5 transition-colors duration-150 ease-out motion-reduce:transition-none hover:bg-muted"
                >
                  <View class="h-6 w-6 items-center justify-center rounded-[6px] bg-background">
                    <Text
                      class={`text-xs font-semibold ${
                        entry().rank <= 3 ? "text-foreground" : "text-muted-foreground"
                      }`}
                    >
                      {entry().rank}
                    </Text>
                  </View>
                  <View class="min-w-0 flex-1 gap-1">
                    <Text class="text-sm leading-snug text-foreground">{entry().title}</Text>
                    <If when={!!entry().summary}>
                      <Text style={{ numberOfLines: 2 }} class="text-xs leading-snug text-muted-foreground">
                        {entry().summary ?? ""}
                      </Text>
                    </If>
                  </View>
                  <If when={!!entry().metric}>
                    <Text class="max-w-[34%] shrink-0 text-right text-xs text-muted-foreground">
                      {entry().metric ?? ""}
                    </Text>
                  </If>
                </View>
              )}
            </List>
          </If>
        </If>
      </View>
    </View>
  );
}
