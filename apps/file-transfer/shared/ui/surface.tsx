import type { JSX } from "nsh"
import { Scroll, Text, View } from "nsh"
import {
  Card as CoreCard,
  Hint as CoreHint,
  Notice as CoreNotice,
  Tag as CoreTag,
} from "../../../../shared/ui/surface"

export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return <CoreCard {...props} baseClass="gap-2 rounded-(--radius) border border-border bg-card p-3" />;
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
  return <CoreHint {...props} />;
}

export function Notice(props: {
  children?: JSX.Element | string;
  tone?: "info" | "warning" | "danger" | "success";
  testID?: string;
  class?: string;
}) {
  return <CoreNotice {...props} />;
}

export function Tag(props: {
  tone?: "ok" | "warn" | "bad" | "muted" | "info";
  children?: JSX.Element | string;
  testID?: string;
}) {
  return <CoreTag {...props} />;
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
