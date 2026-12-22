import type { JSX } from "nsh"
import { Text } from "nsh"
import { Button as BaseButton } from "nsh/base"

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export type ButtonSize = "sm" | "md" | "lg";

export const buttonVariant: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "border border-border bg-card text-foreground hover:bg-muted",
  ghost: "bg-transparent text-foreground hover:bg-muted",
  danger: "border border-destructive/40 bg-transparent text-danger-ink hover:bg-danger-light",
};

export const buttonSize: Record<ButtonSize, string> = {
  sm: "min-h-8 rounded-(--radius) px-2.5 py-1",
  md: "min-h-11 rounded-(--radius) px-3.5 py-1.5",
  lg: "min-h-12 rounded-(--radius) px-4 py-2",
};

export function Button(props: {
  children?: JSX.Element | string;
  onPress?: (event?: import("nsh").PressEvent) => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  justify?: "center" | "start" | "between";
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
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
      class={`flex-row items-center ${
        props.justify === "start"
          ? "justify-start"
          : props.justify === "between"
            ? "justify-between"
            : "justify-center"
      } gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        buttonVariant[props.variant ?? "secondary"]
      } ${buttonSize[props.size ?? "md"]} ${
        props.disabled ? "opacity-40" : "active:scale-95"
      } ${
        props.selected ? "border-border-strong bg-accent text-accent-foreground" : ""
      } ${props.class ?? ""}`}
    >
      {content}
    </BaseButton>
  );
}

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

export function IconButton(props: {
  children?: JSX.Element | string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  disabled?: boolean;
  selected?: boolean;
  accessibilityLabel: string;
  testID?: string;
  class?: string;
}) {
  const dims = props.size === "sm" ? "h-8 w-8 p-0" : "h-11 w-11 p-0";
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      selected={props.selected}
      onPress={props.onPress}
      class={`shrink-0 flex-row items-center justify-center transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        buttonVariant[props.variant ?? "ghost"]
      } rounded-(--radius) ${dims} ${props.disabled ? "opacity-40" : "active:scale-95"} ${
        props.selected ? "border-border-strong bg-accent text-accent-foreground" : ""
      } ${props.class ?? ""}`}
    >
      {props.children}
    </BaseButton>
  );
}
