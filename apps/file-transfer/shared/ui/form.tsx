import { Text, View } from "nsh"
import { Input as BaseInput } from "nsh/base"
import { Button } from "./button"
import { PlusGlyph, MinusGlyph } from "./glyph"
import { Hint } from "./surface"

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
      {props.label ? <Text class="text-xs text-muted-foreground">{props.label}</Text> : null}
      <View
        class={`min-h-10 justify-center rounded-(--radius) border border-input bg-background px-2 py-1 focus-within:border-ring ${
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

export function Segmented<T extends string>(props: {
  options: Array<{ value: T; label: string; testID?: string }>;
  value: T;
  onChange: (value: T) => void;
  testID?: string;
  accessibilityLabel?: string;
}) {
  return (
    <View
      testID={props.testID}
      role="tablist"
      accessibilityLabel={props.accessibilityLabel}
      class="flex-row flex-wrap gap-1 rounded-(--radius) bg-muted p-1"
    >
      <Each of={props.options} key={(option) => option.value}>
        {(option) => (
          <Button
            size="sm"
            variant={props.value === option().value ? "primary" : "ghost"}
            selected={props.value === option().value}
            testID={option().testID}
            accessibilityLabel={option().label}
            onPress={() => props.onChange(option().value)}
          >
            {option().label}
          </Button>
        )}
      </Each>
    </View>
  );
}

export function Stepper(props: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  testID?: string;
  accessibilityLabel?: string;
}) {
  const step = props.step ?? 1;
  return (
    <View
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      class="flex-row items-center gap-2"
    >
      <Button
        size="sm"
        variant="secondary"
        disabled={props.value <= props.min}
        accessibilityLabel="-"
        onPress={() => props.onChange(Math.max(props.min, props.value - step))}
      >
        <MinusGlyph />
      </Button>
      <View class="min-w-10 items-center rounded-(--radius) bg-muted px-2 py-1">
        <Text testID={props.testID ? `${props.testID}-value` : undefined} class="text-sm font-semibold text-foreground">
          {String(props.value)}
        </Text>
      </View>
      <Button
        size="sm"
        variant="secondary"
        disabled={props.value >= props.max}
        accessibilityLabel="+"
        onPress={() => props.onChange(Math.min(props.max, props.value + step))}
      >
        <PlusGlyph />
      </Button>
    </View>
  );
}
