import { Text, View } from "nsh"
import { formatBytes, formatElapsed, formatTime } from '../format'
import { providerLabel } from '../labels'
import type { VisionStore } from '../store'
import { Card, Hint, SectionHeader, Tag } from '../ui'

export function RecordsCard(props: { store: VisionStore }) {
  const store = props.store
  const t = store.t
  return (
    <Card testID="vision-records-card">
      <SectionHeader title={t('records')} hint={t('recordsHint')} />
      <If when={store.records().length === 0}>
        <Hint testID="vision-records-empty">{t('recordsEmpty')}</Hint>
      </If>
      <If when={store.records().length > 0}>
        <View class="gap-2">
          <Each of={store.records()} key={(record) => record.id}>
            {(record) => (
              <View
                testID={`vision-record-${record().id}`}
                class="gap-1 rounded-(--radius) border border-border bg-background p-3"
              >
                <View class="flex-row flex-wrap items-center justify-between gap-2">
                  <Text class="text-xs text-muted-foreground">
                    {formatTime(record().createdAt)}
                  </Text>
                  <Tag
                    testID={`vision-record-status-${record().id}`}
                    tone={record().errorKind ? 'bad' : 'muted'}
                    label={record().errorKind ?? record().channel}
                  />
                </View>
                <Text class="text-sm text-foreground">
                  {`${record().provider ? providerLabel(t, record().provider ?? '') : '—'} · ${record().modelId}`}
                </Text>
                <Text class="text-xs text-muted-foreground">
                  {`${formatBytes(record().imageBytes)} · ${record().textChars} ${t('recordChars')} · ${formatElapsed(record().elapsedMs)}${record().callerTag ? ` · ${record().callerTag}` : ''}`}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </If>
    </Card>
  )
}
