import type { JSX } from "nsh"
import { Text, View } from "nsh"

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
  hint?: string;
  aside?: JSX.Element;
  testID?: string;
}) {
  return (
    <View testID={props.testID} class="gap-1">
      <View class="flex-row flex-wrap items-center justify-between gap-2">
        <Text role="header" class="text-base font-semibold text-foreground">
          {props.title}
        </Text>
        {props.aside ?? null}
      </View>
      {props.hint ? <Hint>{props.hint}</Hint> : null}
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

/** 状态圆点（连接 / 服务状态） */
export function StatusDot(props: { tone: "ok" | "warn" | "bad" | "idle"; class?: string }) {
  const tone =
    props.tone === "ok"
      ? "bg-success"
      : props.tone === "warn"
        ? "bg-warning"
        : props.tone === "bad"
          ? "bg-destructive"
          : "bg-muted-foreground";
  return <View class={`h-2 w-2 shrink-0 rounded-full ${tone} ${props.class ?? ""}`} />;
}

/** 进度条（0–100；未知大小传 null 渲染不确定态） */
export function ProgressBar(props: { value: number | null; class?: string; testID?: string }) {
  const width = () =>
    `${Math.max(0, Math.min(100, props.value ?? 0))}%` as `${number}%`;
  return (
    <View
      testID={props.testID}
      class={`h-1.5 w-full overflow-hidden rounded-full bg-muted ${props.class ?? ""}`}
    >
      <View class="h-full rounded-full bg-primary" style={{ width: width() }} />
    </View>
  );
}
