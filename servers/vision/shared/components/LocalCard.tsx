import { View } from 'nsh'
import type { VisionStore } from '../store'
import { Card, CheckboxRow, Field, SectionHeader, Tag } from '../ui'

export function LocalCard(props: { store: VisionStore }) {
  const store = props.store
  const t = store.t
  const localReady = () => store.localProbe()?.available === true
  return (
    <Card testID="vision-local-card">
      <SectionHeader
        title={t('local')}
        hint={t('localHint')}
        aside={
          <Tag
            testID="vision-local-badge"
            tone={localReady() ? 'ok' : 'muted'}
            label={t(localReady() ? 'localReady' : 'localNotReady')}
          />
        }
      />
      <CheckboxRow
        testID="vision-local-enabled"
        checked={store.form().localEnabled}
        onChange={(checked) => store.updateForm({ localEnabled: checked })}
      >
        {t('enabled')}
      </CheckboxRow>
      <View
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: 12,
          alignItems: 'start',
        }}
      >
        <Field
          label={t('localEndpoint')}
          value={store.form().localEndpoint}
          onChange={(value) => store.updateForm({ localEndpoint: value })}
          placeholder="http://127.0.0.1:11434/api/chat"
          hint={t('localEndpointHint')}
          testID="vision-local-endpoint"
        />
        <Field
          label={t('localModel')}
          value={store.form().localModel}
          onChange={(value) => store.updateForm({ localModel: value })}
          placeholder="qwen2.5vl:7b"
          hint={t('localModelHint')}
          testID="vision-local-model"
        />
      </View>
      <Field
        label={t('localKey')}
        value={store.form().localApiKey}
        onChange={(value) => store.updateForm({ localApiKey: value })}
        placeholder={store.hasLocalKey() ? t('localKeySet') : t('localKeyHint')}
        masked
        disabled={store.form().clearLocalKey}
        testID="vision-local-key"
      />
      <If when={store.hasLocalKey()}>
        <CheckboxRow
          muted
          testID="vision-clear-local-key"
          checked={store.form().clearLocalKey}
          onChange={(checked) => store.updateForm({ clearLocalKey: checked })}
        >
          {t('localKeyClear')}
        </CheckboxRow>
      </If>
    </Card>
  )
}
