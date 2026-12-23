import type { JSX } from "nsh"
import { EmptyState as CoreEmptyState, Hint as CoreHint } from "../../../../shared/ui/surface"

export function Hint(props: {
  children?: JSX.Element | string;
  tone?: "default" | "warning" | "danger";
  testID?: string;
}) {
  return <CoreHint {...props} />;
}

export function EmptyState(props: { title: string; hint?: string; testID?: string }) {
  return (
    <CoreEmptyState
      {...props}
      baseClass="items-center gap-1 rounded-(--radius) border border-dashed border-border bg-background p-4"
    />
  );
}
