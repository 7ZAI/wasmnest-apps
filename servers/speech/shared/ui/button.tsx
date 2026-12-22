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

export function Button(props: {
  children?: JSX.Element | string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  const size =
    props.size === "sm"
      ? "min-h-7 rounded-(--radius-button) px-2.5 py-1"
      : props.size === "lg"
        ? "min-h-[44px] rounded-(--radius-button) px-4 py-2"
        : "min-h-9 rounded-(--radius-button) px-3.5 py-1.5";
  const content =
    typeof props.children === "string" ? (
      <Text class={props.size === "lg" ? "text-[15px] font-semibold" : "text-sm font-medium"}>
        {props.children}
      </Text>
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
      class={`flex-row items-center justify-center gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${buttonVariant[props.variant ?? "secondary"]} ${size} ${
        props.disabled ? "opacity-40" : "active:scale-95"
      } ${props.selected ? "border-border-strong bg-accent text-accent-foreground" : ""} ${props.class ?? ""}`}
    >
      {content}
    </BaseButton>
  );
}
