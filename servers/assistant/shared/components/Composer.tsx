/**
 * Nest 输入区（共享组件 · NSH 版）
 *
 * 对齐 Tauri 聊天气泡式输入卡：无边框自适应多行文本框 + 圆形工具行（附件 /
 * 麦克风 / 当前模型药丸 / 本轮记忆清单）+ 圆形发送 / 停止按钮。流式进行中仍可
 * 继续输入草稿，发送键变停止键；前置条件失败在卡片上方点名。语音终态结果自动
 * 回填输入框（追加在草稿后），不自动发送。附件与语音是可选注入。
 */
import { effect, signal, Text, View } from "nsh";
import type { MemoryFact, TextAttachment, VoicePhase } from "../types";
import {
  BookmarkGlyph,
  Button,
  Chip,
  CloseXGlyph,
  ErrorNotice,
  Hint,
  IconButton,
  MicGlyph,
  PaperclipGlyph,
  RoundIconButton,
  SendArrowGlyph,
  StarGlyph,
  StopSquareGlyph,
  TextArea,
} from "../ui";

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
  /** 移动端触控：圆形按钮放大到 44pt */
  touch?: boolean;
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
  const roundSize = () => (props.touch ? "md" : "sm");

  return (
    <View testID="nest-composer" class="px-6 pb-5 pt-2">
      <If when={!!props.errorMessage()}>
        <View class="mx-auto mb-2 w-full max-w-[800px]">
          <ErrorNotice
            testID="nest-composer-error"
            message={props.errorMessage()}
            retryTestID="nest-voice-retry"
            retryLabel={props.voice?.retryable() ? t("assistant.voice.retryRecognition") : undefined}
            onRetry={props.voice?.retryable() ? () => props.voice?.retry() : undefined}
          />
        </View>
      </If>

      <View class="mx-auto w-full max-w-[800px] gap-0 rounded-[20px] border border-input bg-card focus-within:border-ring">
        <If when={!!liveText()}>
          <View testID="nest-voice-live" class="flex-row items-center gap-2 px-4 pt-3">
            <View class="h-2 w-2 rounded-full bg-destructive" />
            <Text class="text-sm text-foreground">{liveText()}</Text>
          </View>
        </If>

        <If when={attachmentCount() > 0}>
          <View class="flex-row flex-wrap gap-1.5 px-4 pt-3">
            <Each of={attachments() ?? []} key={(item) => item.id}>
              {(item) => (
                <View
                  testID="nest-composer-attachment"
                  class="flex-row items-center gap-1.5 rounded-full border border-border bg-primary/10 px-2.5 py-1"
                >
                  <Text class="text-xs text-foreground">{item().name}</Text>
                  <IconButton
                    size="sm"
                    testID="nest-composer-attachment-remove"
                    accessibilityLabel={`${t("assistant.chat.attachmentRemove")}: ${item().name}`}
                    onPress={() => props.onRemoveAttachment(item().id)}
                  >
                    <CloseXGlyph />
                  </IconButton>
                </View>
              )}
            </Each>
          </View>
        </If>

        <TextArea
          testID="nest-composer-input"
          value={draft()}
          placeholder={t("assistant.chat.placeholder")}
          accessibilityLabel={t("assistant.chat.inputLabel")}
          onChange={(value) => draft.set(value)}
          onSubmit={() => submit()}
          class="min-h-[60px] w-full bg-transparent px-4 pb-0.5 pt-3.5 text-base text-foreground"
        />

        <View class="flex-row items-center gap-2 px-2.5 pb-2.5 pt-2">
          <View class="min-w-0 flex-1 flex-row items-center gap-1.5">
            <If when={attachments() !== null}>
              <RoundIconButton
                testID="nest-composer-attach"
                accessibilityLabel={t("assistant.chat.attach")}
                tone="muted"
                disabled={props.attachmentsPicking() || props.streaming()}
                busy={props.attachmentsPicking()}
                onPress={() => props.onPickAttachments()}
              >
                <PaperclipGlyph />
              </RoundIconButton>
            </If>

            <If when={props.voice !== null && voiceRecording()}>
              <Button
                size="sm"
                variant="danger"
                testID="nest-composer-mic"
                accessibilityLabel={voiceActionLabel()}
                onPress={() => props.voice?.toggle()}
              >
                {`${voiceActionLabel()} ${voiceClock()}`}
              </Button>
            </If>
            <If when={props.voice !== null && !voiceRecording()}>
              <RoundIconButton
                testID="nest-composer-mic"
                accessibilityLabel={voiceActionLabel()}
                tone="muted"
                busy={voiceInFlight()}
                onPress={() => props.voice?.toggle()}
              >
                <MicGlyph />
              </RoundIconButton>
            </If>

            <If when={!!props.modelLabel()}>
              <Chip
                testID="nest-composer-model"
                accessibilityLabel={`${t("assistant.settings.providers")}: ${props.modelLabel()}`}
                onPress={() => props.onOpenSettings()}
                class="max-w-[280px]"
              >
                <StarGlyph />
                <Text class="truncate text-xs text-muted-foreground">{props.modelLabel()}</Text>
              </Chip>
            </If>

            <If when={memoryCount() > 0}>
              <Chip
                testID="nest-memory-inject"
                selected={memoryOpen()}
                accessibilityLabel={t("assistant.memory.chip")}
                onPress={() => memoryOpen.update((open) => !open)}
              >
                <BookmarkGlyph />
                <Text class="text-xs">{`${t("assistant.memory.chip")} · ${memoryCount()}`}</Text>
              </Chip>
            </If>
          </View>

          <View class="flex-row items-center gap-1">
            <If when={props.streaming()}>
              <RoundIconButton
                testID="nest-composer-stop"
                accessibilityLabel={t("assistant.chat.stop")}
                tone="danger"
                size={roundSize()}
                onPress={() => props.onStop()}
              >
                <StopSquareGlyph color="primary-foreground" />
              </RoundIconButton>
            </If>
            <If when={!props.streaming()}>
              <RoundIconButton
                testID="nest-composer-send"
                accessibilityLabel={t("assistant.chat.send")}
                tone="primary"
                size={roundSize()}
                disabled={!canSend()}
                onPress={() => submit()}
              >
                <SendArrowGlyph color="primary-foreground" />
              </RoundIconButton>
            </If>
          </View>
        </View>

        <If when={memoryOpen() && memoryCount() > 0}>
          <View class="mx-3 mb-3 gap-1 rounded-(--radius) border border-border bg-background p-2.5">
            <Each of={props.memoryFacts()} key={(fact) => fact.id}>
              {(fact) => (
                <Text class="text-xs text-foreground">{`${fact().key}：${fact().value}`}</Text>
              )}
            </Each>
            <Hint>{t("assistant.memory.injectHint")}</Hint>
          </View>
        </If>
      </View>
    </View>
  );
}
