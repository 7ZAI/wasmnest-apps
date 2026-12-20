/**
 * 消息列表（虚拟化 List）：自动跟随底部、行内按消息 key 保存思考块折叠状态。
 */
import { effect, List, signal, Text, View } from "nsh";
import type { ListRef } from "nsh";
import type { ChatMessage as ChatMessageData } from "../types";
import type { AiChatStore } from "../store";
import { Button, Hint } from "../ui";
import { ChatMessage } from "./ChatMessage";

export function ChatMessages(props: { store: AiChatStore }) {
  const store = props.store;
  const listRef = signal<ListRef | null>(null);
  const nearBottom = signal(true);
  const expanded = signal<Record<string, boolean>>({});
  let streamingKey = "";

  // 新消息 / 流式增量到达时，如用户仍在底部则跟随到底
  effect(() => {
    void store.messages();
    void store.streamingContent();
    void store.streamingReasoning();
    if (!nearBottom()) return;
    const ref = listRef();
    if (!ref) return;
    ref.scrollToEnd({ animated: false });
  });

  // 流式开始：新 assistant 消息的思考块默认展开
  effect(() => {
    if (!store.isStreaming()) return;
    const list = store.messages();
    const last = list[list.length - 1];
    const key = last?.key ?? "";
    if (!key || key === streamingKey) return;
    streamingKey = key;
    expanded.set({ ...expanded(), [key]: true });
  });

  const keyOf = (message: ChatMessageData): string =>
    message.key ?? `${message.timestamp}-${message.role}`;

  const toggleReasoning = (message: ChatMessageData) => {
    const key = keyOf(message);
    expanded.set({ ...expanded(), [key]: !expanded()[key] });
  };

  return (
    <List
      testID="chat-messages"
      class="flex-1"
      each={store.messages()}
      keyExtractor={(message, index) => message.key ?? `${index}-${message.timestamp}`}
      estimatedItemSize={120}
      contentClass="gap-4 p-4"
      ref={listRef}
      initialScrollAtEnd
      maintainVisibleContentPosition={{ autoscrollToBottomThreshold: 96, animated: true }}
      onScroll={(event) => {
        const distance =
          event.contentSize.height - event.offset.y - event.size.height;
        nearBottom.set(distance < 120);
      }}
      empty={
        <View
          testID="chat-messages-empty"
          class="flex-1 items-center justify-center gap-2 p-6"
        >
          <View class="h-14 w-14 items-center justify-center rounded-full bg-muted">
            <Text class="text-lg text-muted-foreground">{store.t("roleAssistant")}</Text>
          </View>
          <Hint>{store.t("startNewChat")}</Hint>
        </View>
      }
      footer={
        <If when={store.canRegenerate()}>
          <View class="items-center py-2">
            <Button
              size="sm"
              variant="secondary"
              testID="chat-regenerate"
              onPress={() => void store.regenerate()}
            >
              {store.t("regenerate")}
            </Button>
          </View>
        </If>
      }
    >
      {(item, index) => (
        <ChatMessage
          store={store}
          message={item}
          index={index}
          streaming={() =>
            store.isStreaming() && index() === store.messages().length - 1
          }
          errorText={() =>
            index() === store.messages().length - 1 ? store.messageErrorText() : ""
          }
          reasoningExpanded={() => expanded()[keyOf(item())] === true}
          onToggleReasoning={() => toggleReasoning(item())}
        />
      )}
    </List>
  );
}
