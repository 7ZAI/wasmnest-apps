import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Button as BaseButton, Input as BaseInput, NumberInput, Select, Slider, Switch as BaseSwitch, Toggle, ToggleGroup } from "nsh/base"
import { PlusGlyph, MinusGlyph, ChevronGlyph } from "./glyph"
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
  autoFocus?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  trailing?: JSX.Element;
  class?: string;
}) {
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <View class="flex-row items-center gap-2">
        <View
          class={`flex-1 min-h-11 justify-center rounded-(--radius) border border-input bg-background px-2 py-1 focus-within:border-ring ${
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
            autoFocus={props.autoFocus}
            autoCapitalize="none"
            autoCorrect={false}
            submitBehavior={props.onSubmit ? "submit" : undefined}
            accessibilityLabel={props.accessibilityLabel ?? props.label}
            onChange={(event) => props.onChange(event.value)}
            onSubmit={props.onSubmit ? () => props.onSubmit?.() : undefined}
            class="w-full bg-transparent px-1 py-1 text-sm text-foreground"
          />
        </View>
        {props.trailing ?? null}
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
  placeholder?: string;
  size?: "sm" | "md";
  placement?: "top" | "bottom";
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
}) {
  const current = () =>
    props.options.find((option) => option.value === props.value)?.label ?? props.placeholder ?? "";
  const compact = props.size === "sm";
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      {props.label ? <FieldLabel>{props.label}</FieldLabel> : null}
      <Select
        testID={props.testID}
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        value={props.value}
        disabled={props.disabled}
        items={props.options.map((option) => ({ value: option.value, title: option.label }))}
        placement={props.placement ?? "bottom"}
        onChange={(event) => {
          if (typeof event.value === "string") props.onChange(event.value);
        }}
        trigger={
          <View
            testID={props.testID ? `${props.testID}-trigger` : undefined}
            class={`flex-row items-center justify-between gap-2 rounded-(--radius) border border-input bg-background px-3 ${
              compact ? "min-h-9 py-1" : "min-h-11 py-2"
            }`}
          >
            <Text class="text-sm text-foreground">{current()}</Text>
            <ChevronGlyph direction="down" />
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
  touch?: boolean;
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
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
      class={`rounded-(--radius) border border-input bg-background text-sm text-foreground focus-within:border-ring ${
        props.touch ? "min-h-11" : ""
      } ${props.class ?? ""}`}
      inputClass={`flex-1 px-2 py-1 text-sm text-foreground ${props.touch ? "min-h-11" : ""}`}
      decrementButtonClass={`px-2 py-1 hover:bg-muted ${props.touch ? "min-h-11 min-w-11" : ""}`}
      incrementButtonClass={`px-2 py-1 hover:bg-muted ${props.touch ? "min-h-11 min-w-11" : ""}`}
      decrementButton={<MinusGlyph />}
      incrementButton={<PlusGlyph />}
    />
  );
}

export function SliderField(props: {
  label?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  formatValue?: (value: number) => string;
  touch?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  return (
    <View class="gap-1">
      <View class="flex-row items-center justify-between gap-2">
        {props.label ? (
          <Text class="text-xs text-muted-foreground">{props.label}</Text>
        ) : (
          <View />
        )}
        <Text
          class="text-xs tabular-nums text-foreground"
          testID={props.testID ? `${props.testID}-value` : undefined}
        >
          {props.formatValue ? props.formatValue(props.value) : String(props.value)}
        </Text>
      </View>
      <Slider
        testID={props.testID}
        value={props.value}
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        accessibilityLabel={props.accessibilityLabel ?? props.label}
        onChange={(event) => {
          if (typeof event.value === "number") props.onChange(event.value);
        }}
        trackClass={`${props.touch ? "h-11" : "h-8"} justify-center`}
        indicatorClass="h-1.5 rounded-full bg-muted"
        rangeClass="rounded-full bg-primary"
        thumbClass="h-4 w-4 rounded-full border border-border bg-background shadow-sm focus-visible:ring-2 focus-visible:ring-ring"
      />
    </View>
  );
}

export function Segmented(props: {
  value: string;
  items: Array<{ value: string; label: string; testID?: string }>;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  disabled?: boolean;
  touch?: boolean;
  testID?: string;
  class?: string;
}) {
  return (
    <ToggleGroup
      testID={props.testID}
      axis="horizontal"
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      class={`flex-row flex-wrap items-center gap-1 rounded-(--radius) border border-border bg-muted p-1 ${
        props.class ?? ""
      }`}
    >
      <Each of={props.items} key={(item) => item.value}>
        {(item) => (
          <Toggle
            testID={item().testID}
            pressed={props.value === item().value}
            disabled={props.disabled}
            onChange={() => props.onChange(item().value)}
            class={`group flex-row items-center justify-center rounded-(--radius) px-2.5 py-1.5 transition-colors duration-150 ease-out hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary motion-reduce:transition-none ${
              props.touch ? "min-h-11" : ""
            }`}
          >
            <Text class="text-xs font-medium text-muted-foreground group-aria-pressed:text-primary-foreground">
              {item().label}
            </Text>
          </Toggle>
        )}
      </Each>
    </ToggleGroup>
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

/** 工作台分段页签（自绘，禁原生 select） */
export function Tabs(props: {
  value: string;
  items: Array<{ value: string; label: string; count?: number; testID?: string }>;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  testID?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="tablist"
      class="flex-row flex-wrap items-center gap-1 border-b border-border"
    >
      <Each of={props.items} key={(item) => item.value}>
        {(item) => (
          <BaseButton
            testID={item().testID}
            accessibilityLabel={item().label}
            selected={props.value === item().value}
            onPress={() => props.onChange(item().value)}
            class={`flex-row items-center gap-1.5 rounded-t-(--radius) border-b-2 px-3 py-2 transition-colors duration-150 ease-out motion-reduce:transition-none ${
              props.value === item().value
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:bg-muted"
            }`}
          >
            <Text class="text-sm font-medium">{item().label}</Text>
            <If when={(item().count ?? 0) > 0}>
              <Text class="text-xs tabular-nums text-muted-foreground">{String(item().count)}</Text>
            </If>
          </BaseButton>
        )}
      </Each>
    </View>
  );
}
