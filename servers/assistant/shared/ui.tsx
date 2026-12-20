/**
 * Nest 助手自有 UI 层（只组合 nsh/base 语义组件，展示只用语义 token）
 */
import type { JSX } from "nsh";
import { Text, View } from "nsh";
import {
  Button as BaseButton,
  Dialog,
  Input as BaseInput,
  Select,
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
      class={`flex-row items-center justify-center gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        buttonVariant[props.variant ?? "secondary"]
      } ${size} ${props.disabled ? "opacity-40" : "active:scale-95"} ${
        props.selected ? "border-border-strong bg-accent text-accent-foreground" : ""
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

export function SectionHeader(props: { title: string; aside?: JSX.Element; testID?: string }) {
  return (
    <View testID={props.testID} class="flex-row flex-wrap items-center justify-between gap-2">
      <Text role="header" class="text-base font-semibold text-foreground">
        {props.title}
      </Text>
      {props.aside ?? null}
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

export function MonoText(props: {
  children?: JSX.Element | string;
  testID?: string;
  class?: string;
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

export function ErrorNotice(props: {
  message: string;
  detail?: string | null;
  retryLabel?: string;
  onRetry?: () => void;
  retryTestID?: string;
  testID?: string;
  class?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="alert"
      class={`gap-1.5 rounded-(--radius) border border-destructive/40 bg-danger-light p-3 ${
        props.class ?? ""
      }`}
    >
      <Text class="text-sm text-danger-ink">{props.message}</Text>
      {props.detail ? (
        <Text class="font-mono text-xs text-danger-ink">{props.detail}</Text>
      ) : null}
      {props.retryLabel && props.onRetry ? (
        <View class="flex-row">
          <Button
            size="sm"
            variant="secondary"
            testID={props.retryTestID}
            onPress={props.onRetry}
          >
            {props.retryLabel}
          </Button>
        </View>
      ) : null}
    </View>
  );
}

export function NoticeBox(props: { message: string; testID?: string; tone?: "ok" | "warn" }) {
  const tone =
    props.tone === "ok"
      ? "border-success/40 bg-success-light text-success-ink"
      : "border-warning/40 bg-warning-light text-warning-ink";
  return (
    <View testID={props.testID} class={`rounded-(--radius) border p-3 ${tone}`}>
      <Text class={`text-sm ${tone.split(" ").slice(-1)[0]}`}>{props.message}</Text>
    </View>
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
          <View class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-input bg-background px-3 py-2">
            <Text class="text-sm text-foreground">{current()}</Text>
          </View>
        }
        popupClass="w-56 rounded-(--radius) border border-border bg-card p-1"
        itemClass="rounded-(--radius) px-3 py-2 text-sm text-foreground hover:bg-secondary focus:bg-secondary selected:bg-secondary"
      />
    </View>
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

export function SegmentedTabs<T extends string>(props: {
  value: T;
  items: Array<{ value: T; label: string; count?: number; testID: string }>;
  onChange: (value: T) => void;
  accessibilityLabel?: string;
}) {
  return (
    <View
      role="tablist"
      accessibilityLabel={props.accessibilityLabel}
      class="flex-row flex-wrap gap-1 rounded-(--radius) border border-border bg-background p-1"
    >
      <Each of={props.items} key={(item) => item.value}>
        {(item) => (
          <BaseButton
            testID={item().testID}
            selected={props.value === item().value}
            accessibilityLabel={item().label}
            onPress={() => props.onChange(item().value)}
            class={`flex-row items-center gap-1 rounded-(--radius) px-3 py-1.5 text-sm transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring ${
              props.value === item().value
                ? "bg-primary text-primary-foreground"
                : "bg-transparent text-muted-foreground hover:bg-muted"
            }`}
          >
            <Text class="text-sm font-medium">{item().label}</Text>
            <If when={item().count !== undefined}>
              <Text class="text-xs opacity-70">{String(item().count ?? "")}</Text>
            </If>
          </BaseButton>
        )}
      </Each>
    </View>
  );
}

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

/** Nest 抽象形象：巢形外环 + 核心光点，状态用语义色与描边区分 */
export function Mascot(props: { state?: string; size?: number; testID?: string }) {
  const tone = () => {
    switch (props.state) {
      case "error":
        return "border-destructive bg-danger-light";
      case "tooling":
        return "border-warning bg-warning-light";
      case "streaming":
        return "border-info bg-info-light";
      case "thinking":
        return "border-border-strong bg-muted";
      default:
        return "border-border-strong bg-card";
    }
  };
  const core = () => {
    switch (props.state) {
      case "error":
        return "bg-destructive";
      case "tooling":
        return "bg-warning";
      case "streaming":
        return "bg-info";
      case "thinking":
        return "bg-muted-foreground";
      default:
        return "bg-primary";
    }
  };
  const big = (props.size ?? 40) >= 60;
  return (
    <View
      testID={props.testID ?? "nest-mascot"}
      accessibilityLabel="Nest"
      class={`items-center justify-center rounded-full border-2 transition-colors duration-200 ease-out motion-reduce:transition-none ${
        big ? "h-16 w-16" : "h-10 w-10"
      } ${tone()}`}
    >
      <View
        class={`rounded-full transition-colors duration-200 ease-out motion-reduce:transition-none ${
          big ? "h-5 w-5" : "h-3 w-3"
        } ${core()}`}
      />
    </View>
  );
}
