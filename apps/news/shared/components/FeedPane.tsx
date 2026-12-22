/**
 * 信息流面板（今日 / 收藏）：圈子 chips、配额提示、失败横幅、空态与卡片列表。
 *
 * 版式对齐 Tauri `NewsView.vue` + `NewsCard.vue`：桌面内容列 680px 居中、
 * 列表头与卡片随列表一起滚动、卡片为无边框块面（未读左侧竖条 + 两行截断）。
 */
import { List, Scroll, signal, Text, View } from "nsh";
import type { ListRef } from "nsh";
import { errorText } from "../errors";
import { clockLabel, relativeLabel } from "../format";
import type { NewsStore } from "../store";
import { UNGROUPED_CIRCLE_ID, type NewsItem } from "../types";
import { Button, EmptyState, Notice, Tag } from "../ui";
import { StarGlyph } from "../ui/glyph";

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
      class={`relative w-full rounded-(--radius-card) bg-card transition-colors duration-150 ease-out motion-reduce:transition-none hover:bg-muted ${
        item().read ? "opacity-100" : ""
      }`}
    >
      <If when={!item().read}>
        <View
          class="absolute w-[3px] rounded-full bg-muted-foreground"
          style={{ left: 0, top: 10, bottom: 10 }}
        />
      </If>
      <View class="gap-0 px-[18px] py-3 pb-[13px]">
        <View class="flex-row flex-wrap items-center gap-1.5">
          <View class="items-center justify-center rounded-[5px] bg-muted px-1.5 py-0.5">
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
            <View testID="news-card-favorite" class="items-center justify-center">
              <StarGlyph color="info" />
            </View>
          </If>
        </View>
        <Text
          style={{ numberOfLines: 2 }}
          class={`mt-1 text-base font-semibold leading-snug ${
            item().read ? "text-muted-foreground" : "text-foreground"
          }`}
        >
          {item().title}
        </Text>
        <If when={!!item().summary}>
          <Text
            style={{ numberOfLines: 2 }}
            class={`mt-0.5 text-sm leading-relaxed ${
              item().read ? "text-muted-foreground" : "text-foreground"
            }`}
          >
            {item().summary ?? ""}
          </Text>
        </If>
      </View>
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

  const feedNote = () => (
    <View class="flex-row flex-wrap items-baseline gap-2.5 pt-3.5 pb-2">
      <Text class="text-sm font-semibold text-foreground">{title()}</Text>
      <Text class="text-xs text-muted-foreground">{hint()}</Text>
      <If when={store.generatedAt() > 0}>
        <Text class="text-xs text-muted-foreground" testID="news-cutoff">
          {store.t("news.feed.cutoff", { time: clockLabel(store.generatedAt()) })}
        </Text>
      </If>
      <If when={store.items().length > 0}>
        <Text class="ml-auto text-xs text-muted-foreground">
          {store.t("news.feed.count", { count: store.items().length })}
        </Text>
      </If>
      <If when={showBackToTop()}>
        <Button size="sm" variant="link" testID="news-back-to-top" onPress={backToTop}>
          {store.t("news.toolbar.backToTop")}
        </Button>
      </If>
      <If when={!store.isDesktop()}>
        <Text class="text-xs text-muted-foreground" testID="news-pull-hint">
          {store.t("news.pull.down")}
        </Text>
      </If>
    </View>
  );

  const quotaBar = () => (
    <If when={!isSaved()}>
      <View class="gap-1 pb-2.5" testID="news-quota-bar">
        <View class="flex-row flex-wrap items-baseline gap-2.5">
          <Text class="text-xs font-semibold text-muted-foreground">{store.t("news.quota.title")}</Text>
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
            <Text class="text-xs text-muted-foreground" testID="news-quota-unavailable">
              {store.t("news.quota.unavailable")}
            </Text>
          </If>
          <Text class="text-xs text-muted-foreground">
            {store.t("news.quota.limits", {
              today: store.quota()?.limits.total ?? "—",
              circle: store.quota()?.limits.perCircle ?? "—",
              source: store.quota()?.limits.perSource ?? "—",
            })}
          </Text>
        </View>
        <If when={(store.quota()?.hiddenTotal ?? 0) > 0}>
          <Text class="text-xs text-muted-foreground" testID="news-quota-folded">
            {store.t("news.quota.folded", { count: store.quota()?.hiddenTotal ?? 0 })}
            <If when={store.quota()?.candidatesCapped === true}>
              {` ${store.t("news.quota.truncated")}`}
            </If>
          </Text>
        </If>
        <If when={store.quota()?.candidatesCapped === true && (store.quota()?.hiddenTotal ?? 0) === 0}>
          <Text class="text-xs text-muted-foreground" testID="news-quota-truncated">
            {store.t("news.quota.truncated")}
          </Text>
        </If>
      </View>
    </If>
  );

  const circleChips = () => (
    <If when={store.view() === "today"}>
      <View class="flex-row flex-wrap gap-4 pb-1" role="tablist" accessibilityLabel="circles">
        <Each of={chips()} key={(chip) => chip.testID}>
          {(chip) => (
            <Button
              size="sm"
              variant="link"
              selected={store.circleId() === chip().id}
              class={store.isDesktop() ? undefined : "min-h-11"}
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
  );

  const banners = () => (
    <View class="gap-2 pt-1">
      <If when={store.deferred() > 0}>
        <Text class="text-xs text-muted-foreground" testID="news-deferred">
          {store.t("news.banner.deferred", { count: store.deferred() })}
        </Text>
      </If>

      <If when={store.failedSources().length > 0}>
        <Notice tone="warning" testID="news-banner" class="flex-row flex-wrap items-center gap-2">
          <Text class="text-xs text-warning-ink">
            {store.t("news.banner.failed", { count: store.failedSources().length })}
          </Text>
          <Button
            size="sm"
            variant="link"
            testID="news-banner-open"
            onPress={() => void store.openSettings("sources")}
          >
            {store.t("news.banner.openSettings")}
          </Button>
          <Button
            size="sm"
            variant="link"
            testID="news-banner-dismiss"
            onPress={() => store.dismissBanner()}
          >
            {store.t("news.toolbar.close")}
          </Button>
        </Notice>
      </If>

      <If when={store.readerSettingsReady() && store.readerSettingsWarning() !== null}>
        <Text class="text-xs text-muted-foreground" testID="news-reader-settings-warning">
          {store.t("news.reader.settingsLoadFailed")}
        </Text>
      </If>
    </View>
  );

  const header = () => (
    <View>
      {feedNote()}
      {quotaBar()}
      {circleChips()}
      {banners()}
    </View>
  );

  const skeleton = () => (
    <View class="gap-2 pt-2" testID="news-loading">
      <View class="h-[88px] rounded-(--radius-card) bg-card" />
      <View class="h-[88px] rounded-(--radius-card) bg-card" />
      <View class="h-[88px] rounded-(--radius-card) bg-card" />
    </View>
  );

  const emptyState = () => (
    <View class="min-h-[420px] justify-center gap-1.5 pt-7" testID="news-empty">
      <EmptyState title={emptyTitle()} hint={emptyBody()}>
        <View class="flex-row flex-wrap items-center gap-3.5 pt-4">
          <Button
            variant="primary"
            size="sm"
            testID="news-empty-add"
            onPress={() => void store.openSettings("sources")}
          >
            {store.t("news.feed.addSource")}
          </Button>
          <Button size="sm" variant="link" testID="news-empty-refresh" onPress={() => void store.refresh()}>
            {store.t("news.toolbar.refresh")}
          </Button>
        </View>
        <If when={store.sources().length > 0}>
          <View class="mt-6 gap-2.5 rounded-(--radius-card) bg-card px-4 py-3.5" testID="news-empty-sources">
            <Text class="text-sm font-semibold text-foreground">
              {store.t("news.feed.emptySourcesTitle")}
            </Text>
            <Text class="text-xs text-muted-foreground">
              {store.t("news.feed.emptySourcesBody")}
            </Text>
            <Each of={store.sources().slice(0, 3)} key={(source) => source.id}>
              {(source) => (
                <View class="flex-row items-baseline gap-2.5">
                  <Text class="text-sm text-foreground">{source().name}</Text>
                  <Text class="min-w-0 flex-1 text-xs text-muted-foreground">
                    {source().url}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </If>
        <View class="mt-4 flex-row flex-wrap gap-2">
          <View class="rounded-(--radius-tag) bg-muted px-2 py-0.5">
            <Text class="text-xs text-muted-foreground">{store.t("news.settings.sources.kind.rss")}</Text>
          </View>
          <View class="rounded-(--radius-tag) bg-muted px-2 py-0.5">
            <Text class="text-xs text-muted-foreground">{store.t("news.settings.sources.kind.hn")}</Text>
          </View>
          <View class="rounded-(--radius-tag) bg-muted px-2 py-0.5">
            <Text class="text-xs text-muted-foreground">{store.t("news.settings.sources.kind.reddit")}</Text>
          </View>
        </View>
      </EmptyState>
    </View>
  );

  return (
    <View
      class={`flex-1 overflow-hidden ${store.isDesktop() ? "px-6 pb-14" : "px-3 pb-9"}`}
      testID="news-feed"
    >
      <View class={`mx-auto w-full flex-1 ${store.isDesktop() ? "max-w-[680px]" : ""}`}>
        <If when={store.error() !== null}>
          <Scroll class="flex-1" contentClass="pb-8">
            {header()}
            <Notice tone="danger" testID="news-error">
              {store.t("news.error.loadFeed", { detail: errorText(store.t, store.error() ?? "") })}
            </Notice>
          </Scroll>
        </If>

        <If when={store.error() === null}>
          <If when={store.loading() && store.items().length === 0}>
            <Scroll class="flex-1" contentClass="pb-8">
              {header()}
              {skeleton()}
            </Scroll>
          </If>

          <If when={!store.loading() && store.items().length === 0}>
            <Scroll class="flex-1" contentClass="pb-8">
              {header()}
              {emptyState()}
            </Scroll>
          </If>

          <If when={store.items().length > 0}>
            <List
              class="flex-1"
              testID="news-cards"
              ref={(node) => listRef.set(node)}
              each={store.items()}
              keyExtractor={(item) => item.id}
              estimatedItemSize={96}
              contentClass="gap-2 pb-14"
              header={header()}
              refreshing={store.refreshing()}
              onRefresh={() => void store.refresh()}
              onScroll={(event) => scrollOffset.set(event.offset.y)}
            >
              {(item) => <NewsCard store={store} item={item()} />}
            </List>
          </If>
        </If>
      </View>
    </View>
  );
}
