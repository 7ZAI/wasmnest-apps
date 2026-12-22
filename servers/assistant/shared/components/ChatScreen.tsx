/**
 * Nest 主会话面（NSH · surface: main）
 *
 * 对齐 Tauri：宽屏常驻会话侧栏（232px）+ 消息主列；窄屏（< 760pt）侧栏收为
 * 抽屉，主列顶部为移动顶栏（菜单 / 标题），并让出安全区与软键盘高度。覆盖式
 * 面板（设置抽屉 / 记忆 / 审计）整面替换。平台返回键先退应用内二级面再交宿主。
 */
import { cleanup, keyboardFrame, safeArea, Scroll, signal, Text, View, windowSize } from "nsh";
import type { HostBridge } from "../../../../shared/nsh-sdk/index";
import type { ChatStore } from "../store";
import type { AssistantInvoke, ProviderRecord } from "../types";
import { MessageList } from "./MessageList";
import { Composer } from "./Composer";
import { ToolCards } from "./ToolCards";
import { ProviderSettings } from "./ProviderSettings";
import { ProviderSharePanel } from "./ProviderSharePanel";
import { ProviderImportPanel } from "./ProviderImportPanel";
import { MemoryView } from "./MemoryView";
import { AuditView } from "./AuditView";
import {
  AuditGlyph,
  BookmarkGlyph,
  Button,
  Card,
  ChevronDownGlyph,
  ChevronRightGlyph,
  CloseXGlyph,
  ErrorNotice,
  GearGlyph,
  Hint,
  IconButton,
  MenuGlyph,
  Mascot,
  PlusGlyph,
  PencilGlyph,
  SectionHeader,
  StarGlyph,
  TextField,
} from "../ui";

export function ChatScreen(props: {
  bridge: HostBridge;
  store: ChatStore;
  platform: string;
}) {
  const store = props.store;
  const t = store.t;
  const narrow = () => windowSize().width < 760;
  const mobile = () => props.platform === "mobile";
  const safeBottom = () => (mobile() ? Math.max(safeArea().bottom, keyboardFrame().height) : 0);
  const safeTop = () => (mobile() ? safeArea().top : 0);
  const renamingId = signal<string | null>(null);
  const renameDraft = signal("");
  const showArchived = signal(false);
  const clearArmed = signal(false);

  const back = (): boolean => {
    if (store.memoryOpen()) {
      store.memoryOpen.set(false);
      return true;
    }
    if (store.auditOpen()) {
      store.auditOpen.set(false);
      return true;
    }
    if (store.settingsOpen()) {
      store.settingsOpen.set(false);
      return true;
    }
    if (store.sidebarOpen()) {
      store.sidebarOpen.set(false);
      return true;
    }
    return false;
  };

  props.bridge.onBackRequest((requestId) => {
    const consumed = back();
    void props.bridge.backResult(requestId, consumed);
  });
  cleanup(() => {
    store.dispose();
  });

  const startRename = (id: string, title: string) => {
    renamingId.set(id);
    renameDraft.set(title);
  };

  const cancelRename = () => {
    renamingId.set(null);
    renameDraft.set("");
  };

  const submitRename = async (id: string) => {
    const title = renameDraft().trim();
    if (!title) {
      cancelRename();
      return;
    }
    cancelRename();
    await store.renameConversation(id, title);
  };

  const clearData = async () => {
    if (!clearArmed()) {
      clearArmed.set(true);
      return;
    }
    clearArmed.set(false);
    await store.clearData();
  };

  const openSettings = () => {
    store.sidebarOpen.set(false);
    store.settingsOpen.set(true);
  };

  const onTransferImported = () => {
    void store.refreshProviders();
  };

  const invoke: AssistantInvoke = (command, args) => props.bridge.appInvoke(command, args);

  const sidebar = (drawer: boolean) => (
    <View
      testID="nest-sidebar"
      class={`flex-col gap-2.5 bg-secondary p-3 ${
        drawer
          ? "absolute bottom-0 left-0 top-0 z-30 w-[280px] border-r border-border shadow-lg"
          : "w-[232px] border-r border-border"
      }`}
      style={drawer ? { paddingTop: 12 } : undefined}
    >
      <Button
        variant="primary"
        testID="nest-new-conversation"
        onPress={() => void store.newConversation()}
        class="min-h-11"
      >
        <PlusGlyph color="primary-foreground" />
        <Text class="text-sm font-semibold">{t("assistant.chat.newTask")}</Text>
      </Button>

      <View class="min-h-0 flex-1 flex-col gap-1">
        <Each of={store.conversations()} key={(conv) => conv.id}>
          {(item) => (
            <View
              testID="nest-conversation-item"
              class={`relative flex-row items-center gap-1 rounded-(--radius) px-2 py-1 ${
                store.currentId() === item().id ? "bg-primary/10" : ""
              }`}
            >
              <If when={store.currentId() === item().id}>
                <View class="absolute bottom-1 left-0 top-1 w-[2px] rounded-full bg-info" />
              </If>
              <If when={renamingId() !== item().id}>
                <View
                  testID="nest-conversation-open"
                  role="button"
                  accessibilityLabel={item().title}
                  onPress={() => void store.openConversation(item().id)}
                  class="min-w-0 flex-1 flex-row items-center gap-1.5 rounded-(--radius) px-1 py-1.5"
                >
                  <If when={item().id === "nest-companion"}>
                    <StarGlyph />
                  </If>
                  <Text class="truncate text-sm text-foreground">{item().title}</Text>
                </View>
              </If>
              <If when={renamingId() === item().id}>
                <View class="min-w-0 flex-1 flex-col gap-1">
                  <TextField
                    testID="nest-rename-input"
                    value={renameDraft()}
                    autoFocus
                    onChange={(value) => renameDraft.set(value)}
                    onSubmit={() => void submitRename(item().id)}
                  />
                  <View class="flex-row gap-1">
                    <Button
                      size="sm"
                      variant="primary"
                      testID="nest-rename-submit"
                      onPress={() => void submitRename(item().id)}
                    >
                      {t("assistant.settings.save")}
                    </Button>
                    <Button size="sm" variant="secondary" onPress={() => cancelRename()}>
                      {t("assistant.settings.cancel")}
                    </Button>
                  </View>
                </View>
              </If>
              <If when={renamingId() !== item().id && store.currentId() === item().id}>
                <IconButton
                  size="sm"
                  testID="nest-rename-conversation"
                  accessibilityLabel={t("assistant.chat.rename")}
                  onPress={() => startRename(item().id, item().title)}
                >
                  <PencilGlyph />
                </IconButton>
              </If>
              <If when={renamingId() !== item().id && item().id !== "nest-companion"}>
                <IconButton
                  size="sm"
                  testID="nest-archive-conversation"
                  accessibilityLabel={t("assistant.chat.archive")}
                  onPress={() => void store.archiveConversation(item().id)}
                >
                  <CloseXGlyph />
                </IconButton>
              </If>
            </View>
          )}
        </Each>
      </View>

      <If when={store.archived().length > 0}>
        <View
          testID="nest-archived-toggle"
          role="button"
          onPress={() => showArchived.update((open) => !open)}
          class="min-h-9 flex-row items-center justify-between gap-2 rounded-(--radius) px-2 py-1.5"
        >
          <Text class="text-xs text-muted-foreground">
            {`${t("assistant.chat.archived")}（${store.archived().length}）`}
          </Text>
          <If when={showArchived()}>
            <ChevronDownGlyph />
          </If>
          <If when={!showArchived()}>
            <ChevronRightGlyph />
          </If>
        </View>
        <If when={showArchived()}>
          <View class="flex-col gap-1">
            <Each of={store.archived()} key={(conv) => conv.id}>
              {(item) => (
                <View class="flex-row items-center gap-1 rounded-(--radius) px-2 py-1">
                  <Text class="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {item().title}
                  </Text>
                  <IconButton
                    size="sm"
                    testID="nest-restore-conversation"
                    accessibilityLabel={t("assistant.chat.restore")}
                    onPress={() => void store.restoreConversation(item().id)}
                  >
                    <BookmarkGlyph />
                  </IconButton>
                </View>
              )}
            </Each>
          </View>
        </If>
      </If>

      <View class="mt-auto flex-col gap-0.5 border-t border-border pt-2.5">
        <View
          testID="nest-open-settings"
          role="button"
          onPress={openSettings}
          class="min-h-11 flex-row items-center gap-2 rounded-(--radius) px-2.5 hover:bg-accent"
        >
          <GearGlyph />
          <Text class="text-sm text-foreground">{t("assistant.settings.title")}</Text>
        </View>
        <View
          testID="nest-open-memory"
          role="button"
          onPress={() => {
            store.sidebarOpen.set(false);
            store.memoryOpen.set(true);
          }}
          class="min-h-11 flex-row items-center gap-2 rounded-(--radius) px-2.5 hover:bg-accent"
        >
          <BookmarkGlyph />
          <Text class="text-sm text-foreground">{t("assistant.memory.title")}</Text>
        </View>
        <View
          testID="nest-open-audit"
          role="button"
          onPress={() => {
            store.sidebarOpen.set(false);
            store.auditOpen.set(true);
          }}
          class="min-h-11 flex-row items-center gap-2 rounded-(--radius) px-2.5 hover:bg-accent"
        >
          <AuditGlyph />
          <Text class="text-sm text-foreground">{t("assistant.audit.title")}</Text>
        </View>
      </View>
    </View>
  );

  return (
    <View
      testID="nest-chat"
      class="min-h-0 flex-1 bg-background"
      style={{ paddingBottom: safeBottom() }}
    >
      <If when={store.settingsOpen()}>
        <View testID="nest-settings-layer" class="min-h-0 flex-1 bg-background">
          <Scroll testID="nest-settings-scroll" class="min-h-0 flex-1" contentClass="p-4">
            <ProviderSettings
              providers={() => store.providers()}
              keySet={() => store.keySet()}
              t={t}
              errorText={() => store.settingsError()}
              transfer={() => (
                <View class="gap-3">
                  <If when={props.platform === "desktop"}>
                    <ProviderSharePanel invoke={invoke} t={t} providers={() => store.providers()} />
                  </If>
                  <If when={props.platform !== "desktop"}>
                    <ProviderImportPanel invoke={invoke} t={t} onImported={onTransferImported} />
                  </If>
                  <Card testID="nest-data-management">
                    <SectionHeader title={t("assistant.settings.dataManagement")} />
                    <Hint>{t("assistant.settings.exportHint")}</Hint>
                    <View class="flex-row flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        testID="nest-export-data"
                        onPress={() => void store.exportData()}
                      >
                        {t("assistant.settings.export")}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        testID="nest-clear-data"
                        onPress={() => void clearData()}
                      >
                        {clearArmed()
                          ? t("assistant.settings.clearDataConfirm")
                          : t("assistant.settings.clearData")}
                      </Button>
                    </View>
                    <If when={!!store.settingsNotice()}>
                      <Hint testID="nest-settings-notice" tone="default">
                        {store.settingsNotice()}
                      </Hint>
                    </If>
                    <If when={!!store.settingsError()}>
                      <ErrorNotice message={store.settingsError()} />
                    </If>
                  </Card>
                </View>
              )}
              onUpsert={async (provider: ProviderRecord, apiKey: string) =>
                await store.upsertProvider(provider, apiKey)
              }
              onDelete={(id) => void store.deleteProvider(id)}
              onSetDefault={(id) => void store.setDefaultProvider(id)}
              onClose={() => store.settingsOpen.set(false)}
            />
          </Scroll>
        </View>
      </If>

      <If when={!store.settingsOpen() && store.memoryOpen()}>
        <MemoryView invoke={invoke} t={t} onClose={() => store.memoryOpen.set(false)} />
      </If>

      <If when={!store.settingsOpen() && !store.memoryOpen() && store.auditOpen()}>
        <AuditView invoke={invoke} t={t} onClose={() => store.auditOpen.set(false)} />
      </If>

      <If when={!store.settingsOpen() && !store.memoryOpen() && !store.auditOpen()}>
        <View class="min-h-0 flex-1 flex-col">
          <If when={narrow()}>
            <View
              class="flex-row items-center gap-2 border-b border-border bg-card px-2 pb-2"
              style={{ paddingTop: safeTop() + 4 }}
            >
              <IconButton
                testID="nest-sidebar-toggle"
                accessibilityLabel={t("assistant.chat.toggleSidebar")}
                onPress={() => store.sidebarOpen.update((open) => !open)}
              >
                <If when={store.sidebarOpen()}>
                  <CloseXGlyph />
                </If>
                <If when={!store.sidebarOpen()}>
                  <MenuGlyph />
                </If>
              </IconButton>
              <Text class="min-w-0 flex-1 truncate text-center text-sm font-medium text-foreground">
                {t("assistant.title")}
              </Text>
              <If when={!!store.activeModelLabel()}>
                <Text class="max-w-[8rem] truncate text-xs text-muted-foreground">
                  {store.activeModelLabel()}
                </Text>
              </If>
              <If when={!store.activeModelLabel()}>
                <View class="w-11" />
              </If>
            </View>
          </If>

          <View class="min-h-0 flex-1 flex-row">
            <If when={!narrow()}>{sidebar(false)}</If>

            <View class="min-h-0 min-w-0 flex-1 flex-col">
              <If when={!!store.bootError()}>
                <View class="p-3">
                  <ErrorNotice message={store.bootError() ?? ""} />
                </View>
              </If>

              <If when={store.noticeVisible()}>
                <View
                  testID="nest-first-run-notice"
                  class="gap-2 border-b border-border bg-muted p-3"
                >
                  <Text class="text-sm font-semibold text-foreground">
                    {t("assistant.notice.title")}
                  </Text>
                  <Text class="text-sm text-muted-foreground">{t("assistant.notice.body")}</Text>
                  <View class="flex-row">
                    <Button
                      size="sm"
                      variant="secondary"
                      testID="nest-notice-dismiss"
                      onPress={() => void store.dismissNotice()}
                    >
                      {t("assistant.notice.dismiss")}
                    </Button>
                  </View>
                </View>
              </If>

              <If when={!store.currentId() && store.messages().length === 0 && !store.booting()}>
                <View testID="nest-messages-empty" class="flex-1 items-center justify-center gap-3 p-6">
                  <Mascot state={store.mascotState()} size={72} />
                  <Hint>{t("assistant.chat.empty")}</Hint>
                </View>
              </If>
              <If when={store.messages().length > 0 || !!store.currentId()}>
                <MessageList
                  messages={() => store.messages()}
                  streaming={() => store.streaming()}
                  t={t}
                  mascotState={() => store.mascotState()}
                  onRetry={() => void store.retry()}
                />
              </If>

              <If when={!!store.memoryNotice()}>
                <View testID="nest-memory-notice" class="px-7 pt-2">
                  <Hint tone="warning">{t("assistant.memory.notice")}</Hint>
                </View>
              </If>

              <ToolCards
                cards={() => store.toolCards()}
                t={t}
                onConfirm={(id, decision) => store.confirmTool(id, decision)}
              />

              <Composer
                streaming={() => store.streaming()}
                errorMessage={() => store.composerError()}
                modelLabel={() => store.activeModelLabel()}
                memoryFacts={() => store.memoryFacts()}
                attachments={() =>
                  store.attachmentsEnabled() ? (store.attachments?.items() ?? []) : null
                }
                attachmentsPicking={() => store.attachments?.picking() ?? false}
                touch={mobile()}
                voice={
                  store.voiceEnabled() && store.voice
                    ? {
                        phase: () => store.voice!.phase(),
                        elapsedSeconds: () => store.voice!.elapsedSeconds(),
                        partialText: () => store.voice!.partialText(),
                        resultText: () => store.voice!.resultText(),
                        retryable: () => store.voice!.retryable(),
                        toggle: () => store.voiceToggle(),
                        retry: () => store.voiceRetry(),
                      }
                    : null
                }
                t={t}
                onSend={(text) => void store.send(text)}
                onStop={() => store.stop()}
                onOpenSettings={openSettings}
                onPickAttachments={() => void store.pickAttachments()}
                onRemoveAttachment={(id) => store.removeAttachment(id)}
              />
            </View>
          </View>

          <If when={narrow() && store.sidebarOpen()}>
            <View testID="nest-sidebar-scrim" class="absolute inset-0 z-20 bg-foreground/30" onPress={() => store.sidebarOpen.set(false)} />
            {sidebar(true)}
          </If>
        </View>
      </If>
    </View>
  );
}
