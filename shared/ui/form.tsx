import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Input as BaseInput } from "nsh/base"
import { Hint } from "./surface"

export const fieldLabelBaseClass = "text-xs text-muted-foreground";
export const textFieldBoxBaseClass =
  "rounded-(--radius) border border-input bg-background px-2 py-1 focus-within:border-ring";
export const textFieldInputBaseClass = "w-full bg-transparent px-1 py-1 text-sm text-foreground";

export function FieldLabel(props: {
  children?: JSX.Element | string;
  class?: string;
}) {
  return <Text class={`${fieldLabelBaseClass} ${props.class ?? ""}`}>{props.children}</Text>;
}

export function TextFieldCore(props: {
  label?: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  multiline?: boolean;
  masked?: boolean;
  disabled?: boolean;
  autoFocus?: boolean;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  testID?: string;
  accessibilityLabel?: string;
  trailing?: JSX.Element;
  inputRef?: (node: import("nsh").InputRef) => void;
  onKeyDown?: (event: import("nsh").KeyEvent) => void;
  onBlur?: () => void;
  class?: string;
  rowClass?: string;
  boxClass?: string;
  inputClass?: string;
  labelClass?: string;
  hintClass?: string;
}) {
  const box = (
    <View class={`${props.boxClass ?? textFieldBoxBaseClass} ${props.disabled ? "opacity-50" : ""}`}>
      <BaseInput
        testID={props.testID}
        ref={props.inputRef}
        value={props.value}
        placeholder={props.placeholder}
        multiline={props.multiline}
        masked={props.masked}
        disabled={props.disabled}
        autoFocus={props.autoFocus}
        autoCapitalize={props.autoCapitalize ?? "none"}
        autoCorrect={false}
        submitBehavior={props.onSubmit ? "submit" : undefined}
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        onChange={(event) => props.onChange(event.value)}
        onSubmit={props.onSubmit ? () => props.onSubmit?.() : undefined}
        onKeyDown={props.onKeyDown}
        onBlur={props.onBlur}
        class={`${textFieldInputBaseClass} ${props.inputClass ?? ""}`}
      />
    </View>
  );
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <FieldLabel class={props.labelClass}>{props.label}</FieldLabel> : null}
      {props.trailing ?? props.rowClass ? (
        <View class={props.rowClass ?? "flex-row items-center gap-2"}>
          {box}
          {props.trailing ?? null}
        </View>
      ) : (
        box
      )}
      {props.hint ? <Hint class={props.hintClass}>{props.hint}</Hint> : null}
    </View>
  );
}
