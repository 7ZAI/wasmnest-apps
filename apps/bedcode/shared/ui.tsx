/**
 * BedCode 自有 UI 层：只组合 `nsh/base` 语义组件，展示只用语义 token。
 *
 * 与 ai-chatbox / news 的 `shared/ui.tsx` 同构（各 app 自持，不建跨应用 UI 框架）；
 * 本文件按 bedcode 需要补了工作台常用的 Tabs / ListRow / StatusDot / ProgressBar。
 */
import type { JSX } from "nsh";
import { Scroll, Text, View } from "nsh";
import {
  Button as BaseButton,
  Dialog,
  Input as BaseInput,
  NumberInput,
  Select,
  Slider,
  Switch as BaseSwitch,
  Toggle,
  ToggleGroup,
} from "nsh/base";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const buttonVariant: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "border border-border bg-card text-foreground hover:bg-muted",
  ghost: "bg-transparent text-foreground hover:bg-muted",
  danger: "border border-destructive/40 bg-transparent text-danger-ink hover:bg-danger-light",
};

const buttonSize: Record<ButtonSize, string> = {
  sm: "min-h-8 rounded-(--radius) px-2.5 py-1",
  md: "min-h-11 rounded-(--radius) px-3.5 py-1.5",
  lg: "min-h-12 rounded-(--radius) px-4 py-2",
};

export function Button(props: {
  children?: JSX.Element | string;
  onPress?: () => void;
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

/** 绘制型图标：不依赖字体字符 */
export function PlusGlyph(props: { class?: string }) {
  return (
    <View
      class={`relative h-3 w-3 items-center justify-center ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="absolute h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="absolute h-3 w-0.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function MinusGlyph(props: { class?: string }) {
  return (
    <View
      class={`h-3 w-3 items-center justify-center ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function CloseGlyph(props: { class?: string }) {
  return (
    <View
      class={`relative h-3.5 w-3.5 items-center justify-center ${props.class ?? ""}`}
      accessibilityElementsHidden
    >
      <View class="absolute h-0.5 w-4 rotate-45 rounded-full bg-muted-foreground" />
      <View class="absolute h-0.5 w-4 -rotate-45 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function ChevronGlyph(props: {
  direction: "left" | "right" | "down" | "up";
  class?: string;
}) {
  const rotation =
    props.direction === "down" ? 45 : props.direction === "right" ? -45 : props.direction === "left" ? 135 : -135;
  return (
    <View
      accessibilityElementsHidden
      class={`h-2 w-2 border-r-2 border-b-2 border-muted-foreground ${props.class ?? ""}`}
      style={{ rotate: rotation }}
    />
  );
}

export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`gap-3 rounded-(--radius) border border-border bg-card p-4 ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

export function SectionHeader(props: {
  title: string;
  hint?: string;
  aside?: JSX.Element;
  testID?: string;
}) {
  return (
    <View testID={props.testID} class="gap-1">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text role="header" class="text-base font-semibold text-foreground">
          {props.title}
        </Text>
        {props.aside ?? null}
      </View>
      {props.hint ? <Hint>{props.hint}</Hint> : null}
    </View>
  );
}

export function FieldLabel(props: { children?: JSX.Element | string }) {
  return <Text class="text-xs text-muted-foreground">{props.children}</Text>;
}

export function Hint(props: {
  children?: JSX.Element | string;
  tone?: "default" | "warning" | "danger";
  testID?: string;
  class?: string;
}) {
  const tone =
    props.tone === "warning"
      ? "text-warning-ink"
      : props.tone === "danger"
        ? "text-danger-ink"
        : "text-muted-foreground";
  return (
    <Text testID={props.testID} class={`text-xs leading-5 ${tone} ${props.class ?? ""}`}>
      {props.children}
    </Text>
  );
}

export function Tag(props: {
  tone?: "ok" | "warn" | "bad" | "muted" | "info";
  children?: JSX.Element | string;
  testID?: string;
}) {
  const tone =
    props.tone === "ok"
      ? "bg-success-light text-success-ink"
      : props.tone === "warn"
        ? "bg-warning-light text-warning-ink"
        : props.tone === "bad"
          ? "bg-danger-light text-danger-ink"
          : props.tone === "info"
            ? "bg-info-light text-info-ink"
            : "bg-muted text-muted-foreground";
  return (
    <View testID={props.testID} class={`rounded-full px-2 py-0.5 ${tone}`}>
      <Text class="text-xs font-medium">{props.children}</Text>
    </View>
  );
}

export function Notice(props: {
  children?: JSX.Element | string;
  tone?: "info" | "warning" | "danger" | "success";
  testID?: string;
  class?: string;
}) {
  const tone =
    props.tone === "danger"
      ? "border-destructive/40 bg-danger-light text-danger-ink"
      : props.tone === "warning"
        ? "border-warning/40 bg-warning-light text-warning-ink"
        : props.tone === "success"
          ? "border-success/40 bg-success-light text-success-ink"
          : "border-border bg-card text-muted-foreground";
  return (
    <View
      testID={props.testID}
      role={props.tone === "danger" || props.tone === "warning" ? "alert" : undefined}
      class={`rounded-(--radius) border px-3 py-2 ${tone} ${props.class ?? ""}`}
    >
      <Text class="text-xs leading-5">{props.children}</Text>
    </View>
  );
}

export function EmptyState(props: {
  title: string;
  hint?: string;
  children?: JSX.Element;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      class="items-center gap-1.5 rounded-(--radius) border border-dashed border-border bg-background p-5"
    >
      <Text class="text-sm font-medium text-foreground">{props.title}</Text>
      {props.hint ? (
        <Text class="text-center text-xs text-muted-foreground">{props.hint}</Text>
      ) : null}
      {props.children ?? null}
    </View>
  );
}

export function TextField(props: {
  label?: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  multiline?: boolean;
  masked?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  trailing?: JSX.Element;
  class?: string;
}) {
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <View class="flex-row items-center gap-2">
        <View
          class={`flex-1 min-h-11 justify-center rounded-(--radius) border border-input bg-background px-2 py-1 focus-within:border-ring ${
            props.disabled ? "opacity-50" : ""
          }`}
        >
          <BaseInput
            testID={props.testID}
            value={props.value}
            placeholder={props.placeholder}
            multiline={props.multiline}
            masked={props.masked}
            disabled={props.disabled}
            autoFocus={props.autoFocus}
            autoCapitalize="none"
            autoCorrect={false}
            submitBehavior={props.onSubmit ? "submit" : undefined}
            accessibilityLabel={props.accessibilityLabel ?? props.label}
            onChange={(event) => props.onChange(event.value)}
            onSubmit={props.onSubmit ? () => props.onSubmit?.() : undefined}
            class="w-full bg-transparent px-1 py-1 text-sm text-foreground"
          />
        </View>
        {props.trailing ?? null}
      </View>
      {props.hint ? <Hint>{props.hint}</Hint> : null}
    </View>
  );
}

export function SelectField(props: {
  label?: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  size?: "sm" | "md";
  placement?: "top" | "bottom";
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
}) {
  const current = () =>
    props.options.find((option) => option.value === props.value)?.label ?? props.placeholder ?? "";
  const compact = props.size === "sm";
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <Select
        testID={props.testID}
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        value={props.value}
        disabled={props.disabled}
        items={props.options.map((option) => ({ value: option.value, title: option.label }))}
        placement={props.placement ?? "bottom"}
        onChange={(event) => {
          if (typeof event.value === "string") props.onChange(event.value);
        }}
        trigger={
          <View
            testID={props.testID ? `${props.testID}-trigger` : undefined}
            class={`flex-row items-center justify-between gap-2 rounded-(--radius) border border-input bg-background px-3 ${
              compact ? "min-h-9 py-1" : "min-h-11 py-2"
            }`}
          >
            <Text class="text-sm text-foreground">{current()}</Text>
            <ChevronGlyph direction="down" />
          </View>
        }
        popupClass="w-56 rounded-(--radius) border border-border bg-card p-1"
        itemClass="rounded-(--radius) px-3 py-2 text-sm text-foreground hover:bg-secondary focus:bg-secondary selected:bg-secondary"
      />
    </View>
  );
}

export function NumberField(props: {
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  touch?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
}) {
  return (
    <NumberInput
      testID={props.testID}
      value={props.value}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      onChange={(event) => {
        if (typeof event.value === "number") props.onChange(event.value);
      }}
      class={`rounded-(--radius) border border-input bg-background text-sm text-foreground focus-within:border-ring ${
        props.touch ? "min-h-11" : ""
      } ${props.class ?? ""}`}
      inputClass={`flex-1 px-2 py-1 text-sm text-foreground ${props.touch ? "min-h-11" : ""}`}
      decrementButtonClass={`px-2 py-1 hover:bg-muted ${props.touch ? "min-h-11 min-w-11" : ""}`}
      incrementButtonClass={`px-2 py-1 hover:bg-muted ${props.touch ? "min-h-11 min-w-11" : ""}`}
      decrementButton={<MinusGlyph />}
      incrementButton={<PlusGlyph />}
    />
  );
}

export function SliderField(props: {
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  formatValue?: (value: number) => string;
  touch?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  return (
    <View class="gap-1">
      <View class="flex-row items-center justify-between gap-2">
        {props.label ? (
          <Text class="text-xs text-muted-foreground">{props.label}</Text>
        ) : (
          <View />
        )}
        <Text
          class="text-xs tabular-nums text-foreground"
          testID={props.testID ? `${props.testID}-value` : undefined}
        >
          {props.formatValue ? props.formatValue(props.value) : String(props.value)}
        </Text>
      </View>
      <Slider
        testID={props.testID}
        value={props.value}
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        onChange={(event) => {
          if (typeof event.value === "number") props.onChange(event.value);
        }}
        trackClass={`${props.touch ? "h-11" : "h-8"} justify-center`}
        indicatorClass="h-1.5 rounded-full bg-muted"
        rangeClass="rounded-full bg-primary"
        thumbClass="h-4 w-4 rounded-full border border-border bg-background shadow-sm focus-visible:ring-2 focus-visible:ring-ring"
      />
    </View>
  );
}

export function Segmented(props: {
  value: string;
  items: Array<{ value: string; label: string; testID?: string }>;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  disabled?: boolean;
  touch?: boolean;
  class?: string;
}) {
  return (
    <ToggleGroup
      axis="horizontal"
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      class={`flex-row flex-wrap items-center gap-1 rounded-(--radius) border border-border bg-muted p-1 ${
        props.class ?? ""
      }`}
    >
      <Each of={props.items} key={(item) => item.value}>
        {(item) => (
          <Toggle
            testID={item().testID}
            pressed={props.value === item().value}
            disabled={props.disabled}
            onChange={() => props.onChange(item().value)}
            class={`group flex-row items-center justify-center rounded-(--radius) px-2.5 py-1.5 transition-colors duration-150 ease-out hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary motion-reduce:transition-none ${
              props.touch ? "min-h-11" : ""
            }`}
          >
            <Text class="text-xs font-medium text-muted-foreground group-aria-pressed:text-primary-foreground">
              {item().label}
            </Text>
          </Toggle>
        )}
      </Each>
    </ToggleGroup>
  );
}

export function Switch(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children?: JSX.Element | string;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      onChange={(event) => props.onChange(event.checked)}
      trackClass="h-5 w-9 items-center rounded-full border transition-colors duration-150 ease-out checked:border-primary checked:bg-primary disabled:opacity-40 motion-reduce:transition-none"
      thumbClass="h-4 w-4 rounded-full border border-border bg-background shadow-sm transition-transform duration-150 ease-out checked:translate-x-4 motion-reduce:transition-none"
      class="flex-row items-center gap-2 rounded-(--radius) px-1 py-1.5 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
    >
      {props.children ? <Text class="text-sm text-foreground">{props.children}</Text> : null}
    </BaseSwitch>
  );
}

export function Modal(props: {
  title: string;
  onClose: () => void;
  children?: JSX.Element;
  testID: string;
  class?: string;
  footer?: JSX.Element;
}) {
  return (
    <Dialog
      open={true}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      accessibilityLabel={props.title}
      testID={props.testID}
      backdropTestID={`${props.testID}-backdrop`}
      backdropClass="bg-foreground/30"
      class={`w-full max-w-md gap-0 rounded-(--radius) border border-border bg-card shadow-lg ${
        props.class ?? ""
      }`}
    >
      <View class="gap-0">
        <View class="flex-row items-center justify-between border-b border-border p-4">
          <Text role="header" class="text-base font-semibold text-foreground">
            {props.title}
          </Text>
          <IconButton
            size="sm"
            testID={`${props.testID}-close`}
            accessibilityLabel={props.title}
            onPress={props.onClose}
          >
            <CloseGlyph />
          </IconButton>
        </View>
        <Scroll style={{ maxHeight: 460 }}>
          <View class="p-4">{props.children}</View>
        </Scroll>
        {props.footer ? (
          <View class="flex-row justify-end gap-2 border-t border-border p-4">{props.footer}</View>
        ) : null}
      </View>
    </Dialog>
  );
}

export function ConfirmDialog(props: {
  title: string;
  body: string;
  cancelLabel: string;
  confirmLabel: string;
  busy?: boolean;
  onClose: () => void;
  onConfirm: () => void;
  testID: string;
}) {
  return (
    <Dialog
      open={true}
      onOpenChange={(event) => {
        if (!event.open) props.onClose();
      }}
      role="alertdialog"
      accessibilityLabel={props.title}
      accessibilityDescription={props.body}
      testID={props.testID}
      backdropTestID={`${props.testID}-backdrop`}
      backdropClass="bg-foreground/30"
      class="w-full max-w-sm gap-3 rounded-(--radius) border border-border bg-card p-5 shadow-lg"
    >
      <View testID={`${props.testID}-dialog`} class="gap-3">
        <Text role="header" class="text-base font-semibold text-foreground">
          {props.title}
        </Text>
        <Text class="text-sm text-muted-foreground">{props.body}</Text>
        <View class="flex-row justify-end gap-2">
          <Button
            size="sm"
            variant="secondary"
            testID={`${props.testID}-cancel`}
            onPress={props.onClose}
          >
            {props.cancelLabel}
          </Button>
          <Button
            size="sm"
            variant="danger"
            testID={`${props.testID}-ok`}
            disabled={props.busy}
            onPress={props.onConfirm}
          >
            {props.confirmLabel}
          </Button>
        </View>
      </View>
    </Dialog>
  );
}

/** 工作台分段页签（自绘，禁原生 select） */
export function Tabs(props: {
  value: string;
  items: Array<{ value: string; label: string; count?: number; testID?: string }>;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="tablist"
      class="flex-row flex-wrap items-center gap-1 border-b border-border"
    >
      <Each of={props.items} key={(item) => item.value}>
        {(item) => (
          <BaseButton
            testID={item().testID}
            accessibilityLabel={item().label}
            selected={props.value === item().value}
            onPress={() => props.onChange(item().value)}
            class={`flex-row items-center gap-1.5 rounded-t-(--radius) border-b-2 px-3 py-2 transition-colors duration-150 ease-out motion-reduce:transition-none ${
              props.value === item().value
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:bg-muted"
            }`}
          >
            <Text class="text-sm font-medium">{item().label}</Text>
            <If when={(item().count ?? 0) > 0}>
              <Text class="text-xs tabular-nums text-muted-foreground">{String(item().count)}</Text>
            </If>
          </BaseButton>
        )}
      </Each>
    </View>
  );
}

/** 状态圆点（连接 / 服务状态） */
export function StatusDot(props: { tone: "ok" | "warn" | "bad" | "idle"; class?: string }) {
  const tone =
    props.tone === "ok"
      ? "bg-success"
      : props.tone === "warn"
        ? "bg-warning"
        : props.tone === "bad"
          ? "bg-destructive"
          : "bg-muted-foreground";
  return <View class={`h-2 w-2 shrink-0 rounded-full ${tone} ${props.class ?? ""}`} />;
}

/** 进度条（0–100；未知大小传 null 渲染不确定态） */
export function ProgressBar(props: { value: number | null; class?: string; testID?: string }) {
  const width = () =>
    `${Math.max(0, Math.min(100, props.value ?? 0))}%` as `${number}%`;
  return (
    <View
      testID={props.testID}
      class={`h-1.5 w-full overflow-hidden rounded-full bg-muted ${props.class ?? ""}`}
    >
      <View class="h-full rounded-full bg-primary" style={{ width: width() }} />
    </View>
  );
}