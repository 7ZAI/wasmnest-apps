/**
 * 认证中心的表面组件（Card / SectionHeader / Tag / StateTag / MetaItem / ErrorNotice）。
 *
 * 版式对照 Tauri `style.css`（`ac-card` / `ac-h2` / `ac-tag` / `ac-state` / `ac-meta` /
 * `ac-error`）：卡片无边框、bg-card、10px 圆角、20px 左右内边距；标签是 bg-card 上的
 * 语义文字色（ok / warn / bad 用 *-ink，不再铺浅色底）；就位三态是 bg-hover 药丸 +
 * 状态点；错误块是 bg-hover 圆角条 + 行内下划线重试链。样式只绑 `theme.json` 语义 token。
 */
import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Button } from "./button"

export type Tone = "ok" | "warn" | "bad" | "muted" | "info";

/** 标签文字色（Tauri `.ac-tag` 的 is-ok / is-warn / is-bad / is-muted）。 */
export const toneText: Record<Tone, string> = {
  ok: "text-success-ink",
  warn: "text-warning-ink",
  bad: "text-danger-ink",
  info: "text-info-ink",
  muted: "text-muted-foreground",
};

/** 状态点颜色：与文字同色（Tauri `.ac-state .ac-dot`）。 */
export const toneDot: Record<Tone, string> = {
  ok: "bg-success-ink",
  warn: "bg-warning-ink",
  bad: "bg-danger-ink",
  info: "bg-info-ink",
  muted: "bg-muted-foreground",
};

/** 卡片：无边框 card 底 + 卡片圆角（10px）+ 18/20/20 内边距。 */
export function Card(props: { children?: JSX.Element; testID?: string; class?: string }) {
  return (
    <View
      testID={props.testID}
      class={`gap-3.5 rounded-(--radius-card) bg-card px-5 pt-[18px] pb-5 ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

/** 卡片头：15–16px 标题 + 右侧操作区，窄窗自动换行。 */
export function SectionHeader(props: {
  title: string;
  aside?: JSX.Element;
  testID?: string;
}) {
  return (
    <View testID={props.testID} class="flex-row flex-wrap items-center justify-between gap-3">
      <Text role="header" class="text-base font-semibold text-foreground">
        {props.title}
      </Text>
      {props.aside ?? null}
    </View>
  );
}

/** 标签：bg-card 底 + 语义文字色 + tag 圆角（6px），不拉伸占满整行。 */
export function Tag(props: {
  tone?: Tone;
  children?: JSX.Element | string;
  testID?: string;
  class?: string;
}) {
  return (
    <View
      testID={props.testID}
      class={`self-start rounded-(--radius-tag) bg-card px-2 py-0.5 ${toneText[props.tone ?? "muted"]} ${props.class ?? ""}`}
    >
      <Text class="text-xs">{props.children}</Text>
    </View>
  );
}

/** 就位状态药丸：bg-hover 底 + 状态点 + 语义文字色（Tauri `.ac-state`）。 */
export function StateTag(props: {
  tone: Tone;
  label: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      class={`self-start flex-row items-center gap-2 rounded-full bg-(--bg-hover) px-3 py-1.5 ${toneText[props.tone]}`}
    >
      <View class={`h-2 w-2 rounded-full ${toneDot[props.tone]}`} accessibilityElementsHidden />
      <Text class="text-sm font-semibold">{props.label}</Text>
    </View>
  );
}

/** 元信息项：12px 标签 + 值（等宽代次 18px 加字距；长值可断行、数字等宽）。 */
export function MetaItem(props: {
  label: string;
  children?: JSX.Element | string;
  testID?: string;
  mono?: boolean;
}) {
  const value = props.mono ? "font-mono text-lg tracking-[0.08em]" : "text-sm";
  return (
    <View class="min-w-40 gap-0.5">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Text testID={props.testID} class={`${value} tabular-nums text-foreground`}>
        {props.children}
      </Text>
    </View>
  );
}

/** 错误条：bg-hover 圆角条 + danger-ink 文案；重试是行内下划线文字链。 */
export function ErrorNotice(props: {
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
  retryTestID?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="alert"
      class="flex-row flex-wrap items-center gap-1.5 rounded-(--radius-button) bg-(--bg-hover) px-3 py-2.5"
    >
      <Text class="text-sm text-danger-ink">{props.message}</Text>
      {props.onRetry && props.retryLabel ? (
        <Button variant="link" size="link" testID={props.retryTestID} onPress={props.onRetry}>
          {props.retryLabel}
        </Button>
      ) : null}
    </View>
  );
}
