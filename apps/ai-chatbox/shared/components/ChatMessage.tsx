/**
 * 单条消息：用户右对齐气泡 / 助手全宽 Markdown（TextView 原生渲染与代码高亮）、
 * 思考过程折叠块、token 用量、复制与删除操作。消息内容经 `item()` 读取，支持
 * 虚拟化列表的单元格复用。
 */
import { Text, View } from "nsh";
import { TextView } from "nsh/base";
import { codeBlockTextStyle } from "../config";
import type { ChatMessage as ChatMessageData } from "../types";
import type { AiChatStore } from "../store";
import { Button, ChevronGlyph } from "../ui";
import { ProviderAvatar } from "./ProviderAvatar";

export function ChatMessage(props: {
  store: AiChatStore;
  message: () => ChatMessageData;
  index: () => number;
  streaming: () => boolean;
  errorText: () => string;
  reasoningExpanded: () => boolean;
  onToggleReasoning: () => void;
}) {
  const store = props.store;
  const isUser = () => props.message().role === "user";
  const isUserPlaceholder = () => props.message().role === "system";
  const actionSize = () => (store.isMobile ? "md" : "sm");

  return (
    <View
      testID={isUser() ? "chat-msg-user" : "chat-msg-assistant"}
      class={`w-full flex-row gap-2 ${isUser() ? "justify-end" : "justify-start"}`}
    >
      <If when={!isUser()}>
        <ProviderAvatar
          presetId={store.activeProvider()?.presetId}
          name={store.activeProvider()?.name ?? ""}
          size={32}
        />
      </If>

      <View
        class={`gap-1 ${
          isUser() ? "max-w-[85%] items-end" : "flex-1 min-w-0 items-start"
        }`}
      >
        <If when={!!props.message().model || !!props.message().usage}>
          <View class="flex-row flex-wrap items-center gap-2">
            <If when={!!props.message().model}>
              <Text class="font-mono text-xs text-muted-foreground">
                {props.message().model}
              </Text>
            </If>
            <If when={!!props.message().usage}>
              <Text
                testID="chat-msg-usage"
                class="rounded-full bg-muted px-1.5 py-0.5 font-mono text-xs text-muted-foreground"
              >
                {`↑${props.message().usage?.promptTokens ?? 0} ↓${
                  props.message().usage?.completionTokens ?? 0
                } Σ${props.message().usage?.totalTokens ?? 0}`}
              </Text>
            </If>
          </View>
        </If>

        <If when={!isUser() && store.showReasoning() && !!props.message().reasoning}>
          <View class="w-full gap-1">
            <Button
              size="sm"
              variant="ghost"
              testID={`chat-msg-reasoning-${props.index()}`}
              accessibilityLabel={store.t("thinkingProcess")}
              onPress={props.onToggleReasoning}
              justify="start"
              class="gap-1 px-1.5"
            >
              <ChevronGlyph direction={props.reasoningExpanded() ? "down" : "right"} />
              <Text class="text-xs text-muted-foreground">{store.t("thinkingProcess")}</Text>
            </Button>
            <If when={props.reasoningExpanded()}>
              <View
                testID={`chat-msg-reasoning-body-${props.index()}`}
                class="w-full rounded-(--radius) border border-border bg-muted p-2"
              >
                <View class="gap-0.5">
                  <Each of={(props.message().reasoning ?? "").split("\n")} key="index">
                    {(line) => (
                      <Text class="text-xs leading-5 text-muted-foreground">
                        {line() || " "}
                      </Text>
                    )}
                  </Each>
                </View>
              </View>
            </If>
          </View>
        </If>

        <If when={isUser()}>
          <View class="rounded-(--radius) border border-input bg-muted px-3 py-2">
            <TextView
              testID="chat-msg-markdown"
              markdown={props.message().content}
              selectable
              options={{ preserveLineBreaks: true }}
              class="text-foreground"
            />
          </View>
        </If>

        <If when={!isUser()}>
          <TextView
            testID="chat-msg-markdown"
            markdown={props.message().content}
            selectable
            codeBlockActions={[{ id: "copy" }]}
            styles={{ codeBlockCode: codeBlockTextStyle(store.pluginConfig()) }}
            options={{ preserveLineBreaks: true, streaming: props.streaming() }}
            streamingCaret={
              props.streaming() ? <View class="h-4 w-0.5 bg-primary" /> : undefined
            }
            class="w-full text-foreground"
          />
        </If>

        <If when={!isUser() && !props.message().content && !isUserPlaceholder() && !!props.errorText()}>
          <Text testID="chat-msg-error" class="text-xs text-danger-ink">
            {props.errorText()}
          </Text>
        </If>

        <View class="w-full flex-row justify-end">
          <View class="flex-row items-center gap-0.5">
            <Button
              size={actionSize()}
              variant="ghost"
              testID={`chat-msg-copy-${props.index()}`}
              accessibilityLabel={store.t("copyMessage")}
              disabled={!props.message().content}
              onPress={() => void store.copyText(props.message().content)}
            >
              {store.t("copy")}
            </Button>
            <Button
              size={actionSize()}
              variant="ghost"
              testID={`chat-msg-delete-${props.index()}`}
              accessibilityLabel={store.t("deleteMessage")}
              onPress={() => store.deleteMessage(props.message())}
            >
              {store.t("delete")}
            </Button>
          </View>
        </View>
      </View>

      <If when={isUser()}>
        <View class="h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary">
          <Text class="text-xs font-medium text-primary-foreground">{store.t("roleUser")}</Text>
        </View>
      </If>
    </View>
  );
}
