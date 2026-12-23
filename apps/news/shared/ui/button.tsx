import type { JSX } from "nsh"
import { ButtonCore } from "../../../../shared/ui/button"

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "link";

export const buttonVariant: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "border border-border bg-card text-foreground hover:bg-muted",
  ghost: "bg-transparent text-foreground hover:bg-muted",
  danger: "border border-destructive/40 bg-transparent text-danger-ink hover:bg-danger-light",
  link: "rounded-none border-b border-border-strong bg-transparent text-muted-foreground hover:text-foreground hover:border-foreground",
};

export function Button(props: {
  children?: JSX.Element | string;
  onPress?: (event?: import("nsh").PressEvent) => void;
  variant?: ButtonVariant;
  size?: "sm" | "md";
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  const isLink = props.variant === "link";
  const size = isLink
    ? "min-h-7 px-0 py-0.5"
    : props.size === "sm"
      ? "min-h-7 rounded-(--radius) px-2.5 py-1"
      : "min-h-9 rounded-(--radius) px-3.5 py-1.5";
  const selected = props.selected
    ? isLink
      ? "border-info text-info"
      : "border-border-strong bg-accent text-accent-foreground"
    : "";
  return (
    <ButtonCore
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      busy={props.busy}
      selected={props.selected}
      onPress={props.onPress}
      baseClass={`flex-row items-center justify-center gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${buttonVariant[props.variant ?? "secondary"]} ${size} ${
        props.disabled ? "opacity-40" : "active:scale-95"
      } ${selected}`}
      class={props.class}
    >
      {props.children}
    </ButtonCore>
  );
}

/** 32px 方形图标按钮（Tauri `news-icon-btn` 等价）。 */
export function IconButton(props: {
  children?: JSX.Element | string;
  onPress?: () => void;
  disabled?: boolean;
  accessibilityLabel: string;
  testID?: string;
  class?: string;
}) {
  return (
    <ButtonCore
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      onPress={props.onPress}
      baseClass={`h-8 w-8 shrink-0 flex-row items-center justify-center rounded-(--radius) bg-transparent text-muted-foreground transition-colors duration-150 ease-out hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        props.disabled ? "opacity-40" : "active:scale-95"
      }`}
      class={props.class}
    >
      {props.children}
    </ButtonCore>
  );
}
