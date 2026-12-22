import type { JSX } from "nsh";
import { Text, View } from "nsh";
import { Button as BaseButton, Tab, Tabs as BaseTabs } from "nsh/base";

export interface TabItem {
  id: string;
  label: string;
  count?: number;
  testID?: string;
}

/** App-styled tab bar; selection indicator slides natively. */
export function Tabs(props: {
  items: readonly TabItem[];
  selected: string;
  onSelect: (id: string) => void;
  accessibilityLabel: string;
  testID?: string;
}) {
  return (
    <BaseTabs
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      orientation="horizontal"
      indicatorClass="inset-y-1 rounded-(--radius) bg-card shadow-sm"
      class="flex-row items-center gap-1 rounded-(--radius) border border-border bg-muted p-1"
    >
      <Each of={props.items} key={(item) => item.id}>
        {(item) => (
          <Tab
            testID={item().testID}
            selected={props.selected === item().id}
            onPress={() => props.onSelect(item().id)}
            class="flex-row items-center gap-1.5 rounded-(--radius) px-3 py-1.5 transition-colors duration-150 ease-out hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
          >
            <Text class="text-sm font-medium text-foreground">{item().label}</Text>
            {item().count === undefined ? null : (
              <Text class="text-xs tabular-nums text-muted-foreground">{item().count}</Text>
            )}
          </Tab>
        )}
      </Each>
    </BaseTabs>
  );
}

/** Small label/value pair used in dense metric lists. */
export function KeyValue(props: { label: string; value: string; tone?: "default" | "warning" | "danger" }) {
  const valueTone =
    props.tone === "danger"
      ? "text-danger-ink"
      : props.tone === "warning"
        ? "text-warning-ink"
        : "text-foreground";
  return (
    <View class="min-w-24 flex-1 gap-0.5">
      <Text class={`text-sm font-medium tabular-nums ${valueTone}`}>{props.value}</Text>
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
    </View>
  );
}

export function Hint(props: { children?: JSX.Element | string; tone?: "default" | "warning" | "danger" }) {
  const tone =
    props.tone === "warning"
      ? "text-warning-ink"
      : props.tone === "danger"
        ? "text-danger-ink"
        : "text-muted-foreground";
  return <Text class={`text-xs ${tone}`}>{props.children}</Text>;
}


/** Tauri-style filter pills (`.mn-filter-btn`): bordered pill, active filled primary. */
export function FilterPill(props: {
  label: string;
  count: number;
  active: boolean;
  onPress: () => void;
  testID?: string;
}) {
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.label}
      onPress={props.onPress}
      class={`flex-row items-center gap-1.5 rounded-(--radius-button) border px-2.5 py-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        props.active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-(--border-strong) bg-background text-(--text-secondary) hover:border-primary hover:text-foreground"
      }`}
    >
      <Text class="text-xs leading-[15px]">{props.label}</Text>
      <Text class="text-xs leading-[15px] tabular-nums opacity-80">{props.count}</Text>
    </BaseButton>
  );
}
