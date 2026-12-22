import type { JSX } from "nsh"
import { Text, View } from "nsh"
import { Input as BaseInput, NumberInput, Select, Slider, Switch as BaseSwitch, Toggle, ToggleGroup } from "nsh/base"
import { PlusGlyph, MinusGlyph, ChevronGlyph } from "./glyph"
import { IconButton } from "./button"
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
  /** chip = 输入框内弱化的模型选择器（28px 高、无边框、bg-muted）。 */
  variant?: "default" | "chip";
  placement?: "top" | "bottom";
  testID?: string;
  accessibilityLabel?: string;
  class?: string;
}) {
  const current = () =>
    props.options.find((option) => option.value === props.value)?.label ?? props.placeholder ?? "";
  const compact = props.size === "sm" || props.variant === "chip";
  const chip = props.variant === "chip";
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
            class={
              chip
                ? "flex-row items-center justify-between gap-1.5 rounded-lg border border-transparent bg-muted px-2.5 py-0 hover:bg-accent"
                : `flex-row items-center justify-between gap-2 rounded-(--radius) border border-input bg-background px-3 ${
                    compact ? "min-h-9 py-1" : "min-h-11 py-2"
                  }`
            }
            style={chip ? { minHeight: 28 } : undefined}
          >
            <Text class={chip ? "text-xs text-foreground" : "text-sm text-foreground"}>
              {current()}
            </Text>
            <ChevronGlyph direction="down" class={chip ? "h-1.5 w-1.5" : undefined} />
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

/** 紧凑步进器（设置行右侧：− 数值 ＋，28px 按钮）。 */
export function NumberStepper(props: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  touch?: boolean;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const step = props.step ?? 1;
  const dec = () => props.onChange(Math.max(props.min, props.value - step));
  const inc = () => props.onChange(Math.min(props.max, props.value + step));
  const dims = props.touch ? "h-11 w-11" : "h-7 w-7";
  return (
    <View class="flex-row items-center gap-1.5">
      <IconButton
        size={props.touch ? "md" : "sm"}
        variant="secondary"
        testID={props.testID ? `${props.testID}-decrease` : undefined}
        accessibilityLabel={props.accessibilityLabel ? `${props.accessibilityLabel} −` : "−"}
        disabled={props.value <= props.min}
        onPress={dec}
        class={`rounded-(--radius) border border-input bg-card ${dims} ${props.touch ? "" : "h-7 w-7"}`}
      >
        <MinusGlyph />
      </IconButton>
      <Text
        testID={props.testID}
        class="w-9 text-center text-sm tabular-nums text-foreground"
      >
        {String(props.value)}
      </Text>
      <IconButton
        size={props.touch ? "md" : "sm"}
        variant="secondary"
        testID={props.testID ? `${props.testID}-increase` : undefined}
        accessibilityLabel={props.accessibilityLabel ? `${props.accessibilityLabel} +` : "+"}
        disabled={props.value >= props.max}
        onPress={inc}
        class={`rounded-(--radius) border border-input bg-card ${dims} ${props.touch ? "" : "h-7 w-7"}`}
      >
        <PlusGlyph />
      </IconButton>
    </View>
  );
}

/** 行内滑块（设置行：label 左、滑轨 + 数值右）。 */
export function InlineSlider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  formatValue?: (value: number) => string;
  touch?: boolean;
  testID?: string;
}) {
  return (
    <View class="flex-row items-center justify-between gap-4">
      <Text class="text-sm text-foreground">{props.label}</Text>
      <View class="w-64 shrink-0 flex-row items-center gap-3">
        <Slider
          testID={props.testID}
          value={props.value}
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          accessibilityLabel={props.label}
          onChange={(event) => {
            if (typeof event.value === "number") props.onChange(event.value);
          }}
          trackClass={`${props.touch ? "h-11" : "h-6"} flex-1 justify-center`}
          indicatorClass="h-1 rounded-full bg-muted"
          rangeClass="rounded-full bg-primary"
          thumbClass="h-3.5 w-3.5 rounded-full border-2 border-card bg-primary shadow-sm focus-visible:ring-2 focus-visible:ring-ring"
          class="flex-1"
        />
        <Text
          testID={props.testID ? `${props.testID}-value` : undefined}
          class="w-10 text-right text-sm tabular-nums text-foreground"
        >
          {props.formatValue ? props.formatValue(props.value) : String(props.value)}
        </Text>
      </View>
    </View>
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
        <Text class="text-xs tabular-nums text-foreground" testID={props.testID ? `${props.testID}-value` : undefined}>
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
  class?: string;
}) {
  return (
    <ToggleGroup
      axis="horizontal"
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      class={`flex-row flex-wrap items-center gap-1 rounded-(--radius) border border-border bg-muted p-1 ${props.class ?? ""}`}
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

/** 多行输入（聊天输入框）：Enter 提交、Shift+Enter 换行由 NSH Input 的 submit 语义承载。 */
export function TextArea(props: {
  testID?: string;
  value: string;
  placeholder?: string;
  accessibilityLabel?: string;
  disabled?: boolean;
  onChange: (value: string) => void;
  onSubmit?: () => void;
  class?: string;
}) {
  return (
    <BaseInput
      testID={props.testID}
      value={props.value}
      placeholder={props.placeholder}
      multiline
      submitBehavior="submit"
      accessibilityLabel={props.accessibilityLabel}
      autoCapitalize="none"
      autoCorrect={false}
      disabled={props.disabled}
      onChange={(event) => props.onChange(event.value)}
      onSubmit={props.onSubmit ? () => props.onSubmit?.() : undefined}
      class={props.class ?? "w-full bg-transparent px-1 py-1 text-sm text-foreground"}
    />
  );
}
