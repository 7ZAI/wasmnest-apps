/**
 * 按钮（对照 Tauri `.vision-btn` / `.vision-btn-primary`）。
 *
 * Tauri 版控件高 34、内边距 6/12、按钮圆角（8px）、12px 字号；默认按钮是
 * 卡片底 + border-strong 描边，hover 描边转 primary 并落 bg-hover 洗色；
 * 主按钮为 primary 实底 + 600 字重。颜色 / 圆角只取 theme.json 语义 token。
 */
import type { JSX } from 'nsh'
import { Text } from 'nsh'
import { Button as BaseButton } from 'nsh/base'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'

export type ButtonSize = 'sm' | 'md'

export const buttonVariant: Record<ButtonVariant, string> = {
  primary: 'border border-primary bg-primary text-primary-foreground hover:bg-primary/90',
  secondary:
    'border border-(--border-strong) bg-card text-foreground hover:border-primary hover:bg-(--bg-hover)',
  ghost: 'border border-transparent bg-transparent text-foreground hover:bg-(--bg-hover)',
  danger: 'border border-danger-ink/40 bg-card text-danger-ink hover:bg-(--bg-hover)',
}

export const buttonSize: Record<ButtonSize, string> = {
  sm: 'min-h-7 rounded-(--radius-button) px-2.5 py-1',
  md: 'min-h-[34px] rounded-(--radius-button) px-3 py-1.5',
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
  const label =
    props.variant === 'primary'
      ? 'text-xs font-semibold'
      : 'text-xs font-medium'
  const content =
    typeof props.children === 'string' ? (
      <Text class={label}>{props.children}</Text>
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
      class={`flex-row items-center justify-center gap-1.5 transition-colors duration-150 ease-out focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-55 motion-reduce:transition-none ${
        props.disabled ? '' : 'active:scale-95 motion-reduce:active:scale-100'
      } ${variant} ${size} ${props.class ?? ''}`}
    >
      {content}
    </BaseButton>
  )
}
