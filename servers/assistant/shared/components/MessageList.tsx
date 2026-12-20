/**
 * Nest 消息流（共享组件 · NSH 版）
 *
 * 用户消息右对齐气泡；助手消息用 NSH 原生 `TextView` 渲染 Markdown（流式文本
 * 由 TextView 按块增量更新）。思考内容可折叠；错误卡可重试；中止卡提示。
 * 虚拟化列表按消息 id 复用行，逐条状态（思考折叠）在父级按 id 保存；
 * 行内所有字段都在 JSX 表达式里经 `item()` 读取，保证单元格复用与内容变更时刷新。
 */
import { effect, List, signal, Text, View, type ListRef } from "nsh";
import { TextView } from "nsh/base";
import type { ChatMessage } from "../types";
import type { MascotState } from "../ui/mascot-state";
import { Button, Hint, Mascot } from "../ui";

export function MessageList(props: {
  messages: () => ChatMessage[];
  streaming: () => boolean;
  t: (key: string) => string;
  mascotState: () => MascotState;
  onRetry: () => void;
}) {
  const t = props.t;
  const listRef = signal<ListRef | null>(null);
  const nearBottom = signal(true);
  const expanded = signal<Record<string, boolean>>({});

  const toggleExpanded = (id: string) => {
    expanded.update((current) => ({ ...current, [id]: !current[id] }));
  };

  // 新消息 / 流式增量到达时，如用户仍在底部则跟随到底
  effect(() => {
    void props.messages();
    void props.streaming();
    if (!nearBottom()) return;
    const ref = listRef();
    if (!ref) return;
    ref.scrollToEnd({ animated: false });
  });

  return (
    <View class="min-h-0 flex-1" testID="nest-messages-wrap">
      <List
        testID="nest-messages"
        class="flex-1"
        each={props.messages()}
        keyExtractor={(message) => message.id}
        contentClass="gap-3 p-4"
        ref={listRef}
        initialScrollAtEnd
        onScroll={(event) => {
          const distance = event.contentSize.height - event.offset.y - event.size.height;
          nearBottom.set(distance < 120);
        }}
        empty={
          <View class="flex-1 items-center justify-center gap-3 p-6" testID="nest-messages-empty">
            <Mascot state={props.mascotState()} size={64} />
            <Hint>{t("assistant.chat.empty")}</Hint>
          </View>
        }
      >
        {(item) => (
          <View
            testID={`nest-msg-${item().role}`}
            class={`w-full flex-row ${
              item().role === "user" ? "justify-end" : "justify-start"
            }`}
          >
            <If when={item().role === "user"}>
              <View
                class={`max-w-xl rounded-(--radius) px-3 py-2 ${
                  item().status === "error"
                    ? "border border-destructive/40 bg-danger-light"
                    : "bg-primary"
                }`}
              >
                <Text
                  class={`text-sm leading-6 ${
                    item().status === "error" ? "text-danger-ink" : "text-primary-foreground"
                  }`}
                >
                  {item().content}
                </Text>
              </View>
            </If>
            <If when={item().role !== "user"}>
              <View class="w-full max-w-3xl gap-2">
                <If when={!!item().thinking}>
                  <View class="gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      testID="nest-msg-thinking-toggle"
                      accessibilityLabel={t("assistant.chat.thinking")}
                      onPress={() => toggleExpanded(item().id)}
                    >
                      {t("assistant.chat.thinking")}
                    </Button>
                    <If when={expanded()[item().id] === true}>
                      <View class="rounded-(--radius) border border-border bg-muted p-2">
                        <Text class="text-xs leading-5 text-muted-foreground">
                          {item().thinking ?? ""}
                        </Text>
                      </View>
                    </If>
                  </View>
                </If>
                <If when={!!item().content}>
                  <TextView
                    testID="nest-md"
                    markdown={item().content}
                    selectable
                    class="w-full text-foreground"
                  />
                </If>
                <If when={item().status === "streaming"}>
                  <Text class="text-xs text-muted-foreground">
                    {props.streaming() ? "…" : ""}
                  </Text>
                </If>
                <If when={item().status === "error"}>
                  <View
                    testID="nest-msg-error"
                    class="flex-row flex-wrap items-center gap-2 rounded-(--radius) border border-destructive/40 bg-danger-light p-2"
                  >
                    <Text class="text-sm text-danger-ink">
                      {item().errorMessage ?? t("assistant.chat.error")}
                    </Text>
                    <Button
                      size="sm"
                      variant="secondary"
                      testID="nest-msg-retry"
                      onPress={() => props.onRetry()}
                    >
                      {t("assistant.chat.retry")}
                    </Button>
                  </View>
                </If>
                <If when={item().status === "aborted"}>
                  <View testID="nest-msg-aborted" class="rounded-(--radius) bg-muted px-2 py-1">
                    <Text class="text-xs text-muted-foreground">
                      {item().errorMessage ?? t("assistant.chat.stopped")}
                    </Text>
                  </View>
                </If>
              </View>
            </If>
          </View>
        )}
      </List>
    </View>
  );
}
