/**
 * Nest 输入区（共享组件 · NSH 版）
 *
 * 上部为多行输入框，下部为功能行（附件 / 麦克风 / 当前模型 / 本轮记忆清单 +
 * 发送 / 停止）。流式进行中仍可继续输入草稿，发送键变为停止键；前置条件失败在
 * 卡片上方点名。语音终态结果自动回填输入框（追加在草稿后），不自动发送。
 */
import { effect, signal, Text, View } from "nsh";
import { Input as BaseInput } from "nsh/base";
import type { MemoryFact, TextAttachment, VoicePhase } from "../types";
import { Button, ErrorNotice, Hint } from "../ui";

export interface ComposerVoiceProps {
  phase: () => VoicePhase;
  elapsedSeconds: () => number;
  partialText: () => string;
  resultText: () => string;
  retryable: () => boolean;
  toggle: () => void;
  retry: () => void;
}

export function Composer(props: {
  streaming: () => boolean;
  errorMessage: () => string;
  modelLabel: () => string;
  memoryFacts: () => MemoryFact[];
  /** null = 该端不启用附件入口 */
  attachments: () => TextAttachment[] | null;
  attachmentsPicking: () => boolean;
  voice: ComposerVoiceProps | null;
  t: (key: string) => string;
  onSend: (text: string) => void;
  onStop: () => void;
  onOpenSettings: () => void;
  onPickAttachments: () => void;
  onRemoveAttachment: (id: string) => void;
}) {
  const t = props.t;
  const draft = signal("");
  const memoryOpen = signal(false);
  let lastVoiceResult = "";

  effect(() => {
    const voice = props.voice;
    if (!voice) return;
    const phase = voice.phase();
    const result = voice.resultText();
    if (!result || (phase !== "completed" && phase !== "failed")) return;
    if (result === lastVoiceResult) return;
    lastVoiceResult = result;
    const existing = draft().trim();
    draft.set(existing ? `${existing}\n${result}` : result);
  });

  const attachments = () => props.attachments();
  const attachmentCount = () => attachments()?.length ?? 0;
  const canSend = () =>
    (draft().trim().length > 0 || attachmentCount() > 0) && !props.streaming();

  const submit = () => {
    if (!canSend()) return;
    const content = draft().trim();
    props.onSend(content);
    draft.set("");
  };

  const voiceRecording = () => props.voice?.phase() === "recording";
  const voiceInFlight = () => {
    const phase = props.voice?.phase();
    return phase === "starting" || phase === "transcribing";
  };
  const voiceActionLabel = () => {
    if (voiceRecording()) return t("assistant.voice.stop");
    if (voiceInFlight()) return t("assistant.voice.cancel");
    return t("assistant.voice.start");
  };
  const voiceClock = () => {
    const total = props.voice?.elapsedSeconds() ?? 0;
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, "0")}`;
  };
  const liveText = () => (props.voice?.partialText() ?? "").trim();
  const memoryCount = () => props.memoryFacts().length;

  return (
    <View testID="nest-composer" class="gap-2 border-t border-border bg-background p-4">
      <If when={!!props.errorMessage()}>
        <View testID="nest-composer-error" class="gap-2">
          <ErrorNotice
            message={props.errorMessage()}
            retryTestID="nest-voice-retry"
            retryLabel={
              props.voice?.retryable() ? t("assistant.voice.retryRecognition") : undefined
            }
            onRetry={props.voice?.retryable() ? () => props.voice?.retry() : undefined}
          />
        </View>
      </If>

      <View class="gap-2 rounded-(--radius) border border-input bg-card p-3 focus-within:border-ring">
        <If when={!!liveText()}>
          <View testID="nest-voice-live" class="flex-row items-center gap-2">
            <View class="h-2 w-2 rounded-full bg-destructive" />
            <Text class="text-xs text-muted-foreground">{liveText()}</Text>
          </View>
        </If>

        <If when={attachmentCount() > 0}>
          <View class="flex-row flex-wrap gap-2">
            <Each of={attachments() ?? []} key={(item) => item.id}>
              {(item) => (
                <View
                  testID="nest-composer-attachment"
                  class="flex-row items-center gap-1 rounded-full border border-border bg-muted px-2 py-1"
                >
                  <Text class="text-xs text-foreground">{item().name}</Text>
                  <Button
                    size="sm"
                    variant="ghost"
                    testID="nest-composer-attachment-remove"
                    accessibilityLabel={`${t("assistant.chat.attachmentRemove")}: ${item().name}`}
                    onPress={() => props.onRemoveAttachment(item().id)}
                  >
                    {t("assistant.chat.attachmentRemove")}
                  </Button>
                </View>
              )}
            </Each>
          </View>
        </If>

        <BaseInput
          testID="nest-composer-input"
          value={draft()}
          placeholder={t("assistant.chat.placeholder")}
          multiline
          submitBehavior="submit"
          accessibilityLabel={t("assistant.chat.inputLabel")}
          autoCapitalize="none"
          autoCorrect={false}
          onChange={(event) => draft.set(event.value)}
          onSubmit={() => submit()}
          class="w-full bg-transparent px-1 py-1 text-sm text-foreground"
        />

        <View class="flex-row flex-wrap items-center justify-between gap-2">
          <View class="flex-row flex-wrap items-center gap-1">
            <If when={attachments() !== null}>
              <Button
                size="sm"
                variant="ghost"
                testID="nest-composer-attach"
                accessibilityLabel={t("assistant.chat.attach")}
                disabled={props.attachmentsPicking() || props.streaming()}
                busy={props.attachmentsPicking()}
                onPress={() => props.onPickAttachments()}
              >
                {t("assistant.chat.attach")}
              </Button>
            </If>

            <If when={props.voice !== null}>
              <Button
                size="sm"
                variant={voiceRecording() ? "danger" : "ghost"}
                testID="nest-composer-mic"
                accessibilityLabel={voiceActionLabel()}
                disabled={false}
                busy={voiceInFlight()}
                onPress={() => props.voice?.toggle()}
              >
                {voiceRecording() ? `${voiceActionLabel()} ${voiceClock()}` : voiceActionLabel()}
              </Button>
            </If>

            <If when={!!props.modelLabel()}>
              <Button
                size="sm"
                variant="ghost"
                testID="nest-composer-model"
                accessibilityLabel={props.modelLabel()}
                onPress={() => props.onOpenSettings()}
              >
                {props.modelLabel()}
              </Button>
            </If>

            <If when={memoryCount() > 0}>
              <Button
                size="sm"
                variant="ghost"
                testID="nest-memory-inject"
                selected={memoryOpen()}
                onPress={() => memoryOpen.update((open) => !open)}
              >
                {`${t("assistant.memory.chip")} · ${memoryCount()}`}
              </Button>
            </If>
          </View>

          <View class="flex-row items-center gap-2">
            <If when={props.streaming()}>
              <Button
                size="sm"
                variant="danger"
                testID="nest-composer-stop"
                accessibilityLabel={t("assistant.chat.stop")}
                onPress={() => props.onStop()}
              >
                {t("assistant.chat.stop")}
              </Button>
            </If>
            <If when={!props.streaming()}>
              <Button
                size="sm"
                variant="primary"
                testID="nest-composer-send"
                accessibilityLabel={t("assistant.chat.send")}
                disabled={!canSend()}
                onPress={() => submit()}
              >
                {t("assistant.chat.send")}
              </Button>
            </If>
          </View>
        </View>

        <If when={memoryOpen() && memoryCount() > 0}>
          <View class="gap-1 rounded-(--radius) border border-border bg-background p-2">
            <Each of={props.memoryFacts()} key={(fact) => fact.id}>
              {(fact) => (
                <Text class="text-xs text-foreground">
                  {`${fact().key}：${fact().value}`}
                </Text>
              )}
            </Each>
            <Hint>{t("assistant.memory.injectHint")}</Hint>
          </View>
        </If>
      </View>
    </View>
  );
}
