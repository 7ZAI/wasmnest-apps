import type { JSX } from "nsh"
import { Text, View } from "nsh"

export function SectionHeader(props: { title: string; hint?: string; testID?: string }) {
  return (
    <View class="gap-1" testID={props.testID}>
      <Text role="header" class="text-base font-semibold text-foreground">
        {props.title}
      </Text>
      {props.hint ? <Text class="text-xs leading-5 text-muted-foreground">{props.hint}</Text> : null}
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

export function ErrorNotice(props: { message: string; detail?: string | null; testID?: string }) {
  return (
    <View
      testID={props.testID}
      role="alert"
      class="gap-1.5 rounded-(--radius) border border-destructive/40 bg-danger-light p-3"
    >
      <Text class="text-sm text-danger-ink">{props.message}</Text>
      {props.detail ? (
        <Text class="font-mono text-xs text-danger-ink">{props.detail}</Text>
      ) : null}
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
