/**
 * 信息流面板（今日 / 收藏）：圈子 chips、配额提示、失败横幅、空态与卡片列表。
 */
import { List, signal, Text, View } from "nsh";
import type { ListRef } from "nsh";
import { errorText } from "../errors";
import { clockLabel, relativeLabel } from "../format";
import type { NewsStore } from "../store";
import { UNGROUPED_CIRCLE_ID, type NewsItem } from "../types";
import { Button, EmptyState, Notice, Tag } from "../ui";

function relativeText(store: NewsStore, timestamp: number): string {
  const label = relativeLabel(timestamp, store.now());
  return label.count == null ? store.t(label.key) : store.t(label.key, { count: label.count });
}

function NewsCard(props: { store: NewsStore; item: NewsItem }) {
  const store = props.store;
  const item = () => props.item;
  return (
    <View
      testID={`news-item-${item().id}`}
      onPress={() => void store.openItem(item())}
      class={`gap-1.5 rounded-(--radius) border border-border bg-card px-3 py-2.5 transition-colors duration-150 ease-out motion-reduce:transition-none ${
        item().read ? "opacity-80" : ""
      } hover:bg-muted`}
    >
      <View class="flex-row flex-wrap items-center gap-1.5">
        <View class="items-center justify-center rounded bg-muted px-1.5 py-0.5">
          <Text class="text-xs font-semibold text-muted-foreground">
            {item().sourceName.trim().charAt(0) || "·"}
          </Text>
        </View>
        <Text class="text-xs font-medium text-foreground">{item().sourceName}</Text>
        <Text class="text-xs text-muted-foreground">·</Text>
        <Text class="text-xs text-muted-foreground">{item().circleName}</Text>
        <Text class="text-xs text-muted-foreground">·</Text>
        <Text class="text-xs text-muted-foreground">{relativeText(store, item().publishedAt)}</Text>
        <If when={item().originCount > 1}>
          <Text class="text-xs text-muted-foreground" testID="news-origin-count">
            {`· ${store.t("news.card.sources", { count: item().originCount })}`}
          </Text>
        </If>
        <If when={item().favorite}>
          <Tag tone="info" testID="news-card-favorite">
            {store.t("news.detail.favorite")}
          </Tag>
        </If>
        <If when={!item().read}>
          <Tag tone="muted">{store.t("news.card.unread")}</Tag>
        </If>
      </View>
      <Text class={`text-base font-semibold ${item().read ? "text-muted-foreground" : "text-foreground"}`}>
        {item().title}
      </Text>
      <If when={!!item().summary}>
        <Text class="text-sm text-muted-foreground">{item().summary ?? ""}</Text>
      </If>
    </View>
  );
}

export function FeedPane(props: { store: NewsStore }) {
  const store = props.store;
  const isSaved = () => store.view() === "saved";
  const listRef = signal<ListRef | null>(null);
  const scrollOffset = signal(0);
  const showBackToTop = () => scrollOffset() > 240;
  const backToTop = () => listRef()?.scrollTo({ y: 0, animated: true });
  const title = () => {
    if (isSaved()) return store.t("news.view.saved");
    if (!store.circleId()) return store.t("news.view.today");
    if (store.circleId() === UNGROUPED_CIRCLE_ID) return store.t("news.view.ungrouped");
    return (
      store.circles().find((circle) => circle.id === store.circleId())?.name ??
      store.t("news.view.today")
    );
  };
  const hint = () => {
    if (isSaved()) return store.t("news.feed.savedHint");
    if (store.circleId()) return store.t("news.feed.circlesHint");
    return store.t("news.feed.todayHint");
  };
  const allFolded = () => store.items().length === 0 && (store.quota()?.hiddenTotal ?? 0) > 0;
  const emptyTitle = () => {
    if (allFolded()) return store.t("news.feed.foldedEmptyTitle");
    if (isSaved()) return store.t("news.feed.emptySaved.title");
    if (store.circleId()) return store.t("news.feed.emptyCircles.title");
    return store.t("news.feed.emptyToday.title");
  };
  const emptyBody = () => {
    if (allFolded()) return store.t("news.feed.foldedEmptyBody");
    if (isSaved()) return store.t("news.feed.emptySaved.body");
    if (store.circleId()) return store.t("news.feed.emptyCircles.body");
    return store.t("news.feed.emptyToday.body");
  };
  const chips = () => [
    { id: null as string | null, label: store.t("news.view.allCircles"), testID: "news-chip-all" },
    ...store.circles().map((circle) => ({
      id: circle.id as string | null,
      label: circle.name,
      testID: `news-chip-${circle.id}`,
    })),
    {
      id: UNGROUPED_CIRCLE_ID as string | null,
      label: store.t("news.view.ungrouped"),
      testID: "news-chip-ungrouped",
    },
  ];

  return (
    <View class="flex-1 gap-2 overflow-hidden p-3" testID="news-feed">
      <View class="flex-row flex-wrap items-baseline gap-2">
        <Text role="header" class="text-base font-semibold text-foreground">
          {title()}
        </Text>
        <Text class="text-xs text-muted-foreground">{hint()}</Text>
        <View class="flex-1" />
        <If when={store.generatedAt() > 0}>
          <Text class="text-xs text-muted-foreground" testID="news-cutoff">
            {store.t("news.feed.cutoff", { time: clockLabel(store.generatedAt()) })}
          </Text>
        </If>
        <If when={store.items().length > 0}>
          <Text class="text-xs text-muted-foreground">
            {store.t("news.feed.count", { count: store.items().length })}
          </Text>
        </If>
        <If when={showBackToTop()}>
          <Button size="sm" variant="ghost" testID="news-back-to-top" onPress={backToTop}>
            {store.t("news.toolbar.backToTop")}
          </Button>
        </If>
        <If when={!store.isDesktop()}>
          <Text class="text-xs text-muted-foreground" testID="news-pull-hint">
            {store.t("news.pull.down")}
          </Text>
        </If>
      </View>

      <If when={!isSaved()}>
        <View class="flex-row flex-wrap items-center gap-2" testID="news-quota-bar">
          <If when={store.quotaStatus()}>
            <Text class="text-xs text-muted-foreground" testID="news-quota-new">
              {store.t("news.quota.newToday", {
                count: store.quotaStatus()?.newToday ?? 0,
                limit: store.quotaStatus()?.ingestLimit ?? 0,
              })}
            </Text>
            <Text class="text-xs text-muted-foreground" testID="news-quota-dropped">
              {store.t("news.quota.dropped", { count: store.quotaStatus()?.droppedToday ?? 0 })}
            </Text>
          </If>
          <If when={store.quotaStatusError() !== null}>
            <Text class="text-xs text-warning-ink" testID="news-quota-unavailable">
              {store.t("news.quota.unavailable")}
            </Text>
          </If>
          <If when={store.quota()?.limits}>
            <Text class="text-xs text-muted-foreground">
              {store.t("news.quota.limits", {
                today: store.quota()?.limits.total ?? "—",
                circle: store.quota()?.limits.perCircle ?? "—",
                source: store.quota()?.limits.perSource ?? "—",
              })}
            </Text>
          </If>
          <If when={(store.quota()?.hiddenTotal ?? 0) > 0}>
            <Text class="text-xs text-muted-foreground" testID="news-quota-folded">
              {store.t("news.quota.folded", { count: store.quota()?.hiddenTotal ?? 0 })}
            </Text>
          </If>
          <If when={store.quota()?.candidatesCapped === true}>
            <Text class="text-xs text-muted-foreground" testID="news-quota-truncated">
              {store.t("news.quota.truncated")}
            </Text>
          </If>
        </View>
      </If>

      <If when={store.view() === "today"}>
        <View class="flex-row flex-wrap gap-1.5" role="tablist" accessibilityLabel="circles">
          <Each of={chips()} key={(chip) => chip.testID}>
            {(chip) => (
              <Button
                size="sm"
                variant={store.circleId() === chip().id ? "primary" : "secondary"}
                selected={store.circleId() === chip().id}
                testID={chip().testID}
                accessibilityLabel={chip().label}
                onPress={() => void store.selectCircle(chip().id)}
              >
                {chip().label}
              </Button>
            )}
          </Each>
        </View>
      </If>

      <If when={store.deferred() > 0}>
        <Text class="text-xs text-warning-ink" testID="news-deferred">
          {store.t("news.banner.deferred", { count: store.deferred() })}
        </Text>
      </If>

      <If when={store.failedSources().length > 0}>
        <Notice tone="warning" testID="news-banner" class="flex-row flex-wrap items-center gap-2">
          <Text class="text-xs text-warning-ink">
            {store.t("news.banner.failed", { count: store.failedSources().length })}
          </Text>
          <Button size="sm" variant="ghost" testID="news-banner-open" onPress={() => void store.openSettings("sources")}>
            {store.t("news.banner.openSettings")}
          </Button>
          <Button size="sm" variant="ghost" testID="news-banner-dismiss" onPress={() => store.dismissBanner()}>
            {store.t("news.toolbar.close")}
          </Button>
        </Notice>
      </If>

      <If when={store.error() !== null}>
        <Notice tone="danger" testID="news-error">
          {store.t("news.error.loadFeed", { detail: errorText(store.t, store.error() ?? "") })}
        </Notice>
      </If>

      <If when={store.error() === null}>
        <If when={store.readerSettingsReady() && store.readerSettingsWarning() !== null}>
          <Notice testID="news-reader-settings-warning">
            {store.t("news.reader.settingsLoadFailed")}
          </Notice>
        </If>

        <If when={store.loading() && store.items().length === 0}>
          <Text class="text-sm text-muted-foreground" testID="news-loading">
            {store.t("news.loading")}
          </Text>
        </If>

        <If when={!store.loading() && store.items().length === 0}>
          <View class="flex-1 items-center justify-center gap-2 p-6" testID="news-empty">
            <EmptyState title={emptyTitle()} hint={emptyBody()}>
              <View class="flex-row flex-wrap items-center justify-center gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  testID="news-empty-add"
                  onPress={() => void store.openSettings("sources")}
                >
                  {store.t("news.feed.addSource")}
                </Button>
                <Button size="sm" variant="ghost" testID="news-empty-refresh" onPress={() => void store.refresh()}>
                  {store.t("news.toolbar.refresh")}
                </Button>
              </View>
            </EmptyState>
            <If when={store.sources().length > 0}>
              <View class="gap-1 items-center" testID="news-empty-sources">
                <Text class="text-xs font-medium text-foreground">
                  {store.t("news.feed.emptySourcesTitle")}
                </Text>
                <Text class="text-center text-xs text-muted-foreground">
                  {store.t("news.feed.emptySourcesBody")}
                </Text>
                <Each of={store.sources().slice(0, 3)} key={(source) => source.id}>
                  {(source) => (
                    <Text class="text-xs text-muted-foreground">
                      {`${source().name} · ${source().url}`}
                    </Text>
                  )}
                </Each>
              </View>
            </If>
          </View>
        </If>

        <If when={store.items().length > 0}>
          <List
            class="flex-1"
            testID="news-cards"
            ref={(node) => listRef.set(node)}
            each={store.items()}
            keyExtractor={(item) => item.id}
            estimatedItemSize={96}
            contentClass="gap-2"
            refreshing={store.refreshing()}
            onRefresh={() => void store.refresh()}
            onScroll={(event) => scrollOffset.set(event.offset.y)}
          >
            {(item) => <NewsCard store={store} item={item()} />}
          </List>
        </If>
      </If>
    </View>
  );
}
