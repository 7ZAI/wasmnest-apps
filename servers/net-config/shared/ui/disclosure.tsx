import type { JSX } from "nsh"
import { reduceMotion, signal, Text, View } from "nsh"
import { Collapsible } from "nsh/base"
import { Button } from "./button"

/** Chevron drawn with borders (never a font glyph), rotated by the open state. */
export function Chevron(props: { open: boolean }) {
  return (
    <View
      class="h-2 w-2 border-r-2 border-b-2 border-muted-foreground"
      style={{
        rotate: props.open ? -135 : 45,
        ...(reduceMotion()
          ? {}
          : {
              transitionProperty: "transform",
              transitionDuration: 150,
              transitionTimingFunction: "ease-out",
            }),
      }}
      accessibilityElementsHidden
    />
  )
}

/**
 * Collapsible card section (Tauri `<details open>`): the header row toggles the body.
 * Open by default; the trigger is a `nsh/base` Button so focus / keyboard stay semantic.
 */
export function Disclosure(props: {
  title: string;
  children?: JSX.Element;
  defaultOpen?: boolean;
  testID?: string;
}) {
  const open = signal(props.defaultOpen ?? true)
  return (
    <Collapsible
      open={open()}
      content={<View class="gap-3 pt-0.5">{props.children}</View>}
      class="gap-3"
    >
      <Button
        variant="ghost"
        size="sm"
        layout="row-between"
        expanded={open()}
        accessibilityLabel={props.title}
        testID={props.testID}
        onPress={() => open.update((value) => !value)}
        class="w-full px-0 hover:bg-transparent"
      >
        <Text role="header" class="text-base font-semibold text-foreground">
          {props.title}
        </Text>
        <Chevron open={open()} />
      </Button>
    </Collapsible>
  )
}
