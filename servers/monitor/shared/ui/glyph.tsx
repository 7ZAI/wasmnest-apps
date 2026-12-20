import type { JSX } from "nsh";
import { Text, View } from "nsh";

/** Drawn glyphs stay crisp across themes and never depend on a font's symbol coverage. */

export function Chevron(props: { open: boolean; class?: string }) {
  return (
    <View
      class={`h-2 w-2 border-r-2 border-b-2 border-muted-foreground ${props.class ?? ""}`}
      style={{
        rotate: props.open ? -135 : 45,
        transitionProperty: "transform",
        transitionDuration: 150,
        transitionTimingFunction: "ease-out",
      }}
      accessibilityElementsHidden
    />
  );
}

export function PlusGlyph() {
  return (
    <View class="relative h-3 w-3 items-center justify-center" accessibilityElementsHidden>
      <View class="absolute h-0.5 w-3 rounded-full bg-muted-foreground" />
      <View class="absolute h-3 w-0.5 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function MinusGlyph() {
  return (
    <View class="h-3 w-3 items-center justify-center" accessibilityElementsHidden>
      <View class="h-0.5 w-3 rounded-full bg-muted-foreground" />
    </View>
  );
}

export function StateDot(props: { tone: "success" | "warning" | "danger" | "neutral" | "info"; class?: string }) {
  const tone =
    props.tone === "success"
      ? "bg-success"
      : props.tone === "warning"
        ? "bg-warning"
        : props.tone === "danger"
          ? "bg-destructive"
          : props.tone === "info"
            ? "bg-info"
            : "bg-muted-foreground";
  return (
    <View
      class={`h-2.5 w-2.5 shrink-0 rounded-full ${tone} ${props.class ?? ""}`}
      accessibilityElementsHidden
    />
  );
}

export function RefreshGlyph(props: { spinning: boolean }) {
  return (
    <View
      class="h-4 w-4 items-center justify-center"
      style={{
        rotate: props.spinning ? 180 : 0,
        transitionProperty: "transform",
        transitionDuration: 200,
        transitionTimingFunction: "ease-out",
        animationName: props.spinning ? "spin" : "none",
        animationDuration: 900,
        animationIterationCount: "infinite",
      }}
      accessibilityElementsHidden
    >
      <View class="h-3 w-3 rounded-full border-2 border-muted-foreground border-b-transparent" />
    </View>
  );
}

export function Label(props: { children?: JSX.Element | string; class?: string }) {
  return <Text class={`text-sm text-foreground ${props.class ?? ""}`}>{props.children}</Text>;
}
