<script setup lang="ts">
/**
 * Nest 全屏会话页（共享组件，双端同构 · 票 08 / spec §5.7）
 *
 * 布局：会话列表（侧栏）+ 消息流 + 输入区 + 供应商设置（侧滑面板）。
 * 挂载后直接进对话：本地加密密钥自动生成并随应用激活载入，用户无感。
 *
 * 端差异只有两个注入点：`invoke`（命令调用面）与 `subscribe`（事件订阅），
 * 其余全部由共享核（NestChatSession）承担（D3 双端同构）。
 *
 * 票 09 多会话：侧栏 = 新建任务 + 活跃会话（默认陪伴会话带保护标记、不可归档）
 * + 可折叠归档区（可查可恢复）+ 活跃会话改名。
 */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowReactive,
  watch,
  type Component,
} from 'vue'
import { reactive } from 'vue'
import MessageList from './MessageList.vue'
import Composer from './Composer.vue'
import ProviderSettings from './ProviderSettings.vue'
import FirstRunNotice from './FirstRunNotice.vue'
import MemoryView from './MemoryView.vue'
import ToolCards from './ToolCards.vue'
import AuditView from './AuditView.vue'
import FloatBall from './FloatBall.vue'
import QuickPanel from './QuickPanel.vue'
import { ChatPreconditionError, NestChatSession } from '../chat/session'
import { deriveMascotState } from '../ui/mascot-state'
import {
  clampFloatPosition,
  resolveDefaultFloatPosition,
  type FloatContainer,
} from '../ui/float-position'
import type { NestPrefsAdapter, NestViewMode } from '../ui/prefs'
import { NONCE_BYTES, randomHex, ensureEncryptionKey, formatCommandError } from '../crypto'
import {
  ASSISTANT_PROVIDERS_DELETE_COMMAND,
  ASSISTANT_PROVIDERS_SET_DEFAULT_COMMAND,
  ASSISTANT_PROVIDERS_UPSERT_COMMAND,
  ASSISTANT_SETTINGS_GET_COMMAND,
  ASSISTANT_SETTINGS_SET_COMMAND,
  ASSISTANT_VAULT_DELETE_SECRET_COMMAND,
  ASSISTANT_VAULT_SET_SECRET_COMMAND,
  DEFAULT_COMPANION_ID,
  FIRST_RUN_NOTICE_SETTING,
  composeMessageText,
  providerSecretKey,
  type AssistantInvoke,
  type AppInvokeBridge,
  type ProviderRecord,
  type RejectedAttachment,
} from '../types'
import { useAttachments, describeRejections } from '../composables/useAttachments'
import {
  useVoiceInput,
  formatVoiceError,
  type VoiceInputFactory,
} from '../composables/useVoiceInput'

const props = defineProps<{
  invoke: AssistantInvoke
  subscribe: (event: string, handler: (payload: unknown) => void) => () => void
  t: (key: string, params?: Record<string, unknown>) => string
  lang: 'zh-CN' | 'en'
  /** 应用调用桥（宿主按 apps:control 注入；未注入 = 无应用工具能力） */
  apps?: AppInvokeBridge | null
  /**
   * 是否启用浮球 / 小窗形态。桌面入口传 true，移动端不传（保持整页）。
   */
  interactiveFloat?: boolean
  /**
   * 壳级浮层状态（可选）。支持且开启时整页不再渲染应用内浮球，避免双浮球；
   * 壳在开关切换时通过 setOverlayState 动态通知。
   */
  overlayState?: { supported: boolean; enabled: boolean }
  /** 界面偏好适配器；缺省时不持久化形态与浮球位置 */
  prefs?: NestPrefsAdapter
  /** 桌面增强能力开关（附件 / 语音）；移动端不传则对应入口不渲染 */
  features?: { voice?: boolean; attachments?: boolean }
  /** 外部语音实现工厂（移动端 WebView 录音 + 语音服务转写）；传入时取代内置桌面语音链路 */
  voiceInputFactory?: VoiceInputFactory
  /** 底部安全区 / 键盘遮挡高度（px）：移动端整页据此让出空间，桌面缺省 0 */
  bottomInset?: number
  /** 供应商配置导入 / 分享面板（桌面分享、移动扫码导入）；缺省不渲染 */
  providerTransfer?: Component | null
}>()

const showSettings = ref(false)
/** 窄窗口下的侧栏抽屉开关；宽窗口由样式强制常驻 */
const sidebarOpen = ref(false)
const currentLang = ref<'zh-CN' | 'en'>(props.lang)
let disposed = false

/** 应用内浮球是否可用：桌面入口允许 + 壳级浮层未接管 */
const floatAvailable = ref(
  Boolean(props.interactiveFloat) && !(props.overlayState?.supported && props.overlayState.enabled),
)

function setOverlayState(state: { supported: boolean; enabled: boolean }): void {
  floatAvailable.value = Boolean(props.interactiveFloat) && !(state.supported && state.enabled)
  // 应用内浮球被壳级浮层接管时必须回到整页形态：否则此前持久化的
  // viewMode='panel' 会让整页既不渲染会话区、也不渲染浮球，形成空白页。
  if (!floatAvailable.value && viewMode.value === 'panel') {
    viewMode.value = 'full'
    panelOpen.value = false
    persistPreferences()
  }
}

function setLocale(locale: string): void {
  if (locale !== 'zh-CN' && locale !== 'en') return
  currentLang.value = locale
  session?.setLanguage(locale)
}

/** 打开设置 / 记忆 / 审计时收起会话侧栏，避免覆盖层与抽屉叠在一起 */
function openSettings(): void {
  showSettings.value = true
  sidebarOpen.value = false
}

function openMemory(): void {
  showMemory.value = true
  sidebarOpen.value = false
}

function openAudit(): void {
  showAudit.value = true
  sidebarOpen.value = false
}

defineExpose({ setOverlayState, setLocale })

const FLOAT_SIZE = 52
const rootRef = ref<HTMLElement | null>(null)
/** 消息流实例：键盘 / 安全区变化后保持底部对齐 */
const messageListRef = ref<InstanceType<typeof MessageList> | null>(null)
/** 根容器为移动端让出底部键盘 / 安全区 */
const rootStyle = computed(() =>
  (props.bottomInset ?? 0) > 0 ? { paddingBottom: `${props.bottomInset}px` } : undefined,
)
/** 整页 / 浮球小窗两种形态共用同一个会话实例 */
const viewMode = ref<NestViewMode>('full')
const panelOpen = ref(false)
const floatPos = ref({ x: 0, y: 0 })
const motionEnabled = ref(true)
let prefsTimer: ReturnType<typeof setTimeout> | null = null

function containerBox(): FloatContainer {
  const element = rootRef.value
  return { width: element?.clientWidth ?? 1024, height: element?.clientHeight ?? 700 }
}

function applyFloatPosition(next: { x: number; y: number }): void {
  floatPos.value = clampFloatPosition(next, containerBox(), {
    width: FLOAT_SIZE,
    height: FLOAT_SIZE,
  })
}

function persistPreferences(delay = 0): void {
  const adapter = props.prefs
  if (!adapter) return
  if (prefsTimer) clearTimeout(prefsTimer)
  prefsTimer = setTimeout(() => {
    void adapter
      .write({
        viewMode: viewMode.value,
        panelOpen: panelOpen.value,
        float: floatPos.value,
        motionEnabled: motionEnabled.value,
      })
      .catch((error) => console.warn('[nest] 界面偏好写入失败：', error))
  }, delay)
}

async function loadPreferences(): Promise<void> {
  applyFloatPosition(
    resolveDefaultFloatPosition(containerBox(), { width: FLOAT_SIZE, height: FLOAT_SIZE }),
  )
  if (!floatAvailable.value || !props.prefs) return
  try {
    const saved = await props.prefs.read()
    if (disposed) return
    if (!saved) return
    viewMode.value = saved.viewMode === 'panel' ? 'panel' : 'full'
    motionEnabled.value = saved.motionEnabled ?? true
    panelOpen.value = saved.panelOpen ?? false
    if (saved.float) applyFloatPosition(saved.float)
  } catch (error) {
    if (!disposed) console.warn('[nest] 界面偏好读取失败，使用整页形态：', error)
  }
}

function collapseToFloat(): void {
  viewMode.value = 'panel'
  panelOpen.value = false
  persistPreferences()
}

function expandToFull(): void {
  viewMode.value = 'full'
  panelOpen.value = false
  persistPreferences()
}

function toggleFloat(): void {
  viewMode.value = 'panel'
  panelOpen.value = !panelOpen.value
  persistPreferences()
}

function closePanel(): void {
  panelOpen.value = false
  persistPreferences()
}

function moveFloat(x: number, y: number): void {
  applyFloatPosition({ x, y })
  persistPreferences(200)
}

function onViewportResize(): void {
  applyFloatPosition(floatPos.value)
}
const composerError = ref('')
const providers = ref<ProviderRecord[]>([])
const keySet = ref<Record<string, boolean>>({})

// ==================== 附件与语音（桌面增强；features 缺省关闭） ====================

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

// 语音实现按端注入：移动端传工厂走 WebView 录音 + 语音服务转写；桌面保留内置链路。
// 只在挂载点显式开启语音时创建控制器，未开启时既不渲染入口也不发语音命令。
const injectedVoiceInput = props.voiceInputFactory
  ? props.voiceInputFactory({
      onError: (code, message, errorKind) => {
        composerError.value = formatVoiceError(code, message, errorKind, props.t)
      },
      onNoSpeech: () => {
        composerError.value = props.t('assistant.voice.error.noSpeech')
      },
    })
  : null
const voiceInput =
  injectedVoiceInput ??
  (props.features?.voice
    ? useVoiceInput({
        invoke: props.invoke,
        events: { on: props.subscribe },
        onError: (code, message, errorKind) => {
          composerError.value = formatVoiceError(code, message, errorKind, props.t)
        },
        onNoSpeech: () => {
          composerError.value = props.t('assistant.voice.error.noSpeech')
        },
      })
    : null)

const voiceState = computed(() => {
  if (!voiceInput) return null
  return {
    phase: voiceInput.phase.value,
    elapsedSeconds: voiceInput.elapsedSeconds.value,
    partialText: voiceInput.partialText.value,
    resultText: voiceInput.resultText.value,
    retryable: voiceInput.retryable.value,
  }
})

function onVoiceToggle(): void {
  void voiceInput?.toggle()
}

function onVoiceRetry(): void {
  void voiceInput?.retry()
}

function onRemoveAttachment(id: string): void {
  attachments.remove(id)
}
const conversations = ref<Array<{ id: string; title: string; updatedAt: string }>>([])
const archivedConversations = ref<Array<{ id: string; title: string; updatedAt: string }>>([])
const showArchived = ref(false)
const renamingId = ref<string | null>(null)
const renameDraft = ref('')
/** 首次使用非人声明（票 11）：未阅时在消息区顶部展示，阅后写设置不再弹 */
const noticeVisible = ref(false)
/** 记忆管理页（票 12）覆盖开关 */
const showMemory = ref(false)
/** 审计页（票 13）覆盖开关 */
const showAudit = ref(false)

let session: NestChatSession | null = null

/**
 * session 引用版本号：`session` 是普通 let 绑定，computed 不会因它被重新赋值而
 * 失效。每次建 / 拆 session 时 +1，让下面两个 computed 重新求值（会话重开后
 * 仍能跟上新的响应式对象）。
 */
const sessionEpoch = ref(0)

const streaming = computed(() => {
  void sessionEpoch.value
  return session?.streaming ?? false
})
const messages = computed(() => {
  void sessionEpoch.value
  return session?.messages ?? []
})
/** 本轮注入的记忆清单：跟随会话实例刷新，供输入区折叠展示 */
const currentMemoryFacts = computed(() => {
  void sessionEpoch.value
  return session?.currentMemoryFacts ?? []
})
/** 输入区左侧的供应商入口：默认供应商优先，缺省取第一个 */
const activeModelLabel = computed(() => {
  const provider = providers.value.find((item) => item.isDefault) ?? providers.value[0]
  if (!provider) return ''
  const name = provider.name.trim()
  const model = provider.model.trim()
  if (name && model) return `${name} · ${model}`
  return name || model
})

/** 形象状态只从界面已有状态派生，不新增后端字段 */
const mascotState = computed(() => {
  void sessionEpoch.value
  return deriveMascotState({
    error: composerError.value || undefined,
    toolStates: (session?.toolCards ?? []).map((card) => card.state),
    streaming: streaming.value,
  })
})

/** 挂载引导：确保本地加密密钥就绪（首次生成并落库，之后自动载入），再进对话 */
async function bootstrap(): Promise<void> {
  try {
    await ensureEncryptionKey(props.invoke)
    if (disposed) return
  } catch (e) {
    if (disposed) return
    // 密钥不可用则所有密文命令都不可用，显性报错并停在空会话，不假装可用
    composerError.value = formatCommandError(e, props.t)
    return
  }
  await initChat()
}

async function initChat(): Promise<void> {
  if (session) return
  // shallowReactive（不是 reactive）：只跟踪 session 自身的字段（streaming /
  // messages / conversations …），不深代理内部的 pi Agent 与 provider 记录——
  // 普通对象上的字段变更不产生依赖，`computed(() => session.streaming)` 会永远
  // 停在初值（停止按钮 / 流式态失效）。
  session = shallowReactive(
    new NestChatSession({
      invoke: props.invoke,
      subscribe: props.subscribe,
      lang: currentLang.value,
      apps: props.apps ?? null,
      log: (level, msg) => console[level === 'error' ? 'error' : 'warn'](`[nest] ${msg}`),
    }),
  ) as NestChatSession
  // 消息数组包响应式代理：流式增量（session 内部就地修改）可驱动 UI
  session.messages = reactive(session.messages)
  // 工具卡片同口径（票 13）：运行时就地修改，响应式包装持续有效
  session.toolCards = reactive(session.toolCards)
  sessionEpoch.value += 1
  try {
    await session.refreshProviders()
    if (disposed) return
    providers.value = [...session.providers]
    await refreshKeySet()
    if (disposed) return
    // 票 09：默认陪伴会话存在性双保险（Rust 激活已建，此处核对补建）
    await session.ensureDefaultCompanion()
    if (disposed) return
    await session.refreshConversations()
    if (disposed) return
    syncConversations()
    // 自动打开最近会话（没有则打开默认陪伴会话）
    const latest = session.conversations[0] ?? session.archivedConversations[0]
    if (latest) {
      await session.openConversation(latest.id)
      if (disposed) return
    }
    // 票 11：首次使用非人声明（设置读取失败不静默跳过，按未阅处理）
    await checkFirstRunNotice()
  } catch (e) {
    if (!disposed) composerError.value = e instanceof Error ? e.message : String(e)
  }
}

/**
 * 首次使用声明检查（票 11）：设置值 != '1' 即展示。
 * 声明是产品定位的强制告知（spec §2.1），读取失败按未阅处理，不静默跳过。
 */
async function checkFirstRunNotice(): Promise<void> {
  try {
    const res = await props.invoke<{ value: string | null }>(ASSISTANT_SETTINGS_GET_COMMAND, {
      key: FIRST_RUN_NOTICE_SETTING,
    })
    noticeVisible.value = res?.value !== '1'
  } catch {
    noticeVisible.value = true
  }
}

/** 阅后写标记并隐藏（写失败也隐藏当前卡片，下次挂载会重新检查并点名） */
async function dismissFirstRunNotice(): Promise<void> {
  noticeVisible.value = false
  try {
    await props.invoke(ASSISTANT_SETTINGS_SET_COMMAND, {
      key: FIRST_RUN_NOTICE_SETTING,
      value: '1',
    })
  } catch (e) {
    console.warn('[nest] 首次使用声明标记写入失败：', e)
  }
}

function disposeSession(): void {
  session?.dispose()
  session = null
  sessionEpoch.value += 1
  providers.value = []
  keySet.value = {}
  conversations.value = []
  archivedConversations.value = []
  showArchived.value = false
  renamingId.value = null
  renameDraft.value = ''
  noticeVisible.value = false
  showMemory.value = false
  showAudit.value = false
}

function syncConversations(): void {
  if (!session) return
  conversations.value = session.conversations.map((c) => ({
    id: c.id,
    title: c.title,
    updatedAt: c.updatedAt,
  }))
  archivedConversations.value = session.archivedConversations.map((c) => ({
    id: c.id,
    title: c.title,
    updatedAt: c.updatedAt,
  }))
}

/** 探测各供应商密钥是否已设（不回显密钥内容，只记状态） */
async function refreshKeySet(): Promise<void> {
  if (!session) return
  const next: Record<string, boolean> = {}
  const s = session
  await Promise.all(
    s.providers.map(async (p) => {
      next[p.id] = (await s.getProviderKey(p.id)) !== null
    }),
  )
  keySet.value = next
}

// ==================== 对话操作 ====================

async function onSend(text: string): Promise<void> {
  composerError.value = ''
  if (!session) return
  // 附件以分隔块内联进消息正文；发送成功才清空，失败保留供重发
  const content = composeMessageText(text, attachments.items.value)
  if (!content.trim()) return
  try {
    await session.send(content)
    attachments.clear()
    syncConversations()
  } catch (e) {
    // 宿主错误是 { code, params } 信封而非 Error；直接 String() 只会得到 [object Object]
    composerError.value =
      e instanceof ChatPreconditionError ? e.message : formatCommandError(e, props.t)
  } finally {
    // 发送前会话会重新拉取供应商快照（设置页可能刚写入），侧栏展示随之同步
    if (session) providers.value = [...session.providers]
  }
}

function onStop(): void {
  session?.stop()
}

/** UI 回工具确认决定（批准 / 拒绝） */
function onToolConfirm(id: string, decision: 'approve' | 'reject'): void {
  session?.resolveToolConfirmation(id, decision)
}

async function onRetry(): Promise<void> {
  composerError.value = ''
  try {
    await session?.retry()
  } catch (e) {
    composerError.value = e instanceof Error ? e.message : String(e)
  }
}

async function onOpenConversation(id: string): Promise<void> {
  if (!session) return
  try {
    await session.openConversation(id)
    syncConversations()
    sidebarOpen.value = false
  } catch (e) {
    composerError.value = e instanceof Error ? e.message : String(e)
  }
}

async function onNewConversation(): Promise<void> {
  if (!session) return
  try {
    // 票 09：新建一律是任务会话；默认长期陪伴会话已随激活存在
    const id = await session.createConversation('task', props.t('assistant.chat.taskTitle'))
    await session.openConversation(id)
    syncConversations()
    sidebarOpen.value = false
  } catch (e) {
    composerError.value = e instanceof Error ? e.message : String(e)
  }
}

// ==================== 归档 / 恢复 / 改名（票 09） ====================

async function onArchive(id: string): Promise<void> {
  if (!session) return
  try {
    await session.archiveConversation(id, true)
    if (session.currentId === id) session.currentId = null
    syncConversations()
  } catch (e) {
    // 守卫拒绝（默认陪伴会话等）原样上交，点名缺什么
    composerError.value = e instanceof Error ? e.message : String(e)
  }
}

async function onRestore(id: string): Promise<void> {
  if (!session) return
  try {
    await session.archiveConversation(id, false)
    syncConversations()
  } catch (e) {
    composerError.value = e instanceof Error ? e.message : String(e)
  }
}

function startRename(id: string, currentTitle: string): void {
  renamingId.value = id
  renameDraft.value = currentTitle
}

function cancelRename(): void {
  renamingId.value = null
  renameDraft.value = ''
}

async function submitRename(id: string): Promise<void> {
  const title = renameDraft.value.trim()
  if (!title) {
    cancelRename()
    return
  }
  try {
    await session?.renameConversation(id, title)
    syncConversations()
  } catch (e) {
    composerError.value = e instanceof Error ? e.message : String(e)
  }
  cancelRename()
}

// ==================== 供应商设置 ====================

async function onUpsertProvider(
  provider: ProviderRecord,
  apiKey: string,
  complete: (result: { ok: true } | { ok: false; error: string }) => void,
): Promise<void> {
  if (!session) {
    complete({ ok: false, error: props.t('assistant.settings.saveFailed') })
    return
  }
  try {
    await props.invoke(ASSISTANT_PROVIDERS_UPSERT_COMMAND, {
      id: provider.id,
      name: provider.name,
      apiStyle: provider.apiStyle,
      baseUrl: provider.baseUrl,
      model: provider.model,
      isDefault: provider.isDefault,
    })
    if (apiKey) {
      // 密钥只进供应商密钥槽（不落 provider 表 / 不进日志）
      await props.invoke(ASSISTANT_VAULT_SET_SECRET_COMMAND, {
        key: providerSecretKey(provider.id),
        value: apiKey,
        nonce: randomHex(NONCE_BYTES),
        ts: Date.now().toString(),
      })
    }
    await session.refreshProviders()
    providers.value = [...session.providers]
    await refreshKeySet()
    complete({ ok: true })
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e)
    complete({ ok: false, error: message || props.t('assistant.settings.saveFailed') })
  }
}

async function onDeleteProvider(id: string): Promise<void> {
  if (!session) return
  try {
    await props.invoke(ASSISTANT_VAULT_DELETE_SECRET_COMMAND, { key: providerSecretKey(id) })
    await props.invoke(ASSISTANT_PROVIDERS_DELETE_COMMAND, { id })
    await session.refreshProviders()
    providers.value = [...session.providers]
    await refreshKeySet()
  } catch (e) {
    composerError.value = e instanceof Error ? e.message : String(e)
  }
}

async function onSetDefault(id: string): Promise<void> {
  if (!session) return
  try {
    await props.invoke(ASSISTANT_PROVIDERS_SET_DEFAULT_COMMAND, { id })
    await session.refreshProviders()
    providers.value = [...session.providers]
  } catch (e) {
    composerError.value = e instanceof Error ? e.message : String(e)
  }
}

async function onProviderImported(): Promise<void> {
  if (!session) return
  try {
    await session.refreshProviders()
    providers.value = [...session.providers]
    await refreshKeySet()
  } catch (e) {
    composerError.value = e instanceof Error ? e.message : String(e)
  }
}

onMounted(() => {
  void bootstrap()
  void loadPreferences()
  window.addEventListener('resize', onViewportResize)
})

watch(
  () => props.bottomInset,
  () => {
    void nextTick(() => messageListRef.value?.scrollToLatest())
  },
)

onBeforeUnmount(() => {
  disposed = true
  if (prefsTimer) clearTimeout(prefsTimer)
  window.removeEventListener('resize', onViewportResize)
  disposeSession()
})
</script>

<template>
  <div ref="rootRef" class="nest-chat nest-app" :style="rootStyle">
    <template v-if="viewMode === 'full' || !floatAvailable">
      <div class="nest-chat__body" data-testid="nest-chat">
        <button
          v-if="!showMemory && !showAudit && !showSettings"
          type="button"
          class="nest-chat__sidebar-toggle"
          data-testid="nest-sidebar-toggle"
          :aria-label="
            sidebarOpen ? t('assistant.settings.close') : t('assistant.chat.toggleSidebar')
          "
          :aria-expanded="sidebarOpen"
          @click="sidebarOpen = !sidebarOpen"
        >
          <svg v-if="!sidebarOpen" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path
              d="M4 7h16M4 12h16M4 17h16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
            />
          </svg>
          <svg v-else viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <path
              d="m6 6 12 12M18 6 6 18"
              fill="none"
              stroke="currentColor"
              stroke-width="1.8"
              stroke-linecap="round"
            />
          </svg>
        </button>
        <div
          v-if="sidebarOpen"
          class="nest-chat__scrim"
          data-testid="nest-sidebar-scrim"
          @click="sidebarOpen = false"
        ></div>
        <!-- 记忆管理页（票 12）：覆盖式浮层，关闭回对话 -->
        <MemoryView v-if="showMemory" :invoke="invoke" :t="t" @close="showMemory = false" />
        <AuditView v-if="showAudit" :invoke="invoke" :t="t" @close="showAudit = false" />
        <!-- 会话列表侧栏 -->
        <aside
          v-if="!showSettings"
          class="nest-chat__sidebar"
          :class="{ 'nest-chat__sidebar--open': sidebarOpen }"
          data-testid="nest-sidebar"
        >
          <button
            type="button"
            class="nest-chat__new"
            data-testid="nest-new-conversation"
            @click="onNewConversation"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
              <path
                d="M12 5v14M5 12h14"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
              />
            </svg>
            <span>{{ t('assistant.chat.newTask') }}</span>
          </button>
          <ul class="nest-chat__conversations">
            <li
              v-for="c in conversations"
              :key="c.id"
              class="nest-chat__conversation"
              :class="{ 'nest-chat__conversation--active': c.id === session?.currentId }"
              data-testid="nest-conversation-item"
            >
              <button
                v-if="renamingId !== c.id"
                type="button"
                class="nest-chat__conversation-title"
                :aria-current="c.id === session?.currentId ? 'page' : undefined"
                @click="onOpenConversation(c.id)"
              >
                <span
                  v-if="c.id === DEFAULT_COMPANION_ID"
                  class="nest-chat__companion-mark"
                  :title="t('assistant.chat.defaultCompanion')"
                >
                  <svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true">
                    <path
                      d="M8 4h8l-1.2 5.2L18 12v1H6v-1l3.2-2.8L8 4zm4 9v7"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.7"
                      stroke-linejoin="round"
                      stroke-linecap="round"
                    />
                  </svg>
                </span>
                <span class="nest-chat__conversation-label">{{ c.title }}</span>
              </button>
              <input
                v-else
                v-model="renameDraft"
                class="nest-chat__rename-input"
                data-testid="nest-rename-input"
                @keyup.enter="submitRename(c.id)"
                @keyup.esc="cancelRename"
                @blur="submitRename(c.id)"
              />
              <span class="nest-chat__conversation-actions">
                <button
                  v-if="c.id === session?.currentId"
                  type="button"
                  class="nest-chat__action"
                  :title="t('assistant.chat.rename')"
                  :aria-label="`${t('assistant.chat.rename')}: ${c.title}`"
                  @click="startRename(c.id, c.title)"
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                    <path
                      d="m14.5 5.5 4 4M4 20l4.5-1L20 7.5a2.8 2.8 0 0 0-4-4L4.5 15 4 20Z"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.7"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    />
                  </svg>
                </button>
                <button
                  v-if="c.id !== DEFAULT_COMPANION_ID"
                  type="button"
                  class="nest-chat__action"
                  :title="t('assistant.chat.archive')"
                  :aria-label="`${t('assistant.chat.archive')}: ${c.title}`"
                  data-testid="nest-archive-conversation"
                  @click="onArchive(c.id)"
                >
                  <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                    <path
                      d="m6 6 12 12M18 6 6 18"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="1.8"
                      stroke-linecap="round"
                    />
                  </svg>
                </button>
              </span>
            </li>
          </ul>

          <!-- 归档区：不进默认列表，可查可恢复（票 09） -->
          <button
            v-if="archivedConversations.length > 0"
            type="button"
            class="nest-chat__archived-toggle"
            data-testid="nest-archived-toggle"
            :aria-expanded="showArchived"
            @click="showArchived = !showArchived"
          >
            <span>{{ t('assistant.chat.archived') }}（{{ archivedConversations.length }}）</span>
            <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
              <path
                :d="showArchived ? 'm6 15 6-6 6 6' : 'm9 6 6 6-6 6'"
                fill="none"
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </button>
          <ul v-if="showArchived" class="nest-chat__archived">
            <li
              v-for="c in archivedConversations"
              :key="'archived-' + c.id"
              class="nest-chat__archived-item"
            >
              <button type="button" class="nest-chat__conversation-title" @click="onRestore(c.id)">
                {{ c.title }}
              </button>
              <button
                type="button"
                class="nest-chat__action"
                :title="t('assistant.chat.restore')"
                :aria-label="`${t('assistant.chat.restore')}: ${c.title}`"
                data-testid="nest-restore-conversation"
                @click="onRestore(c.id)"
              >
                <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true">
                  <path
                    d="M4 10a8 8 0 1 1 1.8 7M4 4v6h6"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.7"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  />
                </svg>
              </button>
            </li>
          </ul>

          <div class="nest-chat__utilities">
            <button
              type="button"
              class="nest-chat__settings-btn"
              data-testid="nest-open-settings"
              @click="openSettings"
            >
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path
                  d="M4 7h10M18 7h2M4 17h2M10 17h10"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linecap="round"
                />
                <circle cx="16" cy="7" r="2" fill="none" stroke="currentColor" stroke-width="1.7" />
                <circle cx="8" cy="17" r="2" fill="none" stroke="currentColor" stroke-width="1.7" />
              </svg>
              {{ t('assistant.settings.title') }}
            </button>
            <button
              type="button"
              class="nest-chat__settings-btn"
              data-testid="nest-open-memory"
              @click="openMemory"
            >
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path
                  d="M6.5 4.5h11v15l-5.5-3.2-5.5 3.2v-15z"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linejoin="round"
                />
              </svg>
              {{ t('assistant.memory.title') }}
            </button>
            <button
              type="button"
              class="nest-chat__settings-btn"
              data-testid="nest-open-audit"
              @click="openAudit"
            >
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <path
                  d="M9 6h11M9 12h11M9 18h11"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                  stroke-linecap="round"
                />
                <circle cx="4.5" cy="6" r="1.2" fill="currentColor" />
                <circle cx="4.5" cy="12" r="1.2" fill="currentColor" />
                <circle cx="4.5" cy="18" r="1.2" fill="currentColor" />
              </svg>
              {{ t('assistant.audit.title') }}
            </button>
            <button
              v-if="floatAvailable"
              type="button"
              class="nest-chat__settings-btn"
              data-testid="nest-collapse-to-float"
              @click="collapseToFloat"
            >
              <svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true">
                <rect
                  x="3.5"
                  y="5"
                  width="17"
                  height="14"
                  rx="2"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                />
                <rect
                  x="12"
                  y="11"
                  width="6.5"
                  height="6"
                  rx="1"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.7"
                />
              </svg>
              {{ t('assistant.float.collapse') }}
            </button>
          </div>
        </aside>

        <!-- 主区：消息流 + 工具卡片 + 输入区 -->
        <main class="nest-chat__main">
          <FirstRunNotice
            v-if="noticeVisible"
            :title="t('assistant.notice.title')"
            :body="t('assistant.notice.body')"
            :dismiss-label="t('assistant.notice.dismiss')"
            @dismiss="dismissFirstRunNotice"
          />
          <MessageList
            ref="messageListRef"
            :messages="messages"
            :streaming="streaming"
            :mascot-state="mascotState"
            :t="t"
            @retry="onRetry"
          />
          <!-- 票 14：提取失败提示（不静默） -->
          <div
            v-if="session?.memoryNotice"
            class="nest-memory-notice"
            data-testid="nest-memory-notice"
          >
            {{ t('assistant.memory.notice') }}
          </div>
          <ToolCards :cards="session?.toolCards ?? []" :t="t" @confirm="onToolConfirm" />
          <Composer
            :streaming="streaming"
            :error-message="composerError"
            :model-label="activeModelLabel"
            :memory-facts="currentMemoryFacts"
            :attachments="features?.attachments ? attachments.items.value : undefined"
            :attachments-picking="attachments.picking.value"
            :voice-phase="voiceState?.phase"
            :voice-elapsed-seconds="voiceState?.elapsedSeconds"
            :voice-partial-text="voiceState?.partialText"
            :voice-result-text="voiceState?.resultText"
            :voice-retryable="voiceState?.retryable"
            :t="t"
            @send="onSend"
            @stop="onStop"
            @open-settings="showSettings = true"
            @pick-attachments="onPickAttachments"
            @remove-attachment="onRemoveAttachment"
            @voice-toggle="onVoiceToggle"
            @voice-retry="onVoiceRetry"
          />
        </main>

        <!-- 供应商设置面板 -->
        <ProviderSettings
          v-if="showSettings"
          :providers="providers"
          :key-set="keySet"
          :t="t"
          @upsert="onUpsertProvider"
          @delete="onDeleteProvider"
          @set-default="onSetDefault"
          @close="showSettings = false"
        >
          <template #transfer>
            <component
              :is="providerTransfer"
              v-if="providerTransfer"
              :invoke="invoke"
              :t="t"
              :providers="providers"
              @imported="onProviderImported"
            />
          </template>
        </ProviderSettings>
      </div>
    </template>

    <QuickPanel
      v-if="floatAvailable && panelOpen && viewMode === 'panel'"
      :messages="messages"
      :streaming="streaming"
      :mascot-state="mascotState"
      :error-message="composerError"
      :motion-enabled="motionEnabled"
      :attachments="features?.attachments ? attachments.items.value : undefined"
      :attachments-picking="attachments.picking.value"
      :voice-phase="voiceState?.phase"
      :voice-elapsed-seconds="voiceState?.elapsedSeconds"
      :voice-partial-text="voiceState?.partialText"
      :voice-result-text="voiceState?.resultText"
      :voice-retryable="voiceState?.retryable"
      :t="t"
      @close="closePanel"
      @expand="expandToFull"
      @send="onSend"
      @stop="onStop"
      @retry="onRetry"
      @pick-attachments="onPickAttachments"
      @remove-attachment="onRemoveAttachment"
      @voice-toggle="onVoiceToggle"
      @voice-retry="onVoiceRetry"
    />
    <FloatBall
      v-if="floatAvailable && viewMode === 'panel'"
      :state="mascotState"
      :x="floatPos.x"
      :y="floatPos.y"
      :expanded="panelOpen"
      :motion-enabled="motionEnabled"
      :size="FLOAT_SIZE"
      :label="t('assistant.float.open')"
      @toggle="toggleFloat"
      @move="moveFloat"
    />
  </div>
</template>

<style scoped>
.nest-chat {
  height: 100%;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  background: var(--nest-surface);
  color: var(--nest-text);
}

.nest-chat__body {
  flex: 1;
  display: flex;
  min-height: 0;
  position: relative;
}

.nest-chat__sidebar {
  width: 232px;
  flex-shrink: 0;
  border-right: 1px solid var(--nest-border);
  background: var(--nest-sidebar);
  padding: 16px 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  overflow-y: auto;
}

.nest-chat__sidebar-toggle {
  display: none;
}

.nest-chat__scrim {
  display: none;
}

.nest-chat__new {
  border: none;
  background: var(--nest-primary);
  color: var(--nest-on-primary);
  border-radius: var(--nest-radius-ctl);
  min-height: 44px;
  padding: 9px 12px;
  font-size: var(--nest-font-md);
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
}

.nest-chat__new:hover {
  filter: brightness(1.08);
}

.nest-chat__conversations {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
  flex: 1;
}

.nest-chat__conversation {
  min-height: 42px;
  padding: 4px 6px 4px 10px;
  border-radius: var(--nest-radius-ctl);
  font-size: var(--nest-font-md);
  color: var(--nest-text);
  display: flex;
  align-items: center;
  gap: 4px;
}

.nest-chat__conversation-title {
  flex: 1;
  min-width: 0;
  min-height: 34px;
  padding: 0;
  border: none;
  background: transparent;
  color: inherit;
  text-align: left;
  display: flex;
  align-items: center;
  gap: 6px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  cursor: pointer;
}

.nest-chat__conversation-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nest-chat__companion-mark {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  color: var(--nest-muted);
}

.nest-chat__conversation-actions {
  display: flex;
  gap: 2px;
  flex-shrink: 0;
}

.nest-chat__action {
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: none;
  color: var(--nest-muted);
  cursor: pointer;
  border-radius: var(--nest-radius-ctl);
}

.nest-chat__action:hover {
  background: var(--nest-surface-2);
  color: var(--nest-text);
}

.nest-chat input.nest-chat__rename-input:focus-visible {
  outline: none;
  box-shadow: var(--nest-shadow-focus);
}

.nest-chat__rename-input {
  flex: 1;
  min-width: 0;
  background: var(--nest-surface-2);
  border: 1px solid var(--nest-accent);
  border-radius: 6px;
  color: var(--nest-text);
  font-size: 13px;
  min-height: 34px;
  padding: 6px 8px;
}

.nest-chat__archived-toggle {
  border: none;
  background: none;
  color: var(--nest-muted);
  font-size: 12px;
  cursor: pointer;
  text-align: left;
  min-height: 36px;
  padding: 6px 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  border-radius: var(--nest-radius-ctl);
}

.nest-chat__archived {
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.nest-chat__archived-item {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px 6px 4px 8px;
  border-radius: var(--nest-radius-ctl);
  font-size: 12px;
  color: var(--nest-muted);
}

.nest-chat__conversation:is(:hover, :focus-within) {
  background: var(--nest-surface-2);
}

.nest-chat__conversation--active {
  background: var(--nest-primary-soft);
  box-shadow: inset 2px 0 0 var(--nest-accent);
  color: var(--nest-text);
}

.nest-chat__utilities {
  margin-top: auto;
  padding-top: 10px;
  border-top: 1px solid var(--nest-border);
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nest-chat__settings-btn {
  border: none;
  background: none;
  color: var(--nest-muted);
  font-size: var(--nest-font-md);
  cursor: pointer;
  text-align: left;
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 44px;
  padding: 0 10px;
  border-radius: var(--nest-radius-ctl);
}

.nest-chat__settings-btn:hover,
.nest-chat__settings-btn:focus-visible {
  background: var(--nest-surface-2);
  color: var(--nest-text);
}

.nest-chat__settings-btn svg {
  flex-shrink: 0;
}

.nest-chat__main {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

/* 记忆提取失败提示：与输入区同宽居中，不抢输入卡的主视觉 */
.nest-memory-notice {
  box-sizing: border-box;
  width: calc(100% - 32px);
  max-width: 800px;
  margin: 8px auto 0;
  padding: 8px 12px;
  border: 1px solid var(--nest-warn);
  border-radius: 10px;
  background: var(--nest-warn-bg);
  color: var(--nest-muted);
  font-size: var(--nest-font-sm);
}

@media (max-width: 760px) {
  .nest-chat__sidebar {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    z-index: 30;
    width: min(280px, calc(100% - 48px));
    /* 顶部让出悬浮的关闭按钮，避免遮住「新建任务」 */
    padding-top: 64px;
    transform: translateX(-100%);
    transition: transform var(--nest-motion-base) ease;
  }

  .nest-chat__sidebar--open {
    transform: translateX(0);
    box-shadow: var(--nest-shadow-1);
  }

  .nest-chat__sidebar-toggle {
    display: inline-flex;
    position: absolute;
    left: 12px;
    top: 12px;
    z-index: 31;
    width: 44px;
    height: 44px;
    align-items: center;
    justify-content: center;
    border: 1px solid var(--nest-border);
    border-radius: var(--nest-radius-ctl);
    background: var(--nest-surface);
    color: var(--nest-text);
    cursor: pointer;
  }

  .nest-chat__scrim {
    display: block;
    position: absolute;
    inset: 0;
    z-index: 20;
    background: color-mix(in srgb, var(--nest-text) 28%, transparent);
  }
}
</style>
