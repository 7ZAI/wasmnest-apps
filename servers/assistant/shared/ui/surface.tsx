import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Button } from "./button"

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
