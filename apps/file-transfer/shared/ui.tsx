/** File Transfer app UI layer built on nsh/base + semantic tokens. */
import type { JSX } from "nsh";
import { Scroll, Text, View } from "nsh";
import { Button as BaseButton, Input as BaseInput } from "nsh/base";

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
  md: "min-h-10 rounded-(--radius) px-3.5 py-1.5",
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

export function PlusGlyph() {
  return (
    <View class="relative h-3 w-3 items-center justify-center" accessibilityElementsHidden>
      <View class="absolute h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="absolute h-3 w-0.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function MinusGlyph() {
  return (
    <View class="h-3 w-3 items-center justify-center" accessibilityElementsHidden>
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function CheckGlyph() {
  return (
    <View class="relative h-3 w-3" accessibilityElementsHidden>
      <View class="absolute left-0 top-1 h-0.5 w-2 rotate-45 rounded-full bg-primary-foreground" />
      <View class="absolute left-1 top-0.5 h-0.5 w-3 -rotate-45 rounded-full bg-primary-foreground" />
    </View>
  );
}

export function ChevronGlyph(props: { direction?: "left" | "right" | "down" | "up" }) {
  const rotation =
    props.direction === "down"
      ? 45
      : props.direction === "right"
        ? -45
        : props.direction === "left"
          ? 135
          : -135;
  return (
    <View
      accessibilityElementsHidden
      class="h-2 w-2 border-r-2 border-b-2 border-muted-foreground"
      style={{ rotate: rotation }}
    />
  );
}

export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`gap-2 rounded-(--radius) border border-border bg-card p-3 ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

export function Section(props: { title?: string; hint?: string; children?: JSX.Element; testID?: string; class?: string }) {
  return (
    <View testID={props.testID} class={`gap-2 rounded-(--radius) border border-border bg-card p-3 ${props.class ?? ""}`}>
      {props.title ? (
        <Text role="header" class="text-sm font-semibold text-foreground">
          {props.title}
        </Text>
      ) : null}
      {props.hint ? <Hint>{props.hint}</Hint> : null}
      {props.children ?? null}
    </View>
  );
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
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
}) {
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <Text class="text-xs text-muted-foreground">{props.label}</Text> : null}
      <View
        class={`min-h-10 justify-center rounded-(--radius) border border-input bg-background px-2 py-1 focus-within:border-ring ${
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
          autoCapitalize="none"
          autoCorrect={false}
          submitBehavior={props.onSubmit ? "submit" : undefined}
          accessibilityLabel={props.accessibilityLabel ?? props.label}
          onChange={(event) => props.onChange(event.value)}
          onSubmit={props.onSubmit ? () => props.onSubmit?.() : undefined}
          class="w-full bg-transparent px-1 py-1 text-sm text-foreground"
        />
      </View>
      {props.hint ? <Hint>{props.hint}</Hint> : null}
    </View>
  );
}

export function Segmented<T extends string>(props: {
  options: Array<{ value: T; label: string; testID?: string }>;
  value: T;
  onChange: (value: T) => void;
  testID?: string;
  accessibilityLabel?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="tablist"
      accessibilityLabel={props.accessibilityLabel}
      class="flex-row flex-wrap gap-1 rounded-(--radius) bg-muted p-1"
    >
      <Each of={props.options} key={(option) => option.value}>
        {(option) => (
          <Button
            size="sm"
            variant={props.value === option().value ? "primary" : "ghost"}
            selected={props.value === option().value}
            testID={option().testID}
            accessibilityLabel={option().label}
            onPress={() => props.onChange(option().value)}
          >
            {option().label}
          </Button>
        )}
      </Each>
    </View>
  );
}

export function ProgressBar(props: { percent: number; tone?: "active" | "ok" | "bad" | "muted" }) {
  const width = Math.max(0, Math.min(100, props.percent));
  const tone =
    props.tone === "ok"
      ? "bg-success"
      : props.tone === "bad"
        ? "bg-destructive"
        : props.tone === "muted"
          ? "bg-muted-foreground"
          : "bg-primary";
  return (
    <View class="h-1.5 w-full overflow-hidden rounded-full bg-muted">
      <View class={`h-full rounded-full ${tone}`} style={{ width: `${width}%` }} />
    </View>
  );
}

export function Stepper(props: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const step = props.step ?? 1;
  return (
    <View
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      class="flex-row items-center gap-2"
    >
      <Button
        size="sm"
        variant="secondary"
        disabled={props.value <= props.min}
        accessibilityLabel="-"
        onPress={() => props.onChange(Math.max(props.min, props.value - step))}
      >
        <MinusGlyph />
      </Button>
      <View class="min-w-10 items-center rounded-(--radius) bg-muted px-2 py-1">
        <Text testID={props.testID ? `${props.testID}-value` : undefined} class="text-sm font-semibold text-foreground">
          {String(props.value)}
        </Text>
      </View>
      <Button
        size="sm"
        variant="secondary"
        disabled={props.value >= props.max}
        accessibilityLabel="+"
        onPress={() => props.onChange(Math.min(props.max, props.value + step))}
      >
        <PlusGlyph />
      </Button>
    </View>
  );
}

export function Modal(props: {
  title: string;
  children?: JSX.Element;
  actions?: JSX.Element;
  onClose?: () => void;
  testID?: string;
  countdown?: string;
  widthClass?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="dialog"
      accessibilityLabel={props.title}
      class="absolute inset-0 z-50 items-center justify-center bg-foreground/40 p-4"
    >
      <View
        class={`w-full max-w-md gap-3 rounded-(--radius) border border-border bg-card p-4 shadow-lg ${
          props.widthClass ?? ""
        }`}
      >
        <View class="flex-row items-center justify-between gap-2">
          <Text role="header" class="text-base font-semibold text-foreground">
            {props.title}
          </Text>
          {props.countdown ? (
            <Text class="text-xs font-medium text-warning-ink">{props.countdown}</Text>
          ) : null}
        </View>
        {props.children ?? null}
        {props.actions ? <View class="flex-row flex-wrap justify-end gap-2">{props.actions}</View> : null}
      </View>
    </View>
  );
}

export function ConfirmDialog(props: {
  title: string;
  message: string;
  confirmLabel: string;
  cancelLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  testID?: string;
}) {
  return (
    <Modal
      title={props.title}
      testID={props.testID ?? "ft-confirm-dialog"}
      actions={
        <View class="flex-row items-center gap-2">
          <Button size="sm" variant="secondary" testID="ft-confirm-cancel" onPress={props.onCancel}>
            {props.cancelLabel}
          </Button>
          <Button
            size="sm"
            variant={props.danger ? "danger" : "primary"}
            testID="ft-confirm-ok"
            onPress={props.onConfirm}
          >
            {props.confirmLabel}
          </Button>
        </View>
      }
    >
      <Text class="text-sm leading-5 text-foreground">{props.message}</Text>
    </Modal>
  );
}

export function ScrollPane(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <Scroll testID={props.testID} class={`flex-1 min-h-0 ${props.class ?? ""}`}>
      {props.children}
    </Scroll>
  );
}
