<script setup lang="ts">
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import {
  computed,
  inject,
  onActivated,
  onDeactivated,
  onMounted,
  onUnmounted,
  reactive,
  ref,
  nextTick,
} from 'vue'
import { useRouter } from 'vue-router'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import AgentIcon from '@/agents/components/AgentIcon.vue'
import PluginModal from '@/components/PluginModal.vue'
import Toggle from '@/components/Toggle.vue'
import AppSelectField from '@/components/ui/AppSelectField.vue'
import AppTextField from '@/components/ui/AppTextField.vue'
import StatusBadge from '@/components/orchestration/StatusBadge.vue'
import AgentPoolArea from '@/components/orchestration/AgentPoolArea.vue'
import { useOrchestrationStream } from '@/composables/orchestration/useOrchestrationStream'
import { useOrchestrations } from '@/composables/orchestration/useOrchestrations'
import type { ListItemView, MetaView } from '@/composables/orchestration/types'
import { statusTone } from '@/composables/orchestration/types'
import { useAppI18n } from '@/composables/useAppI18n'
import { useToast } from '@/composables/useToast'
import { toneBarClass } from '@/utils/orchestrationTone'
import { resolvePluginErrorText } from '@/utils/pluginError'

interface ProjectOption {
  id: string
  name: string
}

const context = inject<PluginContext>('pluginContext')!
const t = useAppI18n()
const toast = useToast()
const router = useRouter()
const api = useOrchestrations(context)

const meta = ref<MetaView | null>(null)
/**
 * 编排域内的三个区域：
 * - list：编排 = 可复用的工作流模板；
 * - tasks：任务 = 选择一条编排（工作流）后的一次执行；
 * - pool：Agent 智能体池。
 */
const activeTab = ref<'list' | 'tasks' | 'pool'>('list')
const TAB_ORDER: Array<'list' | 'tasks' | 'pool'> = ['list', 'tasks', 'pool']
let poolPollTimer: ReturnType<typeof setInterval> | null = null
const projects = ref<ProjectOption[]>([])
const items = ref<ListItemView[]>([])
const loading = ref(false)
const filterProject = ref('')
const filterStatus = ref('')
const showCreate = ref(false)
const submitting = ref(false)
const createForm = reactive({
  projectId: '',
  title: '',
  goal: '',
  mode: 'manual',
  orchestratorAgentId: '',
  requireApproval: true,
})

/** 可作为编排 Agent 的池成员：启用 + CLI 已安装 + 有桥接（可派发） */
const orchestratorOptions = computed(() =>
  (meta.value?.agentProfiles ?? [])
    .filter((profile) => profile.enabled && profile.ready && profile.orchestratable)
    .map((profile) => ({
      value: profile.id,
      label: `${profile.name} · ${profile.cli}`,
    })),
)
const isAutoMode = computed(() => createForm.mode === 'auto')
const poolAgents = computed(() => meta.value?.agents ?? [])

/** 编排 = 工作流模板：没有来源模板的行 */
const templates = computed(() => items.value.filter((item) => !item.templateId))
/** 任务 = 从模板派生的一次执行：有来源模板的行 */
const tasks = computed(() => items.value.filter((item) => !!item.templateId))
/** 当前 tab 的数据源（list / tasks 共用同一套行渲染） */
const tabItems = computed(() => (activeTab.value === 'tasks' ? tasks.value : templates.value))

const filtered = computed(() =>
  tabItems.value.filter((item) => {
    if (filterProject.value && item.projectId !== filterProject.value) return false
    if (filterStatus.value && item.status !== filterStatus.value) return false
    return true
  }),
)
const hasFilters = computed(() => !!filterProject.value || !!filterStatus.value)

/** 可作为任务工作流的模板：必须有已保存且校验通过的计划 */
const templateOptions = computed(() =>
  templates.value
    .filter((item) => item.hasPlan)
    .map((item) => ({
      value: item.id,
      label: item.title,
    })),
)

const showTaskCreate = ref(false)
const taskSubmitting = ref(false)
const taskForm = reactive({
  templateId: '',
  title: '',
  goal: '',
})
const selectedTemplate = computed(
  () => templates.value.find((item) => item.id === taskForm.templateId) ?? null,
)

const projectOptions = computed(() =>
  projects.value.map((project) => ({ value: project.id, label: project.name })),
)
const statusOptions = computed(() =>
  (meta.value?.statuses ?? []).map((status) => ({
    value: status,
    label: t(`orchestration.status.${status}`),
  })),
)
const modeOptions = computed(() => [
  { value: 'manual', label: t('orchestration.create.modeManual') },
  { value: 'auto', label: t('orchestration.create.modeAuto') },
])

let lastRollupKey = ''
const stream = useOrchestrationStream({
  intervalMs: 3000,
  isActive: () => activeTab.value !== 'pool',
  poll: async () => {
    const rollup = await api.rollup()
    const key = rollup.map((entry) => `${entry.id}:${entry.seq}:${entry.updatedAt}`).join('|')
    if (key === lastRollupKey) return
    lastRollupKey = key
    const order = new Map(rollup.map((entry, index) => [entry.id, index]))
    const next = await api.list()
    next.sort((left, right) => {
      const leftIndex = order.get(left.id) ?? Number.MAX_SAFE_INTEGER
      const rightIndex = order.get(right.id) ?? Number.MAX_SAFE_INTEGER
      return leftIndex - rightIndex
    })
    items.value = next
  },
})

async function load(options: { quiet?: boolean } = {}) {
  if (!options.quiet) loading.value = true
  try {
    const [loadedMeta, loadedProjects] = await Promise.all([
      api.meta(),
      invokeCommand(context, COMMANDS.PROJECT_LIST, {}) as Promise<{ projects: ProjectOption[] }>,
    ])
    meta.value = loadedMeta
    projects.value = loadedProjects.projects ?? []
    items.value = await api.list()
  } catch (error) {
    console.error('[orchestration] list load failed', error)
    toast.error(resolvePluginErrorText(context, error, 'orchestration.list.loadFailed'))
  } finally {
    if (!options.quiet) loading.value = false
  }
}

/**
 * Agent Hub 探测是异步进程、逐项回灌：类型下拉必须随检测结果动态补齐。
 * 只在整批探测收敛后静默刷新 meta——探测中的中间态不覆盖用户已选。
 */
const detectionSubscription = context.events.on('plugin:bedcode:detection', (payload: unknown) => {
  const state = payload as {
    envStatus?: string
    clis?: Record<string, { status?: string } | undefined>
  } | null
  const detecting =
    state?.envStatus === 'detecting' ||
    Object.values(state?.clis ?? {}).some((cli) => cli?.status === 'detecting')
  if (detecting) return
  stopPoolPoll()
  void load({ quiet: true })
})

let poolPollSeq = 0
let poolPollInFlight = false
/** 卸载 / 失活代次：await 期间组件可能已离开，回来后不得再留下定时器 */
let lifecycleSeq = 0
/** 失活时轮询仍在跑 → 重新激活时恢复（不重新触发探测） */
let poolPollResume = false

function stopPoolPoll() {
  // 代次作废：stop 之后仍在飞的请求不得再写 meta。
  poolPollSeq += 1
  poolPollInFlight = false
  if (poolPollTimer) {
    clearInterval(poolPollTimer)
    poolPollTimer = null
  }
}

function startPoolPoll() {
  stopPoolPoll()
  const seq = poolPollSeq
  const startedAt = Date.now()
  poolPollTimer = setInterval(() => {
    if (poolPollInFlight || seq !== poolPollSeq) return
    poolPollInFlight = true
    void (async () => {
      try {
        const next = await api.meta()
        if (seq === poolPollSeq) meta.value = next
      } catch (error) {
        console.error('[orchestration] meta refresh failed', error)
      } finally {
        poolPollInFlight = false
        // 单项就绪不代表整批探测收敛（旧逻辑在这里提前停表，会把后完成
        // 的 CLI 永久挡在下拉外）；只留超时兜底，收敛由探测事件停表。
        if (seq === poolPollSeq && Date.now() - startedAt > 45_000) {
          stopPoolPoll()
        }
      }
    })()
  }, 2000)
}

/**
 * Agent 智能体的 CLI 事实来自 hub 探测（`orchestration.meta.agents.ready`）。
 * 探测是异步进程：进入池区域且注册表非空但尚无任何已安装结论时显式触发一次，
 * 并轮询 meta 直到探测收敛（45s 上限）；不把「未探测」误呈现成「没安装」。
 */
let poolDetectAttempted = false

function maybeDetectPoolAgents() {
  if (poolDetectAttempted) return
  if (poolAgents.value.length === 0) return
  if (poolAgents.value.some((agent) => agent.ready)) return
  poolDetectAttempted = true
  void refreshPoolAgents()
}

async function refreshPoolAgents() {
  const lifecycle = lifecycleSeq
  try {
    await invokeCommand(context, COMMANDS.AGENT_DETECT, {})
  } catch (error) {
    console.error('[orchestration] agent detect failed', error)
  }
  // 探测期间组件已卸载 / 被 KeepAlive 缓存：不再起轮询，避免后台空转
  if (lifecycle !== lifecycleSeq) return
  startPoolPoll()
}

function openPoolTab() {
  activeTab.value = 'pool'
  stopPoolPoll()
  // 新建 Agent 的 CLI 选项以 Agent Hub 最新探测结果为准，进入分区时静默刷新。
  void load({ quiet: true }).then(maybeDetectPoolAgents)
}

function openListTab() {
  activeTab.value = 'list'
  stopPoolPoll()
  stream.start()
}

function openTasksTab() {
  activeTab.value = 'tasks'
  stopPoolPoll()
  stream.start()
}

/** 方向键在三个 tab 间移动焦点并激活（与选中的视觉状态保持一致）。 */
function onTabKeydown(event: KeyboardEvent, current: 'list' | 'tasks' | 'pool') {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
  event.preventDefault()
  const index = TAB_ORDER.indexOf(current)
  let next = index
  if (event.key === 'ArrowLeft') next = (index - 1 + TAB_ORDER.length) % TAB_ORDER.length
  else if (event.key === 'ArrowRight') next = (index + 1) % TAB_ORDER.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = TAB_ORDER.length - 1
  const target = TAB_ORDER[next]
  if (target === 'pool') openPoolTab()
  else if (target === 'tasks') openTasksTab()
  else openListTab()
  void nextTick(() => {
    document.querySelector<HTMLElement>(`[data-testid="orchestration-tab-${target}"]`)?.focus()
  })
}

onUnmounted(() => {
  lifecycleSeq += 1
  poolPollResume = false
  stopPoolPoll()
  stream.stop()
  detectionSubscription.dispose()
})
onDeactivated(() => {
  lifecycleSeq += 1
  poolPollResume = poolPollTimer !== null
  stopPoolPoll()
  stream.stop()
})

function openCreate() {
  createForm.projectId = projects.value[0]?.id ?? ''
  createForm.title = ''
  createForm.goal = ''
  createForm.mode = 'manual'
  createForm.orchestratorAgentId = orchestratorOptions.value[0]?.value ?? ''
  createForm.requireApproval = true
  showCreate.value = true
}

async function submitCreate() {
  if (!createForm.projectId) {
    toast.error(t('orchestration.create.projectRequired'))
    return
  }
  if (isAutoMode.value && !createForm.orchestratorAgentId) {
    toast.error(t('orchestration.create.orchestratorRequired'))
    return
  }
  submitting.value = true
  try {
    const auto = isAutoMode.value
    const orchestrator = createForm.orchestratorAgentId
    const receipt = await api.create({
      projectId: createForm.projectId,
      title: createForm.title.trim(),
      goal: createForm.goal.trim(),
      mode: createForm.mode as 'manual' | 'auto',
      ...(auto
        ? {
            orchestratorAgentId: orchestrator,
            requireApproval: createForm.requireApproval,
          }
        : {}),
    })
    showCreate.value = false
    if (auto) {
      // 自动编排创建即启动 planner；失败不丢编排（详情页可重新规划）
      try {
        await api.plan(receipt.id, orchestrator)
      } catch (error) {
        console.error('[orchestration] auto plan failed to start', error)
        toast.error(resolvePluginErrorText(context, error, 'orchestration.create.planFailed'))
      }
    }
    await router.push(`/orchestrations/${receipt.id}`)
  } catch (error) {
    console.error('[orchestration] create failed', error)
    toast.error(resolvePluginErrorText(context, error, 'orchestration.create.failed'))
  } finally {
    submitting.value = false
  }
}

function openTaskCreate() {
  taskForm.templateId = templateOptions.value[0]?.value ?? ''
  taskForm.title = selectedTemplate.value?.title ?? ''
  taskForm.goal = ''
  showTaskCreate.value = true
}

function goToTemplates() {
  showTaskCreate.value = false
  openListTab()
}

async function submitTask() {
  if (!taskForm.templateId) {
    toast.error(t('orchestration.tasks.templateRequired'))
    return
  }
  if (!taskForm.title.trim()) {
    toast.error(t('orchestration.tasks.nameRequired'))
    return
  }
  if (!taskForm.goal.trim()) {
    toast.error(t('orchestration.tasks.goalRequired'))
    return
  }
  taskSubmitting.value = true
  try {
    const receipt = await api.createTask({
      templateId: taskForm.templateId,
      title: taskForm.title.trim(),
      goal: taskForm.goal.trim(),
    })
    showTaskCreate.value = false
    if (receipt.startError) {
      toast.warning(t('orchestration.tasks.startedWithWarning', { reason: receipt.startError }))
    } else if (receipt.planError?.length) {
      toast.warning(t('orchestration.tasks.planInvalid'))
    } else {
      toast.success(t('orchestration.tasks.started'))
    }
    await router.push(`/orchestrations/${receipt.id}`)
  } catch (error) {
    console.error('[orchestration] create task failed', error)
    toast.error(resolvePluginErrorText(context, error, 'orchestration.tasks.createFailed'))
  } finally {
    taskSubmitting.value = false
  }
}

function open(item: ListItemView) {
  void router.push(`/orchestrations/${item.id}`)
}

function openOrchestration(id: string) {
  void router.push(`/orchestrations/${id}`)
}

/** 行内删除入口只在 `deletable` 为真时渲染（在途编排必须先取消） */
const pendingDelete = ref<ListItemView | null>(null)
const deleting = ref(false)
const showDelete = computed({
  get: () => pendingDelete.value !== null,
  set: (open: boolean) => {
    if (!open) pendingDelete.value = null
  },
})

function confirmDelete(item: ListItemView) {
  pendingDelete.value = item
}

async function submitDelete() {
  const target = pendingDelete.value
  if (!target) return
  deleting.value = true
  try {
    const receipt = await api.remove(target.id)
    pendingDelete.value = null
    toast.success(t('orchestration.delete.success'))
    const warnings = receipt.warnings ?? []
    if (warnings.length) {
      // 删除已完成但资源没清干净：必须让人看见，不能当作成功静默吞掉。
      console.warn('[orchestration] delete left resources behind', warnings)
      toast.warning(t('orchestration.delete.worktreeWarnings', { n: warnings.length }))
    }
    await load({ quiet: true })
  } catch (error) {
    console.error('[orchestration] delete failed', error)
    toast.error(resolvePluginErrorText(context, error, 'orchestration.delete.failed'))
  } finally {
    deleting.value = false
  }
}

/**
 * 行是 `role="button"`（行内还有删除按钮，不能用嵌套 `<button>`）。
 * 键盘事件从子控件冒泡上来时直接忽略，否则按删除键会连带打开详情。
 */
function onRowKeydown(event: KeyboardEvent, item: ListItemView) {
  if (event.target !== event.currentTarget) return
  if (event.key !== 'Enter' && event.key !== ' ') return
  event.preventDefault()
  open(item)
}

function clearFilters() {
  filterProject.value = ''
  filterStatus.value = ''
}

function modeLabel(mode: string): string {
  const key = `orchestration.mode.${mode}`
  const text = t(key)
  return text === key ? mode : text
}

function progressPct(item: ListItemView): number {
  if (!item.nodeCount) return 0
  return Math.round((item.succeededCount / item.nodeCount) * 100)
}

function barClass(item: ListItemView): string {
  return toneBarClass[statusTone(item.status)]
}

function relativeTime(at: string): string {
  const parsed = Date.parse(at)
  if (!Number.isFinite(parsed)) return at
  const seconds = Math.max(0, Math.floor((Date.now() - parsed) / 1000))
  if (seconds < 60) return t('orchestration.time.secondsAgo', { n: seconds })
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return t('orchestration.time.minutesAgo', { n: minutes })
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return t('orchestration.time.hoursAgo', { n: hours })
  return t('orchestration.time.daysAgo', { n: Math.floor(hours / 24) })
}

// 路由页被 AppLayout 的 KeepAlive 缓存：新建编排后返回列表时若不重新取数，
// 用户看到的还是进入详情前的旧快照。首次挂载只取一次（activated 紧跟 mounted），
// 之后每次重新激活都刷新。
let skipFirstActivate = false
onMounted(() => {
  skipFirstActivate = true
  void load()
  stream.start()
})
onActivated(() => {
  if (skipFirstActivate) {
    skipFirstActivate = false
    return
  }
  // 静默刷新：保留列表内容，刷新完成后再替换，避免返回时闪一屏骨架
  void load({ quiet: true }).then(() => {
    if (activeTab.value === 'pool') maybeDetectPoolAgents()
  })
  stream.start()
  if (poolPollResume && activeTab.value === 'pool') {
    poolPollResume = false
    startPoolPoll()
  }
})
</script>

<template>
  <div class="h-full flex flex-col bg-[var(--bg-page)]" data-testid="orchestration-list">
    <div class="wb-toolbar">
      <div class="flex min-w-0 items-center gap-2.5">
        <svg
          class="w-4 h-4 shrink-0 text-[var(--text-secondary)]"
          fill="none"
          stroke="currentColor"
          viewBox="0 0 24 24"
        >
          <rect x="3" y="3" width="7" height="7" rx="1.5" stroke-width="1.5" />
          <rect x="14" y="14" width="7" height="7" rx="1.5" stroke-width="1.5" />
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="1.5"
            d="M10 6.5h4a2 2 0 0 1 2 2v5.5M6.5 10v4a2 2 0 0 0 2 2H14"
          />
        </svg>
        <h2
          class="truncate text-[calc(13px*var(--ui-scale))] font-semibold text-[var(--text-primary)]"
        >
          {{
            activeTab === 'tasks'
              ? t('orchestration.tasks.title')
              : activeTab === 'pool'
                ? t('orchestration.tabs.pool')
                : t('orchestration.list.title')
          }}
        </h2>
        <span
          v-if="tabItems.length"
          class="wb-mono rounded-full bg-[var(--bg-hover)] px-1.5 py-0.5 text-[calc(10px*var(--ui-scale))] text-[var(--text-secondary)]"
          >{{ tabItems.length }}</span
        >
      </div>
      <div class="flex shrink-0 items-center gap-2">
        <span
          v-if="activeTab !== 'pool' && stream.degraded"
          class="wb-mono rounded-full border border-[var(--border)] bg-[var(--bg-page)] px-2 py-0.5 text-[calc(10px*var(--ui-scale))] text-[var(--text-tertiary)]"
          data-testid="orchestration-realtime-degraded"
          >{{ t('orchestration.list.realtimeDegraded') }}</span
        >
        <button
          v-if="activeTab !== 'pool'"
          class="wb-btn-ghost"
          data-testid="orchestration-refresh"
          @click="load()"
        >
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.75"
              d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"
            />
          </svg>
          {{ t('orchestration.list.refresh') }}
        </button>
        <button
          v-if="activeTab !== 'pool'"
          class="wb-btn-primary"
          :data-testid="activeTab === 'tasks' ? 'task-create' : 'orchestration-create'"
          @click="activeTab === 'tasks' ? openTaskCreate() : openCreate()"
        >
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="1.75"
              d="M12 4v16m8-8H4"
            />
          </svg>
          {{
            activeTab === 'tasks' ? t('orchestration.tasks.create') : t('orchestration.list.create')
          }}
        </button>
      </div>
    </div>

    <div
      class="flex gap-1 border-b border-[var(--border)] px-6"
      role="tablist"
      :aria-label="t('orchestration.tabs.label')"
    >
      <button
        id="orchestration-tab-list"
        type="button"
        class="relative -mb-px border-b-2 px-3 py-2 text-[calc(12px*var(--ui-scale))] transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
        :class="
          activeTab === 'list'
            ? 'border-[var(--color-primary)] font-medium text-[var(--color-primary)]'
            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        "
        role="tab"
        :aria-selected="activeTab === 'list'"
        :tabindex="activeTab === 'list' ? 0 : -1"
        data-testid="orchestration-tab-list"
        @keydown="onTabKeydown($event, 'list')"
        @click="openListTab"
      >
        {{ t('orchestration.tabs.list') }}
      </button>
      <button
        id="orchestration-tab-tasks"
        type="button"
        class="relative -mb-px border-b-2 px-3 py-2 text-[calc(12px*var(--ui-scale))] transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
        :class="
          activeTab === 'tasks'
            ? 'border-[var(--color-primary)] font-medium text-[var(--color-primary)]'
            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        "
        role="tab"
        :aria-selected="activeTab === 'tasks'"
        :tabindex="activeTab === 'tasks' ? 0 : -1"
        data-testid="orchestration-tab-tasks"
        @keydown="onTabKeydown($event, 'tasks')"
        @click="openTasksTab"
      >
        {{ t('orchestration.tabs.tasks') }}
      </button>
      <button
        id="orchestration-tab-pool"
        type="button"
        class="relative -mb-px border-b-2 px-3 py-2 text-[calc(12px*var(--ui-scale))] transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
        :class="
          activeTab === 'pool'
            ? 'border-[var(--color-primary)] font-medium text-[var(--color-primary)]'
            : 'border-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        "
        role="tab"
        :aria-selected="activeTab === 'pool'"
        :tabindex="activeTab === 'pool' ? 0 : -1"
        data-testid="orchestration-tab-pool"
        @keydown="onTabKeydown($event, 'pool')"
        @click="openPoolTab"
      >
        {{ t('orchestration.tabs.pool') }}
      </button>
    </div>

    <div
      v-if="activeTab !== 'pool'"
      class="flex-1 overflow-auto px-6 py-6"
      role="tabpanel"
      :aria-labelledby="`orchestration-tab-${activeTab}`"
    >
      <div class="mx-auto max-w-5xl">
        <p
          v-if="activeTab === 'list'"
          class="mb-3 text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]"
        >
          {{ t('orchestration.list.templateHint') }}
        </p>
        <!-- 筛选条放在内容区：wb-toolbar 固定 48px 高，窄窗口下筛选与动作同排会溢出 -->
        <div class="mb-4 flex flex-wrap items-center gap-2">
          <AppSelectField
            v-model="filterProject"
            compact
            class="w-44"
            :label="t('orchestration.list.filterProject')"
            :placeholder="t('orchestration.list.allProjects')"
            :options="projectOptions"
            :disabled="loading"
          />
          <AppSelectField
            v-model="filterStatus"
            compact
            class="w-40"
            :label="t('orchestration.list.filterStatus')"
            :placeholder="t('orchestration.list.allStatuses')"
            :options="statusOptions"
            :disabled="loading"
          />
          <button v-if="hasFilters" class="wb-btn-ghost" @click="clearFilters">
            {{ t('orchestration.list.clearFilters') }}
          </button>
          <span class="flex-1"></span>
          <span
            v-if="tabItems.length"
            class="wb-mono text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]"
          >
            {{ filtered.length }} / {{ tabItems.length }}
          </span>
        </div>

        <!-- 加载态 -->
        <div
          v-if="loading"
          class="flex flex-col items-center justify-center py-20"
          role="status"
          data-testid="orchestration-loading"
        >
          <svg
            class="mb-3 h-5 w-5 animate-spin text-[var(--text-secondary)]"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              class="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              stroke-width="2"
            />
            <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v2a6 6 0 00-6 6H4z" />
          </svg>
          <p class="wb-mono text-xs text-[var(--text-secondary)]">
            {{ t('orchestration.list.loading') }}
          </p>
        </div>

        <!-- 空态：没有任何编排（工作流模板） -->
        <div
          v-else-if="activeTab === 'list' && templates.length === 0"
          class="flex flex-col items-center justify-center py-20"
          data-testid="orchestration-empty"
        >
          <div
            class="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--bg-hover)] text-[var(--text-tertiary)]"
          >
            <svg class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <rect x="3" y="3" width="7" height="7" rx="1.5" stroke-width="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" stroke-width="1.5" />
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.5"
                d="M10 6.5h4a2 2 0 0 1 2 2v5.5M6.5 10v4a2 2 0 0 0 2 2H14"
              />
            </svg>
          </div>
          <p class="text-sm font-medium text-[var(--text-primary)]">
            {{ t('orchestration.list.empty') }}
          </p>
          <p class="mt-1 max-w-md text-center text-xs text-[var(--text-secondary)]">
            {{ t('orchestration.list.emptyHint') }}
          </p>
          <button class="wb-btn-primary mt-5" @click="openCreate">
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.75"
                d="M12 4v16m8-8H4"
              />
            </svg>
            {{ t('orchestration.list.create') }}
          </button>
        </div>

        <!-- 空态：还没有任务。有可用模板时直接开任务；没有模板时给出回到编排的路径。 -->
        <div
          v-else-if="activeTab === 'tasks' && tasks.length === 0"
          class="flex flex-col items-center justify-center py-20"
          data-testid="task-empty"
        >
          <div
            class="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--bg-hover)] text-[var(--text-tertiary)]"
          >
            <svg class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.5"
                d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01"
              />
            </svg>
          </div>
          <p class="text-sm font-medium text-[var(--text-primary)]">
            {{ t('orchestration.tasks.empty') }}
          </p>
          <p class="mt-1 max-w-md text-center text-xs text-[var(--text-secondary)]">
            {{ t('orchestration.tasks.emptyHint') }}
          </p>
          <button
            v-if="templateOptions.length"
            class="wb-btn-primary mt-5"
            data-testid="task-empty-create"
            @click="openTaskCreate"
          >
            <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.75"
                d="M12 4v16m8-8H4"
              />
            </svg>
            {{ t('orchestration.tasks.create') }}
          </button>
          <button
            v-else
            class="wb-btn-primary mt-5"
            data-testid="task-empty-go-templates"
            @click="openListTab"
          >
            {{ t('orchestration.tasks.goToTemplates') }}
          </button>
          <p
            v-if="!templateOptions.length"
            class="mt-3 max-w-md text-center text-xs text-[var(--text-secondary)]"
          >
            {{ t('orchestration.tasks.noTemplatesHint') }}
          </p>
        </div>

        <!-- 空态：筛选后无结果（与「没有编排」区分，避免误导用户去新建） -->
        <div
          v-else-if="filtered.length === 0"
          class="flex flex-col items-center justify-center py-20"
          data-testid="orchestration-no-matches"
        >
          <div
            class="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--bg-hover)] text-[var(--text-tertiary)]"
          >
            <svg class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                stroke-width="1.5"
                d="M3 5h18l-7 8v5l-4 2v-7L3 5z"
              />
            </svg>
          </div>
          <p class="text-sm font-medium text-[var(--text-primary)]">
            {{ t('orchestration.list.noMatches') }}
          </p>
          <button class="wb-btn-ghost mt-4" @click="clearFilters">
            {{ t('orchestration.list.clearFilters') }}
          </button>
        </div>

        <div v-else class="space-y-2">
          <div
            v-for="item in filtered"
            :key="item.id"
            role="button"
            tabindex="0"
            class="group w-full cursor-pointer rounded-card border border-[var(--border)] bg-[var(--bg-card)] p-4 text-left shadow-card transition-[border-color,box-shadow,background-color] duration-200 hover:border-[var(--border-strong)] hover:shadow-card-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
            data-testid="orchestration-row"
            :data-id="item.id"
            :data-kind="item.templateId ? 'task' : 'template'"
            :data-status="item.status"
            @click="open(item)"
            @keydown="onRowKeydown($event, item)"
          >
            <div class="flex items-start gap-3">
              <div class="min-w-0 flex-1">
                <div class="flex min-w-0 flex-wrap items-center gap-2">
                  <span
                    class="min-w-0 truncate text-[calc(13px*var(--ui-scale))] font-semibold text-[var(--text-primary)]"
                  >
                    {{ item.title }}
                  </span>
                  <span
                    v-if="!item.templateId"
                    class="wb-mono rounded-tag border border-[var(--border)] px-1.5 py-0.5 text-[calc(10px*var(--ui-scale))] text-[var(--text-tertiary)]"
                    >{{ modeLabel(item.mode) }}</span
                  >
                  <span
                    v-if="!item.templateId && !item.hasPlan"
                    class="wb-mono rounded-tag border border-[var(--border)] px-1.5 py-0.5 text-[calc(10px*var(--ui-scale))] text-[var(--text-tertiary)]"
                    data-testid="orchestration-row-no-plan"
                    >{{ t('orchestration.list.noPlanTag') }}</span
                  >
                  <StatusBadge :status="item.status" :approved="item.approved" />
                </div>
                <div
                  class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[calc(11px*var(--ui-scale))] text-[var(--text-secondary)]"
                >
                  <span class="wb-mono inline-flex items-center gap-1 text-[var(--text-tertiary)]">
                    <svg
                      class="h-3 w-3 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                    >
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="1.75"
                        d="M3 7a2 2 0 012-2h4l2 2h6a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"
                      />
                    </svg>
                    {{ item.projectName }}
                  </span>
                  <span
                    v-if="item.templateId"
                    class="wb-mono inline-flex max-w-[16rem] items-center gap-1 text-[var(--text-tertiary)]"
                    :title="item.templateTitle || item.templateId"
                    data-testid="orchestration-row-template"
                  >
                    <svg
                      class="h-3 w-3 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      viewBox="0 0 24 24"
                      aria-hidden="true"
                    >
                      <rect x="3" y="3" width="7" height="7" rx="1.5" stroke-width="1.75" />
                      <rect x="14" y="14" width="7" height="7" rx="1.5" stroke-width="1.75" />
                      <path
                        stroke-linecap="round"
                        stroke-linejoin="round"
                        stroke-width="1.75"
                        d="M10 6.5h4a2 2 0 0 1 2 2v5.5M6.5 10v4a2 2 0 0 0 2 2H14"
                      />
                    </svg>
                    <span class="truncate">{{
                      t('orchestration.tasks.fromTemplate', {
                        title: item.templateTitle || item.templateId,
                      })
                    }}</span>
                  </span>
                  <span class="wb-mono">{{
                    t('orchestration.list.progress', {
                      done: item.succeededCount,
                      total: item.nodeCount,
                    })
                  }}</span>
                  <span v-if="item.failedCount" class="wb-mono text-[var(--color-danger-ink)]">
                    {{ t('orchestration.list.failedCount', { n: item.failedCount }) }}
                  </span>
                  <span class="wb-mono text-[var(--text-tertiary)]"
                    >{{ t('orchestration.list.updatedAt') }}
                    {{ relativeTime(item.updatedAt) }}</span
                  >
                </div>
              </div>
              <div class="flex shrink-0 items-center gap-2">
                <span
                  v-if="item.agents.length"
                  class="flex items-center -space-x-1"
                  :title="item.agents.join(', ')"
                  data-testid="orchestration-row-agents"
                >
                  <AgentIcon
                    v-for="agent in item.agents"
                    :key="agent"
                    :adapter="agent"
                    :size="15"
                  />
                </span>
                <button
                  v-if="item.deletable"
                  type="button"
                  class="flex h-6 w-6 items-center justify-center rounded-btn text-[var(--text-tertiary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--color-danger-ink)] focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
                  :aria-label="t('orchestration.list.delete')"
                  :title="t('orchestration.list.delete')"
                  data-testid="orchestration-row-delete"
                  @click.stop="confirmDelete(item)"
                >
                  <svg class="h-3.5 w-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path
                      stroke-linecap="round"
                      stroke-linejoin="round"
                      stroke-width="1.75"
                      d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
                    />
                  </svg>
                </button>
                <svg
                  class="h-3.5 w-3.5 text-[var(--text-tertiary)] transition-transform duration-200 group-hover:translate-x-0.5 group-hover:text-[var(--text-secondary)]"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    stroke-width="1.75"
                    d="M9 5l7 7-7 7"
                  />
                </svg>
              </div>
            </div>
            <div v-if="item.nodeCount" class="mt-3 flex items-center gap-2">
              <div
                class="h-1 flex-1 overflow-hidden rounded-full bg-[var(--bg-hover)]"
                role="progressbar"
                :aria-valuenow="progressPct(item)"
                aria-valuemin="0"
                aria-valuemax="100"
                :aria-label="
                  t('orchestration.list.progress', {
                    done: item.succeededCount,
                    total: item.nodeCount,
                  })
                "
              >
                <div
                  class="h-full rounded-full transition-[width] duration-300"
                  :class="barClass(item)"
                  :style="{ width: progressPct(item) + '%' }"
                ></div>
              </div>
              <span class="wb-mono text-[calc(10px*var(--ui-scale))] text-[var(--text-tertiary)]"
                >{{ progressPct(item) }}%</span
              >
            </div>
          </div>
        </div>
      </div>
    </div>

    <div
      v-else
      class="flex-1 overflow-auto"
      role="tabpanel"
      aria-labelledby="orchestration-tab-pool"
    >
      <AgentPoolArea
        :agents="poolAgents"
        @refresh="refreshPoolAgents"
        @changed="() => load({ quiet: true })"
        @open-orchestration="openOrchestration"
      />
    </div>

    <PluginModal v-model="showTaskCreate" :title="t('orchestration.tasks.createTitle')" size="md">
      <div
        v-if="templateOptions.length === 0"
        class="space-y-3"
        data-testid="task-create-no-templates"
      >
        <p class="text-[calc(13px*var(--ui-scale))] text-[var(--text-primary)]">
          {{ t('orchestration.tasks.noTemplates') }}
        </p>
        <p class="text-[calc(11px*var(--ui-scale))] text-[var(--text-secondary)]">
          {{ t('orchestration.tasks.noTemplatesHint') }}
        </p>
        <button type="button" class="wb-btn-ghost" @click="goToTemplates">
          {{ t('orchestration.tasks.goToTemplates') }}
        </button>
      </div>
      <div v-else class="space-y-4">
        <AppSelectField
          v-model="taskForm.templateId"
          :label="t('orchestration.tasks.template')"
          :options="templateOptions"
          required
          testid="task-create-template"
        />
        <p
          v-if="selectedTemplate"
          class="flex flex-wrap items-center gap-x-2 gap-y-1 text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]"
          data-testid="task-create-template-summary"
        >
          <span class="wb-mono">{{ selectedTemplate.projectName }}</span>
          <span aria-hidden="true">·</span>
          <span class="wb-mono">{{
            t('orchestration.tasks.templateNodes', { n: selectedTemplate.nodeCount })
          }}</span>
        </p>
        <AppTextField
          v-model="taskForm.title"
          :label="t('orchestration.tasks.name')"
          required
          testid="task-create-name"
        />
        <AppTextField
          v-model="taskForm.goal"
          :label="t('orchestration.tasks.goal')"
          multiline
          :rows="4"
          required
          testid="task-create-goal"
        />
        <p class="text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]">
          {{ t('orchestration.tasks.submitHint') }}
        </p>
      </div>
      <template #footer>
        <div class="flex justify-end gap-3">
          <button class="wb-btn-ghost" @click="showTaskCreate = false">
            {{ t('orchestration.tasks.cancel') }}
          </button>
          <button
            class="wb-btn-primary"
            :disabled="taskSubmitting || templateOptions.length === 0"
            :aria-busy="taskSubmitting"
            data-testid="task-create-submit"
            @click="submitTask"
          >
            {{
              taskSubmitting ? t('orchestration.tasks.submitting') : t('orchestration.tasks.submit')
            }}
          </button>
        </div>
      </template>
    </PluginModal>

    <PluginModal v-model="showDelete" :title="t('orchestration.delete.title')" size="sm">
      <p class="text-[calc(13px*var(--ui-scale))] text-[var(--text-primary)]">
        {{ t('orchestration.delete.message', { title: pendingDelete?.title ?? '' }) }}
      </p>
      <template #footer>
        <div class="flex justify-end gap-3">
          <button class="wb-btn-ghost" @click="pendingDelete = null">
            {{ t('orchestration.delete.cancel') }}
          </button>
          <button
            class="wb-btn-primary bg-[var(--color-danger)]"
            :disabled="deleting"
            data-testid="orchestration-delete-confirm"
            @click="submitDelete"
          >
            {{ t('orchestration.delete.confirm') }}
          </button>
        </div>
      </template>
    </PluginModal>

    <PluginModal v-model="showCreate" :title="t('orchestration.create.title')" size="md">
      <div class="space-y-4">
        <AppSelectField
          v-model="createForm.projectId"
          :label="t('orchestration.create.project')"
          :options="projectOptions"
          required
          testid="orchestration-create-project"
        />
        <AppTextField
          v-model="createForm.title"
          :label="t('orchestration.create.name')"
          testid="orchestration-create-name"
        />
        <AppTextField
          v-model="createForm.goal"
          :label="t('orchestration.create.goal')"
          multiline
          :rows="3"
          testid="orchestration-create-goal"
        />
        <AppSelectField
          v-model="createForm.mode"
          :label="t('orchestration.create.mode')"
          :options="modeOptions"
          testid="orchestration-create-mode"
        />
        <template v-if="isAutoMode">
          <AppSelectField
            v-if="orchestratorOptions.length"
            v-model="createForm.orchestratorAgentId"
            :label="t('orchestration.create.orchestrator')"
            :options="orchestratorOptions"
            :help="t('orchestration.create.orchestratorHint')"
            required
            testid="orchestration-create-orchestrator"
          />
          <div
            v-else
            class="flex flex-col items-start gap-2"
            data-testid="orchestration-create-no-orchestrator"
          >
            <p class="text-xs text-[var(--color-warning-ink)]">
              {{ t('orchestration.create.noOrchestrator') }}
            </p>
            <!-- 池成员已存在但 CLI 还没探测过时，先给出触发探测的入口，
                 而不是让人误以为「没有可用 Agent」 -->
            <button type="button" class="wb-btn-ghost" @click="refreshPoolAgents">
              {{ t('orchestration.pool.refreshCli') }}
            </button>
          </div>
          <div class="flex flex-col gap-1.5">
            <Toggle
              v-model="createForm.requireApproval"
              :label="t('orchestration.create.requireApproval')"
              data-testid="orchestration-create-approval"
            />
            <p class="text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]">
              {{ t('orchestration.create.requireApprovalHint') }}
            </p>
          </div>
        </template>
      </div>
      <template #footer>
        <div class="flex justify-end gap-3">
          <button class="wb-btn-ghost" @click="showCreate = false">
            {{ t('orchestration.create.cancel') }}
          </button>
          <button
            class="wb-btn-primary"
            :disabled="submitting"
            data-testid="orchestration-create-submit"
            @click="submitCreate"
          >
            {{ t('orchestration.create.submit') }}
          </button>
        </div>
      </template>
    </PluginModal>
  </div>
</template>
