import { type JSX, Text } from "nsh";
import { Tooltip } from "nsh/base";
import { ButtonCore } from "../../../../shared/ui/button";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

export type ButtonSize = "sm" | "md" | "lg";

/** 四级操作层级均有可见边界，避免轻量操作退化成无法辨认的纯文字。 */
export const buttonVariant: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "border border-border-strong bg-card text-foreground hover:bg-muted",
  ghost: "border border-border bg-background text-foreground hover:bg-muted",
  danger: "border border-destructive/40 bg-transparent text-danger-ink hover:bg-danger-light",
};

export const buttonSize: Record<ButtonSize, string> = {
  sm: "min-h-9 rounded-(--radius) px-3 py-1.5",
  md: "min-h-11 rounded-(--radius) px-3.5 py-1.5",
  lg: "min-h-12 rounded-(--radius) px-4 py-2",
};

/** 仅图标按钮（如折叠侧边栏）去掉水平内边距，避免图标压到边框。 */
export const buttonCompactSize: Record<ButtonSize, string> = {
  sm: "min-h-9 rounded-(--radius) px-0 py-1.5",
  md: "min-h-11 rounded-(--radius) px-0 py-1.5",
  lg: "min-h-12 rounded-(--radius) px-0 py-2",
};

/** 选中态与 Segmented 的按下态一致，切换型控件不出现第二套配色。 */
const selectedClass = "border-primary bg-primary text-primary-foreground";

/** NSH 的 tooltip 接收气泡元素，不能直接传字符串。 */
function hintTooltip(label?: string): JSX.Element | undefined {
  return label ? (
    <Tooltip class="rounded-(--radius) border border-border bg-popover px-2.5 py-1.5 shadow-md">
      <Text class="text-xs text-popover-foreground">{label}</Text>
    </Tooltip>
  ) : undefined;
}

export function Button(props: {
  children?: JSX.Element | string;
  onPress?: (event?: import("nsh").PressEvent) => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  justify?: "center" | "start" | "between";
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
  compact?: boolean;
  accessibilityLabel?: string;
  tooltip?: string;
  testID?: string;
  class?: string;
}) {
  return (
    <ButtonCore
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      tooltip={hintTooltip(props.tooltip)}
      disabled={props.disabled}
      busy={props.busy}
      selected={props.selected}
      onPress={props.onPress}
      baseClass={`flex-row items-center ${
        props.justify === "start"
          ? "justify-start"
          : props.justify === "between"
            ? "justify-between"
            : "justify-center"
      } gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        buttonVariant[props.variant ?? "secondary"]
      } ${
        props.compact
          ? buttonCompactSize[props.size ?? "md"]
          : buttonSize[props.size ?? "md"]
      } ${
        props.disabled ? "opacity-40" : "active:scale-95"
      } ${props.selected ? selectedClass : ""}`}
      class={props.class}
    >
      {props.children}
    </ButtonCore>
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
  tooltip?: string;
  testID?: string;
  class?: string;
}) {
  return (
    <ButtonCore
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      tooltip={hintTooltip(props.tooltip)}
      disabled={props.disabled}
      selected={props.selected}
      onPress={props.onPress}
      baseClass={`shrink-0 flex-row items-center justify-center transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        buttonVariant[props.variant ?? "ghost"]
      } rounded-(--radius) ${
        props.size === "sm" ? "h-9 w-9 p-0" : "h-11 w-11 p-0"
      } ${props.disabled ? "opacity-40" : "active:scale-95"} ${
        props.selected ? selectedClass : ""
      }`}
      class={props.class}
    >
      {props.children}
    </ButtonCore>
  );
}

/** 色板等「带预览内容的卡片式选项」：选中态使用主色描边与浅强调底，不反白文字。 */
export function SwatchButton(props: {
  children?: JSX.Element;
  onPress?: () => void;
  selected?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  return (
    <ButtonCore
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      selected={props.selected}
      onPress={props.onPress}
      baseClass={`flex-col items-stretch gap-0 rounded-(--radius) border p-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        props.selected
          ? "border-primary bg-accent"
          : "border-border-strong bg-card hover:border-muted-foreground"
      } ${props.class ?? ""}`}
    >
      {props.children}
    </ButtonCore>
  );
}
