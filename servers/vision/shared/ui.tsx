/**
 * Vision 自有 styled 控件层（只包装 `nsh/base` 语义组件，消费语义 token）。
 * 页面只组合这里的组件，不直接使用 `nsh/base` 控件或裸色值。
 */
import type { JSX } from 'nsh'
import { Text, View } from 'nsh'
import {
  Button as BaseButton,
  Input,
  Select,
  Switch as BaseSwitch,
  Toggle,
  ToggleGroup,
  type InputProps,
} from 'nsh/base'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'
export type ButtonSize = 'sm' | 'md'

const buttonVariant: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-primary-foreground hover:bg-primary/90',
  secondary: 'bg-secondary text-secondary-foreground hover:bg-accent',
  ghost: 'bg-transparent text-foreground hover:bg-muted',
  danger: 'bg-transparent text-destructive border-destructive/50 hover:bg-danger-light',
}

const buttonSize: Record<ButtonSize, string> = {
  sm: 'min-h-7 rounded-(--radius) px-2.5 py-1',
  md: 'min-h-9 rounded-(--radius) px-3.5 py-1.5',
}

export function Button(props: {
  children?: JSX.Element | string
  onPress?: () => void
  variant?: ButtonVariant
  size?: ButtonSize
  disabled?: boolean
  busy?: boolean
  testID?: string
  accessibilityLabel?: string
  class?: string
}) {
  const variant = buttonVariant[props.variant ?? 'secondary']
  const size = buttonSize[props.size ?? 'md']
  const content =
    typeof props.children === 'string' ? (
      <Text class="text-sm font-medium">{props.children}</Text>
    ) : (
      props.children
    )
  return (
    <BaseButton
      testID={props.testID}
      accessibilityLabel={props.accessibilityLabel}
      disabled={props.disabled}
      busy={props.busy}
      onPress={props.onPress}
      class={`flex-row items-center justify-center gap-1.5 border transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background motion-reduce:transition-none ${
        props.disabled ? 'opacity-40' : 'active:scale-95 motion-reduce:active:scale-100'
      } ${variant} ${size} ${props.class ?? ''}`}
    >
      {content}
    </BaseButton>
  )
}

export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`w-full gap-3 rounded-(--radius) border border-border bg-card p-4 ${props.class ?? ''}`}
    >
      {props.children}
    </View>
  )
}

export function SectionHeader(props: {
  title: string
  hint?: string
  aside?: JSX.Element
  testID?: string
}) {
  return (
    <View class="flex-row items-start justify-between gap-3" testID={props.testID}>
      <View class="flex-1 gap-1">
        <Text role="header" class="text-base font-semibold text-foreground">
          {props.title}
        </Text>
        {props.hint ? (
          <Text class="text-xs leading-relaxed text-muted-foreground">{props.hint}</Text>
        ) : null}
      </View>
      {props.aside ?? null}
    </View>
  )
}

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
    <View class="gap-1.5">
      <Text class="text-xs font-medium text-muted-foreground">{props.label}</Text>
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
        class={`w-full rounded-(--radius) border bg-background px-3 text-sm text-foreground placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50 ${
          props.multiline ? 'min-h-20 py-2' : 'h-9 py-1.5'
        } ${props.error ? 'border-destructive' : 'border-input'}`}
      />
      {message() ? (
        <Text
          testID={props.testID ? `${props.testID}-hint` : undefined}
          class={`text-xs leading-relaxed ${props.error ? 'text-destructive' : 'text-muted-foreground'}`}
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
    <View class="gap-1.5">
      <Text class="text-xs font-medium text-muted-foreground">{props.label}</Text>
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
            class={`h-9 w-full flex-row items-center justify-between gap-2 rounded-(--radius) border border-input bg-background px-3 focus-visible:ring-2 focus-visible:ring-ring ${
              props.disabled ? 'opacity-50' : ''
            }`}
          >
            <Text class="flex-1 text-sm text-foreground">{selectedTitle()}</Text>
            <View class="h-1.5 w-1.5 rotate-45 border-r-2 border-b-2 border-muted-foreground" accessibilityElementsHidden />
          </View>
        }
        popupClass="min-w-56 rounded-(--radius) border border-border bg-popover p-1 shadow-lg"
        listClass="max-h-64"
        itemClass="rounded-(--radius) px-3 py-2 text-sm text-foreground hover:bg-secondary focus:bg-secondary selected:bg-secondary"
      />
    </View>
  )
}

export function Segmented(props: {
  value: string
  items: Array<{ value: string; label: string; testID?: string }>
  onChange: (value: string) => void
  ariaLabel: string
  disabled?: boolean
}) {
  return (
    <ToggleGroup
      axis="horizontal"
      accessibilityLabel={props.ariaLabel}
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
            class="flex-1 flex-row items-center justify-center rounded-(--radius) px-3 py-1.5 transition-colors duration-150 ease-out hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-card aria-pressed:shadow-sm motion-reduce:transition-none"
          >
            <Text class="text-sm font-medium text-foreground">{item().label}</Text>
          </Toggle>
        )}
      </Each>
    </ToggleGroup>
  )
}

export function Switch(props: {
  checked: boolean
  onChange: (checked: boolean) => void
  children?: JSX.Element | string
  disabled?: boolean
  testID?: string
}) {
  return (
    <BaseSwitch
      testID={props.testID}
      checked={props.checked}
      disabled={props.disabled}
      onChange={(event) => props.onChange(event.checked)}
      accessibilityLabel={typeof props.children === 'string' ? props.children : undefined}
      trackClass="h-5 w-9 items-center rounded-full border border-input bg-muted transition-colors duration-150 ease-out checked:border-primary checked:bg-primary disabled:opacity-40 motion-reduce:transition-none"
      thumbClass="h-4 w-4 rounded-full border border-border bg-background shadow-sm transition-transform duration-150 ease-out checked:translate-x-4 motion-reduce:transition-none"
      class="flex-row items-center gap-2 rounded-(--radius) px-1 py-1.5 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Text class="text-sm text-foreground">{props.children}</Text>
    </BaseSwitch>
  )
}

export type TagTone = 'ok' | 'warn' | 'bad' | 'muted' | 'info'

const tagTone: Record<TagTone, string> = {
  ok: 'bg-success-light text-success-ink',
  warn: 'bg-warning-light text-warning-ink',
  bad: 'bg-danger-light text-danger-ink',
  info: 'bg-info-light text-info-ink',
  muted: 'bg-muted text-muted-foreground',
}

export function Tag(props: { tone: TagTone; label: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`flex-row items-center gap-1.5 rounded-full px-2 py-0.5 transition-colors duration-150 ease-out motion-reduce:transition-none ${tagTone[props.tone]}`}
    >
      <Text class="text-xs font-medium">{props.label}</Text>
    </View>
  )
}

export function MetaItem(props: {
  label: string
  children?: JSX.Element | string
  mono?: boolean
  testID?: string
  class?: string
}) {
  return (
    <View class={`min-w-0 gap-0.5 ${props.class ?? ''}`}>
      <Text class="text-xs text-muted-foreground">{props.label}</Text>
      <Text
        testID={props.testID}
        class={`text-sm text-foreground ${props.mono ? 'font-mono text-xs' : ''}`}
      >
        {props.children}
      </Text>
    </View>
  )
}

export type NoticeTone = 'error' | 'success' | 'warning' | 'info'

const noticeTone: Record<NoticeTone, string> = {
  error: 'border-destructive/40 bg-danger-light text-danger-ink',
  success: 'border-success/30 bg-success-light text-success-ink',
  warning: 'border-warning/40 bg-warning-light text-warning-ink',
  info: 'border-info/30 bg-info-light text-info-ink',
}

export function Notice(props: {
  tone: NoticeTone
  title: string
  detail?: string
  testID?: string
}) {
  return (
    <View
      testID={props.testID}
      role={props.tone === 'error' ? 'alert' : undefined}
      class={`w-full gap-1 rounded-(--radius) border p-3 ${noticeTone[props.tone]}`}
    >
      <Text class="text-sm font-medium">{props.title}</Text>
      {props.detail ? (
        <Text class="text-xs leading-relaxed opacity-90">{props.detail}</Text>
      ) : null}
    </View>
  )
}

export function EmptyState(props: { title: string; hint?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class="items-center gap-1.5 rounded-(--radius) border border-dashed border-border bg-background p-5"
    >
      <Text class="text-sm font-medium text-foreground">{props.title}</Text>
      {props.hint ? (
        <Text class="max-w-md text-center text-xs text-muted-foreground">{props.hint}</Text>
      ) : null}
    </View>
  )
}

export function Hint(props: {
  children?: JSX.Element | string
  tone?: NoticeTone
  testID?: string
}) {
  const tone =
    props.tone === 'error'
      ? 'text-danger-ink'
      : props.tone === 'warning'
        ? 'text-warning-ink'
        : props.tone === 'success'
          ? 'text-success-ink'
          : 'text-muted-foreground'
  return (
    <Text testID={props.testID} class={`text-xs leading-relaxed ${tone}`}>
      {props.children}
    </Text>
  )
}

export function Divider() {
  return <View class="h-px w-full bg-border" accessibilityElementsHidden />
}
