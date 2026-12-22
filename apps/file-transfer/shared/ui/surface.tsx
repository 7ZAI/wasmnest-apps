import type { JSX } from "nsh"
import { Scroll, Text, View } from "nsh"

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
  icon?: JSX.Element;
  class?: string;
}) {
  return (
    <View
      testID={props.testID}
      class={`items-center justify-center gap-1.5 rounded-(--radius-card) border border-dashed border-border bg-background px-4 py-8 ${props.class ?? ""}`}
    >
      {props.icon ? (
        <View class="mb-3 h-16 w-16 items-center justify-center rounded-[18px] border border-border bg-accent">
          {props.icon}
        </View>
      ) : null}
      <Text class="text-base font-semibold text-foreground">{props.title}</Text>
      {props.hint ? (
        <Text style={{ numberOfLines: 2 }} class="max-w-[320px] text-center text-xs text-muted-foreground">
          {props.hint}
        </Text>
      ) : null}
      {props.children ?? null}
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

export function ScrollPane(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <Scroll testID={props.testID} class={`flex-1 min-h-0 ${props.class ?? ""}`}>
      {props.children}
    </Scroll>
  );
}
