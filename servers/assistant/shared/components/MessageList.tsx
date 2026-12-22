/**
 * Nest 消息流（共享组件 · NSH 版）
 *
 * 对齐 Tauri：内容列 800px 居中；用户消息右对齐蓝色气泡，助手消息透明限宽并用
 * NSH 原生 `TextView` 渲染 Markdown（流式文本按块增量更新）。思考内容可折叠；
 * 错误卡可重试；中止卡提示。虚拟化列表按消息 id 复用行，逐条状态（思考折叠）
 * 在父级按 id 保存；行内所有字段都在 JSX 表达式里经 `item()` 读取。
 */
import { effect, List, signal, Text, View, type ListRef } from "nsh";
import type { ChatMessage } from "../types";
import type { MascotState } from "../ui/mascot-state";
import { Button, Hint, Mascot, MarkdownText, PencilGlyph } from "../ui";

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
        contentClass="gap-4 px-7 py-6 items-center"
        ref={listRef}
        initialScrollAtEnd
        onScroll={(event) => {
          const distance = event.contentSize.height - event.offset.y - event.size.height;
          nearBottom.set(distance < 120);
        }}
        empty={
          <View class="flex-1 items-center justify-center p-6" testID="nest-messages-empty">
            <View class="max-w-[360px] items-center gap-3">
              <Mascot state={props.mascotState()} size={72} />
              <Hint>{t("assistant.chat.empty")}</Hint>
            </View>
          </View>
        }
      >
        {(item) => (
          <View
            testID={`nest-msg-${item().role}`}
            class={`w-full max-w-[800px] flex-row ${
              item().role === "user" ? "justify-end" : "justify-start"
            }`}
          >
            <If when={item().role === "user"}>
              <View
                class={`max-w-[78%] rounded-[14px] px-3.5 py-2.5 ${
                  item().status === "error"
                    ? "border border-destructive/40 bg-danger-light"
                    : "bg-info"
                }`}
              >
                <Text
                  class={`text-base leading-6 ${
                    item().status === "error" ? "text-danger-ink" : "text-primary-foreground"
                  }`}
                >
                  {item().content}
                </Text>
              </View>
            </If>
            <If when={item().role !== "user"}>
              <View class="w-full min-w-0 gap-2">
                <If when={!!item().thinking}>
                  <View class="gap-1.5">
                    <Button
                      size="sm"
                      variant="ghost"
                      testID="nest-msg-thinking-toggle"
                      accessibilityLabel={t("assistant.chat.thinking")}
                      onPress={() => toggleExpanded(item().id)}
                      class="self-start"
                    >
                      <PencilGlyph />
                      <Text class="text-xs font-medium text-muted-foreground">
                        {t("assistant.chat.thinking")}
                      </Text>
                    </Button>
                    <If when={expanded()[item().id] === true}>
                      <View class="rounded-(--radius) bg-muted p-2.5">
                        <Text class="text-xs leading-5 text-muted-foreground">
                          {item().thinking ?? ""}
                        </Text>
                      </View>
                    </If>
                  </View>
                </If>
                <If when={!!item().content}>
                  <View class="flex-row items-end gap-0.5">
                    <MarkdownText
                      testID="nest-md"
                      markdown={item().content}
                      selectable
                      class="min-w-0 flex-1 text-foreground"
                    />
                    <If when={item().status === "streaming" && props.streaming()}>
                      <Text class="text-info">▍</Text>
                    </If>
                  </View>
                </If>
                <If when={item().status === "error"}>
                  <View
                    testID="nest-msg-error"
                    class="mt-2 flex-row flex-wrap items-center gap-2.5"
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
                  <Text testID="nest-msg-aborted" class="mt-1.5 text-sm text-muted-foreground">
                    {item().errorMessage ?? t("assistant.chat.stopped")}
                  </Text>
                </If>
              </View>
            </If>
          </View>
        )}
      </List>
    </View>
  );
}
