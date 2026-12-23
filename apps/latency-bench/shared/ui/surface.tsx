import type { JSX } from "nsh"
import { Text, View } from "nsh"
import {
  EmptyState as CoreEmptyState,
  Hint as CoreHint,
  SectionHeader as CoreSectionHeader,
  Tag as CoreTag,
} from "../../../../shared/ui/surface"

export function SectionHeader(props: { title: string; hint?: string; testID?: string }) {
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

export function ErrorNotice(props: { message: string; detail?: string | null; testID?: string }) {
  return (
    <View
      testID={props.testID}
      role="alert"
      class="gap-1.5 rounded-(--radius) border border-destructive/40 bg-danger-light p-3"
    >
      <Text class="text-sm text-danger-ink">{props.message}</Text>
      {props.detail ? (
        <Text class="font-mono text-xs text-danger-ink">{props.detail}</Text>
      ) : null}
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
