import { signal, Text, View } from 'nsh'
import { formatBytes, formatElapsed, formatTime } from '../format'
import { providerLabel } from '../labels'
import type { RecordEntry } from '../types'
import type { Translate } from '../i18n'
import type { VisionStore } from '../store'
import { Card, Hint, SectionHeader, Tag } from '../ui'

/** Tauri `.vision-records-wrap` 容器查询：≤ 640 时表格改卡片 + 字段标签。 */
const RECORDS_STACK_MAX_WIDTH = 640

const TABLE_COLUMNS =
  'minmax(0, 1.3fr) minmax(0, 0.6fr) minmax(0, 1.05fr) minmax(0, 1.5fr) minmax(0, 0.6fr) minmax(0, 0.6fr) minmax(0, 0.7fr) minmax(0, 0.85fr) minmax(0, 0.85fr)'

function providerText(t: Translate, record: RecordEntry): string {
  return record.provider ? providerLabel(t, record.provider) : '—'
}

function elapsedText(ms: number): string {
  return ms > 0 ? formatElapsed(ms) : '—'
}

function MobileRecord(props: { t: Translate; record: RecordEntry }) {
  const record = () => props.record
  return (
    <View
      testID={`vision-record-${record().id}`}
      class="gap-0.5 rounded-(--radius-button) border border-border bg-background px-2.5 py-2"
    >
      <View class="flex-row items-start justify-between gap-2.5">
        <Text class="text-xs text-muted-foreground">
          {formatTime(record().createdAt, false)}
        </Text>
        <Tag
          testID={`vision-record-status-${record().id}`}
          tone={record().errorKind ? 'bad' : 'muted'}
          label={record().errorKind ?? record().channel}
        />
      </View>
      <Text class="text-xs text-muted-foreground">
        {`${providerText(props.t, record())} · ${record().modelId}`}
      </Text>
      <Text class="text-xs text-muted-foreground">
        {`${formatBytes(record().imageBytes)} · ${record().textChars} ${props.t('recordChars')} · ${elapsedText(record().elapsedMs)}`}
      </Text>
    </View>
  )
}

function DesktopTable(props: {
  t: Translate
  records: RecordEntry[]
  stacked: boolean
  onWidth: (width: number) => void
}) {
  const t = props.t
  const headers = [
    t('recordTime'),
    t('recordChannel'),
    t('recordProvider'),
    t('recordModel'),
    t('recordImage'),
    t('recordChars'),
    t('recordElapsed'),
    t('recordError'),
    t('recordCaller'),
  ]
  const cell = 'px-[9px] py-[7px] text-[11.5px] text-foreground'
  const plainCell = 'min-w-0 flex-1 text-[11.5px] text-foreground'
  const label = 'w-[72px] shrink-0 text-[11px] text-muted-foreground'
  return (
    <View
      class="w-full"
      onLayout={({ bounds }) => {
        const next = bounds.size.width
        if (next > 0) props.onWidth(next)
      }}
    >
      <If when={!props.stacked}>
        <View
          testID="vision-records-header"
          style={{ display: 'grid', gridTemplateColumns: TABLE_COLUMNS }}
        >
          <Each of={headers} key={(text) => text}>
            {(text) => (
              <Text class="px-[9px] pb-1.5 text-left text-[11.5px] font-semibold text-(--text-secondary)">
                {text()}
              </Text>
            )}
          </Each>
        </View>
      </If>
      <Each of={props.records} key={(record) => record.id}>
        {(record) => (
          <View testID={`vision-record-${record().id}`}>
            <If
              when={!props.stacked}
              else={
                <View class="gap-1 rounded-(--radius-button) border border-border bg-background px-2.5 py-2">
                  <View class="flex-row items-start gap-2">
                    <Text class={label}>{t('recordTime')}</Text>
                    <Text class={plainCell}>
                      {formatTime(record().createdAt)}
                    </Text>
                  </View>
                  <View class="flex-row items-start gap-2">
                    <Text class={label}>{t('recordChannel')}</Text>
                    <Text class={plainCell}>
                      {record().channel}
                    </Text>
                  </View>
                  <View class="flex-row items-start gap-2">
                    <Text class={label}>{t('recordProvider')}</Text>
                    <Text class={plainCell}>
                      {providerText(t, record())}
                    </Text>
                  </View>
                  <View class="flex-row items-start gap-2">
                    <Text class={label}>{t('recordModel')}</Text>
                    <Text
                      class={plainCell}
                      style={{ numberOfLines: 1 }}
                    >
                      {record().modelId}
                    </Text>
                  </View>
                  <View class="flex-row items-start gap-2">
                    <Text class={label}>{t('recordImage')}</Text>
                    <Text class={plainCell}>
                      {formatBytes(record().imageBytes)}
                    </Text>
                  </View>
                  <View class="flex-row items-start gap-2">
                    <Text class={label}>{t('recordChars')}</Text>
                    <Text class={plainCell}>
                      {String(record().textChars)}
                    </Text>
                  </View>
                  <View class="flex-row items-start gap-2">
                    <Text class={label}>{t('recordElapsed')}</Text>
                    <Text class={plainCell}>
                      {elapsedText(record().elapsedMs)}
                    </Text>
                  </View>
                  <View class="flex-row items-start gap-2">
                    <Text class={label}>{t('recordError')}</Text>
                    <Text
                      class={`${plainCell} ${record().errorKind ? 'text-danger-ink' : ''}`}
                    >
                      {record().errorKind ?? '—'}
                    </Text>
                  </View>
                  <View class="flex-row items-start gap-2">
                    <Text class={label}>{t('recordCaller')}</Text>
                    <Text class={plainCell}>
                      {record().callerTag ?? '—'}
                    </Text>
                  </View>
                </View>
              }
            >
              <View
                style={{ display: 'grid', gridTemplateColumns: TABLE_COLUMNS }}
                class="border-t border-border hover:bg-background"
              >
                <Text class={cell} style={{ fontVariant: ['tabular-nums'] }}>
                  {formatTime(record().createdAt)}
                </Text>
                <Text class={cell}>{record().channel}</Text>
                <Text class={cell}>{providerText(t, record())}</Text>
                <Text class={cell} style={{ numberOfLines: 1 }}>
                  {record().modelId}
                </Text>
                <Text class={cell} style={{ fontVariant: ['tabular-nums'] }}>
                  {formatBytes(record().imageBytes)}
                </Text>
                <Text class={cell} style={{ fontVariant: ['tabular-nums'] }}>
                  {String(record().textChars)}
                </Text>
                <Text class={cell} style={{ fontVariant: ['tabular-nums'] }}>
                  {elapsedText(record().elapsedMs)}
                </Text>
                <Text class={`${cell} ${record().errorKind ? 'text-danger-ink' : ''}`}>
                  {record().errorKind ?? '—'}
                </Text>
                <Text class={cell}>{record().callerTag ?? '—'}</Text>
              </View>
            </If>
          </View>
        )}
      </Each>
    </View>
  )
}

export function RecordsCard(props: { store: VisionStore; mobile?: boolean }) {
  const store = props.store
  const t = store.t
  const width = signal(0)
  const stacked = () => width() > 0 && width() <= RECORDS_STACK_MAX_WIDTH
  return (
    <Card testID="vision-records-card">
      <SectionHeader title={t('records')} hint={t('recordsHint')} />
      <If when={store.records().length === 0}>
        <Hint testID="vision-records-empty">{t('recordsEmpty')}</Hint>
      </If>
      <If when={store.records().length > 0 && props.mobile === true}>
        <View class="gap-2">
          <Each of={store.records()} key={(record) => record.id}>
            {(record) => <MobileRecord t={t} record={record()} />}
          </Each>
        </View>
      </If>
      <If when={store.records().length > 0 && props.mobile !== true}>
        <DesktopTable
          t={t}
          records={store.records()}
          stacked={stacked()}
          onWidth={(next) => {
            if (next !== width()) width.set(next)
          }}
        />
      </If>
    </Card>
  )
}
