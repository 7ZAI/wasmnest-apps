import type { JSX } from "nsh";
import { signal, Text, View } from "nsh";
import { Collapsible, Progress } from "nsh/base";
import { Button } from "./button";
import { Chevron } from "./glyph";

/** Disclosure that owns its open state and reveals content with the native spring. */
export function Disclosure(props: {
  title: string;
  children?: JSX.Element | string;
  trigger?: JSX.Element | string;
  content: JSX.Element;
  testID?: string;
  triggerTestID?: string;
}) {
  const open = signal(false);
  return (
    <Collapsible open={open()} reveal content={props.content} class="gap-2">
      <Button
        variant="ghost"
        size="sm"
        layout="row-between"
        expanded={open()}
        testID={props.triggerTestID}
        accessibilityLabel={props.title}
        onPress={() => open.update((value) => !value)}
        class="w-full"
      >
        <Text class="text-sm font-medium text-foreground">{props.children ?? props.title}</Text>
        <Chevron open={open()} />
      </Button>
      <View testID={props.testID} class="gap-2">
        {props.content}
      </View>
    </Collapsible>
  );
}

/** Memory / quota bar; value is a 0..1 ratio (null renders an empty disabled bar). */
export function Meter(props: {
  ratio: number | null;
  tone?: "ok" | "warn" | "danger";
  label: string;
  testID?: string;
  class?: string;
}) {
  const tone = props.tone ?? "ok";
  const indicator =
    tone === "danger"
      ? "bg-destructive"
      : tone === "warn"
        ? "bg-warning"
        : "bg-success";
  const value = props.ratio === null ? 0 : Math.min(100, Math.max(0, props.ratio * 100));
  return (
    <Progress
      testID={props.testID}
      value={value}
      accessibilityLabel={props.label}
      trackClass={`h-1.5 overflow-hidden rounded-full bg-muted ${props.class ?? ""}`}
      indicatorClass={`h-full rounded-full ${indicator}`}
    />
  );
}

export function Divider() {
  return <View class="h-px w-full bg-border" accessibilityElementsHidden />;
}
