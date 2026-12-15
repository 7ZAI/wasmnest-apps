<script setup lang="ts">
/**
 * Nest 全局浮层（壳级常驻 · 浮球 ↔ 小窗）
 *
 * 与整页实例相互独立：同一份命令面 / 存储 / 偏好，不共享内存状态。浮层只承载
 * 当前会话与输入，管理页留给整页；点击「展开整页」由壳路由接管。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, shallowReactive, watch } from 'vue'
import FloatBall from './FloatBall.vue'
import QuickPanel from './QuickPanel.vue'
import { ChatPreconditionError, NestChatSession } from '../chat/session'
import { deriveMascotState } from '../ui/mascot-state'
import { formatCommandError, ensureEncryptionKey } from '../crypto'
import { useAttachments, describeRejections } from '../composables/useAttachments'
import { useVoiceInput, formatVoiceError } from '../composables/useVoiceInput'
import type { NestPrefsAdapter } from '../ui/prefs'
import type {
  AssistantInvoke,
  ChatMessage,
  RejectedAttachment,
} from '../types'
import { composeMessageText } from '../types'

const props = defineProps<{
  invoke: AssistantInvoke
  subscribe: (event: string, handler: (payload: unknown) => void) => () => void
  t: (key: string) => string
  lang: 'zh-CN' | 'en'
  prefs?: NestPrefsAdapter
  overlay: {
    api: '1'
    position: { x: number; y: number }
    ballSize: number
    onPositionChange: (position: { x: number; y: number }) => void
    openFullView: () => void
  }
}>()

const EDGE_MARGIN = 12
const suspended = ref(false)
const panelOpen = ref(false)
const composerError = ref('')
const currentLang = ref<'zh-CN' | 'en'>(props.lang)
const motionEnabled = ref(true)
let disposed = false

const session = shallowReactive(
  new NestChatSession({
    invoke: props.invoke,
    subscribe: props.subscribe,
    lang: props.lang,
    apps: null,
    log: (level, message) =>
      console[level === 'error' ? 'error' : 'warn'](`[nest-overlay] ${message}`),
  }),
) as NestChatSession & { messages: ChatMessage[] }

session.messages = reactive(session.messages)
session.toolCards = reactive(session.toolCards)

const messages = computed(() => session.messages)
const streaming = computed(() => session.streaming)
const mascotState = computed(() =>
  deriveMascotState({
    error: composerError.value || undefined,
    toolStates: session.toolCards.map((card) => card.state),
    streaming: session.streaming,
  }),
)

const ballSize = computed(() => props.overlay.ballSize || 52)
const ballPos = ref({ x: 0, y: 0 })
/** 小窗位置独立于浮球，由应用偏好持久化；缺省时小窗样式落右下角 */
const panelPos = ref<{ x: number; y: number } | null>(null)
let positionTimer: ReturnType<typeof setTimeout> | null = null
let panelPrefsTimer: ReturnType<typeof setTimeout> | null = null

function viewport() {
  return { width: window.innerWidth, height: window.innerHeight }
}

function maxPosition() {
  const { width, height } = viewport()
  return {
    x: Math.max(1, width - ballSize.value - EDGE_MARGIN * 2),
    y: Math.max(1, height - ballSize.value - EDGE_MARGIN * 2),
  }
}

function normalizedToPixels(position: { x: number; y: number }) {
  const max = maxPosition()
  return {
    x: EDGE_MARGIN + position.x * max.x,
    y: EDGE_MARGIN + position.y * max.y,
  }
}

function pixelsToNormalized(point: { x: number; y: number }) {
  const max = maxPosition()
  return {
    x: Math.min(1, Math.max(0, (point.x - EDGE_MARGIN) / max.x)),
    y: Math.min(1, Math.max(0, (point.y - EDGE_MARGIN) / max.y)),
  }
}

function clampBall(point: { x: number; y: number }) {
  const { width, height } = viewport()
  return {
    x: Math.min(Math.max(EDGE_MARGIN, point.x), width - ballSize.value - EDGE_MARGIN),
    y: Math.min(Math.max(EDGE_MARGIN, point.y), height - ballSize.value - EDGE_MARGIN),
  }
}

function applyPosition(): void {
  ballPos.value = clampBall(normalizedToPixels(props.overlay.position))
}

function moveBall(x: number, y: number): void {
  ballPos.value = clampBall({ x, y })
  if (positionTimer) clearTimeout(positionTimer)
  positionTimer = setTimeout(() => {
    props.overlay.onPositionChange(pixelsToNormalized(ballPos.value))
  }, 200)
}

function togglePanel(): void {
  panelOpen.value = !panelOpen.value
}

function closePanel(): void {
  panelOpen.value = false
}

function openFullView(): void {
  panelOpen.value = false
  props.overlay.openFullView()
}

async function bootstrap(): Promise<void> {
  try {
    await ensureEncryptionKey(props.invoke)
    if (disposed) return
    await session.refreshProviders()
    if (disposed) return
    await session.ensureDefaultCompanion()
    if (disposed) return
    await session.refreshConversations()
    if (disposed) return
    const saved = await props.prefs?.read()
    if (disposed) return
    motionEnabled.value = saved?.motionEnabled ?? true
    panelPos.value =
      saved?.panel &&
      Number.isFinite(saved.panel.x) &&
      Number.isFinite(saved.panel.y)
        ? { x: saved.panel.x, y: saved.panel.y }
        : null
    const target = saved?.lastConversationId
    const candidate =
      session.conversations.find((item) => item.id === target) ??
      session.conversations[0] ??
      session.archivedConversations[0]
    if (candidate) {
      await session.openConversation(candidate.id)
      if (disposed) return
    }
  } catch (e) {
    if (!disposed) composerError.value = formatCommandError(e, props.t)
  }
}

async function onSend(text: string): Promise<void> {
  composerError.value = ''
  // 附件以分隔块内联进消息正文；发送成功才清空，失败保留供重发
  const content = composeMessageText(text, attachments.items.value)
  if (!content.trim()) return
  try {
    await session.send(content)
    attachments.clear()
  } catch (e) {
    composerError.value =
      e instanceof ChatPreconditionError ? e.message : formatCommandError(e, props.t)
  }
}

// ==================== 附件与语音（浮层只在桌面装载，入口常开） ====================

const attachments = useAttachments(props.invoke)

async function onPickAttachments(): Promise<void> {
  composerError.value = ''
  try {
    const rejected: RejectedAttachment[] = await attachments.pick()
    if (rejected.length > 0) {
      composerError.value = describeRejections(rejected, props.t)
    }
  } catch (e) {
    composerError.value = e instanceof Error ? e.message : String(e)
  }
}

const voiceInput = useVoiceInput({
  invoke: props.invoke,
  events: { on: props.subscribe },
  onError: (code, message, errorKind) => {
    composerError.value = formatVoiceError(code, message, errorKind, props.t)
  },
  onNoSpeech: () => {
    composerError.value = props.t('assistant.voice.error.noSpeech')
  },
})

const voiceState = computed(() => ({
  phase: voiceInput.phase.value,
  elapsedSeconds: voiceInput.elapsedSeconds.value,
  partialText: voiceInput.partialText.value,
  resultText: voiceInput.resultText.value,
  retryable: voiceInput.retryable.value,
}))

function onVoiceToggle(): void {
  void voiceInput.toggle()
}

function onVoiceRetry(): void {
  void voiceInput.retry()
}

function onRemoveAttachment(id: string): void {
  attachments.remove(id)
}

function onStop(): void {
  session.stop()
}

async function onRetry(): Promise<void> {
  composerError.value = ''
  try {
    await session.retry()
  } catch (e) {
    composerError.value = formatCommandError(e, props.t)
  }
}

watch(
  () => session.currentId,
  (id) => {
    if (!id || !props.prefs) return
    void props.prefs
      .read()
      .then((current) =>
        props.prefs?.write({
          ...(current ?? {}),
          lastConversationId: id,
        }),
      )
      .catch(() => {})
  },
)

/** 小窗拖动结束：本地立即生效，偏好合并写入（保留其他实例写的字段） */
function onPanelMove(x: number, y: number): void {
  const point = { x, y }
  panelPos.value = point
  if (!props.prefs) return
  if (panelPrefsTimer) clearTimeout(panelPrefsTimer)
  panelPrefsTimer = setTimeout(() => {
    void props.prefs
      ?.read()
      .then((current) => props.prefs?.write({ ...(current ?? {}), panel: point }))
      .catch((e) => console.warn('[nest-overlay] 小窗位置写入失败：', e))
  }, 200)
}

watch(
  () => props.overlay.position,
  () => applyPosition(),
  { deep: true },
)

function onViewportResize(): void {
  applyPosition()
}

function setActive(active: boolean): void {
  suspended.value = !active
}

function setTheme(): void {
  // 颜色全部走宿主 token；主题变化由 CSS 变量自动跟随
}

function setLocale(locale: string): void {
  if (locale !== 'zh-CN' && locale !== 'en') return
  currentLang.value = locale
  session.setLanguage(locale)
}

function setPosition(position: { x: number; y: number }): void {
  ballPos.value = clampBall(normalizedToPixels(position))
}

function dispose(): void {
  disposed = true
  if (positionTimer) clearTimeout(positionTimer)
  if (panelPrefsTimer) clearTimeout(panelPrefsTimer)
  session.dispose()
  window.removeEventListener('resize', onViewportResize)
}

defineExpose({ setActive, setTheme, setLocale, setPosition, dispose })

onMounted(() => {
  applyPosition()
  window.addEventListener('resize', onViewportResize)
  void bootstrap()
})

onBeforeUnmount(() => {
  dispose()
})
</script>

<template>
  <div v-show="!suspended" class="nest-app nest-overlay" data-testid="nest-global-overlay">
    <QuickPanel
      v-if="panelOpen"
      :messages="messages"
      :streaming="streaming"
      :mascot-state="mascotState"
      :error-message="composerError"
      :motion-enabled="motionEnabled"
      :position="panelPos ?? undefined"
      :attachments="attachments.items.value"
      :attachments-picking="attachments.picking.value"
      :voice-phase="voiceState.phase"
      :voice-elapsed-seconds="voiceState.elapsedSeconds"
      :voice-partial-text="voiceState.partialText"
      :voice-result-text="voiceState.resultText"
      :voice-retryable="voiceState.retryable"
      :t="t"
      @close="closePanel"
      @expand="openFullView"
      @move="onPanelMove"
      @send="onSend"
      @stop="onStop"
      @retry="onRetry"
      @pick-attachments="onPickAttachments"
      @remove-attachment="onRemoveAttachment"
      @voice-toggle="onVoiceToggle"
      @voice-retry="onVoiceRetry"
    />
    <FloatBall
      :state="mascotState"
      :x="ballPos.x"
      :y="ballPos.y"
      :expanded="panelOpen"
      :motion-enabled="motionEnabled"
      :size="ballSize"
      :label="t('assistant.float.open')"
      @toggle="togglePanel"
      @move="moveBall"
    />
  </div>
</template>

<style scoped>
.nest-overlay {
  position: absolute;
  inset: 0;
  height: auto;
  overflow: visible;
  background: transparent;
  pointer-events: none;
}

.nest-overlay :deep(.nest-floatball),
.nest-overlay :deep(.nest-quickpanel) {
  pointer-events: auto;
}
</style>