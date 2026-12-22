import type { JSX } from "nsh";
import { Text } from "nsh";
import { Button as BaseButton } from "nsh/base";
import { RefreshGlyph } from "./glyph";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "contrast";
export type ButtonSize = "sm" | "md";
export type ButtonLayout = "center" | "row-start" | "row-between" | "column";

const variantClass: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "bg-secondary text-secondary-foreground hover:bg-accent",
  ghost: "bg-transparent text-foreground hover:bg-(--bg-hover)",
  danger: "bg-destructive text-primary-foreground hover:bg-destructive/90",
  contrast: "bg-primary-foreground text-primary hover:opacity-90",
};

const sizeClass: Record<ButtonSize, string> = {
  sm: "min-h-7 rounded-(--radius) px-2.5 py-1",
  md: "min-h-9 rounded-(--radius) px-3.5 py-1.5",
};

/**
 * App button: press feedback and keyboard focus live here, not at call sites.
 * Wraps `nsh/base` Button so role, focus, disabled and busy stay semantic.
 */
export function Button(props: {
  children?: JSX.Element | string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
  expanded?: boolean | null;
  bordered?: boolean;
  loadingGlyph?: boolean;
  layout?: ButtonLayout;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  const variant = variantClass[props.variant ?? "secondary"];
  const size = sizeClass[props.size ?? "md"];
  const selected = props.selected ? "bg-card text-foreground" : "";
  const disabled = props.disabled ? "opacity-55" : "active:scale-[0.98]";
  const layout =
    props.layout === "column"
      ? "flex-col items-stretch justify-start"
      : props.layout === "row-between"
        ? "flex-row items-center justify-between"
      : props.layout === "row-start"
        ? "flex-row items-center justify-start"
        : "flex-row items-center justify-center";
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
      expanded={props.expanded}
      onPress={props.onPress}
      class={`${layout} gap-1.5 ${props.variant === "ghost" ? "" : "border"} transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none motion-reduce:active:scale-100 ${variant} ${size} ${selected} ${disabled} ${props.class ?? ""}`}
    >
      {props.loadingGlyph ? <RefreshGlyph spinning={props.busy === true} /> : null}
      {content}
    </BaseButton>
  );
}
