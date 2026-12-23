import type { JSX } from "nsh"
import { Button as BaseButton } from "nsh/base"
export { Button, IconButton, buttonVariant, buttonSize } from "../../../../shared/ui/button"
export type { ButtonVariant, ButtonSize } from "../../../../shared/ui/button"

/** 圆形发送 / 停止按钮（ChatInput 用）：32px 桌面 / 40px 移动。 */
export function RoundIconButton(props: {
  children?: JSX.Element;
  onPress?: () => void;
  disabled?: boolean;
  accessibilityLabel: string;
  testID?: string;
  tone?: "primary" | "muted" | "secondary";
  size?: "sm" | "md";
  class?: string;
}) {
  const dims = props.size === "md" ? "h-10 w-10" : "h-8 w-8";
  const tone =
    props.tone === "primary"
      ? "bg-primary text-primary-foreground hover:opacity-90"
      : props.tone === "muted"
        ? "bg-muted text-muted-foreground hover:bg-accent"
        : "border border-border bg-card text-muted-foreground hover:bg-muted";
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      onPress={props.onPress}
      class={`shrink-0 flex-row items-center justify-center rounded-full transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${dims} ${tone} ${
        props.disabled ? "opacity-50" : "active:scale-95"
      } ${props.class ?? ""}`}
    >
      {props.children}
    </BaseButton>
  );
}
