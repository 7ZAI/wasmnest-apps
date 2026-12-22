/**
 * AiChatApp — AI Chatbox 双端主面（NSH TSX）
 *
 * 桌面：可折叠会话侧栏 + 消息流 + 输入区；移动：顶栏 + 抽屉会话列表 + 消息流 + 输入区。
 * 设置页是主面内自绘二级面（供应商摘要 / 应用设置 → 模板选择 → 表单），
 * 返回键按「确认框 → 移动抽屉 → 配置页逐级 → 交平台」消费。
 */
import { cleanup, safeArea, Text, View } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import type { AiChatStore } from "./store";
import { createAiChatStore } from "./store";
import { ChatInput } from "./components/ChatInput";
import { ChatMessages } from "./components/ChatMessages";
import { DrawerConversationList, SidebarConversationList } from "./components/ConversationList";
import { ProviderConfigPage } from "./components/ProviderConfigPage";
import { BotGlyph, Button, ConfirmDialog, GearGlyph, IconButton, MenuGlyph, Notice, PlusGlyph } from "./ui";

function NoProviderView(props: { store: AiChatStore }) {
  const store = props.store;
  return (
    <View
      testID="chat-no-provider"
      class="flex-1 items-center justify-center gap-2 p-6"
    >
      <View class="mb-1 h-14 w-14 items-center justify-center rounded-(--radius) border border-border bg-card">
        <BotGlyph class="scale-150" />
      </View>
      <Text class="text-sm text-muted-foreground">{store.t("pleaseConfigure")}</Text>
      <Text class="mb-2 text-center text-xs text-muted-foreground">{store.t("emptyHint")}</Text>
      <Button
        variant="primary"
        testID="chat-configure-model"
        class="min-h-9 px-4"
        onPress={() => store.openSettings("templates")}
      >
        {store.t("configureModel")}
      </Button>
    </View>
  );
}

function RateLimitBanner(props: { store: AiChatStore }) {
  const store = props.store;
  const retry = () => store.rateLimitRetry();
  return (
    <If when={retry() !== null}>
      <View
        testID="rate-limit-banner"
        class="flex-row items-center gap-2 rounded-(--radius) border border-warning/40 bg-warning-light px-3 py-2"
      >
        <Text class="flex-1 text-xs leading-5 text-warning-ink">
          {store.t("rateLimitRetryIn", {
            seconds: retry()?.countdownSec ?? 0,
            attempt: retry()?.attempt ?? 0,
            max: retry()?.maxRetries ?? 0,
          })}
        </Text>
        <Button
          size="sm"
          variant="secondary"
          testID="rate-limit-stop"
          onPress={() => store.abortRateLimitRetry()}
        >
          {store.t("rateLimitStop")}
        </Button>
      </View>
    </If>
  );
}

function ChatArea(props: { store: AiChatStore; bottomInset: number }) {
  const store = props.store;
  return (
    <View class="min-w-0 flex-1 flex-col overflow-hidden">
      <If when={store.visibleErrorText() !== ""}>
        <View class="px-3 pt-2">
          <View
            testID="chat-error"
            role="alert"
            class="flex-row items-center gap-2 rounded-(--radius) border border-destructive/40 bg-danger-light px-3 py-1.5"
          >
            <Text class="flex-1 text-xs leading-5 text-danger-ink">
              {store.visibleErrorText()}
            </Text>
            <Button
              size="sm"
              variant="ghost"
              testID="chat-error-dismiss"
              onPress={() => store.dismissError()}
            >
              {store.t("close")}
            </Button>
          </View>
        </View>
      </If>

      <ChatMessages store={store} />

      <View
        class="gap-2 border-t border-border bg-card px-3 pt-3"
        style={{ paddingBottom: Math.max(12, props.bottomInset) }}
      >
        <RateLimitBanner store={store} />
        <ChatInput
          store={store}
          disabled={() => store.sending() || !store.hasProvider()}
          streaming={() => store.isStreaming()}
          placeholder={() => store.t("inputPlaceholder")}
        />
      </View>
    </View>
  );
}

export function AiChatApp() {
  const bridge = createHostBridge();
  const store = createAiChatStore(bridge);
  cleanup(() => store.dispose());
  queueMicrotask(() => void store.init());

  const confirmTitle = () => {
    const state = store.confirmState();
    if (!state) return "";
    return state.kind === "delete-provider"
      ? store.t("confirmDeleteTitle")
      : store.t("confirmDeleteConversationTitle");
  };
  const confirmBody = () => {
    const state = store.confirmState();
    if (!state) return "";
    return state.kind === "delete-provider"
      ? store.t("confirmDeleteBody", { name: state.name })
      : store.t("confirmDeleteConversationBody");
  };
  const confirmTestID = () =>
    store.confirmState()?.kind === "delete-provider"
      ? "provider-delete-confirm"
      : "conversation-delete-confirm";

  const safeTop = () => (store.isMobile ? safeArea().top : 0);
  const safeBottom = () => (store.isMobile ? safeArea().bottom : 0);

  return (
    <View
      testID="chat-view"
      class="relative flex-1 flex-col overflow-hidden bg-background text-foreground"
    >
      <If when={store.page() === "settings"}>
        <ProviderConfigPage store={store} />
      </If>

      <If when={store.page() !== "settings"}>
        {/* 桌面端：可折叠会话侧栏 + 主列 */}
        <If when={!store.isMobile}>
          <View class="min-h-0 flex-1 flex-row overflow-hidden">
            <View
              class={`flex-col overflow-hidden ${
                store.sidebarCollapsed() ? "w-9" : "w-52"
              }`}
            >
              <SidebarConversationList store={store} />
            </View>

            <View class="min-w-0 flex-1 flex-col overflow-hidden">
              <View class="flex-row items-center justify-between gap-2 border-b border-border bg-card px-4 py-2">
                <Text
                  testID="chat-title"
                  class="min-w-0 max-w-[10rem] truncate text-sm font-medium text-foreground"
                >
                  {store.currentTitle()}
                </Text>
                <IconButton
                  size="sm"
                  testID="chat-settings"
                  accessibilityLabel={store.t("pluginSettings")}
                  onPress={() => store.openSettings("settings")}
                >
                  <GearGlyph />
                </IconButton>
              </View>

              <If when={!store.hasProvider()}>
                <NoProviderView store={store} />
              </If>
              <If when={store.hasProvider()}>
                <ChatArea store={store} bottomInset={12} />
              </If>
            </View>
          </View>
        </If>

        {/* 移动端：顶栏 + 抽屉会话列表 + 主列 */}
        <If when={store.isMobile}>
          <View class="min-h-0 flex-1 flex-col overflow-hidden">
            <View
              class="flex-row items-center justify-between border-b border-border bg-card px-2 pb-2"
              style={{ paddingTop: safeTop() + 4 }}
            >
              <IconButton
                size="md"
                testID="chat-open-drawer"
                accessibilityLabel={store.t("conversations")}
                onPress={() => store.setDrawerOpen(true)}
              >
                <MenuGlyph />
              </IconButton>
              <Text
                testID="chat-title"
                class="min-w-0 flex-1 truncate text-center text-sm font-medium text-foreground"
              >
                {store.currentTitle()}
              </Text>
              <View class="flex-row items-center">
                <If when={store.hasProvider()}>
                  <IconButton
                    size="md"
                    testID="chat-mobile-new-conversation"
                    accessibilityLabel={store.t("newConversation")}
                    onPress={() => void store.newConversation()}
                  >
                    <PlusGlyph />
                  </IconButton>
                </If>
                <IconButton
                  size="md"
                  testID="chat-settings"
                  accessibilityLabel={store.t("settingsTitle")}
                  onPress={() => store.openSettings("settings")}
                >
                  <GearGlyph />
                </IconButton>
              </View>
            </View>

            <If when={!store.hasProvider()}>
              <NoProviderView store={store} />
            </If>
            <If when={store.hasProvider()}>
              <ChatArea store={store} bottomInset={safeBottom()} />
            </If>

            <If when={store.drawerOpen()}>
              <View testID="chat-drawer" class="absolute inset-0 z-10">
                <View
                  class="absolute inset-0 bg-foreground/30"
                  onPress={() => store.setDrawerOpen(false)}
                />
                <View
                  class="absolute inset-y-0 left-0 w-72 max-w-[320px] flex-col border-r border-border bg-card"
                  style={{ paddingBottom: safeBottom() }}
                >
                  <DrawerConversationList
                    store={store}
                    onNew={() => {
                      store.setDrawerOpen(false);
                      void store.newConversation();
                    }}
                    onSelect={(id) => {
                      store.setDrawerOpen(false);
                      void store.switchConversation(id);
                    }}
                  />
                </View>
              </View>
            </If>
          </View>
        </If>
      </If>

      <If when={store.toast() !== ""}>
        <View class="absolute bottom-24 left-0 right-0 items-center">
          <Notice tone="info" testID="chat-toast" class="px-4 py-2 bg-card">
            {store.toast()}
          </Notice>
        </View>
      </If>

      <If when={store.confirmState() !== null}>
        <ConfirmDialog
          title={confirmTitle()}
          body={confirmBody()}
          cancelLabel={store.t("cancel")}
          confirmLabel={store.t("delete")}
          onClose={() => store.dismissConfirm()}
          onConfirm={() => void store.confirmDelete()}
          testID={confirmTestID()}
        />
      </If>
    </View>
  );
}
