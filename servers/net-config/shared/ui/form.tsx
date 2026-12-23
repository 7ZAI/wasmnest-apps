import type { JSX } from "nsh"
import { Text } from "nsh"
import { Switch as BaseSwitch } from "nsh/base"
import { FieldLabel, TextFieldCore } from "../../../../shared/ui/form"

export { FieldLabel };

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
    <TextFieldCore
      {...props}
      boxClass="rounded-(--radius-button) border border-border bg-card px-2.5 py-1.5 focus-within:border-primary"
      inputClass={`px-0.5 py-0.5 text-xs ${props.multiline ? "min-h-24" : ""} ${
        props.mono ? "font-mono" : ""
      }`}
    />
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
