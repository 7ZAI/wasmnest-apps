import { cleanup, platform, Scroll, Text, View, windowSize } from 'nsh'
import { createHostBridge } from '../../../shared/nsh-sdk/index'
import { LocalCard } from './components/LocalCard'
import { ModeCard } from './components/ModeCard'
import { RecordsCard } from './components/RecordsCard'
import { RemoteCard } from './components/RemoteCard'
import { TestCard } from './components/TestCard'
import { errorKeyOf } from './errors'
import { normalizeLocale } from './i18n'
import { formErrorKey } from './labels'
import { createVisionStore } from './store'
import { Button, Card, Hint, Notice, SectionHeader } from './ui'

function isMobilePlatform(value: string): boolean {
  return value === 'android' || value === 'ios' || value === 'mobile'
}

/** Root surface shared by the desktop and mobile NSH hosts. */
export function VisionApp() {
  const bridge = createHostBridge()
  const mobile = !platform.desktop || isMobilePlatform(bridge.params.platform)
  const store = createVisionStore(bridge, { mobile })
  const t = store.t
  const wide = () => platform.desktop && windowSize().width >= 900

  bridge.onLocaleChange((value) => store.locale.set(normalizeLocale(value)))
  bridge.onThemeChange((theme) => store.theme.set(theme))
  bridge.onBackRequest((requestId) => {
    void bridge.backResult(requestId, false)
  })
  bridge.reportRoute('/')
  store.start()
  cleanup(() => store.stop())

  const errorTitle = () =>
    store.error() ? t(errorKeyOf(store.error()) ?? 'errorProviderError') : ''
  const errorDetail = () => store.error()?.message ?? ''
  const formErrorText = () => {
    const key = formErrorKey(store.formError())
    return key ? t(key) : null
  }

  return (
    <View class="flex-1 bg-background" testID="vision-page">
      <Scroll
        class="flex-1"
        contentClass={`items-center ${wide() ? 'gap-5 p-6' : 'gap-4 p-3'}`}
      >
        <View class={`w-full gap-4 ${wide() ? 'max-w-5xl' : ''}`}>
          <View class="flex-row items-start justify-between gap-3">
            <View class="flex-1 gap-1">
              <Text role="header" class="text-xl font-semibold text-foreground">
                {t('title')}
              </Text>
              <Text class="text-sm text-muted-foreground">{t('subtitle')}</Text>
            </View>
            <Button
              size="sm"
              testID="vision-refresh"
              disabled={store.loading()}
              busy={store.loading()}
              onPress={() => {
                void store.load()
              }}
            >
              {t('refresh')}
            </Button>
          </View>

          <If when={!!store.error()}>
            <Notice
              tone="error"
              testID="vision-error"
              title={errorTitle()}
              detail={errorDetail()}
            />
          </If>
          <If when={!store.error() && store.saved()}>
            <Notice tone="success" testID="vision-saved" title={t('saved')} />
          </If>
          <If when={!!formErrorText()}>
            <Notice
              tone="error"
              testID="vision-form-error"
              title={formErrorText() ?? ''}
            />
          </If>
          <If when={mobile && !!store.cryptoInitError()}>
            <Notice
              tone="error"
              testID="vision-crypto-error"
              title={t('errorInternal')}
              detail={store.cryptoInitError() ?? ''}
            />
          </If>
          <If when={mobile && !store.credentialKeyPersisted() && !store.cryptoInitError()}>
            <Hint testID="vision-key-session-only">{t('credentialKeySessionOnly')}</Hint>
          </If>

          <If when={mobile}>
            <Card testID="vision-local-unavailable">
              <SectionHeader
                title={t('localUnavailableTitle')}
                hint={t('localUnavailableBody')}
              />
            </Card>
          </If>

          <If when={!mobile}>
            <ModeCard store={store} />
          </If>

          <If when={!mobile}>
            <View class={wide() ? 'flex-row items-start gap-4' : 'gap-4'}>
              <LocalCard store={store} />
              <RemoteCard store={store} />
            </View>
          </If>
          <If when={mobile}>
            <RemoteCard store={store} />
          </If>

          <View class="flex-row flex-wrap items-center gap-2">
            <Button
              variant="primary"
              testID="vision-save"
              disabled={store.saving()}
              busy={store.saving()}
              onPress={() => {
                void store.save()
              }}
            >
              {store.saving() ? t('saving') : t('save')}
            </Button>
            <Button
              testID="vision-probe"
              disabled={store.probing()}
              busy={store.probing()}
              onPress={() => {
                void store.probe()
              }}
            >
              {store.probing() ? t('probing') : t('probe')}
            </Button>
          </View>

          <TestCard store={store} />
          <RecordsCard store={store} />
        </View>
      </Scroll>
    </View>
  )
}
