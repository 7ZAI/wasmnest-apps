/**
 * 对话列表（桌面侧栏 / 移动抽屉）：选择、新建、重命名（行内编辑）、删除确认。
 */
import { cleanup, keymap, Scroll, signal, Text, View } from "nsh";
import { relativeTimeText } from "../format";
import type { AiChatStore } from "../store";
import { isPlaceholderTitle, type ConversationMeta } from "../types";
import {
  Button,
  ChevronGlyph,
  EmptyState,
  IconButton,
  PencilGlyph,
  PlusGlyph,
  TextField,
  TrashGlyph,
} from "../ui";

const editingConversationId = signal<string | null>(null);
const conversationRenameDraft = signal("");

function ConversationRow(props: {
  store: AiChatStore;
  conv: () => ConversationMeta;
  selected: () => boolean;
  touch: boolean;
  showTime: boolean;
  onSelect: (id: string) => void;
}) {
  const store = props.store;
  const editing = () => editingConversationId() === props.conv().id;
  const draft = conversationRenameDraft;
  const title = () => (isPlaceholderTitle(props.conv().title) ? store.t("newConversation") : props.conv().title);

  let unbindEscape: (() => void) | null = null;
  const stopEscapeBinding = () => {
    unbindEscape?.();
    unbindEscape = null;
  };
  const startEdit = () => {
    const current = props.conv().title;
    draft.set(isPlaceholderTitle(current) ? "" : current);
    editingConversationId.set(props.conv().id);
    if (!unbindEscape) {
      unbindEscape = keymap.bind(
        "escape",
        () => {
          if (editingConversationId() !== null) editingConversationId.set(null);
        },
        { when: "always" },
      );
    }
  };
  const commit = () => {
    const next = draft().trim();
    if (next) void store.renameConversation(props.conv().id, next);
    editingConversationId.set(null);
    stopEscapeBinding();
  };
  const cancel = () => {
    editingConversationId.set(null);
    stopEscapeBinding();
  };
  cleanup(stopEscapeBinding);

  return (
    <View
      testID={`chat-conv-row-${props.conv().id}`}
      class={`mx-1 flex-row items-center gap-0.5 rounded-(--radius) px-1 ${
        props.selected() ? "bg-accent" : "hover:bg-muted"
      }`}
    >
      <If when={editing()}>
        <View class="flex-1 gap-1 py-1">
          <TextField
            value={draft()}
            onChange={(value) => draft.set(value)}
            onSubmit={commit}
            autoFocus
            placeholder={store.t("rename")}
            accessibilityLabel={store.t("rename")}
            testID="chat-rename-input"
          />
          <View class="flex-row gap-1">
            <Button
              size="sm"
              variant="primary"
              testID="chat-rename-save"
              disabled={!draft().trim()}
              onPress={commit}
            >
              {store.t("saveProvider")}
            </Button>
            <Button size="sm" variant="ghost" testID="chat-rename-cancel" onPress={cancel}>
              {store.t("cancel")}
            </Button>
          </View>
        </View>
      </If>
      <If when={!editing()}>
        <Button
          variant="ghost"
          testID={`chat-conv-select-${props.conv().id}`}
          accessibilityLabel={title()}
          onPress={(event) => {
            if (event?.clickCount === 2) startEdit();
            else props.onSelect(props.conv().id);
          }}
          justify="start"
          class="flex-1 gap-2 px-2 py-1.5"
        >
          <View class="flex-1 gap-0.5">
            <Text class="truncate text-sm text-foreground">{title()}</Text>
            <If when={props.showTime}>
              <Text class="text-xs text-muted-foreground">
                {relativeTimeText(props.conv().updatedAt, Date.now(), store.locale(), store.t)}
              </Text>
            </If>
          </View>
        </Button>
        <IconButton
          size={props.touch ? "md" : "sm"}
          testID={`chat-conv-rename-${props.conv().id}`}
          accessibilityLabel={store.t("rename")}
          onPress={startEdit}
        >
          <PencilGlyph />
        </IconButton>
        <IconButton
          size={props.touch ? "md" : "sm"}
          testID={`chat-conv-delete-${props.conv().id}`}
          accessibilityLabel={store.t("delete")}
          onPress={() => store.askDeleteConversation(props.conv().id)}
        >
          <TrashGlyph />
        </IconButton>
      </If>
    </View>
  );
}

export function SidebarConversationList(props: { store: AiChatStore }) {
  const store = props.store;
  return (
    <View testID="chat-sidebar" class="flex-1 flex-col border-r border-border bg-card">
      <If when={store.sidebarCollapsed()}>
        <View testID="chat-sidebar-collapsed" class="items-center gap-1 py-2">
          <IconButton
            testID="chat-toggle-sidebar"
            accessibilityLabel={store.t("expandConversations")}
            onPress={() => store.toggleSidebar()}
          >
            <ChevronGlyph direction="right" />
          </IconButton>
          <IconButton
            testID="chat-new-conversation"
            accessibilityLabel={store.t("newConversation")}
            disabled={!store.hasProvider()}
            onPress={() => void store.newConversation()}
          >
            <PlusGlyph />
          </IconButton>
        </View>
      </If>
      <If when={!store.sidebarCollapsed()}>
        <View class="gap-2 border-b border-border px-3 py-2">
          <View class="flex-row items-center justify-between gap-1">
            <Text class="text-sm font-medium text-muted-foreground">
              {store.t("conversations")}
            </Text>
            <View class="flex-row items-center gap-0.5">
              <IconButton
                size="sm"
                testID="chat-new-conversation"
                accessibilityLabel={store.t("newConversation")}
                disabled={!store.hasProvider()}
                onPress={() => void store.newConversation()}
              >
                <PlusGlyph />
              </IconButton>
              <IconButton
                size="sm"
                testID="chat-toggle-sidebar"
                accessibilityLabel={store.t("collapseConversations")}
                onPress={() => store.toggleSidebar()}
              >
                <ChevronGlyph direction="left" />
              </IconButton>
            </View>
          </View>
        </View>
        <Scroll class="flex-1">
          <View class="flex-col gap-0.5 py-1">
            <If when={!store.loadingHistory() && store.conversations().length === 0}>
              <View class="px-2 py-3">
                <EmptyState
                  testID="chat-conversations-empty"
                  title={store.t("noConversations")}
                  hint={store.t("noConversationsHint")}
                />
              </View>
            </If>
            <Each of={store.conversations()} key={(conv) => conv.id}>
              {(item) => (
                <ConversationRow
                  store={store}
                  conv={item}
                  selected={() => store.currentConvId() === item().id}
                  touch={false}
                  showTime={false}
                  onSelect={(id) => void store.switchConversation(id)}
                />
              )}
            </Each>
          </View>
        </Scroll>
      </If>
    </View>
  );
}

export function DrawerConversationList(props: {
  store: AiChatStore;
  onNew: () => void;
  onSelect: (id: string) => void;
}) {
  const store = props.store;
  return (
    <View testID="chat-drawer-list" class="flex-1 flex-col bg-card">
      <View class="flex-row items-center justify-between border-b border-border px-3 py-1">
        <Text class="text-base font-medium text-foreground">{store.t("conversations")}</Text>
        <IconButton
          testID="chat-drawer-close"
          accessibilityLabel={store.t("close")}
          onPress={() => store.setDrawerOpen(false)}
        >
          <ChevronGlyph direction="left" />
        </IconButton>
      </View>
      <View class="px-3 py-2">
        <Button
          variant="primary"
          testID="chat-new-conversation-drawer"
          disabled={!store.hasProvider()}
          onPress={props.onNew}
          class="w-full"
        >
          {store.t("newConversation")}
        </Button>
      </View>
      <Scroll class="flex-1">
        <View class="flex-col gap-0.5 pb-2">
          <If when={!store.loadingHistory() && store.conversations().length === 0}>
            <View class="px-2 py-3">
              <EmptyState
                testID="chat-conversations-empty"
                title={store.t("noConversations")}
                hint={store.t("noConversationsHint")}
              />
            </View>
          </If>
          <Each of={store.conversations()} key={(conv) => conv.id}>
            {(item) => (
              <ConversationRow
                store={store}
                conv={item}
                selected={() => store.currentConvId() === item().id}
                touch
                showTime
                onSelect={props.onSelect}
              />
            )}
          </Each>
        </View>
      </Scroll>
    </View>
  );
}
