/**
 * 按钮 —— 认证中心的全部操作按钮（刷新 / 重试 / 轮换）。
 *
 * `secondary` 对齐 Tauri `.ac-btn`：透明底、1px bg-hover 边、按钮圆角（8px）、12px 字号，
 * hover 落 bg-hover 洗色；`link` 是错误行内联的「重试」文字链（下划线、primary 色、无
 * 内边距）。颜色 / 圆角只取 theme.json 语义 token；焦点环用 primary 色，与 Tauri
 * `:focus-visible { outline: 2px solid var(--color-primary) }` 对齐。
 */
import type { JSX } from "nsh"
import { Text } from "nsh"
import { Button as BaseButton } from "nsh/base"

export function Button(props: {
  children?: JSX.Element | string;
  onPress?: () => void;
  variant?: "primary" | "secondary" | "ghost" | "link";
  size?: "sm" | "md" | "link";
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
  class?: string;
}) {
  const variant =
    props.variant === "primary"
      ? "bg-primary text-primary-foreground hover:bg-primary/90"
      : props.variant === "ghost"
        ? "bg-transparent text-foreground hover:bg-(--bg-hover)"
        : props.variant === "link"
          ? "bg-transparent text-primary underline"
          : "border border-(--bg-hover) bg-transparent text-foreground hover:bg-(--bg-hover) disabled:text-muted-foreground disabled:hover:bg-transparent";
  const size =
    props.size === "md"
      ? "min-h-9 rounded-(--radius-button) px-3.5 py-1.5"
      : props.size === "link"
        ? "min-h-0 rounded-none p-0"
        : "min-h-7 rounded-(--radius-button) px-3 py-1";
  const label =
    props.size === "md"
      ? "text-sm font-medium"
      : props.size === "link"
        ? "text-sm"
        : "text-xs font-medium";
  const motion =
    props.size === "link" ? "" : "transition-colors duration-150 ease-out active:scale-95 motion-reduce:transition-none";
  const content =
    typeof props.children === "string" ? <Text class={label}>{props.children}</Text> : props.children;
  return (
    <BaseButton
      testID={props.testID}
      disabled={props.disabled}
      busy={props.busy}
      onPress={props.onPress}
      class={`flex-row items-center justify-center gap-1.5 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background ${variant} ${size} ${motion} ${props.class ?? ""}`}
    >
      {content}
    </BaseButton>
  );
}
