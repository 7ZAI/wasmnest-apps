import { Text, View } from 'nsh'
import { formatBytes } from '../format'
import { providerLabel } from '../labels'
import type { VisionStore } from '../store'
import { Button, Card, Field, Hint, SectionHeader } from '../ui'

export function TestCard(props: { store: VisionStore }) {
  const store = props.store
  const t = store.t
  const image = () => store.image()
  const result = () => store.result()
  return (
    <Card testID="vision-test-card">
      <SectionHeader title={t('testTitle')} hint={t('testHint')} />

      <View class="gap-2 rounded-(--radius) border border-dashed border-border bg-background p-3">
        <If
          when={!!image()}
          else={<Hint testID="vision-no-image">{t('noImage')}</Hint>}
        >
          <Hint testID="vision-image-info">
            {t('imageSelected', {
              mime: image()?.mime ?? '',
              size: formatBytes(image()?.bytes ?? 0),
            })}
          </Hint>
        </If>
        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            testID="vision-pick-image"
            size="sm"
            disabled={store.picking()}
            busy={store.picking()}
            onPress={() => {
              void store.pickImage()
            }}
          >
            {store.picking()
              ? t('picking')
              : image()
                ? t('changeImage')
                : t('pickImage')}
          </Button>
          <If when={!!image()}>
            <Button
              testID="vision-clear-image"
              size="sm"
              variant="ghost"
              onPress={() => store.clearImage()}
            >
              {t('clearImage')}
            </Button>
          </If>
        </View>
        <Hint>{t('imageHint')}</Hint>
      </View>

      <Field
        label={t('prompt')}
        value={store.prompt()}
        onChange={store.prompt.set}
        placeholder={t('promptPlaceholder')}
        hint={t('promptHint')}
        multiline
        testID="vision-prompt"
      />

      <View class="flex-row flex-wrap items-center gap-2">
        <Button
          variant="primary"
          testID="vision-recognize"
          disabled={store.busy() || !image()}
          busy={store.busy()}
          onPress={() => {
            void store.recognize()
          }}
        >
          {store.busy() ? t('recognizing') : t('recognize')}
        </Button>
      </View>

      <View class="gap-2 border-t border-border pt-3">
        <Text role="header" class="text-sm font-semibold text-foreground">
          {t('result')}
        </Text>
        <If
          when={!!result()}
          else={<Hint testID="vision-result-empty">{t('resultEmpty')}</Hint>}
        >
          <Hint testID="vision-result-meta">
            {t('resultMeta', {
              channel: result()?.channel ?? '',
              provider: providerLabel(t, result()?.provider ?? ''),
              model: result()?.model ?? '',
              elapsed: String(result()?.elapsedMs ?? 0),
              size: formatBytes(result()?.imageBytes ?? 0),
            })}
          </Hint>
          <Text
            testID="vision-result"
            class="text-sm leading-relaxed text-foreground"
          >
            {result()?.text ?? ''}
          </Text>
        </If>
      </View>
    </Card>
  )
}
