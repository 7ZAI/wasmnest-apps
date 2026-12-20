import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { StateDot } from "./glyph";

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

export function Section(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View testID={props.testID} class={`w-full gap-3 ${props.class ?? ""}`}>
      {props.children}
    </View>
  );
}

export function SectionHeader(props: { title: string; aside?: JSX.Element; testID?: string }) {
  return (
    <View class="flex-row items-center justify-between gap-3" testID={props.testID}>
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

export function ValueText(props: { children?: JSX.Element | string; class?: string }) {
  return (
    <Text class={`text-sm tabular-nums text-foreground ${props.class ?? ""}`}>{props.children}</Text>
  );
}

export function StatCard(props: {
  label: string;
  value: string;
  note?: string;
  tone?: "default" | "warning" | "danger";
  testID?: string;
  class?: string;
}) {
  const tone =
    props.tone === "danger"
      ? "text-danger-ink"
      : props.tone === "warning"
        ? "text-warning-ink"
        : "text-foreground";
  return (
    <View
      testID={props.testID}
      class={`min-w-32 flex-1 gap-1 rounded-(--radius) border border-border bg-card p-3 ${props.class ?? ""}`}
    >
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Text class={`text-xl font-semibold tabular-nums ${tone}`}>{props.value}</Text>
      {props.note ? <Text class="text-xs text-muted-foreground">{props.note}</Text> : null}
    </View>
  );
}

export function StatusPill(props: {
  tone: "success" | "warning" | "danger" | "neutral" | "info";
  label: string;
  testID?: string;
}) {
  const bg =
    props.tone === "success"
      ? "bg-success-light text-success-ink"
      : props.tone === "warning"
        ? "bg-warning-light text-warning-ink"
        : props.tone === "danger"
          ? "bg-danger-light text-danger-ink"
          : props.tone === "info"
            ? "bg-info-light text-info-ink"
            : "bg-muted text-muted-foreground";
  return (
    <View
      testID={props.testID}
      class={`flex-row items-center gap-1.5 rounded-full px-2 py-0.5 ${bg}`}
    >
      <StateDot tone={props.tone} class="h-1.5 w-1.5" />
      <Text class="text-xs font-medium">{props.label}</Text>
    </View>
  );
}

export function Badge(props: { children?: JSX.Element | string; testID?: string; class?: string }) {
  return (
    <View
      testID={props.testID}
      class={`rounded-full bg-muted px-2 py-0.5 ${props.class ?? ""}`}
    >
      <Text class="text-xs text-muted-foreground">{props.children}</Text>
    </View>
  );
}
