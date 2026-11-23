/**
 * 任务核心逻辑 (Desktop) — 自有存储 wire 版（issue 13 Phase 3）
 *
 * 权威数据源为插件 WASM 自持存储的派生事件（tasks-changed，引擎
 * PeerTransferDto camelCase 形状 + retryMeta 扩展）：本文件只做一层
 * camelCase wire → 前端内部模型的映射，组件消费模型不变。
 */
import { ref, computed, type Ref } from 'vue'
import type { Disposable, PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { toast } from 'vue-sonner'
import { resolvePluginErrorText } from '../utils/pluginError'
import type { Task, TaskStateName } from '../types'
import { isTerminalState } from '../types'

/** 展示名：首文件名（多文件追加 +N） */
function displayName(files: unknown): string {
  const arr = Array.isArray(files) ? files : []
  const first = arr[0]?.path ?? arr[0]?.relativePath ?? 'file'
  const name = String(first).split('/').pop() ?? String(first)
  const extra = Math.max(0, arr.length - 1)
  return extra > 0 ? `${name} +${extra}` : name
}

/** 引擎状态 → 前端状态（running=传输中、pending=等待对端确认（send 占位批）、
 * paused=已暂停，其余终态直传；未知状态回落 failed——避免新状态静默渲染成无法识别的 chip） */
function mapState(status: string): TaskStateName {
  if (status === 'running' || status === 'transferring') return 'transferring'
  if (['pending', 'paused', 'completed', 'failed', 'rejected', 'cancelled', 'interrupted'].includes(status)) {
    return status as TaskStateName
  }
  return 'failed'
}

/** 将自有存储条目（camelCase TransferEntry）映射为前端内部模型 */
function mapWireTask(raw: any): Task {
  const status = String(raw.status ?? '')
  return {
    id: raw.batchId ?? '',
    direction: ['receive', 'download'].includes(raw.direction) ? 'download' : 'upload',
    peer: {
      deviceId: raw.nodeId ?? '',
      name: raw.peerName ?? '',
    },
    remotePath: displayName(raw.files),
    size: raw.totalBytes ?? 0,
    offset: raw.transferredBytes ?? 0,
    rateBps: raw.rateBps ?? 0,
    state: mapState(status),
    // ADR 0030 收口（2026-09-28）：reason 只承载 rejectReason（wire 枚举，见
    // transfer_store.rs terminal_status_of）。历史实现曾 `raw.detail ?? raw.rejectReason`
    // （detail 优先），wire 技术串会经 TaskPanel 未知码兜底上用户面——已退役。
    reason: raw.rejectReason ?? null,
    initiator: 'me',
    batchId: raw.batchId ?? null,
    createdAt: raw.createdAtMs ?? 0,
    updatedAt: raw.updatedAtMs ?? 0,
  }
}

/** 下载排队项（并发槽位满时插件排队，终态补位；payload = queued-pulls-changed） */
export interface QueuedPull {
  nodeId: string
  relPath: string
  size: number
}

/** 将排队清单 wire 载荷映射为内部模型（非数组/坏条目如实丢弃） */
function mapQueuedPulls(raw: unknown): QueuedPull[] {
  if (!Array.isArray(raw)) return []
  return raw
    .filter((item): item is Record<string, unknown> => !!item && typeof item === 'object')
    .map((item) => ({
      nodeId: typeof item.nodeId === 'string' ? item.nodeId : '',
      relPath: typeof item.relPath === 'string' ? item.relPath : '',
      size: typeof item.size === 'number' ? item.size : 0,
    }))
    .filter((item) => item.relPath !== '')
}

export function useTasks(context: PluginContext) {
  /** 发送方向任务列表（批级） */
  const tasks = ref<Task[]>([]) as Ref<Task[]>
  /** 下载排队清单（槽位满时可见；插件按文件粒度排队） */
  const queuedPulls = ref<QueuedPull[]>([]) as Ref<QueuedPull[]>
  /** 活跃传输总速率（B/s） */
  const totalSpeed = ref(0) as Ref<number>

  /** 存在具备文件传输能力的发现设备（devices 由 usePeerDevices 维护；本处仅镜像布尔） */
  const peerOnline = ref(false) as Ref<boolean>
  const peerId = ref('') as Ref<string>
  const peerName = ref('') as Ref<string>

  let dispTasks: Disposable | null = null
  let dispQueuedPulls: Disposable | null = null
  let dispPeerCancelled: Disposable | null = null

  /** 任务/速率快照整表替换（对端名镜像自活跃条目，供迷你条展示） */
  function applySnapshot(list: any[]): void {
    const next = list.map(mapWireTask)
    tasks.value = next
    let speed = 0
    for (const t of next) {
      if (t.state === 'transferring') speed += t.rateBps ?? 0
    }
    totalSpeed.value = speed
    const firstNamed = next.find((t) => t.peer?.name)
    if (firstNamed?.peer?.name) peerName.value = firstNamed.peer.name
  }

  // ==================== 命令封装 ====================

  /** 拉取发送方向任务（初始同步；自持存储读命令） */
  async function refresh(): Promise<void> {
    try {
      const data = await context.commands.execute('file-transfer.list-tasks', {})
      if (Array.isArray(data)) applySnapshot(data)
    } catch (e) {
      console.error('[File Transfer] list-tasks failed:', e)
    }
  }

  /** 拉取下载排队清单（初始同步；后续由 queued-pulls-changed 事件整表替换） */
  async function refreshQueued(): Promise<void> {
    try {
      const data = await context.commands.execute('file-transfer.list-queued-pulls', {})
      queuedPulls.value = mapQueuedPulls(data)
    } catch (e) {
      console.error('[File Transfer] list-queued-pulls failed:', e)
    }
  }

  /** 兼容保留：设备在线探测已由 usePeerDevices 的事件流接管，此处仅回当前值 */
  async function queryPeer(): Promise<boolean> {
    return peerOnline.value
  }

  /**
   * 系统选择器多选文件直发活跃对端。
   * 返回 { sent, error? }：sent = 成功入队文件数（0 = 取消/失败）；
   * error = 友好 i18n 文案（guest 业务码优先，原文只进日志；ADR 0030）。
   */
  /** 系统选择器多选文件（取消返回空数组；选择失败抛给调用方统一提示） */
  async function pickFiles(): Promise<string[]> {
    const raw = await context.commands.execute('file-transfer.pick-files', {})
    return Array.isArray(raw) ? (raw as string[]) : []
  }

  /** 按已选路径入队发送（T12：中继提示要在选择之后、真正发送之前插入） */
  async function sendPaths(paths: string[]): Promise<{ sent: number; error?: string }> {
    try {
      if (paths.length === 0) return { sent: 0 }
      await context.commands.execute('file-transfer.enqueue', { paths })
      return { sent: paths.length }
    } catch (e) {
      // ADR 0030：详情只进日志；失败原因（guest 业务码优先）交调用方提示
      console.error('[File Transfer] enqueue failed:', e)
      return { sent: 0, error: resolvePluginErrorText(context, e, 'transfer.error.sendFailed') }
    }
  }

  async function sendPickedFiles(): Promise<{ sent: number; error?: string }> {
    try {
      const paths = await pickFiles()
      return await sendPaths(paths)
    } catch (e) {
      console.error('[File Transfer] pick/send failed:', e)
      return { sent: 0, error: resolvePluginErrorText(context, e, 'transfer.error.sendFailed') }
    }
  }

  /** 取消任务：命令成功且实际生效返回 true（ok=false = 任务已移除/终态，无变更） */
  async function cancel(id: string): Promise<boolean> {
    try {
      const r = await context.commands.execute('file-transfer.cancel', { taskId: id })
      return r?.ok === true
    } catch (e) {
      console.error(`[File Transfer] cancel failed for "${id}":`, e)
      return false
    }
  }
  /** 重试任务：入队成功返回 true */
  async function retry(id: string): Promise<boolean> {
    try {
      await context.commands.execute('file-transfer.retry', { taskId: id })
      return true
    } catch (e) {
      console.error(`[File Transfer] retry failed for "${id}":`, e)
      return false
    }
  }
  /** 显式暂停（仅传输中 send 任务；任务保留可恢复），命令生效返回 true */
  async function pause(id: string): Promise<boolean> {
    try {
      const r = await context.commands.execute('file-transfer.pause', { taskId: id })
      return r === true
    } catch (e) {
      console.error(`[File Transfer] pause failed for "${id}":`, e)
      return false
    }
  }
  /** 恢复单个暂停任务（入队经并发闸门，对端按偏移续传），命令生效返回 true */
  async function resume(id: string): Promise<boolean> {
    try {
      const r = await context.commands.execute('file-transfer.resume', { taskId: id })
      return r === true
    } catch (e) {
      console.error(`[File Transfer] resume failed for "${id}":`, e)
      return false
    }
  }
  /** 恢复全部暂停任务，返回入队数 */
  async function resumeAll(): Promise<number> {
    try {
      const r = await context.commands.execute('file-transfer.resume-all', {})
      return typeof r?.resumed === 'number' ? r.resumed : 0
    } catch (e) {
      console.error('[File Transfer] resume-all failed:', e)
      return 0
    }
  }

  /** 是否存在已暂停任务（「全部继续」按钮可见性） */
  const hasPaused = computed(() => tasks.value.some((t) => t.state === 'paused'))

  // ==================== 派生状态 ====================

  /** 是否有未完成任务 */
  const hasRunning = computed(() => tasks.value.some((t) => !isTerminalState(t.state)))

  /** 当前主任务（迷你传输条展示：优先传输中） */
  const primaryTask = computed<Task | null>(
    () => tasks.value.find((t) => t.state === 'transferring') ?? null,
  )

  // ==================== 生命周期 ====================

  /** 注册事件监听 */
  function start(): void {
    stop()
    dispTasks = context.events.on('plugin:file-transfer:tasks-changed', (payload: unknown) => {
      if (Array.isArray(payload)) applySnapshot(payload)
    })
    // 下载排队清单：槽位释放/补位由插件整表推送（文件粒度）
    dispQueuedPulls = context.events.on(
      'plugin:file-transfer:queued-pulls-changed',
      (payload: unknown) => {
        queuedPulls.value = mapQueuedPulls(payload)
      },
    )
    // 对端取消：插件已把任务行落 cancelled 并归档历史，这里只补用户可感的提示
    dispPeerCancelled = context.events.on('plugin:file-transfer:peer-cancelled', () => {
      toast.info(context.i18n.t('transfer.task.cancelledToast'))
    })
    void refresh()
    void refreshQueued()
  }

  function stop(): void {
    dispTasks?.dispose()
    dispTasks = null
    dispQueuedPulls?.dispose()
    dispQueuedPulls = null
    dispPeerCancelled?.dispose()
    dispPeerCancelled = null
    totalSpeed.value = 0
    queuedPulls.value = []
  }

  return {
    tasks,
    queuedPulls,
    totalSpeed,
    hasRunning,
    primaryTask,
    peerOnline,
    peerId,
    peerName,
    refresh,
    refreshQueued,
    queryPeer,
    sendPickedFiles,
    pickFiles,
    sendPaths,
    cancel,
    retry,
    pause,
    resume,
    resumeAll,
    hasPaused,
    start,
    stop,
  }
}
