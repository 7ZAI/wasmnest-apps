/**
 * 移动端终端页（B7 专有交互）：整页组合出 Tauri `TerminalView` 的版式——
 * TerminalHeader（返回 / 会话标题 / 连接状态 / 工具入口）、终端输出区、
 * 输入栏（快捷按键 QuickBar + `/` 补全 + 多行输入 + 发送/执行）、以及底部 sheet
 * （终端设置 / 快捷键与自定义命令 / 预设任务 / 帮助 / 更多工具）与新手引导。
 *
 * 只做呈现与本地状态：PTY 字节流、订阅、命令调用由父级 `TerminalPage` 注入；
 * 触控目标 ≥44pt，安全区与键盘避让在根节点处理。
 */
import { cleanup, keyboardFrame, safeArea, signal } from 'nsh'
import type { JSX } from 'nsh'
import { Text, View } from 'nsh'
import type { BedcodeStore } from '../../store'
import {
  BackGlyph,
  BottomSheet,
  Button,
  ChevronGlyph,
  CloseGlyph,
  ConfirmDialog,
  FieldLabel,
  HelpGlyph,
  Hint,
  IconButton,
  KeyboardGlyph,
  MicGlyph,
  MoreGlyph,
  Notice,
  NumberField,
  CopyGlyph,
  Segmented,
  SelectField,
  SettingsGlyph,
  StatusDot,
  StopGlyph,
  TerminalGlyph,
  TextField,
  TrashGlyph,
} from '../../ui'
import type { TerminalSettingsValues } from '../../terminal/settings'
import {
  TERMINAL_FONT_FAMILIES,
  TERMINAL_LINE_HEIGHT_RATIOS,
  computeLineHeight,
} from '../../terminal/settings'
import type { TaskPreset } from '../../tasks/store'
import {
  CUSTOM_COMMANDS_KEY,
  DEFAULT_QUICK_KEYS,
  EXTRA_QUICK_KEYS,
  ONBOARDING_SEEN_KEY,
  addCustomCommand,
  completionCandidates,
  normalizeCustomCommands,
  removeCustomCommand,
  type CustomCommand,
  type QuickKey,
} from './logic'

interface Tone {
  tone: 'ok' | 'warn' | 'bad' | 'idle'
}

export interface MobileTerminalProps {
  store: BedcodeStore
  sessionName: string
  statusLabel: string
  statusTone: Tone['tone']
  live: boolean
  phase: string
  phaseDetail: string
  terminal: JSX.Element
  loadError: string | null
  outputError: string | null
  pullWarning: boolean
  bell: number
  title: string
  connectionLabel: string
  connectionTone: Tone['tone']
  uptimeLabel: string
  settings: TerminalSettingsValues
  onBack: () => void
  onSend: (text: string) => void
  onExecute: (text: string) => void
  onSpecialKey: (key: string) => void
  onStop: () => void
  onCopy: () => void
  onClear: () => void
  onRefresh: () => void
  onOpenTaskQueue: () => void
  onSettingsChange: (patch: Partial<TerminalSettingsValues>) => void
}

export function MobileTerminal(props: MobileTerminalProps) {
  const store = props.store
  const t = store.t
  const bridge = store.bridge

  const inputText = signal('')
  const completionDismissed = signal(false)
  const shortcutsOpen = signal(false)
  const settingsOpen = signal(false)
  const taskPickerOpen = signal(false)
  const helpOpen = signal(false)
  const moreOpen = signal(false)
  const clearConfirm = signal(false)
  const onboardingOpen = signal(false)
  const onboardingBanner = signal(false)
  const onboardingStep = signal(0)
  const customCommands = signal<CustomCommand[]>([])
  const newCommand = signal('')

  const presets = () => store.tasks.presets()
  const pool = () => [...customCommands().map((c) => c.command), ...presets().map((p) => p.prompt)]
  const completionItems = () => completionCandidates(inputText(), pool())
  const showCompletion = () => !completionDismissed() && completionItems().length > 0

  function setInput(value: string): void {
    inputText.set(value)
    completionDismissed.set(false)
  }

  function submit(mode: 'send' | 'execute'): void {
    const text = inputText()
    if (!text.trim()) return
    if (mode === 'send') props.onSend(text)
    else props.onExecute(text)
    inputText.set('')
    completionDismissed.set(true)
  }

  function pressKey(key: string): void {
    props.onSpecialKey(key)
  }

  function selectCompletion(command: string): void {
    inputText.set(command)
    completionDismissed.set(true)
  }

  function openSettings(): void {
    moreOpen.set(false)
    settingsOpen.set(true)
  }

  function openTaskPicker(): void {
    moreOpen.set(false)
    void store.tasks.loadPresets()
    taskPickerOpen.set(true)
  }

  function pickTask(preset: TaskPreset, mode: 'send' | 'execute'): void {
    taskPickerOpen.set(false)
    if (mode === 'send') props.onSend(preset.prompt)
    else props.onExecute(preset.prompt)
  }

  function markOnboardingSeen(): void {
    onboardingBanner.set(false)
    void bridge.storageSet(ONBOARDING_SEEN_KEY, true).catch((e: unknown) => {
      console.warn('[BedCode] onboarding persist failed', e)
    })
  }

  function closeOnboarding(): void {
    onboardingOpen.set(false)
    markOnboardingSeen()
  }

  function addCommand(): void {
    const next = addCustomCommand(customCommands(), newCommand())
    if (next.length === customCommands().length) return
    customCommands.set(next)
    newCommand.set('')
    void bridge.storageSet(CUSTOM_COMMANDS_KEY, next).catch((e: unknown) => {
      console.warn('[BedCode] custom commands save failed', e)
    })
  }

  function deleteCommand(id: string): void {
    const next = removeCustomCommand(customCommands(), id)
    customCommands.set(next)
    void bridge.storageSet(CUSTOM_COMMANDS_KEY, next).catch((e: unknown) => {
      console.warn('[BedCode] custom commands save failed', e)
    })
  }

  function continueOnboarding(): void {
    if (onboardingStep() >= 3) {
      closeOnboarding()
      return
    }
    onboardingStep.set(onboardingStep() + 1)
  }

  queueMicrotask(async () => {
    try {
      const seen = await bridge.storageGet<boolean>(ONBOARDING_SEEN_KEY)
      if (seen !== true) onboardingBanner.set(true)
      const saved = await bridge.storageGet<unknown>(CUSTOM_COMMANDS_KEY)
      customCommands.set(normalizeCustomCommands(saved))
    } catch (e) {
      console.warn('[BedCode] mobile terminal storage load failed', e)
    }
  })

  cleanup(() => {
    // 组件卸载没有额外订阅需要释放；保留清理口供后续扩展。
  })

  const phaseLabel = () => t('terminal.mobilePhase', { phase: props.phase })

  function QuickKeyButton(qk: QuickKey) {
    return (
      <Button
        size="md"
        variant="secondary"
        testID={qk.testID}
        accessibilityLabel={qk.glyph ?? qk.label ?? qk.key}
        onPress={() => pressKey(qk.key)}
        class="min-w-11 px-2"
      >
        {qk.glyph ? <ChevronGlyph direction={qk.glyph} /> : (qk.label ?? qk.key)}
      </Button>
    )
  }

  function OnboardingBanner() {
    return (
      <View
        testID="mobile-onboarding-banner"
        class="mx-3 mt-1 flex-row items-center gap-2 rounded-(--radius) border border-border bg-secondary px-3 py-2"
      >
        <Text class="min-w-0 flex-1 text-xs text-muted-foreground">
          {t('terminal.onboardingPrompt')}
        </Text>
        <Button
          size="sm"
          variant="primary"
          testID="mobile-onboarding-start"
          onPress={() => onboardingOpen.set(true)}
        >
          {t('terminal.onboardingOpen')}
        </Button>
        <IconButton
          size="sm"
          accessibilityLabel={t('terminal.onboardingSkip')}
          testID="mobile-onboarding-dismiss"
          onPress={markOnboardingSeen}
        >
          <CloseMini />
        </IconButton>
      </View>
    )
  }

  return (
    <View
      testID="mobile-terminal-root"
      class="relative min-h-0 flex-1 flex-col bg-background"
      style={{ paddingTop: safeArea().top, paddingBottom: keyboardFrame().height }}
    >
      <View
        testID="mobile-terminal-header"
        class="flex-row items-center gap-1 border-b border-border px-2 py-1"
      >
        <IconButton
          size="md"
          testID="mobile-terminal-back"
          accessibilityLabel={t('app.terminalBack')}
          onPress={props.onBack}
        >
          <BackGlyph />
        </IconButton>
        <View class="min-w-0 flex-1 gap-0.5">
          <View class="flex-row items-center gap-1.5">
            <Text class="min-w-0 truncate font-mono text-sm font-semibold text-foreground">
              {props.sessionName}
            </Text>
            <StatusDot tone={props.statusTone} />
            <Text class="shrink-0 text-xs text-muted-foreground">{props.statusLabel}</Text>
            <If when={props.bell > 0}>
              <Text class="text-xs font-medium text-warning-ink" testID="terminal-bell">
                {t('terminal.bell')}
              </Text>
            </If>
          </View>
          <View class="flex-row flex-wrap items-center gap-1.5">
            <Text class="text-xs text-muted-foreground" testID="terminal-connection-state">
              {props.connectionLabel}
            </Text>
            <Text class="text-xs text-muted-foreground">·</Text>
            <Text
              class="font-mono text-xs tabular-nums text-muted-foreground"
              testID="terminal-uptime"
            >
              {props.uptimeLabel}
            </Text>
          </View>
        </View>
        <IconButton
          size="md"
          testID="terminal-help-open"
          accessibilityLabel={t('terminalHelp.title')}
          onPress={() => helpOpen.set(true)}
        >
          <HelpGlyph />
        </IconButton>
        <IconButton
          size="md"
          testID="terminal-open-tasks"
          accessibilityLabel={t('terminal.tasks')}
          onPress={props.onOpenTaskQueue}
        >
          <TerminalGlyph />
        </IconButton>
        <IconButton
          size="md"
          testID="terminal-settings-open"
          accessibilityLabel={t('session.terminal.settings')}
          onPress={openSettings}
        >
          <SettingsGlyph />
        </IconButton>
        <IconButton
          size="md"
          testID="terminal-more-open"
          accessibilityLabel={t('terminal.moreTools')}
          onPress={() => moreOpen.set(true)}
        >
          <MoreGlyph />
        </IconButton>
      </View>

      <View testID="mobile-terminal-status" class="flex-row flex-wrap items-center gap-2 px-3 py-1">
        <Text class="text-xs text-muted-foreground">{phaseLabel()}</Text>
        <If when={props.phaseDetail !== ''}>
          <Text class="text-xs text-muted-foreground">{props.phaseDetail}</Text>
        </If>
      </View>

      <If when={onboardingBanner()}>
        <OnboardingBanner />
      </If>

      <If when={props.pullWarning}>
        <View class="px-3">
          <Notice tone="warning" testID="terminal-pull-warning">
            {t('terminal.pullWarning')}
          </Notice>
        </View>
      </If>
      <If when={!!props.loadError}>
        <View class="px-3">
          <Notice tone="danger" testID="terminal-error">
            {props.loadError ?? ''}
          </Notice>
        </View>
      </If>
      <If when={!!props.outputError}>
        <View class="px-3">
          <Notice tone="danger" testID="terminal-output-error">
            {props.outputError ?? ''}
          </Notice>
        </View>
      </If>

      <View testID="terminal-surface" class="min-h-0 flex-1 overflow-hidden">
        {props.terminal}
      </View>

      <View
        testID="mobile-terminal-input-bar"
        class="shrink-0 gap-1.5 border-t border-border bg-secondary px-3 pb-2 pt-1"
      >
        <View testID="mobile-quick-bar" class="flex-row flex-wrap gap-1.5">
          <Each of={DEFAULT_QUICK_KEYS} key={(qk) => qk.key}>
            {(qk) => QuickKeyButton(qk())}
          </Each>
          <Each of={customCommands()} key={(cmd) => cmd.id}>
            {(cmd) => (
              <Button
                size="md"
                variant="primary"
                testID={`quick-command-${cmd().id}`}
                accessibilityLabel={cmd().command}
                onPress={() => props.onExecute(cmd().command)}
                class="px-2"
              >
                {cmd().command}
              </Button>
            )}
          </Each>
        </View>

        <If when={showCompletion()}>
          <View
            testID="mobile-completion-panel"
            class="gap-0.5 rounded-(--radius) border border-border bg-card p-1"
          >
            <Each of={completionItems()} key={(cmd) => cmd}>
              {(cmd) => (
                <Button
                  size="md"
                  variant="ghost"
                  justify="start"
                  testID={`mobile-completion-${cmd().replace(/[^a-zA-Z0-9]/g, '_')}`}
                  accessibilityLabel={cmd()}
                  onPress={() => selectCompletion(cmd())}
                  class="w-full"
                >
                  {cmd()}
                </Button>
              )}
            </Each>
          </View>
        </If>

        <TextField
          value={inputText()}
          onChange={setInput}
          onSubmit={() => submit('send')}
          placeholder={t('input.commandPlaceholder')}
          multiline
          accessibilityLabel={t('terminal.inputLabel')}
          testID="mobile-terminal-input"
          class="w-full"
        />

        <View class="flex-row flex-wrap items-center gap-1.5">
          <IconButton
            size="md"
            testID="mobile-terminal-shortcuts"
            accessibilityLabel={t('terminal.toolbarShortcut')}
            onPress={() => shortcutsOpen.set(true)}
          >
            <KeyboardGlyph />
          </IconButton>
          <IconButton
            size="md"
            testID="mobile-terminal-task-picker"
            accessibilityLabel={t('taskPicker.title')}
            onPress={openTaskPicker}
          >
            <TerminalGlyph />
          </IconButton>
          <IconButton
            size="md"
            testID="mobile-terminal-voice"
            accessibilityLabel={t('input.voiceStart')}
            onPress={() => store.showToast(t('terminal.mobileVoiceUnavailable'), 'info')}
          >
            <MicGlyph />
          </IconButton>
          <IconButton
            size="md"
            variant="danger"
            testID="terminal-stop"
            accessibilityLabel={t('project.run.stop')}
            disabled={!props.live}
            onPress={props.onStop}
          >
            <StopGlyph />
          </IconButton>
          <View class="flex-1" />
          <Button
            size="md"
            variant="secondary"
            testID="mobile-terminal-send"
            disabled={!inputText().trim()}
            onPress={() => submit('send')}
          >
            {t('terminal.send')}
          </Button>
          <Button
            size="md"
            variant="primary"
            testID="mobile-terminal-execute"
            disabled={!inputText().trim()}
            onPress={() => submit('execute')}
          >
            {t('terminal.execute')}
          </Button>
        </View>
      </View>

      <If when={settingsOpen()}>
        <MobileTerminalSettingsSheet
          t={t}
          settings={props.settings}
          onChange={props.onSettingsChange}
          onResetOnboarding={() => {
            onboardingStep.set(0)
            onboardingBanner.set(false)
            onboardingOpen.set(true)
            settingsOpen.set(false)
          }}
          onClose={() => settingsOpen.set(false)}
        />
      </If>

      <If when={shortcutsOpen()}>
        <MobileShortcutsSheet
          t={t}
          customCommands={customCommands()}
          newCommand={newCommand()}
          onNewCommandChange={newCommand.set}
          onAdd={addCommand}
          onDelete={deleteCommand}
          onSpecialKey={pressKey}
          onClose={() => shortcutsOpen.set(false)}
        />
      </If>

      <If when={taskPickerOpen()}>
        <MobileTaskPickerSheet
          t={t}
          presets={presets()}
          onSend={(preset) => pickTask(preset, 'send')}
          onExecute={(preset) => pickTask(preset, 'execute')}
          onClose={() => taskPickerOpen.set(false)}
        />
      </If>

      <If when={helpOpen()}>
        <MobileHelpSheet t={t} onClose={() => helpOpen.set(false)} />
      </If>

      <If when={moreOpen()}>
        <MobileMoreSheet
          t={t}
          live={props.live}
          onShortcuts={() => {
            moreOpen.set(false)
            shortcutsOpen.set(true)
          }}
          onTaskPicker={openTaskPicker}
          onCopy={() => {
            moreOpen.set(false)
            props.onCopy()
          }}
          onClear={() => {
            moreOpen.set(false)
            clearConfirm.set(true)
          }}
          onRefresh={() => {
            moreOpen.set(false)
            props.onRefresh()
          }}
          onStop={() => {
            moreOpen.set(false)
            props.onStop()
          }}
          onClose={() => moreOpen.set(false)}
        />
      </If>

      <If when={clearConfirm()}>
        <ConfirmDialog
          title={t('terminal.clearScreen')}
          body={t('terminal.clearScreenConfirm')}
          cancelLabel={t('task.cancel')}
          confirmLabel={t('terminal.clearScreen')}
          testID="mobile-terminal-clear-confirm"
          onClose={() => clearConfirm.set(false)}
          onConfirm={() => {
            clearConfirm.set(false)
            props.onClear()
          }}
        />
      </If>

      <If when={onboardingOpen()}>
        <MobileOnboardingSheet
          t={t}
          step={onboardingStep()}
          onNext={continueOnboarding}
          onSkip={closeOnboarding}
          onClose={closeOnboarding}
        />
      </If>
    </View>
  )
}

function CloseMini() {
  return (
    <View class="h-3.5 w-3.5 items-center justify-center" accessibilityElementsHidden>
      <CloseGlyph />
    </View>
  )
}

function quickKeyContent(qk: QuickKey): JSX.Element | string {
  if (qk.glyph) return <ChevronGlyph direction={qk.glyph} />
  return qk.label ?? qk.key
}

function SheetActionRow(row: {
  label: string
  testID: string
  onPress: () => void
  glyph?: JSX.Element
  disabled?: boolean
  tone?: 'default' | 'danger'
}) {
  return (
    <Button
      size="md"
      variant={row.tone === 'danger' ? 'danger' : 'secondary'}
      justify="start"
      testID={row.testID}
      disabled={row.disabled}
      onPress={row.onPress}
      class="w-full"
    >
      {row.glyph ?? null}
      <Text class="text-sm">{row.label}</Text>
    </Button>
  )
}

function MobileTerminalSettingsSheet(props: {
  t: BedcodeStore['t']
  settings: TerminalSettingsValues
  onChange: (patch: Partial<TerminalSettingsValues>) => void
  onResetOnboarding: () => void
  onClose: () => void
}) {
  const t = props.t
  const settings = () => props.settings
  return (
    <BottomSheet
      title={t('session.terminal.settings')}
      onClose={props.onClose}
      testID="terminal-settings-panel"
      maxHeight={560}
    >
      <View class="gap-4">
        <NumberField
          label={t('session.terminal.fontSize')}
          value={settings().fontSize}
          min={8}
          max={24}
          step={1}
          touch
          testID="terminal-font-size-stepper"
          onChange={(value) => props.onChange({ fontSize: value })}
        />

        <View class="gap-1">
          <FieldLabel>{t('session.terminal.lineHeight')}</FieldLabel>
          <Segmented
            value={String(settings().lineHeightRatio)}
            items={TERMINAL_LINE_HEIGHT_RATIOS.map((ratio) => ({
              value: String(ratio),
              label: `${ratio.toFixed(1)}×`,
              testID: `terminal-line-height-${ratio}`,
            }))}
            onChange={(value) => props.onChange({ lineHeightRatio: Number(value) })}
            accessibilityLabel={t('session.terminal.lineHeight')}
            touch
            testID="terminal-line-height-segmented"
          />
          <Hint>{`${computeLineHeight(settings().fontSize, settings().lineHeightRatio)}px`}</Hint>
        </View>

        <SelectField
          label={t('session.terminal.fontFamily')}
          value={settings().fontFamily}
          options={TERMINAL_FONT_FAMILIES.map((option) => ({
            value: option.value,
            label: option.value === '' ? t('session.terminal.fontDefault') : option.label,
          }))}
          onChange={(value) => props.onChange({ fontFamily: value })}
          size="md"
          testID="terminal-font-family-select"
        />

        <View class="gap-1">
          <FieldLabel>{t('session.terminal.cursor')}</FieldLabel>
          <Segmented
            value={settings().cursorShape}
            items={[
              {
                value: 'block',
                label: t('session.terminal.cursorBlock'),
                testID: 'terminal-cursor-block',
              },
              {
                value: 'bar',
                label: t('session.terminal.cursorBar'),
                testID: 'terminal-cursor-bar',
              },
            ]}
            onChange={(value) => props.onChange({ cursorShape: value === 'bar' ? 'bar' : 'block' })}
            accessibilityLabel={t('session.terminal.cursor')}
            touch
            testID="terminal-cursor-segmented"
          />
        </View>

        <View class="gap-1">
          <FieldLabel>{t('session.terminal.theme')}</FieldLabel>
          <View
            class={
              "min-h-11 flex-row items-center justify-between rounded-(--radius) border " +
              "border-border bg-muted px-3 py-2 opacity-70"
            }
          >
            <Text class="text-sm text-muted-foreground">{t('session.terminal.themeFixed')}</Text>
          </View>
          <Hint testID="terminal-theme-unavailable">{t('session.terminal.themeUnavailable')}</Hint>
        </View>

        <View class="gap-1">
          <FieldLabel>{t('session.terminal.bgImage')}</FieldLabel>
          <Hint testID="terminal-bg-unavailable">{t('session.terminal.bgImageUnavailable')}</Hint>
        </View>

        <View class="gap-1">
          <FieldLabel>{t('session.terminal.voiceInput')}</FieldLabel>
          <Hint testID="terminal-voice-unavailable">{t('terminal.mobileVoiceUnavailable')}</Hint>
        </View>

        <View class="gap-1">
          <FieldLabel>{t('session.terminal.windowTitle')}</FieldLabel>
          <Button
            size="md"
            variant="secondary"
            testID="terminal-open-window"
            disabled
            class="w-full"
          >
            {t('session.terminal.windowTitle')}
          </Button>
          <Hint testID="terminal-window-unavailable">{t('terminal.unavailable')}</Hint>
        </View>

        <Button
          size="md"
          variant="secondary"
          testID="terminal-onboarding-reset"
          onPress={props.onResetOnboarding}
        >
          {t('terminal.onboardingReopen')}
        </Button>
      </View>
    </BottomSheet>
  )
}

function MobileShortcutsSheet(props: {
  t: BedcodeStore['t']
  customCommands: CustomCommand[]
  newCommand: string
  onNewCommandChange: (value: string) => void
  onAdd: () => void
  onDelete: (id: string) => void
  onSpecialKey: (key: string) => void
  onClose: () => void
}) {
  const t = props.t
  const allKeys = [...DEFAULT_QUICK_KEYS, ...EXTRA_QUICK_KEYS]
  return (
    <BottomSheet
      title={t('terminal.shortcutsTitle')}
      onClose={props.onClose}
      testID="mobile-shortcuts-panel"
      maxHeight={560}
    >
      <View class="gap-4">
        <View class="gap-2">
          <FieldLabel>{t('terminal.builtinKeys')}</FieldLabel>
          <View class="flex-row flex-wrap gap-1.5">
            <Each of={allKeys} key={(qk) => qk.key}>
              {(qk) => (
                <Button
                  size="md"
                  variant="secondary"
                  testID={`shortcut-key-${qk().key}`}
                  accessibilityLabel={qk().glyph ?? qk().label ?? qk().key}
                  onPress={() => props.onSpecialKey(qk().key)}
                  class="min-w-11 px-2"
                >
                  {quickKeyContent(qk())}
                </Button>
              )}
            </Each>
          </View>
          <Hint>{t('terminal.keyCaptureUnavailable')}</Hint>
        </View>

        <View class="gap-2">
          <FieldLabel>{t('terminal.customCommands')}</FieldLabel>
          <If when={props.customCommands.length === 0}>
            <Hint testID="mobile-custom-commands-empty">{t('terminal.noCustomCommands')}</Hint>
          </If>
          <Each of={props.customCommands} key={(cmd) => cmd.id}>
            {(cmd) => (
              <View class="flex-row items-center justify-between gap-2 border-b border-border py-1 last:border-b-0">
                <Text class="min-w-0 flex-1 text-sm text-foreground">{cmd().command}</Text>
                <IconButton
                  size="md"
                  variant="danger"
                  testID={`mobile-custom-command-delete-${cmd().id}`}
                  accessibilityLabel={t('terminal.deleteCommand')}
                  onPress={() => props.onDelete(cmd().id)}
                >
                  <TrashGlyph />
                </IconButton>
              </View>
            )}
          </Each>
          <View class="flex-row items-end gap-2">
            <TextField
              value={props.newCommand}
              onChange={props.onNewCommandChange}
              onSubmit={props.onAdd}
              placeholder={t('terminal.newCommandPlaceholder')}
              accessibilityLabel={t('terminal.newCommandPlaceholder')}
              testID="mobile-command-input"
              class="min-w-32 flex-1"
            />
            <Button
              size="md"
              variant="primary"
              testID="mobile-command-add"
              disabled={!props.newCommand.trim()}
              onPress={props.onAdd}
            >
              {t('terminal.addCommand')}
            </Button>
          </View>
        </View>
      </View>
    </BottomSheet>
  )
}

function MobileTaskPickerSheet(props: {
  t: BedcodeStore['t']
  presets: TaskPreset[]
  onSend: (preset: TaskPreset) => void
  onExecute: (preset: TaskPreset) => void
  onClose: () => void
}) {
  const t = props.t
  return (
    <BottomSheet
      title={t('taskPicker.title')}
      onClose={props.onClose}
      testID="mobile-task-picker"
      maxHeight={520}
    >
      <View class="gap-3">
        <If when={props.presets.length === 0}>
          <Hint testID="mobile-task-picker-empty">{t('taskPicker.noTasks')}</Hint>
        </If>
        <Each of={props.presets} key={(preset) => preset.id}>
          {(preset) => (
            <View class="gap-1.5 rounded-(--radius) border border-border bg-background px-3 py-2">
              <Text class="text-sm text-foreground">{preset().prompt}</Text>
              <View class="flex-row justify-end gap-2">
                <Button
                  size="md"
                  variant="secondary"
                  testID={`mobile-task-send-${preset().id}`}
                  onPress={() => props.onSend(preset())}
                >
                  {t('presetTask.send')}
                </Button>
                <Button
                  size="md"
                  variant="primary"
                  testID={`mobile-task-execute-${preset().id}`}
                  onPress={() => props.onExecute(preset())}
                >
                  {t('presetTask.execute')}
                </Button>
              </View>
            </View>
          )}
        </Each>
        <Hint testID="mobile-task-edit-unavailable">{t('terminal.taskEditUnavailable')}</Hint>
      </View>
    </BottomSheet>
  )
}

function MobileHelpSheet(props: { t: BedcodeStore['t']; onClose: () => void }) {
  const t = props.t
  const lines = [
    t('terminal.helpQuickBar'),
    t('terminal.helpCompletion'),
    t('terminal.helpShortcuts'),
    t('terminal.helpSendExecute'),
    t('terminal.helpUnavailable'),
  ]
  return (
    <BottomSheet
      title={t('terminalHelp.title')}
      onClose={props.onClose}
      testID="mobile-terminal-help"
      maxHeight={520}
    >
      <View class="gap-2">
        <Each of={lines} key={(line) => line}>
          {(line) => (
            <View class="flex-row items-start gap-2">
              <View class="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-muted-foreground" />
              <Text class="min-w-0 flex-1 text-sm leading-6 text-foreground">{line()}</Text>
            </View>
          )}
        </Each>
      </View>
    </BottomSheet>
  )
}

function MobileMoreSheet(props: {
  t: BedcodeStore['t']
  live: boolean
  onShortcuts: () => void
  onTaskPicker: () => void
  onCopy: () => void
  onClear: () => void
  onRefresh: () => void
  onStop: () => void
  onClose: () => void
}) {
  const t = props.t
  return (
    <BottomSheet
      title={t('terminal.moreTools')}
      onClose={props.onClose}
      testID="mobile-terminal-more"
      maxHeight={520}
    >
      <View class="gap-2">
        {SheetActionRow({
          label: t('terminal.toolbarShortcut'),
          testID: 'more-shortcuts',
          glyph: <KeyboardGlyph />,
          onPress: props.onShortcuts,
        })}
        {SheetActionRow({
          label: t('taskPicker.title'),
          testID: 'more-task-picker',
          glyph: <TerminalGlyph />,
          onPress: props.onTaskPicker,
        })}
        {SheetActionRow({
          label: t('terminal.copy'),
          testID: 'more-copy',
          glyph: <CopyGlyph />,
          onPress: props.onCopy,
        })}
        {SheetActionRow({
          label: t('session.terminal.refreshFormat'),
          testID: 'more-refresh',
          onPress: props.onRefresh,
        })}
        {SheetActionRow({
          label: t('terminal.clearScreen'),
          testID: 'more-clear',
          onPress: props.onClear,
        })}
        {SheetActionRow({
          label: t('project.run.stop'),
          testID: 'more-stop',
          tone: 'danger',
          disabled: !props.live,
          onPress: props.onStop,
        })}
      </View>
    </BottomSheet>
  )
}

function MobileOnboardingSheet(props: {
  t: BedcodeStore['t']
  step: number
  onNext: () => void
  onSkip: () => void
  onClose: () => void
}) {
  const t = props.t
  const steps = [
    {
      title: t('terminal.onboardingStepQuickBarTitle'),
      body: t('terminal.onboardingStepQuickBarBody'),
    },
    {
      title: t('terminal.onboardingStepCompletionTitle'),
      body: t('terminal.onboardingStepCompletionBody'),
    },
    {
      title: t('terminal.onboardingStepShortcutsTitle'),
      body: t('terminal.onboardingStepShortcutsBody'),
    },
    { title: t('terminal.onboardingStepSendTitle'), body: t('terminal.onboardingStepSendBody') },
  ]
  const current = () =>
    steps[Math.min(props.step, steps.length - 1)] ?? {
      title: t('terminal.onboardingTitle'),
      body: '',
    }
  const isLast = () => props.step >= steps.length - 1
  return (
    <BottomSheet
      title={t('terminal.onboardingTitle')}
      onClose={props.onClose}
      testID="mobile-onboarding-tour"
      maxHeight={480}
      footer={
        <View class="flex-row items-center justify-between gap-2 border-t border-border p-3">
          <Button size="md" variant="ghost" testID="mobile-onboarding-skip" onPress={props.onSkip}>
            {t('terminal.onboardingSkip')}
          </Button>
          <Button
            size="md"
            variant="primary"
            testID="mobile-onboarding-next"
            onPress={props.onNext}
          >
            {isLast() ? t('terminal.onboardingDone') : t('terminal.onboardingNext')}
          </Button>
        </View>
      }
    >
      <View class="gap-2">
        <Text class="text-xs font-medium text-muted-foreground">
          {t('terminal.onboardingStepOf', { current: props.step + 1, total: steps.length })}
        </Text>
        <Text class="text-base font-semibold text-foreground">{current().title}</Text>
        <Text class="text-sm leading-6 text-muted-foreground">{current().body}</Text>
      </View>
    </BottomSheet>
  )
}
