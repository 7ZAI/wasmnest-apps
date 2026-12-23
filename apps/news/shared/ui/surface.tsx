import type { JSX } from "nsh"
import { View } from "nsh"
import {
  Card as CoreCard,
  EmptyState as CoreEmptyState,
  Hint as CoreHint,
  Notice as CoreNotice,
  Tag as CoreTag,
} from "../../../../shared/ui/surface"

/** 块面卡片：Tauri news 的分组卡片是无边框 `bg-card`（12px 圆角、16/18 内边距）。 */
export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return <CoreCard {...props} baseClass="gap-3 rounded-(--radius-card) bg-card p-4" />;
}

export function Hint(props: {
  children?: JSX.Element | string;
  tone?: "default" | "warning" | "danger";
  testID?: string;
}) {
  return <CoreHint {...props} />;
}

export function Tag(props: {
  tone?: "ok" | "warn" | "bad" | "muted" | "info";
  children?: JSX.Element | string;
  testID?: string;
}) {
  return <CoreTag {...props} baseClass="rounded-(--radius-tag) px-2 py-0.5" />;
}

/** 错误 / 提示条：Tauri news 用无边框色块（危险提示 `danger-light` + `danger-ink`）。 */
export function Notice(props: {
  children?: JSX.Element | string;
  tone?: "info" | "warning" | "danger" | "success";
  testID?: string;
  class?: string;
}) {
  return (
    <CoreNotice
      {...props}
      baseClass="rounded-(--radius-card) px-3.5 py-3"
      toneClass={{
        info: "bg-muted text-muted-foreground",
        warning: "bg-warning-light text-warning-ink",
        danger: "bg-danger-light text-danger-ink",
        success: "bg-success-light text-success-ink",
      }}
    />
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
    <CoreEmptyState
      {...props}
      baseClass="gap-1.5"
      titleClass="text-lg font-semibold text-foreground"
      hintClass="text-sm leading-6 text-muted-foreground"
    />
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
