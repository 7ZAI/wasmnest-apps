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
  return <CoreCard {...props} />;
}

export function SectionHeader(props: { title: string; aside?: JSX.Element; testID?: string }) {
  return <CoreSectionHeader {...props} />;
}

export function Hint(props: {
  children?: JSX.Element | string;
  tone?: "default" | "warning" | "danger";
  testID?: string;
}) {
  return <CoreHint {...props} />;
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
  return <CoreTag {...props} />;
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
    <CoreEmptyState
      {...props}
      baseClass="items-center gap-1 rounded-(--radius) border border-dashed border-border bg-background p-4"
    />
  );
}
