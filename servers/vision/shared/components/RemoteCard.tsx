import { providerLabel, readinessLabelKey, readinessTone } from '../labels'
import type { Provider } from '../types'
import type { VisionStore } from '../store'
import { Card, Field, Hint, SectionHeader, SelectField, Switch, Tag } from '../ui'

export function RemoteCard(props: { store: VisionStore }) {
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
  return (
    <Card testID="vision-remote-card" class="flex-1">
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
      <Switch
        testID="vision-remote-enabled"
        checked={store.form().remoteEnabled}
        onChange={(checked) => store.updateForm({ remoteEnabled: checked })}
      >
        {t('enabled')}
      </Switch>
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
      <Field
        label={t('maxTokens')}
        value={store.form().maxTokens}
        onChange={(value) => store.updateForm({ maxTokens: value })}
        placeholder={String(store.limits().minMaxTokens)}
        hint={t('maxTokensHint')}
        testID="vision-max-tokens"
      />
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
        <Switch
          testID="vision-clear-api-key"
          checked={store.form().clearApiKey}
          onChange={(checked) => store.updateForm({ clearApiKey: checked })}
        >
          {t('apiKeyClear')}
        </Switch>
      </If>
      <If when={readiness() === 'credential-unreadable'}>
        <Hint tone="error" testID="vision-credential-unreadable">
          {t('readinessCredentialUnreadable')}
        </Hint>
      </If>
      <If when={!!probeLine()}>
        <Hint testID="vision-probe-endpoint">{probeLine() ?? ''}</Hint>
      </If>
    </Card>
  )
}
