import type { JSX } from "nsh";
import { Text, View } from "nsh";

export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`gap-3 rounded-(--radius-card) bg-card p-4 ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

export function Section(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View testID={props.testID} class={`w-full gap-7 ${props.class ?? ""}`}>
      {props.children}
    </View>
  );
}

/** Top-level section title (Tauri `.mn-section-title`: 30px / 600 / -0.03em). */
export function SectionHeader(props: { title: string; aside?: JSX.Element; testID?: string }) {
  return (
    <View
      class="flex-row flex-wrap items-end justify-between gap-6"
      testID={props.testID}
    >
      <Text
        role="header"
        class="text-[30px] font-semibold leading-[33px] tracking-[-0.03em] text-foreground"
      >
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
      class={`min-w-0 gap-1.5 rounded-(--radius-card) bg-card px-5 pt-[18px] pb-4 ${props.class ?? ""}`}
    >
      <Text class="text-xs uppercase tracking-[0.08em] text-muted-foreground">{props.label}</Text>
      <Text class={`text-[30px] font-semibold leading-[33px] tracking-[-0.03em] tabular-nums ${tone}`}>
        {props.value}
      </Text>
      {props.note ? (
        <Text class="text-xs leading-relaxed text-(--text-secondary)">{props.note}</Text>
      ) : null}
    </View>
  );
}

/** Tauri `.mn-state`: dot + colored label, no pill background. */
export function StatusPill(props: {
  tone: "success" | "warning" | "danger" | "neutral" | "info";
  label: string;
  testID?: string;
}) {
  const tone =
    props.tone === "success"
      ? "text-success-ink"
      : props.tone === "warning"
        ? "text-warning-ink"
        : props.tone === "danger"
          ? "text-danger-ink"
          : props.tone === "info"
            ? "text-info-ink"
            : "text-(--text-secondary)";
  const dot =
    props.tone === "success"
      ? "bg-success-ink"
      : props.tone === "warning"
        ? "bg-warning-ink"
        : props.tone === "danger"
          ? "bg-danger-ink"
          : props.tone === "info"
            ? "bg-info-ink"
            : "bg-muted-foreground";
  return (
    <View testID={props.testID} class={`flex-row items-center gap-[7px] ${tone}`}>
      <View class={`h-2 w-2 shrink-0 rounded-full ${dot}`} accessibilityElementsHidden />
      <Text class="text-[13px] leading-[18px]">{props.label}</Text>
    </View>
  );
}

export function Badge(props: {
  children?: JSX.Element | string;
  testID?: string;
  class?: string;
  variant?: "role" | "tag";
}) {
  const look =
    props.variant === "tag"
      ? "rounded-[4px] bg-(--bg-hover) px-[7px] py-[2px] text-(--text-secondary)"
      : "rounded-full border border-(--border-strong) px-[7px] py-[1px] text-(--text-secondary)";
  return (
    <View testID={props.testID} class={`self-start ${look} ${props.class ?? ""}`}>
      <Text class="text-xs leading-[17px]">{props.children}</Text>
    </View>
  );
}
