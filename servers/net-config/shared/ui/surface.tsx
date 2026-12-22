import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Button } from "./button"

export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`gap-3 rounded-(--radius-card) border border-border bg-card px-[22px] pt-5 pb-[22px] transition-colors duration-150 ease-out hover:border-(--border-strong) motion-reduce:transition-none ${props.class ?? ""}`}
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
    <View testID={props.testID} class="flex-row flex-wrap items-center justify-between gap-3">
      <Text role="header" class="text-base font-semibold text-foreground">
        {props.title}
      </Text>
      {props.aside ?? null}
    </View>
  );
}

/** 自适应元信息栅格（auto-fit minmax(220px, 1fr)，列距 28 / 行距 12）。 */
export function MetaGrid(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      style={{
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
      }}
      class={`gap-x-7 gap-y-3 ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

export function MetaItem(props: {
  label: string;
  children?: JSX.Element | string;
  mono?: boolean;
  testID?: string;
  wide?: boolean;
}) {
  return (
    <View class="gap-0.5" style={props.wide ? { gridColumn: "1 / -1" } : undefined}>
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Text
        testID={props.testID}
        class={`text-xs text-(--text-secondary) ${props.mono ? "font-mono" : ""}`}
      >
        {props.children}
      </Text>
    </View>
  );
}

export function MonoText(props: {
  children?: JSX.Element | string;
  testID?: string;
  class?: string;
  selectable?: boolean;
}) {
  return (
    <Text
      testID={props.testID}
      class={`font-mono text-xs leading-5 text-(--text-secondary) ${props.class ?? ""}`}
    >
      {props.children}
    </Text>
  );
}

const tagTone: Record<"ok" | "warn" | "bad" | "muted" | "info", string> = {
  ok: "text-primary",
  warn: "text-warning-ink",
  bad: "text-danger-ink",
  info: "text-info-ink",
  muted: "text-muted-foreground",
};

const tagDot: Record<"ok" | "warn" | "bad" | "muted" | "info", string> = {
  ok: "bg-primary",
  warn: "bg-warning-ink",
  bad: "bg-danger-ink",
  info: "bg-info-ink",
  muted: "bg-muted-foreground",
};

export function Tag(props: {
  tone?: "ok" | "warn" | "bad" | "muted" | "info";
  dot?: boolean;
  children?: JSX.Element | string;
  testID?: string;
}) {
  const tone = props.tone ?? "muted";
  return (
    <View
      testID={props.testID}
      class={`self-start flex-row items-center gap-1.5 rounded-(--radius-tag) bg-card px-2 py-0.5 ${tagTone[tone]}`}
    >
      {props.dot ? (
        <View class={`h-1.5 w-1.5 rounded-full ${tagDot[tone]}`} accessibilityElementsHidden />
      ) : null}
      <Text class="text-xs">{props.children}</Text>
    </View>
  );
}

/** 卡片头状态药丸（Tauri `.nc-state`：bg-hover 底、12px 600 / muted 400）。 */
export function StatePill(props: {
  tone?: "ok" | "muted";
  children?: JSX.Element | string;
  testID?: string;
}) {
  const muted = props.tone === "muted";
  return (
    <View
      testID={props.testID}
      class={`self-start rounded-full bg-(--bg-hover) px-2.5 py-1 ${
        muted ? "text-muted-foreground" : "text-primary"
      }`}
    >
      <Text class={`text-xs ${muted ? "" : "font-semibold"}`}>{props.children}</Text>
    </View>
  );
}

/** 行内状态文字（Tauri `.nc-ok`：primary 色 12px 纯文字，不是药丸）。 */
export function StatusText(props: {
  children?: JSX.Element | string;
  testID?: string;
  tone?: "ok" | "danger";
}) {
  return (
    <Text
      testID={props.testID}
      class={`text-xs ${props.tone === "danger" ? "text-danger-ink" : "text-primary"}`}
    >
      {props.children}
    </Text>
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
        : "text-(--text-secondary)";
  return (
    <Text testID={props.testID} class={`text-xs leading-5 ${tone}`}>
      {props.children}
    </Text>
  );
}

export function ErrorNotice(props: {
  message: string;
  detail?: string | null;
  retryLabel?: string;
  onRetry?: () => void;
  retryTestID?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="alert"
      class="gap-1 rounded-(--radius-button) bg-(--bg-hover) px-3 py-2.5"
    >
      <Text class="text-xs leading-5 text-danger-ink">{props.message}</Text>
      {props.detail ? (
        <Text
          class="font-mono text-xs text-danger-ink"
          testID={props.testID ? `${props.testID}-detail` : undefined}
        >
          {props.detail}
        </Text>
      ) : null}
      {props.retryLabel && props.onRetry ? (
        <View class="flex-row">
          <Button size="sm" variant="secondary" testID={props.retryTestID} onPress={props.onRetry}>
            {props.retryLabel}
          </Button>
        </View>
      ) : null}
    </View>
  );
}

export function EmptyState(props: {
  title: string;
  hint?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      class="items-center gap-2 rounded-(--radius-button) border border-dashed border-(--border-strong) bg-card px-4 py-6"
    >
      <View
        class="h-11 w-11 items-center justify-center rounded-full bg-(--primary-light)"
        accessibilityElementsHidden
      >
        <View class="h-4 w-4 items-center justify-center rounded-full border-2 border-primary">
          <View class="h-1.5 w-1.5 rounded-full bg-primary" />
        </View>
      </View>
      <Text class="text-sm font-semibold text-foreground">{props.title}</Text>
      {props.hint ? (
        <Text class="text-center text-xs text-muted-foreground">{props.hint}</Text>
      ) : null}
    </View>
  );
}
