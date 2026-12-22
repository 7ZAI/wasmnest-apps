/**
 * 表单控件层（对照 Tauri `.vision-field` / `.vision-input` / `.vision-choice` /
 * `.vision-switch-row`）。
 *
 * 字段：12px muted 标签 + 38px 高输入框（13px 字号、8px 圆角、input 描边）+
 * 12px 提示行；模式选择是 190px 自适应单选卡片栅格；启用 / 清除密钥是 18px
 * 方形复选行（对应 Tauri 原生 checkbox，而非开关）。
 */
import type { JSX } from 'nsh'
import { Text, View } from 'nsh'
import {
  Checkbox as BaseCheckbox,
  Input,
  Radio,
  RadioGroup,
  Select,
  type InputProps,
} from 'nsh/base'

export function Field(props: {
  label: string
  value: string
  onChange: (value: string) => void
  placeholder?: string
  hint?: string
  error?: string | null
  multiline?: boolean
  masked?: boolean
  disabled?: boolean
  testID?: string
  keyboardType?: InputProps['keyboardType']
  autoComplete?: InputProps['autoComplete']
  returnKeyType?: InputProps['returnKeyType']
  onSubmit?: () => void
}) {
  const message = () => props.error ?? props.hint
  return (
    <View class="min-w-0 gap-1">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Input
        testID={props.testID}
        value={props.value}
        onChange={(event) => props.onChange(event.value)}
        onSubmit={() => props.onSubmit?.()}
        placeholder={props.placeholder}
        multiline={props.multiline}
        masked={props.masked}
        disabled={props.disabled}
        accessibilityLabel={props.label}
        accessibilityState={{ invalid: !!props.error }}
        keyboardType={props.keyboardType}
        autoComplete={props.autoComplete}
        returnKeyType={props.returnKeyType}
        class={`w-full rounded-(--radius-button) border px-2.5 py-[7px] text-[13px] text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 disabled:opacity-50 ${
          props.multiline ? 'min-h-[72px]' : 'min-h-[38px]'
        } ${props.error ? 'border-danger-ink bg-danger-light' : 'border-input bg-card'}`}
      />
      {message() ? (
        <Text
          testID={props.testID ? `${props.testID}-hint` : undefined}
          class={`text-xs leading-relaxed ${props.error ? 'text-danger-ink' : 'text-muted-foreground'}`}
        >
          {message()}
        </Text>
      ) : null}
    </View>
  )
}

export function SelectField(props: {
  label: string
  value: string
  items: Array<{ value: string; title: string }>
  onChange: (value: string) => void
  disabled?: boolean
  testID: string
  triggerTestID?: string
}) {
  const selectedTitle = () => {
    const found = props.items.find((item) => item.value === props.value)
    return found ? found.title : ''
  }
  return (
    <View class="min-w-0 gap-1">
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Select
        testID={props.testID}
        accessibilityLabel={props.label}
        items={props.items}
        value={props.value}
        disabled={props.disabled}
        onChange={(event) => {
          if (typeof event.value === 'string') props.onChange(event.value)
        }}
        trigger={
          <View
            testID={props.triggerTestID ?? `${props.testID}-trigger`}
            class={`min-h-[38px] w-full flex-row items-center justify-between gap-2 rounded-(--radius-button) border border-input bg-card px-2.5 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/20 ${
              props.disabled ? 'opacity-50' : ''
            }`}
          >
            <Text class="flex-1 text-[13px] text-foreground">{selectedTitle()}</Text>
            <View
              class="h-1.5 w-1.5 rotate-45 border-r-2 border-b-2 border-muted-foreground"
              accessibilityElementsHidden
            />
          </View>
        }
        popupClass="min-w-56 rounded-(--radius-button) border border-border bg-popover p-1 shadow-lg"
        listClass="max-h-64"
        itemClass="rounded-(--radius-button) px-3 py-2 text-[13px] text-foreground hover:bg-secondary focus:bg-secondary selected:bg-secondary"
      />
    </View>
  )
}

/** 单选卡片组（对齐 Tauri `.vision-choice`：auto-fit 190px、选中 primary 描边 + primary-light 底）。 */
export function ChoiceGroup(props: {
  value: string
  items: Array<{ value: string; label: string; testID?: string }>
  onChange: (value: string) => void
  ariaLabel: string
  disabled?: boolean
}) {
  return (
    <RadioGroup
      axis="horizontal"
      accessibilityLabel={props.ariaLabel}
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
        gap: 8,
      }}
    >
      <Each of={props.items} key={(item) => item.value}>
        {(item) => (
          <Radio
            testID={item().testID}
            checked={props.value === item().value}
            disabled={props.disabled}
            onChange={() => props.onChange(item().value)}
            class="group flex-row items-start gap-2 rounded-(--radius-button) border border-border bg-card px-2.5 py-[9px] transition-colors duration-150 ease-out checked:border-primary checked:bg-(--primary-light) focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none"
          >
            <View class="mt-[3px] h-4 w-4 items-center justify-center rounded-full border border-(--border-strong) bg-card group-checked:border-primary">
              <View
                class="h-2 w-2 rounded-full bg-primary opacity-0 group-checked:opacity-100"
                accessibilityElementsHidden
              />
            </View>
            <Text class="flex-1 text-[13px] leading-relaxed text-foreground">
              {item().label}
            </Text>
          </Radio>
        )}
      </Each>
    </RadioGroup>
  )
}

/** 复选行（对齐 Tauri `.vision-switch-row`：18px 方形复选 + 标签）。 */
export function CheckboxRow(props: {
  checked: boolean
  onChange: (checked: boolean) => void
  children?: JSX.Element | string
  disabled?: boolean
  muted?: boolean
  testID?: string
}) {
  return (
    <BaseCheckbox
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      onChange={(event) => props.onChange(event.checked)}
      accessibilityLabel={typeof props.children === 'string' ? props.children : undefined}
      indicatorClass="h-[18px] w-[18px] items-center justify-center rounded-[4px] border border-(--border-strong) bg-card transition-colors duration-150 ease-out checked:border-primary checked:bg-primary motion-reduce:transition-none"
      indicator={
        props.checked ? (
          <View
            class="h-2.5 w-1.5 rotate-45 border-r-2 border-b-2 border-primary-foreground"
            accessibilityElementsHidden
          />
        ) : null
      }
      class="flex-row items-center gap-2.5 self-start rounded-(--radius-button) focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
    >
      <Text class={props.muted ? 'text-xs text-muted-foreground' : 'text-sm text-foreground'}>
        {props.children}
      </Text>
    </BaseCheckbox>
  )
}
