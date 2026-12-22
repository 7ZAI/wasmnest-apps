import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Input as BaseInput, NumberInput, Select, Switch as BaseSwitch } from "nsh/base"
import { Button } from "./button"
import { PlusGlyph, MinusGlyph } from "./glyph"
import { Hint } from "./surface"

export function FieldLabel(props: { children?: JSX.Element | string }) {
  return <Text class="text-xs text-muted-foreground">{props.children}</Text>;
}

export function TextField(props: {
  label?: string;
  hint?: string;
  value: string;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  multiline?: boolean;
  masked?: boolean;
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
}) {
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <View
        class={`rounded-(--radius) border border-input bg-background px-2 py-1 focus-within:border-ring ${
          props.disabled ? "opacity-50" : ""
        }`}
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
          submitBehavior={props.onSubmit ? "submit" : undefined}
          accessibilityLabel={props.accessibilityLabel ?? props.label}
          onChange={(event) => props.onChange(event.value)}
          onSubmit={props.onSubmit ? () => props.onSubmit?.() : undefined}
          class="w-full bg-transparent px-1 py-1 text-sm text-foreground"
        />
      </View>
      {props.hint ? <Hint>{props.hint}</Hint> : null}
    </View>
  );
}

export function SelectField(props: {
  label?: string;
  value: string;
  options: Array<{ value: string; label: string }>;
  onChange: (value: string) => void;
  disabled?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const current = () => props.options.find((option) => option.value === props.value)?.label ?? "";
  return (
    <View class="gap-1">
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <Select
        testID={props.testID}
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        value={props.value}
        disabled={props.disabled}
        items={props.options.map((option) => ({ value: option.value, title: option.label }))}
        onChange={(event) => {
          if (typeof event.value === "string") props.onChange(event.value);
        }}
        trigger={
          <View
            testID={props.testID ? `${props.testID}-trigger` : undefined}
            class="flex-row items-center justify-between gap-2 rounded-(--radius) border border-input bg-background px-3 py-2"
          >
            <Text class="text-sm text-foreground">{current()}</Text>
            <View
              class="h-2 w-2 border-r-2 border-b-2 border-muted-foreground"
              style={{ rotate: 45 }}
              accessibilityElementsHidden
            />
          </View>
        }
        popupClass="w-56 rounded-(--radius) border border-border bg-card p-1"
        itemClass="rounded-(--radius) px-3 py-2 text-sm text-foreground hover:bg-secondary focus:bg-secondary selected:bg-secondary"
      />
    </View>
  );
}

export function NumberField(props: {
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  testID?: string;
  accessibilityLabel?: string;
}) {
  return (
    <NumberInput
      testID={props.testID}
      value={props.value}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      accessibilityLabel={props.accessibilityLabel ?? props.label}
      onChange={(event) => {
        if (typeof event.value === "number") props.onChange(event.value);
      }}
      class="rounded-(--radius) border border-input bg-background text-sm text-foreground focus-within:border-ring"
      inputClass="flex-1 px-2 py-1 text-sm text-foreground"
      decrementButtonClass="px-2 py-1 hover:bg-muted"
      incrementButtonClass="px-2 py-1 hover:bg-muted"
      decrementButton={<MinusGlyph />}
      incrementButton={<PlusGlyph />}
    />
  );
}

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
      trackClass="h-5 w-9 items-center rounded-full border transition-colors duration-150 ease-out checked:border-primary checked:bg-primary disabled:opacity-40 motion-reduce:transition-none"
      thumbClass="h-4 w-4 rounded-full border border-border bg-background shadow-sm transition-transform duration-150 ease-out checked:translate-x-4 motion-reduce:transition-none"
      class="flex-row items-center gap-2 rounded-(--radius) px-1 py-1.5 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
    >
      {props.children ? <Text class="text-sm text-foreground">{props.children}</Text> : null}
    </BaseSwitch>
  );
}

export function Tabs<T extends string>(props: {
  value: T;
  items: Array<{ value: T; label: string; testID?: string }>;
  onChange: (value: T) => void;
  accessibilityLabel?: string;
  class?: string;
}) {
  return (
    <View
      role="tablist"
      accessibilityLabel={props.accessibilityLabel}
      class={`flex-row flex-wrap gap-1 ${props.class ?? ""}`}
    >
      <Each of={props.items} key={(item) => item.value}>
        {(item) => (
          <Button
            testID={item().testID ?? `news-tab-${item().value}`}
            variant={props.value === item().value ? "primary" : "ghost"}
            selected={props.value === item().value}
            accessibilityLabel={item().label}
            onPress={() => props.onChange(item().value)}
          >
            {item().label}
          </Button>
        )}
      </Each>
    </View>
  );
}
