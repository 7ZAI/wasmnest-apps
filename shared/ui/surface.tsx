import type { JSX } from "nsh"
import { Text, View } from "nsh"

export const hintTone = {
  default: "text-muted-foreground",
  warning: "text-warning-ink",
  danger: "text-danger-ink",
};

export const tagTone = {
  ok: "bg-success-light text-success-ink",
  warn: "bg-warning-light text-warning-ink",
  bad: "bg-danger-light text-danger-ink",
  info: "bg-info-light text-info-ink",
  muted: "bg-muted text-muted-foreground",
};

export const noticeTone = {
  info: "border-border bg-card text-muted-foreground",
  warning: "border-warning/40 bg-warning-light text-warning-ink",
  danger: "border-destructive/40 bg-danger-light text-danger-ink",
  success: "border-success/40 bg-success-light text-success-ink",
};

export const cardBaseClass = "gap-3 rounded-(--radius) border border-border bg-card p-4";
export const hintBaseClass = "text-xs leading-5";
export const tagBaseClass = "rounded-full px-2 py-0.5";
export const tagLabelClass = "text-xs font-medium";
export const noticeBaseClass = "rounded-(--radius) border px-3 py-2";
export const emptyStateBaseClass =
  "items-center gap-1.5 rounded-(--radius) border border-dashed border-border bg-background p-5";

export function Card(props: {
  children?: JSX.Element;
  class?: string;
  testID?: string;
  baseClass?: string;
}) {
  return (
    <View
      testID={props.testID}
      class={`${props.baseClass ?? cardBaseClass} ${props.class ?? ""}`}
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
  class?: string;
  rowClass?: string;
  titleClass?: string;
  hintClass?: string;
}) {
  return (
    <View testID={props.testID} class={`gap-1 ${props.class ?? ""}`}>
      <View
        class={props.rowClass ?? "flex-row flex-wrap items-center justify-between gap-2"}
      >
        <Text role="header" class={props.titleClass ?? "text-base font-semibold text-foreground"}>
          {props.title}
        </Text>
        {props.aside ?? null}
      </View>
      {props.hint ? <Hint class={props.hintClass}>{props.hint}</Hint> : null}
    </View>
  );
}

export function Hint(props: {
  children?: JSX.Element | string;
  tone?: "default" | "warning" | "danger";
  testID?: string;
  class?: string;
  baseClass?: string;
  toneClass?: typeof hintTone;
}) {
  const tones = props.toneClass ?? hintTone;
  const tone = props.tone === "warning" ? tones.warning : props.tone === "danger" ? tones.danger : tones.default;
  return (
    <Text testID={props.testID} class={`${props.baseClass ?? hintBaseClass} ${tone} ${props.class ?? ""}`}>
      {props.children}
    </Text>
  );
}

export function Tag(props: {
  tone?: "ok" | "warn" | "bad" | "muted" | "info";
  children?: JSX.Element | string;
  testID?: string;
  class?: string;
  baseClass?: string;
  toneClass?: typeof tagTone;
  labelClass?: string;
}) {
  const tones = props.toneClass ?? tagTone;
  return (
    <View
      testID={props.testID}
      class={`${props.baseClass ?? tagBaseClass} ${tones[props.tone ?? "muted"]} ${props.class ?? ""}`}
    >
      <Text class={props.labelClass ?? tagLabelClass}>{props.children}</Text>
    </View>
  );
}

export function Notice(props: {
  children?: JSX.Element | string;
  tone?: "info" | "warning" | "danger" | "success";
  testID?: string;
  class?: string;
  baseClass?: string;
  toneClass?: typeof noticeTone;
}) {
  const tones = props.toneClass ?? noticeTone;
  return (
    <View
      testID={props.testID}
      role={props.tone === "danger" || props.tone === "warning" ? "alert" : undefined}
      class={`${props.baseClass ?? noticeBaseClass} ${tones[props.tone ?? "info"]} ${props.class ?? ""}`}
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
  class?: string;
  baseClass?: string;
  titleClass?: string;
  hintClass?: string;
}) {
  return (
    <View
      testID={props.testID}
      class={`${props.baseClass ?? emptyStateBaseClass} ${props.class ?? ""}`}
    >
      <Text class={props.titleClass ?? "text-sm font-medium text-foreground"}>{props.title}</Text>
      {props.hint ? (
        <Text class={props.hintClass ?? "text-center text-xs text-muted-foreground"}>{props.hint}</Text>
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
