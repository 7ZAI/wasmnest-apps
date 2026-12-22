/**
 * 输入区：ChatGPT/DeepSeek 风格圆角容器（textarea + 底部工具栏），
 * 桌面 32px / 移动 40px 圆形发送按钮，流式期间切换为停止。
 * Enter 发送、Shift+Enter 换行由 NSH Input 的 submit 语义承载。
 */
import { signal, View } from "nsh";
import type { AiChatStore } from "../store";
import { RoundIconButton, SelectField, TextArea } from "../ui";
import { SendGlyph, StopGlyph } from "../ui/glyph";

export function ChatInput(props: {
  store: AiChatStore;
  disabled: () => boolean;
  streaming: () => boolean;
  placeholder: () => string;
}) {
  const store = props.store;
  const draft = signal("");
  const mobile = () => store.isMobile;

  const canSend = () => !props.disabled() && draft().trim() !== "";

  const send = () => {
    const content = draft().trim();
    if (!content || props.disabled()) return;
    draft.set("");
    void store.sendMessage(content);
  };

  return (
    <View
      class={`rounded-(--radius) border border-input bg-card transition-colors focus-within:border-ring ${
        mobile() ? "px-2.5 py-2" : ""
      }`}
    >
      <TextArea
        testID="chat-input"
        value={draft()}
        placeholder={props.placeholder()}
        accessibilityLabel={props.placeholder()}
        disabled={props.disabled()}
        onChange={(value) => draft.set(value)}
        onSubmit={() => send()}
        class={
          mobile()
            ? "min-h-11 w-full bg-transparent px-1 py-1 text-sm text-foreground"
            : "min-h-[32px] w-full bg-transparent px-3 pt-2.5 pb-1 text-sm text-foreground"
        }
      />
      <View
        class={
          mobile()
            ? "-mx-1 mt-1 flex min-h-9 flex-row items-center justify-between"
            : "flex-row items-center justify-between gap-2 px-2 pb-2 pt-0.5"
        }
      >
        <View class="min-w-0 flex-row items-center gap-1.5">
          <If when={store.hasProvider() && store.modelOptions().length > 0}>
            <SelectField
              variant="chip"
              class={mobile() ? "max-w-[13rem]" : "w-64 shrink-0"}
              size="sm"
              placement={mobile() ? "top" : "bottom"}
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
            <RoundIconButton
              size={mobile() ? "md" : "sm"}
              tone="muted"
              testID="chat-stop"
              accessibilityLabel={store.t("stop")}
              onPress={() => store.stopGeneration()}
            >
              <StopGlyph />
            </RoundIconButton>
          </If>
          <If when={!props.streaming()}>
            <RoundIconButton
              size={mobile() ? "md" : "sm"}
              tone={canSend() ? "primary" : "muted"}
              testID="chat-send"
              accessibilityLabel={store.t("send")}
              disabled={!canSend()}
              onPress={send}
            >
              <SendGlyph tone={canSend() ? "onPrimary" : "muted"} />
            </RoundIconButton>
          </If>
        </View>
      </View>
    </View>
  );
}
