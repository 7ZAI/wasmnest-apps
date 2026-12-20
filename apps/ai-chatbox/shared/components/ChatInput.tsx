/**
 * 输入区：多行输入框 + 模型选择 + 发送 / 停止。
 * Enter 发送、Shift+Enter 换行由 NSH Input 的 submit 语义承载。
 */
import { signal, View } from "nsh";
import { Input as BaseInput } from "nsh/base";
import type { AiChatStore } from "../store";
import { Button, SelectField } from "../ui";

export function ChatInput(props: {
  store: AiChatStore;
  disabled: () => boolean;
  streaming: () => boolean;
  placeholder: () => string;
}) {
  const store = props.store;
  const draft = signal("");

  const canSend = () => !props.disabled() && draft().trim() !== "";

  const send = () => {
    const content = draft().trim();
    if (!content || props.disabled()) return;
    draft.set("");
    void store.sendMessage(content);
  };

  return (
    <View class="gap-2 rounded-(--radius) border border-input bg-card p-2 focus-within:border-ring">
      <BaseInput
        testID="chat-input"
        value={draft()}
        placeholder={props.placeholder()}
        multiline
        submitBehavior="submit"
        accessibilityLabel={props.placeholder()}
        autoCapitalize="none"
        autoCorrect={false}
        disabled={props.disabled()}
        onChange={(event) => draft.set(event.value)}
        onSubmit={() => send()}
        class="min-h-11 w-full bg-transparent px-1 py-1 text-sm text-foreground"
      />
      <View class="flex-row items-center justify-between gap-2">
        <View class="min-w-0 flex-1 flex-row items-center">
          <If when={store.hasProvider() && store.modelOptions().length > 0}>
            <SelectField
              class="max-w-64 flex-1"
              size={store.isMobile ? "md" : "sm"}
              value={store.currentModelKey()}
              options={store.modelOptions()}
              placeholder={store.t("model")}
              accessibilityLabel={store.t("model")}
              testID="chat-model-select"
              onChange={(value) => void store.setActiveModel(value)}
            />
          </If>
        </View>
        <View class="flex-row items-center gap-2">
          <If when={props.streaming()}>
            <Button
              size={store.isMobile ? "md" : "sm"}
              variant="danger"
              testID="chat-stop"
              accessibilityLabel={store.t("stop")}
              onPress={() => store.stopGeneration()}
            >
              {store.t("stop")}
            </Button>
          </If>
          <If when={!props.streaming()}>
            <Button
              size={store.isMobile ? "md" : "sm"}
              variant="primary"
              testID="chat-send"
              accessibilityLabel={store.t("send")}
              disabled={!canSend()}
              onPress={send}
            >
              {store.t("send")}
            </Button>
          </If>
        </View>
      </View>
    </View>
  );
}
