import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { Button as BaseButton, Dialog, Input as BaseInput, Switch as BaseSwitch } from "nsh/base";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md";

const buttonVariant: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground hover:bg-primary/90",
  secondary: "border border-border bg-card text-foreground hover:bg-muted",
  ghost: "bg-transparent text-foreground hover:bg-muted",
  danger: "border border-destructive/40 bg-transparent text-danger-ink hover:bg-danger-light",
};

const buttonSize: Record<ButtonSize, string> = {
  sm: "min-h-7 rounded-(--radius) px-2.5 py-1",
  md: "min-h-9 rounded-(--radius) px-3.5 py-1.5",
};

export function Button(props: {
  children?: JSX.Element | string;
  onPress?: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  busy?: boolean;
  selected?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  const variant = buttonVariant[props.variant ?? "secondary"];
  const size = buttonSize[props.size ?? "md"];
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
      class={`flex-row items-center justify-center gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${variant} ${size} ${
        props.disabled ? "opacity-40" : "active:scale-95"
      } ${props.class ?? ""}`}
    >
      {content}
    </BaseButton>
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
  aside?: JSX.Element;
  testID?: string;
}) {
  return (
    <View testID={props.testID} class="flex-row flex-wrap items-center justify-between gap-2">
      <Text role="header" class="text-base font-semibold text-foreground">
        {props.title}
      </Text>
      {props.aside ?? null}
    </View>
  );
}

export function FieldLabel(props: { children?: JSX.Element | string; class?: string }) {
  return <Text class={`text-xs text-muted-foreground ${props.class ?? ""}`}>{props.children}</Text>;
}

export function MetaItem(props: {
  label: string;
  children?: JSX.Element | string;
  mono?: boolean;
  testID?: string;
  wide?: boolean;
}) {
  return (
    <View class={`gap-0.5 ${props.wide ? "w-full" : "min-w-36 flex-1"}`}>
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Text
        testID={props.testID}
        class={`text-sm text-foreground ${props.mono ? "font-mono" : ""}`}
      >
        {props.children}
      </Text>
    </View>
  );
}

export function MonoText(props: {
  children?: JSX.Element | string;
  testID?: string;
  class?: string;
  selectable?: boolean;
}) {
  return (
    <Text
      testID={props.testID}
      class={`font-mono text-xs leading-5 text-foreground ${props.class ?? ""}`}
    >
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

export function ErrorNotice(props: {
  message: string;
  detail?: string | null;
  retryLabel?: string;
  onRetry?: () => void;
  retryTestID?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="alert"
      class="gap-1.5 rounded-(--radius) border border-destructive/40 bg-danger-light p-3"
    >
      <Text class="text-sm text-danger-ink">{props.message}</Text>
      {props.detail ? (
        <Text class="font-mono text-xs text-danger-ink" testID={props.testID ? `${props.testID}-detail` : undefined}>
          {props.detail}
        </Text>
      ) : null}
      {props.retryLabel && props.onRetry ? (
        <View class="flex-row">
          <Button size="sm" variant="secondary" testID={props.retryTestID} onPress={props.onRetry}>
            {props.retryLabel}
          </Button>
        </View>
      ) : null}
    </View>
  );
}

export function EmptyState(props: {
  title: string;
  hint?: string;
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
    </View>
  );
}

export function TextField(props: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  class?: string;
}) {
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <View class="rounded-(--radius) border border-input bg-background px-2 py-1 focus-within:border-ring">
        <BaseInput
          testID={props.testID}
          value={props.value}
          placeholder={props.placeholder}
          multiline={props.multiline}
          autoCapitalize={props.autoCapitalize ?? "none"}
          autoCorrect={false}
          accessibilityLabel={props.accessibilityLabel ?? props.label}
          onChange={(event) => props.onChange(event.value)}
          class="w-full bg-transparent px-1 py-1 text-sm text-foreground"
        />
      </View>
    </View>
  );
}

/** Labeled switch; track and thumb are styled explicitly so the control is visible. */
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

/** Confirmation dialog built on the native Dialog layer (focus trap, Escape, backdrop). */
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
          <Button
            variant="secondary"
            size="sm"
            testID={props.cancelTestID}
            onPress={props.onClose}
          >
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
