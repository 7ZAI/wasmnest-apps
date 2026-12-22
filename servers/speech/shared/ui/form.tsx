import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Button as BaseButton, Input as BaseInput, Switch as BaseSwitch } from "nsh/base"
import { Hint } from "./surface"

export function FieldLabel(props: { children?: JSX.Element | string }) {
  return <Text class="text-xs text-muted-foreground">{props.children}</Text>;
}

export function TextField(props: {
  label?: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  multiline?: boolean;
  masked?: boolean;
  disabled?: boolean;
  touch?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
}) {
  const boxClass = props.touch ? "min-h-[46px]" : "";
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <View
        class={`rounded-(--radius-button) border border-input bg-background px-2 py-1 focus-within:border-ring ${
          props.disabled ? "opacity-50" : ""
        } ${boxClass}`}
      >
        <BaseInput
          testID={props.testID}
          value={props.value}
          placeholder={props.placeholder}
          multiline={props.multiline}
          masked={props.masked}
          disabled={props.disabled}
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel={props.accessibilityLabel ?? props.label}
          onChange={(event) => props.onChange(event.value)}
          class={`w-full bg-transparent px-1 py-1 text-sm text-foreground ${boxClass}`}
        />
      </View>
      {props.hint ? <Hint>{props.hint}</Hint> : null}
    </View>
  );
}

export function Switch(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children?: JSX.Element | string;
  disabled?: boolean;
  touch?: boolean;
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
      trackClass="h-5 w-9 items-center rounded-full border transition-colors duration-150 ease-out checked:border-primary checked:bg-primary disabled:opacity-40 motion-reduce:transition-none"
      thumbClass="h-4 w-4 rounded-full border border-border bg-background shadow-sm transition-transform duration-150 ease-out checked:translate-x-4 motion-reduce:transition-none"
      class={`flex-row items-center gap-2 rounded-(--radius-button) px-1 py-1.5 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none ${
        props.touch ? "min-h-[44px]" : ""
      }`}
    >
      {props.children ? <Text class="text-sm text-foreground">{props.children}</Text> : null}
    </BaseSwitch>
  );
}

/**
 * 卡片式单选（对齐 Tauri `.speech-choice`）：9/10 内边距、radius-button、选中
 * 描边 primary 并叠加 primary/10 底色，左侧 radio 圆点指示选中态。
 */
export function Choice(props: {
  children?: JSX.Element | string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
  touch?: boolean;
  accessibilityLabel?: string;
  testID?: string;
  class?: string;
}) {
  const tone = props.selected ? "border-primary bg-primary/10" : "border-border bg-card";
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      onPress={props.onPress}
      class={`flex-row items-start gap-2 rounded-(--radius-button) border px-[10px] py-[9px] transition-colors duration-150 ease-out motion-reduce:transition-none focus-visible:ring-2 focus-visible:ring-ring ${tone} ${
        props.disabled ? "opacity-50" : "hover:border-(--border-strong)"
      } ${props.touch ? "min-h-[48px] items-center" : ""} ${props.class ?? ""}`}
    >
      <View
        class={`h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
          props.selected ? "border-primary" : "border-border-strong"
        }`}
      >
        {props.selected ? <View class="h-2 w-2 rounded-full bg-primary" /> : null}
      </View>
      {typeof props.children === "string" ? (
        <Text class="text-sm font-medium text-foreground">{props.children}</Text>
      ) : (
        props.children
      )}
    </BaseButton>
  );
}
