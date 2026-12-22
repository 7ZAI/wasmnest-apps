/**
 * 条目详情 / 热榜详情二级面。
 *
 * 摘要态与正文阅读态在同一面内切换（仅桌面提供阅读）；「原文快照」依赖宿主
 * 浏览器渲染能力（平台 A8 未装配），入口显性禁用并给出原因，不调用 capture-page。
 * 版式对齐 Tauri `DetailPage.vue` / `NewsDetail.vue`：760px 内容列、26px 标题、
 * 下划线文字动作与实心主操作。
 */
import { Scroll, Text, View } from "nsh";
import { parseError } from "../errors";
import { relativeLabel } from "../format";
import type { NewsStore } from "../store";
import type { NewsItem, ReaderBlock } from "../types";
import { Button, Hint, Notice, Tag, TextField } from "../ui";
import { ChevronLeftGlyph } from "../ui/glyph";

function relativeText(store: NewsStore, timestamp: number): string {
  const label = relativeLabel(timestamp, store.now());
  return label.count == null ? store.t(label.key) : store.t(label.key, { count: label.count });
}

function readerErrorText(store: NewsStore): string {
  const err = store.readerError();
  if (!err) return "";
  const base = store.t(`news.error.${err.code}`);
  return err.detail ? `${base}（${err.detail}）` : base;
}

function blockClass(block: ReaderBlock): string {
  if (block.kind === "heading") {
    return block.level === 1
      ? "text-lg font-semibold text-foreground"
      : "text-base font-semibold text-foreground";
  }
  if (block.kind === "code") return "font-mono text-xs text-foreground";
  if (block.kind === "quote") return "border-l-2 border-border pl-2 text-sm text-muted-foreground";
  return "text-sm leading-7 text-foreground";
}

function ItemDetail(props: {
  store: NewsStore;
  item: NewsItem;
  origins: Array<{ sourceId: string; sourceName: string; rawUrl: string; sourceTitle?: string }>;
}) {
  const store = props.store;
  const item = () => props.item;
  const reader = () => store.detailMode() === "reader";

  return (
    <View class="gap-4" testID="news-detail-body">
      <View class="flex-row flex-wrap items-center gap-4">
        <If when={store.isDesktop() && store.readerEnabled() && !reader()}>
          <Button size="sm" variant="primary" testID="news-reader-open" onPress={() => void store.enterReader()}>
            {store.t("news.detail.read")}
          </Button>
        </If>
        <If when={store.isDesktop() && !store.readerEnabled()}>
          <Button
            size="sm"
            variant="link"
            testID="news-reader-open-settings"
            onPress={() => void store.openSettings("data")}
          >
            {store.t("news.reader.openSettings")}
          </Button>
        </If>
        <Button size="sm" variant="link" testID="news-copy" onPress={() => void store.copyLink(item().url)}>
          {store.t("news.detail.copy")}
        </Button>
        <Button
          size="sm"
          variant="link"
          testID="news-open-browser"
          onPress={() => void store.openExternal(item().url)}
        >
          {store.t("news.detail.openBrowser")}
        </Button>
        <Button
          size="sm"
          variant="link"
          selected={item().favorite}
          testID="news-favorite"
          onPress={() => void store.toggleFavorite()}
        >
          {item().favorite ? store.t("news.detail.unfavorite") : store.t("news.detail.favorite")}
        </Button>
        <Button size="sm" variant="link" testID="news-toggle-read" onPress={() => void store.toggleRead()}>
          {item().read ? store.t("news.detail.markUnread") : store.t("news.detail.markRead")}
        </Button>
        <Button
          size="sm"
          variant="link"
          testID="news-assistant-fetch"
          onPress={() => store.showToast(store.t("news.detail.assistantUnavailable"))}
        >
          {store.t("news.detail.assistantFetch")}
        </Button>
      </View>

      <If when={!reader()}>
        <View class="gap-3" testID="news-detail-summary">
          <If when={!!item().summary}>
            <Text class="text-foreground" style={{ fontSize: 15, lineHeight: 26 }}>
              {item().summary ?? ""}
            </Text>
          </If>
          <If when={!item().summary}>
            <Text class="text-sm text-muted-foreground">{store.t("news.detail.noSummary")}</Text>
          </If>
          <Text class="text-xs text-muted-foreground">{store.t("news.detail.openHint")}</Text>
          <View class="gap-0.5" testID="news-detail-url">
            <Text class="text-xs text-muted-foreground">{item().url}</Text>
            <If when={!!item().sourceName}>
              <Text class="text-xs text-muted-foreground">
                {store.t("news.detail.sourceTitle", { title: item().sourceName })}
              </Text>
            </If>
          </View>
          <If when={props.origins.length > 0}>
            <View class="gap-2 border-t border-border pt-3" testID="news-origins">
              <Text class="text-xs font-semibold text-muted-foreground">
                {store.t("news.detail.origins", { count: props.origins.length })}
              </Text>
              <Each of={props.origins} key={(origin) => origin.sourceId}>
                {(origin) => (
                  <View class="gap-0.5">
                    <Text class="text-xs font-semibold text-muted-foreground">
                      {origin().sourceTitle
                        ? `${origin().sourceName} · ${origin().sourceTitle}`
                        : origin().sourceName}
                    </Text>
                    <Text class="text-xs text-muted-foreground">{origin().rawUrl}</Text>
                  </View>
                )}
              </Each>
            </View>
          </If>
        </View>
      </If>

      <If when={reader()}>
        <View class="gap-3" testID="news-reader">
          <View class="flex-row flex-wrap items-center gap-4 border-b border-border pb-2.5">
            <Button size="sm" variant="link" testID="news-reader-back" onPress={() => store.backToSummary()}>
              {store.t("news.detail.back")}
            </Button>
            <View class="flex-row items-center gap-2">
              <Button size="sm" variant="link" selected testID="news-reader-mode-text">
                {store.t("news.reader.snapshot.modeText")}
              </Button>
              <Button
                size="sm"
                variant="link"
                disabled
                testID="news-reader-mode-original"
                accessibilityLabel={store.t("news.reader.snapshot.unavailable")}
              >
                {store.t("news.reader.snapshot.modeOriginal")}
              </Button>
            </View>
            <Button size="sm" variant="link" testID="news-reader-copy" onPress={() => void store.copyLink(item().url)}>
              {store.t("news.reader.copy")}
            </Button>
            <Button
              size="sm"
              variant="link"
              testID="news-reader-open-browser"
              onPress={() => void store.openExternal(item().url)}
            >
              {store.t("news.detail.openBrowser")}
            </Button>
            <If when={store.readerStatus() === "ready" && store.readerView()?.archived !== true}>
              <Button
                size="sm"
                variant="link"
                testID="news-reader-archive"
                onPress={() => void store.archiveReader(item().id)}
              >
                {store.t("news.detail.archive")}
              </Button>
            </If>
          </View>

          <Hint testID="news-reader-snapshot-unavailable">
            {store.t("news.reader.snapshot.unavailable")}
          </Hint>

          <If when={store.readerStatus() === "loading"}>
            <Text class="text-sm text-muted-foreground" testID="news-reader-loading">
              {store.t("news.reader.loading")}
            </Text>
          </If>

          <If when={store.readerStatus() === "failed" || store.readerStatus() === "disabled"}>
            <View class="gap-2" testID="news-reader-error">
              <Notice tone="danger">{readerErrorText(store)}</Notice>
              <View class="flex-row gap-3">
                <If when={store.readerStatus() === "failed"}>
                  <Button size="sm" variant="secondary" testID="news-reader-retry" onPress={() => void store.retryReader(item().id)}>
                    {store.t("news.reader.retry")}
                  </Button>
                </If>
                <Button
                  size="sm"
                  variant="link"
                  testID="news-reader-open-settings"
                  onPress={() => void store.openSettings("data")}
                >
                  {store.t("news.reader.openSettings")}
                </Button>
              </View>
            </View>
          </If>

          <If when={store.readerStatus() === "ready"}>
            <If when={store.readerView()?.stale === true}>
              <Notice tone="warning" testID="news-reader-stale">
                {store.t("news.reader.stale")}
              </Notice>
            </If>
            <If when={store.readerView()?.truncated === true}>
              <Notice tone="warning" testID="news-reader-truncated">
                {store.t("news.reader.truncated")}
              </Notice>
            </If>
            <If when={store.readerView()?.archived === true}>
              <View class="flex-row flex-wrap items-center gap-2">
                <Tag tone="ok" testID="news-reader-archived">
                  {store.t("news.detail.archived")}
                </Tag>
                <Text class="text-xs text-muted-foreground" testID="news-reader-archived-readonly">
                  {store.t("news.detail.archivedReadonly")}
                </Text>
              </View>
            </If>
            <View class="gap-2.5" testID="news-reader-blocks">
              <Each of={store.readerView()?.blocks ?? []} key="index">
                {(block) => <Text class={blockClass(block())}>{block().text}</Text>}
              </Each>
            </View>
            <Hint>{store.t("news.detail.readerHint")}</Hint>
          </If>
        </View>
      </If>
    </View>
  );
}

export function DetailPane(props: { store: NewsStore }) {
  const store = props.store;
  const entry = () => store.detailEntry();
  const isHot = () => entry()?.kind === "hot";
  const title = () => {
    const current = entry();
    if (!current) return "";
    return current.kind === "item" ? current.item.title : current.entry.title;
  };

  return (
    <Scroll class="h-full" contentClass={store.isDesktop() ? "pb-12" : "pb-10"}>
      <View
        testID={isHot() ? "news-hot-detail" : "news-detail"}
        class={`mx-auto w-full gap-4 ${store.isDesktop() ? "max-w-[760px] px-6 pt-[18px]" : "px-3 pt-3.5"}`}
      >
        <View class="flex-row flex-wrap items-center gap-3.5">
          <Button
            size="sm"
            variant="ghost"
            testID={isHot() ? "news-hot-detail-back" : "news-detail-back"}
            onPress={() => store.closeDetail()}
            class="-ml-1 px-1"
          >
            <View class="flex-row items-center gap-1">
              <ChevronLeftGlyph />
              <Text class="text-sm font-medium">
                {store.t(isHot() ? "news.hot.detail.backToList" : "news.detail.backToList")}
              </Text>
            </View>
          </Button>
          <Text class="text-xs text-muted-foreground">
            {store.t(isHot() ? "news.hot.detail.title" : "news.detail.title")}
          </Text>
        </View>

        <If when={entry()?.kind === "item"}>
          <View class="flex-row flex-wrap items-center gap-1.5">
            <Text class="text-xs text-muted-foreground">
              {(entry() as { item: NewsItem } | null)?.item.sourceName ?? ""}
            </Text>
            <Text class="text-xs text-muted-foreground">·</Text>
            <Text class="text-xs text-muted-foreground">
              {(entry() as { item: NewsItem } | null)?.item.circleName ?? ""}
            </Text>
            <Text class="text-xs text-muted-foreground">·</Text>
            <Text class="text-xs text-muted-foreground">
              {relativeText(store, (entry() as { item: NewsItem } | null)?.item.publishedAt ?? 0)}
            </Text>
          </View>
        </If>

        <If when={isHot()}>
          <View class="flex-row flex-wrap items-center gap-1.5">
            <Text class="text-xs text-muted-foreground">
              {(entry() as { providerName: string } | null)?.providerName ?? ""}
            </Text>
            <Text class="text-xs text-muted-foreground">·</Text>
            <Text class="text-xs text-muted-foreground">
              {store.t("news.hot.detail.rank", {
                rank: (entry() as { entry: { rank: number } } | null)?.entry.rank ?? 0,
              })}
            </Text>
          </View>
        </If>

        <Text
          role="header"
          testID={isHot() ? "news-hot-detail-heading" : "news-detail-heading"}
          class="font-semibold text-foreground"
          style={{ fontSize: store.isDesktop() ? 26 : 22, lineHeight: store.isDesktop() ? 33 : 28 }}
        >
          {title()}
        </Text>

        <If when={entry()?.kind === "item"}>
          <ItemDetail
            store={store}
            item={(entry() as { item: NewsItem }).item}
            origins={
              (
                entry() as {
                  origins: Array<{
                    sourceId: string;
                    sourceName: string;
                    rawUrl: string;
                    sourceTitle?: string;
                  }>;
                }
              ).origins ?? []
            }
          />
        </If>

        <If when={isHot()}>
          <View class="gap-3" testID="news-hot-detail-body">
            <View class="flex-row flex-wrap gap-4">
              <Button
                size="sm"
                variant="link"
                testID="news-hot-copy"
                onPress={() => void store.copyLink((entry() as { entry: { url: string } }).entry.url)}
              >
                {store.t("news.hot.detail.copy")}
              </Button>
              <Button
                size="sm"
                variant="link"
                testID="news-hot-open-browser"
                onPress={() => void store.openExternal((entry() as { entry: { url: string } }).entry.url)}
              >
                {store.t("news.detail.openBrowser")}
              </Button>
            </View>
            <If when={!!(entry() as { entry: { summary?: string } }).entry.summary}>
              <Text class="text-foreground" style={{ fontSize: 15, lineHeight: 26 }}>
                {(entry() as { entry: { summary?: string } }).entry.summary ?? ""}
              </Text>
            </If>
            <If when={!(entry() as { entry: { summary?: string } }).entry.summary}>
              <Text class="text-sm text-muted-foreground">{store.t("news.hot.detail.noSummary")}</Text>
            </If>
            <Text class="text-xs text-muted-foreground">{store.t("news.hot.detail.openHint")}</Text>
          </View>
        </If>

        <If when={store.copyFallbackUrl().length > 0}>
          <View class="gap-2 rounded-(--radius-card) bg-card p-4" testID="news-copy-fallback">
            <Text class="text-xs text-muted-foreground">{store.t("news.detail.copyFallbackTitle")}</Text>
            <TextField
              multiline
              value={store.copyFallbackUrl()}
              onChange={() => {}}
              testID="news-copy-fallback-text"
              accessibilityLabel={store.t("news.detail.copyFallbackTitle")}
            />
            <View class="flex-row justify-end">
              <Button size="sm" variant="primary" testID="news-copy-fallback-close" onPress={() => store.closeCopyFallback()}>
                {store.t("news.detail.copyFallbackClose")}
              </Button>
            </View>
          </View>
        </If>
      </View>
    </Scroll>
  );
}

export { parseError };
