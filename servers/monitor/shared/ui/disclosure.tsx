import type { JSX } from "nsh";
import { signal, Text, View } from "nsh";
import { Progress } from "nsh/base";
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
  appearance?: "bar" | "plain";
}) {
  const open = signal(false);
  const triggerClass =
    props.appearance === "plain"
      ? "min-h-0 w-full rounded-none bg-transparent px-0 py-3.5 hover:bg-transparent"
      : "min-h-11 w-full rounded-(--radius-button) bg-muted px-3.5 hover:bg-(--bg-hover)";
  return (
    <View class="gap-2">
      <Button
        variant="ghost"
        size="md"
        layout="row-between"
        expanded={open()}
        testID={props.triggerTestID}
        accessibilityLabel={props.title}
        onPress={() => open.update((value) => !value)}
        class={triggerClass}
      >
        <Text class="text-sm font-semibold text-foreground">{props.children ?? props.title}</Text>
        <Chevron open={open()} />
      </Button>
      <If when={open()}>
        <View testID={props.testID} class="gap-2">
          {props.content}
        </View>
      </If>
    </View>
  );
}

/** Memory / quota bar; value is a 0..1 ratio (null renders an empty disabled bar). */
export function Meter(props: {
  ratio: number | null;
  tone?: "ok" | "warn" | "danger";
  label: string;
  testID?: string;
  class?: string;
  size?: "thin" | "regular";
}) {
  const tone = props.tone ?? "ok";
  const indicator =
    tone === "danger"
      ? "bg-danger-ink"
      : tone === "warn"
        ? "bg-warning-ink"
        : "bg-success-ink";
  const value = props.ratio === null ? 0 : Math.min(100, Math.max(0, props.ratio * 100));
  return (
    <Progress
      testID={props.testID}
      value={value}
      accessibilityLabel={props.label}
      trackClass={`${props.size === "thin" ? "h-1 rounded-[2px]" : "h-3 rounded-md"} w-full overflow-hidden bg-muted ${props.class ?? ""}`}
      indicatorClass={`h-full ${props.size === "thin" ? "rounded-[2px]" : "rounded-md"} ${indicator}`}
    />
  );
}

export function Divider() {
  return <View class="h-px w-full bg-border" accessibilityElementsHidden />;
}
