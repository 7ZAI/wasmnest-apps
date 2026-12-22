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
import { IconButton, Notice } from "./ui";
import { RefreshGlyph, SettingsGlyph } from "./ui/glyph";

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

  const viewTabs = (height: number, fill: boolean) => (
    <View
      class={`flex-row items-stretch ${fill ? "flex-1" : "gap-[18px]"}`}
      role="tablist"
      accessibilityLabel="news"
    >
      <Each of={APP_VIEWS} key={(item) => item.value}>
        {(item) => (
          <View
            testID={item().testID}
            role="tab"
            accessibilityLabel={store.t(item().labelKey)}
            accessibilityState={{ selected: store.view() === item().value }}
            onPress={() => void store.setView(item().value)}
            class={`relative items-center justify-center ${fill ? "flex-1" : "px-0.5"}`}
            style={{ height }}
          >
            <Text
              class={`text-sm font-medium ${
                store.view() === item().value ? "text-foreground" : "text-muted-foreground"
              }`}
            >
              {store.t(item().labelKey)}
            </Text>
            <If when={store.view() === item().value}>
              <View class="absolute bottom-0 left-0 right-0 h-[2px] rounded-full bg-info" />
            </If>
          </View>
        )}
      </Each>
    </View>
  );

  return (
    <View
      class="relative flex-1 overflow-hidden bg-background text-foreground"
      testID="news-view"
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onTouchEnd={onTouchEnd}
    >
      <If when={headerVisible()}>
        <View
          class={`shrink-0 flex-row items-center bg-muted ${
            store.isDesktop() ? "h-[52px] px-6" : "h-[44px] px-3"
          }`}
        >
          <If when={store.isDesktop()}>
            <View class="w-[72px]" />
            <View class="flex-1 items-center">{viewTabs(52, false)}</View>
            <View class="w-[72px] flex-row items-center justify-end gap-0.5">
              <IconButton
                testID="news-refresh"
                disabled={busyRefreshing()}
                accessibilityLabel={store.t("news.toolbar.refresh")}
                onPress={() => void (isHot() ? store.refreshHot() : store.refresh())}
              >
                <RefreshGlyph />
              </IconButton>
              <IconButton
                testID="news-open-settings"
                accessibilityLabel={store.t("news.toolbar.settings")}
                onPress={() => void store.openSettings()}
              >
                <SettingsGlyph />
              </IconButton>
            </View>
          </If>
          <If when={!store.isDesktop()}>
            {viewTabs(44, true)}
            <View class="flex-1" />
            <IconButton
              testID="news-open-settings"
              accessibilityLabel={store.t("news.toolbar.settings")}
              onPress={() => void store.openSettings()}
            >
              <SettingsGlyph />
            </IconButton>
          </If>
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
        <View
          class={`absolute inset-x-0 bottom-0 z-10 bg-background ${
            store.isDesktop() ? "top-[52px]" : "top-[44px]"
          }`}
          testID="news-detail-overlay"
        >
          <DetailPane store={store} />
        </View>
      </If>

      <If when={store.refreshing() || (store.loading() && store.items().length === 0)}>
        <View
          testID="news-crawling-overlay"
          class="absolute inset-0 z-20 items-center justify-center bg-background/80 p-6"
        >
          <View class="gap-1 rounded-(--radius-card) bg-card px-5 py-4 shadow-lg">
            <Text class="text-sm font-medium text-foreground">{store.t("news.crawling.title")}</Text>
            <Text class="text-xs text-muted-foreground">{store.t("news.crawling.hint")}</Text>
          </View>
        </View>
      </If>

      <If when={store.toast().length > 0}>
        <View testID="news-toast" class="absolute bottom-5 left-4 right-4 items-center">
          <Notice tone="info" class="px-4 py-2 shadow-lg">
            {store.toast()}
          </Notice>
        </View>
      </If>
    </View>
  );
}
