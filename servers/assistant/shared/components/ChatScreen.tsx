/**
 * Nest 主会话面（NSH · surface: main）
 *
 * 布局：会话侧栏 + 消息流/输入区 + 覆盖式面板（设置抽屉 / 记忆 / 审计）。
 * 窄窗口（< 760pt）侧栏改为抽屉；平台返回键先退应用内二级面再交回宿主。
 */
import { cleanup, Scroll, signal, Text, View, windowSize } from "nsh";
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
import { Button, Card, ErrorNotice, Hint, Mascot, MonoText, SectionHeader, TextField } from "../ui";

export function ChatScreen(props: {
  bridge: HostBridge;
  store: ChatStore;
  platform: string;
}) {
  const store = props.store;
  const t = store.t;
  const narrow = () => windowSize().width < 760;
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

  return (
    <View testID="nest-chat" class="min-h-0 flex-1 bg-background">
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
                      <ProviderImportPanel
                        invoke={invoke}
                        t={t}
                        onImported={onTransferImported}
                      />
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
        <MemoryView
          invoke={invoke}
          t={t}
          onClose={() => store.memoryOpen.set(false)}
        />
      </If>

      <If when={!store.settingsOpen() && !store.memoryOpen() && store.auditOpen()}>
        <AuditView
          invoke={invoke}
          t={t}
          onClose={() => store.auditOpen.set(false)}
        />
      </If>

      <If when={!store.settingsOpen() && !store.memoryOpen() && !store.auditOpen()}>
        <View class="min-h-0 flex-1 flex-row">
          <If when={!narrow() || store.sidebarOpen()}>
            <View
              testID="nest-sidebar"
              class={`gap-2 border-r border-border bg-card p-3 ${
                narrow() ? "w-full" : "w-56"
              }`}
            >
              <Button
                variant="primary"
                testID="nest-new-conversation"
                onPress={() => void store.newConversation()}
              >
                {t("assistant.chat.newTask")}
              </Button>

              <View class="min-h-0 flex-1 gap-1">
                <Each of={store.conversations()} key={(conv) => conv.id}>
                  {(item) => (
                    <View
                      testID="nest-conversation-item"
                      class={`gap-1 rounded-(--radius) p-2 ${
                        store.currentId() === item().id ? "bg-accent" : "bg-transparent"
                      }`}
                    >
                      <If when={renamingId() !== item().id}>
                        <Button
                          variant="ghost"
                          size="sm"
                          testID="nest-conversation-open"
                          selected={store.currentId() === item().id}
                          accessibilityLabel={item().title}
                          onPress={() => void store.openConversation(item().id)}
                        >
                          {item().title}
                        </Button>
                      </If>
                      <If when={renamingId() === item().id}>
                        <TextField
                          testID="nest-rename-input"
                          value={renameDraft()}
                          autoFocus
                          onChange={(value) => renameDraft.set(value)}
                          onSubmit={() => void submitRename(item().id)}
                        />
                        <View class="flex-row flex-wrap gap-1">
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
                      </If>
                      <View class="flex-row flex-wrap items-center gap-1">
                        <If when={item().id === "nest-companion"}>
                          <Hint>{t("assistant.chat.defaultCompanion")}</Hint>
                        </If>
                        <If when={store.currentId() === item().id}>
                          <Button
                            size="sm"
                            variant="ghost"
                            testID="nest-rename-conversation"
                            accessibilityLabel={t("assistant.chat.rename")}
                            onPress={() => startRename(item().id, item().title)}
                          >
                            {t("assistant.chat.rename")}
                          </Button>
                        </If>
                        <If when={item().id !== "nest-companion"}>
                          <Button
                            size="sm"
                            variant="ghost"
                            testID="nest-archive-conversation"
                            accessibilityLabel={t("assistant.chat.archive")}
                            onPress={() => void store.archiveConversation(item().id)}
                          >
                            {t("assistant.chat.archive")}
                          </Button>
                        </If>
                      </View>
                    </View>
                  )}
                </Each>
              </View>

              <If when={store.archived().length > 0}>
                <Button
                  size="sm"
                  variant="ghost"
                  testID="nest-archived-toggle"
                  onPress={() => showArchived.update((open) => !open)}
                >
                  {`${t("assistant.chat.archived")}（${store.archived().length}）`}
                </Button>
                <If when={showArchived()}>
                  <View class="gap-1">
                    <Each of={store.archived()} key={(conv) => conv.id}>
                      {(item) => (
                        <View class="flex-row flex-wrap items-center gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            testID="nest-restore-conversation"
                            onPress={() => void store.restoreConversation(item().id)}
                          >
                            {`${item().title} · ${t("assistant.chat.restore")}`}
                          </Button>
                        </View>
                      )}
                    </Each>
                  </View>
                </If>
              </If>

              <View class="gap-1 border-t border-border pt-2">
                <Button size="sm" variant="ghost" testID="nest-open-settings" onPress={openSettings}>
                  {t("assistant.settings.title")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  testID="nest-open-memory"
                  onPress={() => {
                    store.sidebarOpen.set(false);
                    store.memoryOpen.set(true);
                  }}
                >
                  {t("assistant.memory.title")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  testID="nest-open-audit"
                  onPress={() => {
                    store.sidebarOpen.set(false);
                    store.auditOpen.set(true);
                  }}
                >
                  {t("assistant.audit.title")}
                </Button>
              </View>
            </View>
          </If>

          <If when={!store.sidebarOpen() || !narrow()}>
            <View class="min-h-0 min-w-0 flex-1">
              <View class="flex-row flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
                <View class="flex-row items-center gap-2">
                  <If when={narrow()}>
                    <Button
                      size="sm"
                      variant="secondary"
                      testID="nest-sidebar-toggle"
                      accessibilityLabel={t("assistant.chat.toggleSidebar")}
                      onPress={() => store.sidebarOpen.update((open) => !open)}
                    >
                      {t("assistant.chat.toggleSidebar")}
                    </Button>
                  </If>
                  <Mascot state={store.mascotState()} size={28} />
                  <Text class="text-base font-semibold text-foreground">{t("assistant.title")}</Text>
                </View>
                <If when={!!store.activeModelLabel()}>
                  <MonoText>{store.activeModelLabel()}</MonoText>
                </If>
              </View>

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
                  <Mascot state={store.mascotState()} size={64} />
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
                <View testID="nest-memory-notice" class="px-4 pt-2">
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
          </If>
        </View>
      </If>
    </View>
  );
}
