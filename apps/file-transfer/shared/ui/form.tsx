import { Text, View } from "nsh"
import { TextFieldCore } from "../../../../shared/ui/form"
import { Button } from "./button"
import { PlusGlyph, MinusGlyph } from "./glyph"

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
    <TextFieldCore
      {...props}
      boxClass="min-h-10 justify-center rounded-(--radius) border border-input bg-background px-2 py-1 focus-within:border-ring"
    />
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
