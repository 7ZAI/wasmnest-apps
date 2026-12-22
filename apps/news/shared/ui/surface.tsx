import type { JSX } from "nsh"
import { Text, View } from "nsh"

/** 块面卡片：Tauri news 的分组卡片是无边框 `bg-card`（12px 圆角、16/18 内边距）。 */
export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`gap-3 rounded-(--radius-card) bg-card p-4 ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

export function Hint(props: {
  children?: JSX.Element | string;
  tone?: "default" | "warning" | "danger";
  testID?: string;
}) {
  const tone =
    props.tone === "warning"
      ? "text-warning-ink"
      : props.tone === "danger"
        ? "text-danger-ink"
        : "text-muted-foreground";
  return (
    <Text testID={props.testID} class={`text-xs leading-5 ${tone}`}>
      {props.children}
    </Text>
  );
}

export function Tag(props: {
  tone?: "ok" | "warn" | "bad" | "muted" | "info";
  children?: JSX.Element | string;
  testID?: string;
}) {
  const tone =
    props.tone === "ok"
      ? "bg-success-light text-success-ink"
      : props.tone === "warn"
        ? "bg-warning-light text-warning-ink"
        : props.tone === "bad"
          ? "bg-danger-light text-danger-ink"
          : props.tone === "info"
            ? "bg-info-light text-info-ink"
            : "bg-muted text-muted-foreground";
  return (
    <View testID={props.testID} class={`rounded-(--radius-tag) px-2 py-0.5 ${tone}`}>
      <Text class="text-xs font-medium">{props.children}</Text>
    </View>
  );
}

/** 错误 / 提示条：Tauri news 用无边框色块（危险提示 `danger-light` + `danger-ink`）。 */
export function Notice(props: {
  children?: JSX.Element | string;
  tone?: "info" | "warning" | "danger" | "success";
  testID?: string;
  class?: string;
}) {
  const tone =
    props.tone === "danger"
      ? "bg-danger-light text-danger-ink"
      : props.tone === "warning"
        ? "bg-warning-light text-warning-ink"
        : props.tone === "success"
          ? "bg-success-light text-success-ink"
          : "bg-muted text-muted-foreground";
  return (
    <View testID={props.testID} class={`rounded-(--radius-card) px-3.5 py-3 ${tone} ${props.class ?? ""}`}>
      <Text class="text-xs leading-5">{props.children}</Text>
    </View>
  );
}

/** 空态：Tauri news 用左对齐的标题 + 说明 + 动作，不套虚线边框。 */
export function EmptyState(props: {
  title: string;
  hint?: string;
  children?: JSX.Element;
  testID?: string;
  class?: string;
}) {
  return (
    <View testID={props.testID} class={`gap-1.5 ${props.class ?? ""}`}>
      <Text class="text-lg font-semibold text-foreground">{props.title}</Text>
      {props.hint ? <Text class="text-sm leading-6 text-muted-foreground">{props.hint}</Text> : null}
      {props.children ?? null}
    </View>
  );
}

/** 根容器 helper：移动端 44pt 触控由组件尺寸类统一提供。 */
export function Screen(props: { children?: JSX.Element; testID?: string; class?: string }) {
  return (
    <View testID={props.testID} class={`flex-1 overflow-hidden bg-background text-foreground ${props.class ?? ""}`}>
      {props.children}
    </View>
  );
}
