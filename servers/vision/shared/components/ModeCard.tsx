import { MODE_OPTIONS } from '../form'
import type { Mode } from '../types'
import type { VisionStore } from '../store'
import { Card, ChoiceGroup, SectionHeader } from '../ui'

export function ModeCard(props: { store: VisionStore }) {
  const store = props.store
  const t = store.t
  const items = () =>
    MODE_OPTIONS.map((option) => ({
      value: option.value,
      label: t(option.labelKey),
      testID: `vision-mode-${option.value}`,
    }))
  return (
    <Card testID="vision-mode-card">
      <SectionHeader title={t('mode')} hint={t('modeHint')} />
      <ChoiceGroup
        ariaLabel={t('mode')}
        value={store.form().mode}
        items={items()}
        onChange={(value) => store.updateForm({ mode: value as Mode })}
      />
    </Card>
  )
}
