/**
 * Segmented —— 分段单选控件（ui 层包装）
 *
 * 基于 `nsh/base` 的 ToggleGroup + Toggle：键盘焦点、方向键移动、aria-pressed 语义
 * 由 base 提供；本层只给外观。外观与仓内其它 app 的 Segmented 一致（分段容器 +
 * 选中段主色填充），全部走语义 token。
 */
import { Text } from "nsh";
import { Toggle, ToggleGroup } from "nsh/base";

export interface SegmentedItem {
  value: string;
  label: string;
  testID?: string;
}

export function Segmented(props: {
  value: string;
  items: Array<SegmentedItem>;
  onChange: (value: string) => void;
  accessibilityLabel: string;
  disabled?: boolean;
  testID?: string;
}) {
  return (
    <ToggleGroup
      testID={props.testID}
      axis="horizontal"
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      class="flex-row flex-wrap items-center gap-1 rounded-(--radius) border border-border bg-muted p-1"
    >
      <Each of={props.items} key={(item) => item.value}>
        {(item) => (
          <Toggle
            testID={item().testID}
            pressed={props.value === item().value}
            disabled={props.disabled}
            onChange={() => props.onChange(item().value)}
            class="group flex-row items-center justify-center rounded-(--radius) px-2.5 py-1.5 transition-colors duration-150 ease-out hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-primary motion-reduce:transition-none"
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
