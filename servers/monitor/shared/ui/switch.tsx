import type { JSX } from "nsh";
import { computed, signal, Text, View } from "nsh";
import { NumberInput, Switch as BaseSwitch } from "nsh/base";
import { MinusGlyph, PlusGlyph } from "./glyph";

/** Labeled switch; track and thumb are styled explicitly so the control is visible. */
export function Switch(props: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children?: JSX.Element | string;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      onChange={(event) => props.onChange(event.checked)}
      trackClass="h-5 w-9 items-center rounded-full border transition-colors duration-150 ease-out checked:border-primary checked:bg-primary disabled:opacity-40 motion-reduce:transition-none"
      thumbClass="h-4 w-4 rounded-full border border-border bg-background shadow-sm transition-transform duration-150 ease-out checked:translate-x-4 motion-reduce:transition-none"
      class="flex-row items-center gap-2 rounded-(--radius) px-1 py-1.5 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
    >
      <Text class="text-sm text-foreground">{props.children}</Text>
    </BaseSwitch>
  );
}

/** Numeric field for alert thresholds; commits normalized values on blur / submit. */
export function NumberField(props: {
  label: string;
  value: number | null;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
  step?: number;
  hint?: string;
  testID?: string;
  class?: string;
}) {
  // `edited` is only non-undefined while the user is editing: once committed
  // the field follows `props.value` again (including an external settings reset).
  const edited = signal<number | null | undefined>(undefined);
  const draft = computed<number | null>(() => {
    const pending = edited();
    return pending !== undefined ? pending : props.value;
  });
  const commit = (value: number | null) => {
    props.onChange(value);
    edited.set(undefined);
  };
  return (
    <View class={`gap-1 ${props.class ?? ""}`}>
      <Text class="text-sm text-foreground">{props.label}</Text>
      <View class="rounded-(--radius) border border-input bg-background px-2 py-1 focus-within:border-ring">
        <NumberInput
          testID={props.testID}
          value={draft()}
          min={props.min}
          max={props.max}
          step={props.step ?? 1}
          onChange={(event) => edited.set(event.value)}
          onBlur={() => commit(draft())}
          onSubmit={(event) => {
            edited.set(event.value);
            commit(event.value);
          }}
          class="flex-row items-center gap-1.5"
          inputClass="min-w-16 flex-1 bg-transparent px-1 py-0.5 text-right text-sm tabular-nums text-foreground"
          decrementButtonClass="h-6 w-6 items-center justify-center rounded-(--radius) hover:bg-muted active:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
          incrementButtonClass="h-6 w-6 items-center justify-center rounded-(--radius) hover:bg-muted active:opacity-70 focus-visible:ring-2 focus-visible:ring-ring"
          decrementButton={<MinusGlyph />}
          incrementButton={<PlusGlyph />}
        />
      </View>
      {props.hint ? <Text class="text-xs text-muted-foreground">{props.hint}</Text> : null}
    </View>
  );
}
