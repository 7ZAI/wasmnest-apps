import type { JSX } from "nsh"
import { reduceMotion, Text } from "nsh"
import { Button as BaseButton } from "nsh/base"

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-solid";

export type ButtonSize = "sm" | "md";

export type ButtonLayout = "center" | "row-between" | "row-start";

export const buttonVariant: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary:
    "border border-(--bg-hover) bg-transparent text-foreground hover:bg-(--bg-hover) disabled:text-muted-foreground disabled:hover:bg-transparent",
  ghost: "bg-transparent text-foreground hover:bg-(--bg-hover)",
  danger:
    "border border-(--bg-hover) bg-transparent text-danger-ink hover:bg-(--bg-hover) disabled:text-muted-foreground",
  "danger-solid": "border border-danger-ink bg-danger-ink text-primary-foreground hover:opacity-90",
};

export const buttonSize: Record<ButtonSize, string> = {
  sm: "min-h-7 rounded-(--radius-button) px-3 py-1",
  md: "min-h-9 rounded-(--radius-button) px-3.5 py-1.5",
};

const buttonLabel: Record<ButtonSize, string> = {
  sm: "text-xs font-medium",
  md: "text-sm font-medium",
};

const buttonLayout: Record<ButtonLayout, string> = {
  center: "flex-row items-center justify-center",
  "row-between": "flex-row items-center justify-between",
  "row-start": "flex-row items-center justify-start",
};

export function Button(props: {
  children?: JSX.Element | string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  layout?: ButtonLayout;
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
  expanded?: boolean | null;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  const variant = buttonVariant[props.variant ?? "secondary"];
  const size = buttonSize[props.size ?? "md"];
  const layout = buttonLayout[props.layout ?? "center"];
  const content =
    typeof props.children === "string" ? (
      <Text class={buttonLabel[props.size ?? "md"]}>{props.children}</Text>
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
      expanded={props.expanded}
      onPress={props.onPress}
      class={`${layout} gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${variant} ${size} ${
        props.disabled || reduceMotion() ? "" : "active:scale-95"
      } ${props.class ?? ""}`}
    >
      {content}
    </BaseButton>
  );
}
