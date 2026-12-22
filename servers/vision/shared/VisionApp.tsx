import { cleanup, platform, Scroll, Text, View } from 'nsh'
import { createHostBridge } from '../../../shared/nsh-sdk/index'
import { LocalCard } from './components/LocalCard'
import { ModeCard } from './components/ModeCard'
import { RecordsCard } from './components/RecordsCard'
import { RemoteCard } from './components/RemoteCard'
import { TestCard } from './components/TestCard'
import { errorKeyOf } from './errors'
import { normalizeLocale } from './i18n'
import { formErrorKey, readinessLabelKey, readinessTone } from './labels'
import { createVisionStore } from './store'
import { Button, Card, Hint, Notice, SectionHeader, Tag } from './ui'

function isMobilePlatform(value: string): boolean {
  return value === 'android' || value === 'ios' || value === 'mobile'
}

/** Root surface shared by the desktop and mobile NSH hosts. */
export function VisionApp() {
  const bridge = createHostBridge()
  const mobile = !platform.desktop || isMobilePlatform(bridge.params.platform)
  const store = createVisionStore(bridge, { mobile })
  const t = store.t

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
  const readiness = () => store.remoteReadiness()
  const actions = () => (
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
  )

  return (
    <View class="flex-1 bg-background" testID="vision-page">
      <Scroll class="flex-1" contentClass="items-center">
        <View class="w-full max-w-[1180px] gap-4 px-[22px] pt-[22px] pb-10">
          <View class="flex-row items-start justify-between gap-3">
            <View class="min-w-0 flex-1 gap-1">
              <Text
                role="header"
                testID="vision-title"
                class={`${mobile ? 'text-lg' : 'text-xl'} font-semibold text-foreground`}
              >
                {t('title')}
              </Text>
              <Text class="text-xs leading-relaxed text-muted-foreground">{t('subtitle')}</Text>
            </View>
            <If when={mobile}>
              <Tag
                testID="vision-header-readiness"
                tone={readinessTone(readiness())}
                label={t(readinessLabelKey(readiness()))}
              />
            </If>
            <If when={!mobile}>
              <Button
                testID="vision-refresh"
                disabled={store.loading()}
                busy={store.loading()}
                onPress={() => {
                  void store.load()
                }}
              >
                {t('refresh')}
              </Button>
            </If>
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
            <Hint tone="success" testID="vision-saved">
              {t('saved')}
            </Hint>
          </If>
          <If when={!!formErrorText()}>
            <Notice tone="error" testID="vision-form-error" title={formErrorText() ?? ''} />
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
          <If when={mobile}>
            <RemoteCard store={store} mobile actions={actions()} />
          </If>

          <If when={!mobile}>
            <ModeCard store={store} />
          </If>
          <If when={!mobile}>
            <LocalCard store={store} />
          </If>
          <If when={!mobile}>
            <RemoteCard store={store} />
          </If>
          <If when={!mobile}>
            {actions()}
          </If>

          <TestCard store={store} />
          <RecordsCard store={store} mobile={mobile} />
        </View>
      </Scroll>
    </View>
  )
}
