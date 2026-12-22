import { Image, Text, View } from 'nsh'
import { formatBytes } from '../format'
import { providerLabel } from '../labels'
import type { VisionStore } from '../store'
import { Button, Card, Field, Hint, SectionHeader } from '../ui'

export function TestCard(props: { store: VisionStore }) {
  const store = props.store
  const t = store.t
  const image = () => store.image()
  const result = () => store.result()
  const imageLabel = () =>
    t('imageSelected', {
      mime: image()?.mime ?? '',
      size: formatBytes(image()?.bytes ?? 0),
    })
  return (
    <Card testID="vision-test-card">
      <SectionHeader title={t('testTitle')} hint={t('testHint')} />

      <View class="gap-2 rounded-(--radius-card) border border-dashed border-(--border-strong) bg-background p-3.5">
        <If
          when={!!image()}
          else={<Hint testID="vision-no-image">{t('noImage')}</Hint>}
        >
          <Image
            testID="vision-image-preview"
            src={image()?.dataUrl}
            accessibilityLabel={imageLabel()}
            style={{ maxWidth: '100%', maxHeight: 260, objectFit: 'contain' }}
            class="rounded-(--radius-button) border border-border"
          />
        </If>
        <View class="flex-row flex-wrap items-center gap-2">
          <Button
            testID="vision-pick-image"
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
              onPress={() => store.clearImage()}
            >
              {t('clearImage')}
            </Button>
          </If>
        </View>
        <Hint>{t('imageHint')}</Hint>
        <If when={!!image()}>
          <Hint testID="vision-image-info">{imageLabel()}</Hint>
        </If>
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

      <View class="gap-1.5">
        <Text role="header" class="text-[13px] font-semibold text-foreground">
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
          <View class="min-h-[54px] w-full rounded-(--radius-button) border border-dashed border-(--border-strong) bg-background px-3 py-2.5">
            <Text testID="vision-result" class="text-[13px] leading-relaxed text-foreground">
              {result()?.text ?? ''}
            </Text>
          </View>
        </If>
      </View>
    </Card>
  )
}
