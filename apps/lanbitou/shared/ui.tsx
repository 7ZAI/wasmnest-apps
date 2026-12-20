/**
 * Lanbitou 自有 UI 层：只组合 nsh/base 语义组件，展示只用语义 token。
 */
import type { JSX } from "nsh";
import { Text, View } from "nsh";
import {
  Button as BaseButton,
  Dialog,
  Input as BaseInput,
  NumberInput,
  Select,
  Slider,
  Switch as BaseSwitch,
} from "nsh/base";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const buttonVariant: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "border border-border bg-card text-foreground hover:bg-muted",
  ghost: "bg-transparent text-foreground hover:bg-muted",
  danger: "border border-destructive/40 bg-transparent text-danger-ink hover:bg-danger-light",
};

export function Button(props: {
  children?: JSX.Element | string;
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
      class={`flex-row items-center justify-center gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${buttonVariant[props.variant ?? "secondary"]} ${size} ${
        props.disabled ? "opacity-40" : "active:scale-95"
      } ${props.selected ? "border-border-strong bg-accent text-accent-foreground" : ""} ${props.class ?? ""}`}
    >
      {content}
    </BaseButton>
  );
}

export function FieldLabel(props: { children?: JSX.Element | string }) {
  return <Text class="text-xs text-muted-foreground">{props.children}</Text>;
}

export function Hint(props: {
  children?: JSX.Element | string;
  tone?: "default" | "warning" | "danger";
  testID?: string;
}) {
  const tone =
    props.tone === "warning"
      ? "text-warning-ink"
      : props.tone === "danger"
        ? "text-danger-ink"
        : "text-muted-foreground";
  return (
    <Text testID={props.testID} class={`text-xs leading-5 ${tone}`}>
      {props.children}
    </Text>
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
  class?: string;
  inputRef?: (node: import("nsh").InputRef) => void;
  onKeyDown?: (event: import("nsh").KeyEvent) => void;
  onBlur?: () => void;
}) {
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <View
        class={`rounded-(--radius) border border-input bg-background px-2 py-1 focus-within:border-ring ${
          props.disabled ? "opacity-50" : ""
        }`}
      >
        <BaseInput
          testID={props.testID}
          ref={props.inputRef}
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
          onKeyDown={props.onKeyDown}
          onBlur={props.onBlur}
          class="w-full bg-transparent px-1 py-1 text-sm text-foreground"
        />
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
  testID?: string;
  accessibilityLabel?: string;
}) {
  const current = () => props.options.find((option) => option.value === props.value)?.label ?? "";
  return (
    <View class="gap-1">
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <Select
        testID={props.testID}
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        value={props.value}
        disabled={props.disabled}
        items={props.options.map((option) => ({ value: option.value, title: option.label }))}
        onChange={(event) => {
          if (typeof event.value === "string") props.onChange(event.value);
        }}
        trigger={
          <View
            testID={props.testID ? `${props.testID}-trigger` : undefined}
            class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-input bg-background px-3 py-2"
          >
            <Text class="text-sm text-foreground">{current()}</Text>
            <View
              class="h-2 w-2 border-r-2 border-b-2 border-muted-foreground"
              style={{ rotate: 45 }}
              accessibilityElementsHidden
            />
          </View>
        }
        popupClass="w-56 rounded-(--radius) border border-border bg-card p-1"
        itemClass="rounded-(--radius) px-3 py-2 text-sm text-foreground hover:bg-secondary focus:bg-secondary selected:bg-secondary"
      />
    </View>
  );
}

function PlusGlyph() {
  return (
    <View class="relative h-3 w-3 items-center justify-center" accessibilityElementsHidden>
      <View class="absolute h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="absolute h-3 w-0.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

function MinusGlyph() {
  return (
    <View class="h-3 w-3 items-center justify-center" accessibilityElementsHidden>
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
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
  testID?: string;
  accessibilityLabel?: string;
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
      class="rounded-(--radius) border border-input bg-background text-sm text-foreground focus-within:border-ring"
      inputClass="flex-1 px-2 py-1 text-sm text-foreground"
      decrementButtonClass="px-2 py-1 hover:bg-muted"
      incrementButtonClass="px-2 py-1 hover:bg-muted"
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
  testID?: string;
  accessibilityLabel?: string;
}) {
  return (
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
      trackClass="h-6 justify-center"
      indicatorClass="h-1.5 rounded-full bg-muted"
      rangeClass="rounded-full bg-primary"
      thumbClass="h-4 w-4 rounded-full border border-border bg-background shadow-sm focus-visible:ring-2 focus-visible:ring-ring"
    />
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

export function EmptyState(props: { title: string; hint?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class="items-center gap-1 rounded-(--radius) border border-dashed border-border bg-background p-4"
    >
      <Text class="text-sm font-medium text-foreground">{props.title}</Text>
      {props.hint ? (
        <Text class="text-center text-xs text-muted-foreground">{props.hint}</Text>
      ) : null}
    </View>
  );
}

/** 确认对话框（原生 Dialog：焦点陷阱、Escape、遮罩） */
export function ConfirmDialog(props: {
  open: boolean;
  onClose: () => void;
  title: string;
  body: string;
  cancelLabel: string;
  confirmLabel: string;
  busy?: boolean;
  onConfirm: () => void;
  testID: string;
  dialogTestID: string;
  cancelTestID: string;
  confirmTestID: string;
}) {
  return (
    <Dialog
      open={props.open}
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
      <View testID={props.dialogTestID} class="gap-3">
        <Text role="header" class="text-base font-semibold text-foreground">
          {props.title}
        </Text>
        <Text class="text-sm text-muted-foreground">{props.body}</Text>
        <View class="flex-row justify-end gap-2">
          <Button variant="secondary" size="sm" testID={props.cancelTestID} onPress={props.onClose}>
            {props.cancelLabel}
          </Button>
          <Button
            variant="danger"
            size="sm"
            testID={props.confirmTestID}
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
