import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { Button as BaseButton } from "nsh/base";

export type Tone = "ok" | "warn" | "bad" | "muted" | "info";

const toneText: Record<Tone, string> = {
  ok: "bg-success-light text-success-ink",
  warn: "bg-warning-light text-warning-ink",
  bad: "bg-danger-light text-danger-ink",
  info: "bg-info-light text-info-ink",
  muted: "bg-muted text-muted-foreground",
};

const toneDot: Record<Tone, string> = {
  ok: "bg-success",
  warn: "bg-warning",
  bad: "bg-destructive",
  info: "bg-info",
  muted: "bg-muted-foreground",
};

export function Card(props: { children?: JSX.Element; testID?: string; class?: string }) {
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

export function Button(props: {
  children?: JSX.Element | string;
  onPress?: () => void;
  variant?: "primary" | "secondary" | "ghost";
  size?: "sm" | "md";
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
  class?: string;
}) {
  const variant =
    props.variant === "primary"
      ? "bg-primary text-primary-foreground hover:bg-primary/90"
      : props.variant === "ghost"
        ? "bg-transparent text-foreground hover:bg-muted"
        : "border border-border bg-card text-foreground hover:bg-muted";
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
      disabled={props.disabled}
      busy={props.busy}
      onPress={props.onPress}
      class={`flex-row items-center justify-center gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${variant} ${size} ${
        props.disabled ? "opacity-40" : "active:scale-95"
      } ${props.class ?? ""}`}
    >
      {content}
    </BaseButton>
  );
}

export function Tag(props: {
  tone?: Tone;
  children?: JSX.Element | string;
  testID?: string;
  class?: string;
}) {
  return (
    <View
      testID={props.testID}
      class={`rounded-full px-2 py-0.5 ${toneText[props.tone ?? "muted"]} ${props.class ?? ""}`}
    >
      <Text class="text-xs font-medium">{props.children}</Text>
    </View>
  );
}

export function StateTag(props: {
  tone: Tone;
  label: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      class={`flex-row items-center gap-1.5 rounded-full px-2.5 py-1 ${toneText[props.tone]}`}
    >
      <View class={`h-2 w-2 rounded-full ${toneDot[props.tone]}`} accessibilityElementsHidden />
      <Text class="text-sm font-medium">{props.label}</Text>
    </View>
  );
}

export function MetaItem(props: {
  label: string;
  children?: JSX.Element | string;
  testID?: string;
  mono?: boolean;
}) {
  return (
    <View class="min-w-36 flex-1 gap-0.5">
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

export function ErrorNotice(props: {
  message: string;
  retryLabel?: string;
  onRetry?: () => void;
  retryTestID?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="alert"
      class="gap-2 rounded-(--radius) border border-destructive/40 bg-danger-light p-3"
    >
      <Text class="text-sm text-danger-ink">{props.message}</Text>
      {props.onRetry && props.retryLabel ? (
        <View class="flex-row">
          <Button size="sm" variant="secondary" testID={props.retryTestID} onPress={props.onRetry}>
            {props.retryLabel}
          </Button>
        </View>
      ) : null}
    </View>
  );
}
