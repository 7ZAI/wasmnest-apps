/**
 * NewsApp — 新闻聚合主面（NSH TSX；桌面 / 移动共享）
 *
 * 顶部分段：今日信息流（含圈子 chips）/ 平台热榜 / 收藏；设置是主面内自绘二级面
 * （`reportRoute` 上报 ` /settings`），详情是覆盖在列表上的二级面；返回键按
 * 「复制失败浮层 → 阅读态 → 摘要 → 详情 → 设置 → 交平台」逐层消费。
 */
import { cleanup, Text, View } from "nsh";
import type { GestureResponderEvent } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { DetailPane } from "./components/DetailPane";
import { FeedPane } from "./components/FeedPane";
import { HotPane } from "./components/HotPane";
import { SettingsPane } from "./components/SettingsPane";
import { createNewsStore } from "./store";
import { createSwipeTracker } from "./swipe";
import type { AppView } from "./types";
import { Button, Notice } from "./ui";

const APP_VIEWS: Array<{ value: AppView; labelKey: string; testID: string }> = [
  { value: "today", labelKey: "news.view.today", testID: "news-view-today" },
  { value: "hot", labelKey: "news.view.hot", testID: "news-view-hot" },
  { value: "saved", labelKey: "news.view.saved", testID: "news-view-saved" },
];

export function NewsApp() {
  const bridge = createHostBridge();
  const store = createNewsStore(bridge);
  cleanup(() => store.dispose());
  queueMicrotask(() => void store.init());

  const isHot = () => store.view() === "hot";
  const busyRefreshing = () => store.refreshing() || (isHot() && store.hotLoading());
  const headerVisible = () => store.page() !== "settings";
  const views: AppView[] = ["today", "hot", "saved"];
  const swipe = createSwipeTracker();

  function touchPoint(event: GestureResponderEvent): { x: number; y: number } | null {
    const point = event.touches[0] ?? event.changedTouches[0];
    return point ? { x: point.pageX, y: point.pageY } : null;
  }

  function onTouchStart(event: GestureResponderEvent): void {
    if (store.isDesktop() || store.page() === "settings" || store.detailEntry() !== null) return;
    const point = touchPoint(event);
    if (point) swipe.start(point.x, point.y);
  }

  function onTouchMove(event: GestureResponderEvent): void {
    const point = touchPoint(event);
    if (point) swipe.move(point.x, point.y);
  }

  function onTouchEnd(event: GestureResponderEvent): void {
    if (store.isDesktop() || store.page() === "settings" || store.detailEntry() !== null) {
      swipe.reset();
      return;
    }
    const point = touchPoint(event);
    if (!point) return;
    const direction = swipe.end(point.x, point.y);
    if (!direction) return;
    const index = views.indexOf(store.view());
    const next = direction === "left" ? index + 1 : index - 1;
    if (next >= 0 && next < views.length) void store.setView(views[next]!);
  }

  return (
    <View
      class="relative flex-1 overflow-hidden bg-background text-foreground"
      testID="news-view"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <If when={headerVisible()}>
        <View class="flex-row flex-wrap items-center gap-2 border-b border-border bg-card px-3 py-2">
          <View class="flex-row flex-wrap gap-1" role="tablist" accessibilityLabel="news">
            <Each of={APP_VIEWS} key={(item) => item.value}>
              {(item) => (
                <Button
                  size="sm"
                  variant={store.view() === item().value ? "primary" : "ghost"}
                  selected={store.view() === item().value}
                  testID={item().testID}
                  accessibilityLabel={store.t(item().labelKey)}
                  onPress={() => void store.setView(item().value)}
                >
                  {store.t(item().labelKey)}
                </Button>
              )}
            </Each>
          </View>
          <View class="flex-1" />
          <Button
            size="sm"
            variant="secondary"
            testID="news-refresh"
            busy={busyRefreshing()}
            disabled={busyRefreshing()}
            accessibilityLabel={store.t("news.toolbar.refresh")}
            onPress={() => void (isHot() ? store.refreshHot() : store.refresh())}
          >
            {busyRefreshing() ? store.t("news.toolbar.refreshing") : store.t("news.toolbar.refresh")}
          </Button>
          <Button
            size="sm"
            variant="secondary"
            testID="news-open-settings"
            accessibilityLabel={store.t("news.toolbar.settings")}
            onPress={() => void store.openSettings()}
          >
            {store.t("news.toolbar.settings")}
          </Button>
        </View>
      </If>

      <If when={store.page() === "settings"}>
        <View class="flex-1 overflow-hidden" testID="news-page-settings">
          <SettingsPane store={store} />
        </View>
      </If>

      <If when={store.page() !== "settings"}>
        <View class="min-h-0 flex-1">
          <If when={isHot()}>
            <HotPane store={store} />
          </If>
          <If when={!isHot()}>
            <FeedPane store={store} />
          </If>
        </View>
      </If>

      <If when={store.page() !== "settings" && store.detailEntry() !== null}>
        <View class="absolute inset-0 z-10 bg-background" testID="news-detail-overlay">
          <DetailPane store={store} />
        </View>
      </If>

      <If when={store.refreshing() || (store.loading() && store.items().length === 0)}>
        <View
          testID="news-crawling-overlay"
          class="absolute inset-0 z-20 items-center justify-center bg-background/80 p-6"
        >
          <View class="gap-1 rounded-(--radius) border border-border bg-card px-5 py-4 shadow-lg">
            <Text class="text-sm font-medium text-foreground">{store.t("news.crawling.title")}</Text>
            <Text class="text-xs text-muted-foreground">{store.t("news.crawling.hint")}</Text>
          </View>
        </View>
      </If>

      <If when={store.toast().length > 0}>
        <View
          testID="news-toast"
          class="absolute bottom-4 left-4 right-4 items-center"
        >
          <Notice tone="info" class="px-4 py-2 shadow-lg">
            {store.toast()}
          </Notice>
        </View>
      </If>
    </View>
  );
}
