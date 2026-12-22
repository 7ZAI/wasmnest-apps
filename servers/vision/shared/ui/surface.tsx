/**
 * 表面组件（对照 Tauri `.vision-card` / `.vision-badge` / `.vision-alert`）。
 *
 * 卡片：bg-card + border-border + 卡片圆角（10px）+ 16/18 内边距；分区标题 14px
 * 600 + 12px muted 说明；标签是 11px 药丸描边徽标；错误条是 danger 40% 描边 +
 * 12px 文案（深色 / 浅色都取自 theme.json 语义 token）。
 */
import type { JSX } from 'nsh'
import { Text, View } from 'nsh'

export function Card(props: { children?: JSX.Element; class?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`w-full gap-2 rounded-(--radius-card) border border-border bg-card px-[18px] py-4 ${props.class ?? ''}`}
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
      <View class="min-w-0 flex-1 gap-1">
        <Text role="header" class="text-sm font-semibold text-foreground">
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

export type TagTone = 'ok' | 'warn' | 'bad' | 'muted' | 'info'

export const tagTone: Record<TagTone, string> = {
  ok: 'border-success/40 text-success-ink',
  warn: 'border-warning/40 text-warning-ink',
  bad: 'border-danger-ink/40 text-danger-ink',
  info: 'border-info/40 text-info-ink',
  muted: 'border-(--border-strong) text-(--text-secondary)',
}

export function Tag(props: { tone: TagTone; label: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class={`flex-row items-center self-start rounded-full border bg-card px-2 py-0.5 transition-colors duration-150 ease-out motion-reduce:transition-none ${tagTone[props.tone]}`}
    >
      <Text class="text-[11px] leading-4">{props.label}</Text>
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

export const noticeTone: Record<NoticeTone, string> = {
  error: 'border-danger-ink/40 bg-danger-light text-danger-ink',
  success: 'border-success/40 bg-success-light text-success-ink',
  warning: 'border-warning/40 bg-warning-light text-warning-ink',
  info: 'border-info/40 bg-info-light text-info-ink',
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
      class={`w-full gap-1 rounded-(--radius-button) border px-3 py-[9px] ${noticeTone[props.tone]}`}
    >
      <Text class="text-xs">{props.title}</Text>
      {props.detail ? (
        <Text class="text-[11px] leading-relaxed opacity-90">{props.detail}</Text>
      ) : null}
    </View>
  )
}

export function EmptyState(props: { title: string; hint?: string; testID?: string }) {
  return (
    <View
      testID={props.testID}
      class="items-center gap-1.5 rounded-(--radius-button) border border-dashed border-border bg-background p-5"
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
