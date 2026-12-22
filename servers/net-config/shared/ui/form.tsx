import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Input as BaseInput, Switch as BaseSwitch } from "nsh/base"

export function FieldLabel(props: { children?: JSX.Element | string; class?: string }) {
  return <Text class={`text-xs text-muted-foreground ${props.class ?? ""}`}>{props.children}</Text>;
}

export function TextField(props: {
  label?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
  mono?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  class?: string;
}) {
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <View class="rounded-(--radius-button) border border-border bg-card px-2.5 py-1.5 focus-within:border-primary">
        <BaseInput
          testID={props.testID}
          value={props.value}
          placeholder={props.placeholder}
          multiline={props.multiline}
          autoCapitalize={props.autoCapitalize ?? "none"}
          autoCorrect={false}
          accessibilityLabel={props.accessibilityLabel ?? props.label}
          onChange={(event) => props.onChange(event.value)}
          class={`w-full bg-transparent px-0.5 py-0.5 text-xs text-foreground ${
            props.multiline ? "min-h-24" : ""
          } ${props.mono ? "font-mono" : ""}`}
        />
      </View>
    </View>
  );
}

/** Labeled switch; track and thumb are styled explicitly so the control is visible. */
export function Switch(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children?: JSX.Element | string;
  disabled?: boolean;
  accessibilityLabel?: string;
  testID?: string;
}) {
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      accessibilityLabel={props.accessibilityLabel}
      onChange={(event) => props.onChange(event.checked)}
      trackClass="h-5 w-9 items-center rounded-full border border-(--border-strong) bg-(--border-strong) transition-colors duration-150 ease-out checked:border-primary checked:bg-primary disabled:opacity-45 motion-reduce:transition-none"
      thumbClass="h-4 w-4 rounded-full bg-card shadow-sm transition-transform duration-150 ease-out checked:translate-x-4 motion-reduce:transition-none"
      class="flex-row items-center gap-2 rounded-(--radius-button) px-1 py-1.5 focus-visible:ring-2 focus-visible:ring-primary motion-reduce:transition-none"
    >
      {props.children ? <Text class="text-sm text-foreground">{props.children}</Text> : null}
    </BaseSwitch>
  );
}
