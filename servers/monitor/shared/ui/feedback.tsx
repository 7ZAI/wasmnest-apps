import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { Button } from "./button";

export function EmptyState(props: {
  title: string;
  hint?: string;
  action?: JSX.Element;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      class="items-center gap-2 rounded-(--radius) border border-dashed border-border bg-card p-6"
    >
      <Text class="text-base font-medium text-foreground">{props.title}</Text>
      {props.hint ? (
        <Text class="max-w-md text-center text-sm text-muted-foreground">{props.hint}</Text>
      ) : null}
      {props.action ?? null}
    </View>
  );
}

export function Skeleton(props: { class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`animate-pulse rounded-(--radius) bg-muted motion-reduce:animate-none ${props.class ?? ""}`}
    />
  );
}

export function ErrorNotice(props: {
  message: string;
  retryLabel: string;
  onRetry: () => void;
  retryTestID?: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="alert"
      class="gap-2 rounded-(--radius) border border-destructive/40 bg-danger-light p-3"
    >
      <Text class="text-sm text-danger-ink">{props.message}</Text>
      <View class="flex-row">
        <Button variant="secondary" size="sm" onPress={props.onRetry} testID={props.retryTestID}>
          {props.retryLabel}
        </Button>
      </View>
    </View>
  );
}
