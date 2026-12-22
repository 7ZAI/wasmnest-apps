import type { JSX } from "nsh"
import { Text } from "nsh"
import { Button as BaseButton } from "nsh/base"

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export const buttonVariant: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "border border-border bg-card text-foreground hover:bg-muted",
  ghost: "bg-transparent text-foreground hover:bg-muted",
  danger: "border border-destructive/40 bg-transparent text-danger-ink hover:bg-danger-light",
};

/** 圆形图标按钮（输入区发送 / 停止 / 附件 / 麦克风等）：32px 桌面 / 44px 移动。 */
export function RoundIconButton(props: {
  children?: JSX.Element;
  onPress?: () => void;
  disabled?: boolean;
  busy?: boolean;
  accessibilityLabel: string;
  testID?: string;
  tone?: "primary" | "danger" | "muted" | "secondary";
  size?: "sm" | "md";
  class?: string;
}) {
  const dims = props.size === "md" ? "h-11 w-11" : "h-8 w-8";
  const tone =
    props.tone === "primary"
      ? "bg-primary text-primary-foreground hover:opacity-90"
      : props.tone === "danger"
        ? "bg-destructive text-primary-foreground hover:opacity-90"
        : props.tone === "muted"
          ? "bg-muted text-muted-foreground hover:bg-accent"
          : "border border-border bg-card text-muted-foreground hover:bg-muted";
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      busy={props.busy}
      onPress={props.onPress}
      class={`flex-row shrink-0 items-center justify-center rounded-full transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${dims} ${tone} ${
        props.disabled ? "opacity-40" : "active:scale-95"
      } ${props.class ?? ""}`}
    >
      {props.children}
    </BaseButton>
  );
}

/** 方形图标按钮（侧栏操作 / 设置抽屉关闭等）。 */
export function IconButton(props: {
  children?: JSX.Element | string;
  onPress?: () => void;
  variant?: ButtonVariant;
  selected?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  size?: "sm" | "md";
  class?: string;
}) {
  const dims = props.size === "sm" ? "h-8 w-8 p-0" : "h-10 w-10 p-0";
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      selected={props.selected}
      onPress={props.onPress}
      class={`flex-row shrink-0 items-center justify-center rounded-(--radius) transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        buttonVariant[props.variant ?? "ghost"]
      } ${dims} ${props.disabled ? "opacity-40" : "active:scale-95"} ${
        props.selected ? "border-border-strong bg-accent text-accent-foreground" : ""
      } ${props.class ?? ""}`}
    >
      {props.children}
    </BaseButton>
  );
}

/** 药丸 chip（输入区模型 / 记忆入口）：图标 + 文本，可选中。 */
export function Chip(props: {
  children?: JSX.Element | JSX.Element[] | string;
  onPress?: () => void;
  selected?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      selected={props.selected}
      onPress={props.onPress}
      class={`flex-row items-center gap-1.5 rounded-full border px-2.5 py-1 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${
        props.selected
          ? "border-border-strong bg-primary/10 text-foreground"
          : "border-border bg-transparent text-muted-foreground hover:bg-muted"
      } ${props.disabled ? "opacity-40" : ""} ${props.class ?? ""}`}
    >
      {props.children}
    </BaseButton>
  );
}

export function Button(props: {
  children?: JSX.Element | JSX.Element[] | string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  const size =
    props.size === "sm"
      ? "min-h-7 rounded-(--radius) px-2.5 py-1"
      : "min-h-9 rounded-(--radius) px-3.5 py-1.5";
  const content =
    typeof props.children === "string" ? (
      <Text class="text-sm font-medium">{props.children}</Text>
    ) : (
      props.children
    );
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      busy={props.busy}
      selected={props.selected}
      onPress={props.onPress}
      class={`flex-row items-center justify-center gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        buttonVariant[props.variant ?? "secondary"]
      } ${size} ${props.disabled ? "opacity-40" : "active:scale-95"} ${
        props.selected ? "border-border-strong bg-accent text-accent-foreground" : ""
      } ${props.class ?? ""}`}
    >
      {content}
    </BaseButton>
  );
}
