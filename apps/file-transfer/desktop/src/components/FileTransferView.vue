<script setup lang="ts">
/**
 * FileTransferView — 文件传输双栏工作台（host-peer 契约版）
 *
 * 顶栏（对端 pill + 发送/下载所选/刷新/设置）+ 左栏 RemoteFileTable
 * （对端共享根 → 根内目录两级浏览）+ 右栏 TaskPanel（批级队列）。
 * 发送 = 系统选择器多选直发；接收 = 浏览勾选拉取；设备列表由
 * devices-changed 事件驱动。
 */
import { ref, computed, watch, inject, onMounted, onUnmounted, onScopeDispose } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import RemoteFileTable from './RemoteFileTable.vue'
import TaskPanel from './TaskPanel.vue'
import SettingsPanel from './SettingsPanel.vue'
import PeerDevicesPanel from './PeerDevicesPanel.vue'
import BatchRequestDialog from './BatchRequestDialog.vue'
import ConfirmDialog from './ConfirmDialog.vue'
import { registerAppBack } from '../backRequest'

import { useTasks } from '../composables/useTasks'
import { useReceiving } from '../composables/useReceiving'
import { rootsReadyKey, useRemoteFs } from '../composables/useRemoteFs'
import { useSettings } from '../composables/useSettings'
import { usePeerDevices } from '../composables/usePeerDevices'
import { prepareDeviceSend } from '../composables/sendToDevice'
import { useBatchPrompt } from '../composables/useBatchPrompt'
import { revealLocalPath } from '../utils/revealLocal'
import { createSlideMotion, isMotionDisabled } from '../utils/slideMotion'

import { toast } from 'vue-sonner'

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const {
  rows: deviceRows,
  peers,
  peer,
  connectedIds,
  connect: connectDevice,

  removeRemotePeer,
  disconnect: disconnectDevice,
  switchPeer,
  refresh: refreshDevices,
  start: startPeer,
  stop: stopPeer,
} = usePeerDevices(context)
const {
  tasks,
  queuedPulls,
  totalSpeed,
  refresh: refreshTasks,
  pickFiles,
  sendPaths,
  cancel,
  retry,
  pause,
  resume,
  resumeAll,
  start: startTasks,
  stop: stopTasks,
} = useTasks(context)
const {
  batches,
  receiving,
  history,
  toasts,
  approveBatch,
  rejectBatch,
  cancelReceiving,
  clearHistory: clearHistoryEntries,
  dismissToast,
  start: startReceiving,
  stop: stopReceiving,
} = useReceiving(context)
const {
  settings,
  rootItems,
  hasRoots,
  load: loadSettings,
  addRoot,
  removeRoot,
  pickDownloadDir,
  setReceivingPolicy,
  setApprovalTimeoutSec,
  setConcurrency,
  setAllowWan,
  setRelayMaxBytes,
} = useSettings(context)
/** 插件自身对等连接：存在任一已建立的对等连接（≠ 宿主主连接） */
const peerConnected = computed(() => connectedIds.value.size > 0)

const fs = useRemoteFs(context, () => peer.value.id)

const showSettings = ref(false)
/**
 * 设置面板首次打开后即常驻挂载：避免每次切换重插整层面板触发 WebKitGTK
 * 首帧合成延迟与整层重绘，切换只改外层合成层的 transform。
 */
const settingsMounted = ref(false)
const settingsLayerRef = ref<HTMLElement | null>(null)
const settingsMotion = createSlideMotion({
  durationFor: (open) => (open ? 280 : 220),
  disabled: isMotionDisabled,
  apply: (progress) => {
    const el = settingsLayerRef.value
    if (!el) return
    const offset = Math.round((1 - progress) * 100000) / 1000
    el.style.transform = `translate3d(${offset}%, 0, 0)`
  },
})
watch(showSettings, (open) => {
  if (open) settingsMounted.value = true
  settingsMotion.setOpen(open)
})

/** 传输队列面板是否展开 */
const queueVisible = ref(false)

/** 对端显示名 */
const peerDisplayName = computed(() => {
  if (peer.value.name) return peer.value.name
  const withName = tasks.value.find((x) => x.peer?.name)
  if (withName?.peer?.name) return withName.peer.name
  if (peer.value.id) return peer.value.id
  if (peerConnected.value) return '—'
  return t('transfer.peer.unpaired')
})

const selectedCount = computed(() => fs.selectedNames.value.length)

/** 队列合计速率：发送方向 + 接收方向（下载中接收任务同样计入） */
const panelTotalSpeed = computed(
  () => totalSpeed.value + receiving.value.reduce((sum, r) => sum + (r.rateBps ?? 0), 0),
)

/** 对端名映射（peerId → 展示名，批卡/接收任务展示用） */
const peerNames = computed<Record<string, string>>(() => {
  const map: Record<string, string> = {}
  for (const p of peers.value) map[p.id] = p.name || p.id
  for (const tk of tasks.value) {
    if (tk.peer?.deviceId && tk.peer.name && !map[tk.peer.deviceId]) {
      map[tk.peer.deviceId] = tk.peer.name
    }
  }
  return map
})

/** 批请求应答：批准成功才弹出传输队列展示接收任务（失败无副作用，不误开队列） */
async function handleBatchApprove(batchId: string): Promise<boolean> {
  const ok = await approveBatch(batchId)
  if (ok) queueVisible.value = true
  return ok
}
function handleBatchReject(batchId: string): Promise<boolean> {
  return rejectBatch(batchId)
}

const peerStatusLabel = computed(() => {
  if (!peerConnected.value) return t('transfer.peer.offline')
  if (!peer.value.online) return t('transfer.peer.notSharing')
  return t('transfer.peer.online')
})

/** 主下载按钮可用性：当前处于共享根内且有勾选 */
const canDownload = computed(() => fs.currentRoot.value !== null && selectedCount.value > 0)

/** 空态分支优先级：共享目录 → 对端 */
const showNoRoots = computed(() => !hasRoots.value)
const showNoPeer = computed(() => !peer.value.online)
const noPeerLabel = computed(() =>
  peerConnected.value ? t('transfer.peer.notSharing') : t('transfer.empty.noPeer'),
)

/** 拉取所选文件（一次 pull_files 批调用）；成功后展开队列面板 */
async function handleDownload(): Promise<void> {
  if (!canDownload.value || !fs.currentRoot.value) return
  try {
    await context.commands.execute('file-transfer.pull-files', {
      dirId: fs.currentRoot.value.id,
      // 当前所在根内相对路径：嵌套目录勾选下载必须带上，否则对端按根目录
      // 解析文件名 → not-found（根清单层不可勾选，relPath 恒有 currentRoot 伴生）
      path: fs.relPath.value,
      files: fs.selectedNames.value,
    })
    fs.clearSelection()
    queueVisible.value = true
  } catch (e) {
    console.error('[File Transfer] pull-files failed:', e)
  }
}

function handleRemoveRemote(nodeId: string): void {
  removeRemotePeer(nodeId)
}

/** 外网入口（显式）：跳过 LAN 候选，失败不回退（用户显式意图） */
function handleRetryRelayOnly(nodeId: string): void {
  void connectDevice(nodeId, { relayOnly: true })
}

/**
 * 设备行直达发送（T23）：未连接先连、再显式切活跃，最后才弹文件选择器。
 *
 * 顺序是刻意的：连接失败不弹选择器（用户不会白选一堆文件）；`connect` 内部
 * 的 `ensureActiveFallback` 可能把活跃对端留给旧设备，所以必须显式 `switchPeer`。
 */
async function handleSendToDevice(nodeId: string): Promise<void> {
  const device = deviceRows.value.find((row) => row.nodeId === nodeId)
  const prepared = await prepareDeviceSend(nodeId, device, {
    connect: connectDevice,
    switchPeer,
  })
  if (!prepared.ok) return
  await handleUpload()
}

/**
 * 经中继发送提示（T12 / §9.2#4）：**只提示一次、可取消**，不改变模式判定。
 * 阈值 0 = 每次经中继发送都提示；阈值 > 0 时仅当本批总量达到阈值才提示。
 * 体积预览失败不阻断发送（按「无阈值口径」提示）。
 */
const relayHintOpen = ref(false)
const relayHintPaths = ref<string[]>([])

async function relayHintNeeded(paths: string[]): Promise<boolean> {
  const active = deviceRows.value.find((r) => r.nodeId === peer.value.id)
  if (active?.transport !== 'wan-relay') return false
  const threshold = settings.value.relayMaxBytesPerTask
  if (threshold <= 0) return true
  try {
    const preview = await context.commands.execute('file-transfer.preview-outgoing', { paths })
    const total = typeof preview?.totalBytes === 'number' ? preview.totalBytes : 0
    return total >= threshold
  } catch (e) {
    console.error('[File Transfer] preview-outgoing failed:', e)
    return true
  }
}

async function dispatchSend(paths: string[]): Promise<void> {
  const r = await sendPaths(paths)
  if (r.error) {
    toast.error(r.error)
    return
  }
  if (r.sent > 0) queueVisible.value = true
}

async function confirmRelaySend(): Promise<void> {
  const paths = relayHintPaths.value
  relayHintOpen.value = false
  relayHintPaths.value = []
  await dispatchSend(paths)
}

function cancelRelaySend(): void {
  relayHintOpen.value = false
  relayHintPaths.value = []
}

/**
 * 顶栏刷新：任务 + 设备缓存清扫；无活跃传输时再刷当前目录层级。
 *
 * 传输进行中不拉数据面目录：目录刷新经 `ensure_target` 可能重拨，而发现面
 * 的自动重连也会对同一对端拨号；两路并发不同地址会触发引擎换址切换，
 * 在飞传输会话随旧连接关闭直接失败（真机：进度停住 / 远端不弹窗）。
 */
async function handleRefresh(): Promise<void> {
  const hasActiveTransfer = tasks.value.some(
    (task) =>
      task.state === 'transferring' || task.state === 'pending' || task.state === 'paused',
  )
  await Promise.all([refreshTasks(), refreshDevices()])
  if (!hasActiveTransfer && peer.value.online) await fs.refresh()
}

/** 发送到手机：系统多文件选择器直发活跃对端（失败 → 友好 toast，原文只进日志） */
async function handleUpload(): Promise<void> {
  if (!peer.value.online) return
  let paths: string[]
  try {
    paths = await pickFiles()
  } catch (e) {
    console.error('[File Transfer] pick-files failed:', e)
    toast.error(t('transfer.error.sendFailed'))
    return
  }
  if (paths.length === 0) return
  if (await relayHintNeeded(paths)) {
    relayHintPaths.value = paths
    relayHintOpen.value = true
    return
  }
  await dispatchSend(paths)
}

/** 下载完成 → 打开本地所在目录（插件自有命令 → 宿主原语 host-platform.reveal-in-dir；失败显性 toast） */
function handleOpenFolder(path: string): Promise<boolean> {
  return revealLocalPath(context, path)
}

/** 附近设备面板开合（点击外部关闭，见 onMounted 文档监听） */
const devPanelOpen = ref(false)
const devPanelWrap = ref<HTMLElement | null>(null)

/** 已连接设备数（顶栏入口角标语义：可互传的设备数） */
const connectedCount = computed(
  () => deviceRows.value.filter((r) => r.status === 'connected').length,
)

/** 内网入口（显式）：不把上次外网记录隐式带进本次拨号 */
function handleConnectDevice(nodeId: string): void {
  void connectDevice(nodeId, { lanOnly: true })
}

function handleDisconnectDevice(nodeId: string): void {
  void disconnectDevice(nodeId)
}

/** 探索发现进行中（面板扫描按钮 spinner 态） */
const deviceScanning = ref(false)

/** 探索发现：重新拉取发现快照（query-peer），完成后恢复按钮态 */
async function handleScanDevices(): Promise<void> {
  if (deviceScanning.value) return
  deviceScanning.value = true
  try {
    await refreshDevices()
  } finally {
    deviceScanning.value = false
  }
}

async function handleSetActiveDevice(nodeId: string): Promise<void> {
  await switchPeer(nodeId)
}

/** 点击面板外部时收起（capture 阶段拦截，避免先触发内部点击） */
function handleDocClick(e: MouseEvent): void {
  if (!devPanelOpen.value) return
  if (devPanelWrap.value && !devPanelWrap.value.contains(e.target as Node)) {
    devPanelOpen.value = false
  }
}

onMounted(() => {
  document.addEventListener('click', handleDocClick, true)
})

onUnmounted(() => {
  document.removeEventListener('click', handleDocClick, true)
})

onMounted(async () => {
  startPeer()
  startTasks()
  startReceiving()
  await Promise.all([loadSettings(), refreshTasks()])
})

onUnmounted(() => {
  settingsMotion.stop()
  document.removeEventListener('click', handleDocClick, true)
  stopPeer()
  stopTasks()
  stopReceiving()
})

/**
 * 目录加载的就绪键：活跃对端 + 已连接 + 有可用地址。
 *
 * 只看 id 会漏两种情况：①重连时 id 不变（连接态变化不触发重拉）；②被连侧首次
 * 连入时还没发现对方（无地址），那次拉取必失败且后端不重试。地址随后续
 * mdns-found 补齐时键才出现，届时再拉一次。
 */
const rootsSyncKey = computed(() => {
  const row = deviceRows.value.find((item) => item.nodeId === peer.value.id)
  return rootsReadyKey({
    peerId: peer.value.id,
    online: peer.value.online,
    connectionModes: row?.connectionModes ?? 'none',
  })
})

/** 就绪键变化驱动目录加载/清空 */
watch(
  rootsSyncKey,
  (key) => {
    if (key) {
      void fs.loadRoots()
    } else {
      fs.reset()
    }
  },
  { immediate: true },
)

// ==================== 传入批请求弹窗（挂载包自持渲染） ====================

/**
 * 待确认批提示：useBatchPrompt 选择当前批（按创建时间先到先弹；超时批由
 * 宿主 TTL 结算后不再重复）。弹窗由 BatchRequestDialog 自持渲染——旧宿主
 * 全局弹窗（context.ui.showDialog）已随挂载包形态退役。
 */
const prompt = useBatchPrompt(batches)
/** 模板直接消费的当前批（顶层 ref 自动解包） */
const currentBatch = prompt.current
const batchTimeoutMs = computed(() => settings.value.approvalTimeoutSec * 1000)

async function acceptCurrentBatch(): Promise<void> {
  const cur = prompt.current.value
  if (!cur) return
  // 成功才标记已提示（失败保留弹窗可重试；批仍在宿主 pending 表内）
  if (await handleBatchApprove(cur.batchId)) prompt.markAnswered()
}

async function rejectCurrentBatch(): Promise<void> {
  const cur = prompt.current.value
  if (!cur) return
  if (await handleBatchReject(cur.batchId)) prompt.markAnswered()
}

/** 清空历史二次确认（破坏性操作，确认框自持渲染） */
const showClearHistoryConfirm = ref(false)

function handleClearHistoryConfirm(): void {
  showClearHistoryConfirm.value = false
  void clearHistoryEntries()
}

// 平台返回键：先收应用内弹层 / 面板，再逐级退目录；根清单层交平台回主屏
onScopeDispose(
  registerAppBack(() => {
    if (showClearHistoryConfirm.value) {
      showClearHistoryConfirm.value = false
      return true
    }
    if (showSettings.value) {
      showSettings.value = false
      return true
    }
    if (queueVisible.value) {
      queueVisible.value = false
      return true
    }
    if (devPanelOpen.value) {
      devPanelOpen.value = false
      return true
    }
    if (fs.currentRoot.value) {
      void fs.up()
      return true
    }
    return false
  }),
)
</script>

<template>
  <div class="ft-view" data-testid="ft-view">
    <!-- 顶栏 -->
    <div class="ft-topbar">
      <div class="ft-peer-pill">
        <span
          class="ft-dot"
          :class="
            peerConnected ? (peer.online ? 'ft-dot--online' : 'ft-dot--partial') : 'ft-dot--offline'
          "
        ></span>
        <span class="ft-peer-name">{{ peerDisplayName }}</span>
        <span class="ft-peer-meta" data-testid="ft-peer-status" :data-online="peer.online">
          {{ peerStatusLabel }}
        </span>
      </div>
      <!-- 附近设备面板：三态连接管理（自绘，禁原生 select；点击外部收起） -->
      <div ref="devPanelWrap" class="ft-peer-switch-wrap">
        <button
          class="ft-btn ft-peer-switch-btn"
          :class="{ 'ft-peer-switch-btn--open': devPanelOpen }"
          :title="t('transfer.peer.switchTitle')"
          data-testid="ft-peer-switch"
          @click="devPanelOpen = !devPanelOpen"
        >
          <svg
            class="w-3.5 h-3.5 shrink-0"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"
            />
          </svg>
          <span class="ft-btn-text">{{ connectedCount }}</span>
        </button>
        <Transition name="ft-drop">
          <PeerDevicesPanel
            v-if="devPanelOpen"
            :rows="deviceRows"
            :scanning="deviceScanning"
            data-testid="ft-peer-panel"
            @connect="handleConnectDevice"
            @retry-relay-only="handleRetryRelayOnly"
            @disconnect="handleDisconnectDevice"
            @set-active="handleSetActiveDevice"
            @remove-remote="handleRemoveRemote"
            @send="handleSendToDevice"
            @scan="handleScanDevices"
          />
        </Transition>
      </div>
      <div class="ft-spacer"></div>
      <button
        class="ft-btn"
        :disabled="!peer.online"
        :title="t('transfer.topbar.sendToPhone')"
        data-testid="ft-upload"
        @click="handleUpload"
      >
        <svg class="ft-ico-btn" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M22 2L11 13M22 2l-7 20-4-9-9-4 20-7z"
          />
        </svg>
        <span class="ft-btn-text">{{ t('transfer.topbar.sendToPhone') }}</span>
      </button>
      <button
        class="ft-btn ft-btn--primary"
        :disabled="!canDownload"
        data-testid="ft-download"
        @click="handleDownload"
      >
        <svg class="ft-ico-btn" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M21 15v4a2 2 0 01-2 2H5a2 2 0 01-2-2v-4M7 10l5 5 5-5M12 15V3"
          />
        </svg>
        <span class="ft-btn-text">{{
          t('transfer.topbar.downloadSelected', { count: selectedCount })
        }}</span>
      </button>
      <button
        class="ft-btn"
        :disabled="!peer.online"
        :title="t('transfer.topbar.refresh')"
        data-testid="ft-refresh"
        @click="handleRefresh"
      >
        <svg class="ft-ico-btn" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M23 4v6h-6M1 20v-6h6"
          />
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M3.51 9a9 9 0 0114.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0020.49 15"
          />
        </svg>
        <span class="ft-btn-text">{{ t('transfer.topbar.refresh') }}</span>
      </button>
      <!-- 传输队列开关：面板默认收起，点击展开/收起（带任务数角标） -->
      <button
        class="ft-btn"
        :class="{ 'ft-btn--queue-open': queueVisible }"
        :title="t('transfer.queue.title')"
        data-testid="ft-queue"
        @click="queueVisible = !queueVisible"
      >
        <svg class="ft-ico-btn" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M4 7h16M4 12h16M4 17h10"
          />
        </svg>
        <span class="ft-btn-text">{{ t('transfer.queue.title') }}</span>
        <span
          v-if="tasks.length > 0"
          class="ft-queue-count"
          :title="t('transfer.queue.count', { count: tasks.length })"
        >
          {{ tasks.length }}
        </span>
      </button>
      <button
        class="ft-btn"
        :title="t('transfer.topbar.settings')"
        data-testid="ft-settings"
        @click="showSettings = true"
      >
        <svg class="ft-ico-btn" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="2"
            d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"
          />
        </svg>
        <span class="ft-btn-text">{{ t('transfer.topbar.settings') }}</span>
      </button>
    </div>

    <!-- 双栏工作台：左栏随状态切换（空态提示 / 文件表格）；右栏传输队列默认收起，顶栏按钮展开 -->
    <div class="ft-main" :class="{ 'ft-main--queue': queueVisible }">
      <!-- 页面切换：空态 ↔ 工作台交叉过渡（过渡类与效果变体由宿主 src/style.css 统一
           提供，本插件不再自带 .ft-page-*）。page-swap 必须单独占一格：.ft-main 是两列
           grid，若把定位上下文标在 .ft-main 上，退场的绝对定位层会脱离网格导致队列面板
           串到第一列。 -->
      <div class="page-swap">
        <Transition name="page">
          <!-- 空态：未配置共享目录 -->
          <div v-if="showNoRoots" class="ft-empty">
            <div class="ft-empty-ico">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.5"
                  d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2z"
                />
              </svg>
            </div>
            <div class="ft-empty-title">{{ t('transfer.empty.noRoots') }}</div>
            <div class="ft-empty-desc">{{ t('transfer.empty.noRootsHint') }}</div>
            <button class="ft-btn ft-btn--primary ft-empty-action" @click="showSettings = true">
              {{ t('transfer.topbar.settings') }}
            </button>
          </div>

          <!-- 空态：对端未连接 / 已连接但未共享 -->
          <div v-else-if="showNoPeer" class="ft-empty">
            <div class="ft-empty-ico">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <rect x="6" y="2" width="12" height="20" rx="2" ry="2" />
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.5"
                  d="M11 18h2"
                />
              </svg>
            </div>
            <div class="ft-empty-title">{{ noPeerLabel }}</div>
            <div class="ft-empty-desc">{{ t('transfer.empty.noPeerHint') }}</div>
          </div>

          <!-- 空态：未设置下载目录 -->
          <div v-else-if="settings.downloadDir === ''" class="ft-empty">
            <div class="ft-empty-ico">
              <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  stroke-width="1.5"
                  d="M12 3v12M5 12l7 7 7-7"
                />
              </svg>
            </div>
            <div class="ft-empty-title">{{ t('transfer.empty.noDownloadDir') }}</div>
            <div class="ft-empty-desc">{{ t('transfer.empty.noDownloadDirHint') }}</div>
            <button class="ft-btn ft-btn--primary ft-empty-action" @click="showSettings = true">
              {{ t('transfer.topbar.settings') }}
            </button>
          </div>

          <!-- 工作态：远端文件表格 -->
          <div v-else class="ft-browse">
            <RemoteFileTable
              :entries="fs.entries.value"
              :loading="fs.loading.value"
              :error-key="fs.errorKey.value"
              :breadcrumb="fs.breadcrumb.value"
              :selected-names="fs.selectedNames.value"
              @enter="fs.cd"
              @navigate="fs.goTo"
              @toggle="fs.toggle"
              @toggle-all="fs.toggleAll"
            />
          </div>
        </Transition>
      </div>

      <!-- 传输队列：默认收起，顶栏「传输队列」按钮展开；随网格列宽同步滑入/滑出 -->
      <Transition name="ft-queue-panel">
        <TaskPanel
          v-if="queueVisible"
          :tasks="tasks"
          :queued-pulls="queuedPulls"
          :total-speed="panelTotalSpeed"
          :receiving="receiving"
          :history="history"
          :peer-names="peerNames"
          :download-dir="settings.downloadDir"
          @cancel="cancel"
          @retry="retry"
          @pause="pause"
          @resume="resume"
          @resume-all="resumeAll"
          @cancel-receiving="cancelReceiving"
          @clear-history="showClearHistoryConfirm = true"
          @open-folder="handleOpenFolder"
          @close="queueVisible = false"
        />
      </Transition>
    </div>

    <!-- 入站批请求：宿主全局弹窗退役后由挂载包自持渲染（倒计时 + 批级应答） -->
    <BatchRequestDialog
      v-if="currentBatch"
      :key="currentBatch.batchId"
      :batch="currentBatch"
      :timeout-ms="batchTimeoutMs"
      @accept="acceptCurrentBatch"
      @reject="rejectCurrentBatch"
      @timeout="prompt.markTimeout()"
    />

    <!-- 经中继发送提示（§9.2#4：无阈值口径下一次提示，可取消；不改变模式判定） -->
    <ConfirmDialog
      v-if="relayHintOpen"
      :title="t('transfer.relayHint.title')"
      :message="t('transfer.relayHint.body')"
      :confirm-label="t('transfer.relayHint.confirm')"
      :cancel-label="t('transfer.relayHint.cancel')"
      @confirm="confirmRelaySend"
      @cancel="cancelRelaySend"
    />

    <!-- 清空历史确认（破坏性操作） -->
    <ConfirmDialog
      v-if="showClearHistoryConfirm"
      :title="t('transfer.history.clearConfirmTitle')"
      :message="t('transfer.history.clearConfirmBody')"
      :confirm-label="t('transfer.history.clear')"
      :cancel-label="t('transfer.task.cancel')"
      danger
      @confirm="handleClearHistoryConfirm"
      @cancel="showClearHistoryConfirm = false"
    />

    <!-- v2：接收中 toast（batch 立即弹；per-file 3s 窗口合并去重由 composable 处理） -->
    <Teleport to="body">
      <TransitionGroup name="ft-toast" tag="div" class="ft-toasts">
        <div v-for="toast in toasts" :key="toast.id" class="ft-toast">
          <svg class="ft-toast-ico" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M12 19V5M5 12l7-7 7 7"
            />
          </svg>
          <span class="ft-toast-text">
            {{ t('transfer.toast.receiving', { name: toast.name || '—', count: toast.count }) }}
          </span>
          <button
            class="ft-mini-btn ft-toast-close"
            :title="t('transfer.task.cancel')"
            @click="dismissToast(toast.id)"
          >
            <svg fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="2"
                d="M18 6L6 18M6 6l12 12"
              />
            </svg>
          </button>
        </div>
      </TransitionGroup>
    </Teleport>

    <!-- 设置覆盖层：常驻合成层 + transform-only 侧滑（避免整层重挂载 / 模糊滤镜闪烁）。
         关闭态仍在 DOM 中但移出视口并由 inert / aria-hidden 隔离；testid 仅在打开时暴露。 -->
    <div
      ref="settingsLayerRef"
      class="ft-settings-layer"
      :class="{ 'ft-settings-layer--open': showSettings }"
      :inert="showSettings ? undefined : true"
      :aria-hidden="showSettings ? undefined : 'true'"
      :data-testid="showSettings ? 'ft-settings-panel' : undefined"
    >
      <SettingsPanel
        v-if="settingsMounted"
        :settings="settings"
        :root-items="rootItems"
        :active="showSettings"
        @add-root="addRoot"
        @remove-root="removeRoot"
        @pick-download-dir="pickDownloadDir"
        @set-receiving-policy="setReceivingPolicy"
        @set-approval-timeout-sec="setApprovalTimeoutSec"
        @set-concurrency="setConcurrency"
        @set-allow-wan="setAllowWan"
        @set-relay-max-bytes="setRelayMaxBytes"
        @close="showSettings = false"
      />
    </div>
  </div>
</template>
