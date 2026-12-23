import type { JSX } from "nsh"
import { Text, View } from "nsh"
import {
  Card as CoreCard,
  EmptyState as CoreEmptyState,
  Hint as CoreHint,
  SectionHeader as CoreSectionHeader,
  Tag as CoreTag,
} from "../../../../shared/ui/surface"
import { Button } from "./button"

export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <CoreCard
      {...props}
      baseClass="gap-3 rounded-(--radius-card) border border-border bg-card px-[18px] py-4"
    />
  );
}

export function SectionHeader(props: {
  title: string;
  hint?: string;
  aside?: JSX.Element;
  testID?: string;
}) {
  return <CoreSectionHeader {...props} />;
}

export function Hint(props: {
  children?: JSX.Element | string;
  tone?: "default" | "warning" | "danger";
  testID?: string;
}) {
  return <CoreHint {...props} />;
}

export function Tag(props: {
  tone?: "ok" | "warn" | "bad" | "muted" | "info";
  children?: JSX.Element | string;
  testID?: string;
}) {
  return <CoreTag {...props} />;
}

export function ErrorNotice(props: {
  message: string;
  detail?: string | null;
  testID?: string;
  detailTestID?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="alert"
      class="gap-1.5 rounded-(--radius-button) border border-destructive/40 bg-danger-light p-3"
    >
      <Text class="text-sm text-danger-ink">{props.message}</Text>
      {props.detail ? (
        <Text testID={props.detailTestID} class="font-mono text-xs text-danger-ink">
          {props.detail}
        </Text>
      ) : null}
    </View>
  );
}

export function EmptyState(props: { title: string; hint?: string; testID?: string }) {
  return (
    <CoreEmptyState
      {...props}
      baseClass="items-center gap-1 rounded-(--radius-button) border border-dashed border-border bg-background p-4"
    />
  );
}

/** 自适应元信息栅格（对齐 Tauri `speech-share-meta` / `record-grid`：auto-fit 190px）。 */
export function MetaGrid(props: { children?: JSX.Element; columns?: number; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      style={{
        display: "grid",
        gridTemplateColumns: props.columns
          ? `repeat(${props.columns}, minmax(0, 1fr))`
          : "repeat(auto-fit, minmax(190px, 1fr))",
      }}
      class={`gap-x-3 gap-y-2 ${props.class ?? ""}`}
    >
      {props.children}
    </View>
  );
}

export function MetaItem(props: { label: string; children?: JSX.Element | string; testID?: string }) {
  return (
    <View class="min-w-0 gap-0.5">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Text testID={props.testID} class="text-sm text-foreground">
        {props.children}
      </Text>
    </View>
  );
}
