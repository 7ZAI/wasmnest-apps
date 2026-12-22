import type { JSX } from 'nsh'
import { View } from 'nsh'
import { providerLabel, readinessLabelKey, readinessTone } from '../labels'
import type { Provider } from '../types'
import type { VisionStore } from '../store'
import { Card, CheckboxRow, Field, Hint, Notice, SectionHeader, SelectField, Tag } from '../ui'

export function RemoteCard(props: {
  store: VisionStore
  mobile?: boolean
  actions?: JSX.Element | null
}) {
  const store = props.store
  const t = store.t
  const readiness = () => store.remoteReadiness()
  const providerItems = () =>
    store.providerOptions().map((item) => ({
      value: item.id,
      title: providerLabel(t, item.id),
    }))
  const probeLine = () => {
    const probe = store.remoteProbe()
    if (!probe || !probe.model) return null
    return `${probe.model} · ${probe.endpoint ?? ''}`
  }
  const maxTokensTooHigh = () => {
    const value = Number.parseInt(store.form().maxTokens.trim(), 10)
    return Number.isFinite(value) && value > store.limits().maxMaxTokens
  }
  return (
    <Card testID="vision-remote-card">
      <SectionHeader
        title={t('remote')}
        hint={t('remoteHint')}
        aside={
          <Tag
            testID="vision-readiness"
            tone={readinessTone(readiness())}
            label={t(readinessLabelKey(readiness()))}
          />
        }
      />
      <CheckboxRow
        testID="vision-remote-enabled"
        checked={store.form().remoteEnabled}
        onChange={(checked) => store.updateForm({ remoteEnabled: checked })}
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
        <SelectField
          label={t('provider')}
          testID="vision-provider"
          triggerTestID="vision-provider-trigger"
          value={store.form().provider}
          items={providerItems()}
          disabled={store.saving()}
          onChange={(value) => store.selectProvider(value as Provider)}
        />
        <Field
          label={t('maxTokens')}
          value={store.form().maxTokens}
          onChange={(value) => store.updateForm({ maxTokens: value })}
          placeholder={String(store.limits().minMaxTokens)}
          hint={t('maxTokensHint')}
          testID="vision-max-tokens"
        />
      </View>
      <View
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))',
          gap: 12,
          alignItems: 'start',
        }}
      >
        <Field
          label={t('endpoint')}
          value={store.form().endpoint}
          onChange={(value) => store.updateForm({ endpoint: value })}
          placeholder={store.placeholders().endpoint}
          hint={t('endpointHint')}
          testID="vision-endpoint"
        />
        <Field
          label={t('remoteModel')}
          value={store.form().remoteModel}
          onChange={(value) => store.updateForm({ remoteModel: value })}
          placeholder={store.placeholders().model}
          hint={t('remoteModelHint')}
          testID="vision-model"
        />
      </View>
      <Field
        label={t('apiKey')}
        value={store.form().apiKey}
        onChange={(value) => store.updateForm({ apiKey: value })}
        placeholder={store.hasRemoteKey() ? t('apiKeySet') : t('apiKeyHint')}
        masked
        disabled={store.form().clearApiKey}
        testID="vision-api-key"
      />
      <If when={store.hasRemoteKey()}>
        <CheckboxRow
          muted
          testID="vision-clear-api-key"
          checked={store.form().clearApiKey}
          onChange={(checked) => store.updateForm({ clearApiKey: checked })}
        >
          {t('apiKeyClear')}
        </CheckboxRow>
      </If>
      <If when={props.mobile === true && readiness() === 'credential-unreadable'}>
        <Notice
          tone="error"
          testID="vision-credential-unreadable"
          title={t('readinessCredentialUnreadable')}
        />
      </If>
      {props.actions ?? null}
      <If when={props.mobile === true && !!probeLine()}>
        <Hint testID="vision-probe-endpoint">{probeLine() ?? ''}</Hint>
      </If>
      <If when={props.mobile !== true && maxTokensTooHigh()}>
        <Hint testID="vision-max-tokens-warning">{t('maxTokensHint')}</Hint>
      </If>
    </Card>
  )
}
