<script setup lang="ts">
/**
 * Agent 智能体：编排的「人」这一侧。
 *
 * 成员 = Agent Hub 已安装的 CLI + 模型 / 思考等级 + 标签 / 擅长 / 职责描述。编排
 * Agent 从这里选人，自动计划按职责描述匹配。CLI 清单与安装状态由 Agent 管理域
 * 下发（`orchestration.meta.agents`），前端不另造白名单。
 *
 * 类型下拉只收 **Agent Hub 已安装**的 CLI：新建时未安装的 CLI 不可选，模型与
 * 思考等级也只在选中已安装 CLI 后按其实际能力清单加载。编辑已卸载成员的旧配置
 * 时保留原 CLI 显示（禁用），既不改写历史配置，也不能把它切到另一个未安装 CLI。
 * 无桥接的 claude / codex 仍可配置，但卡片与下拉显式标「不可编排」，计划编辑器
 * 不会把它们列为候选（编排派发仍只走桥接）。
 */
import { computed, inject, onMounted, reactive, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import PluginModal from '@/components/PluginModal.vue'
import AppSelectField from '@/components/ui/AppSelectField.vue'
import AppTextField from '@/components/ui/AppTextField.vue'
import Toggle from '@/components/Toggle.vue'
import AgentIcon from '@/agents/components/AgentIcon.vue'
import {
  resolveAgentProfileError,
  useAgentProfiles,
} from '@/composables/orchestration/useAgentProfiles'
import { statusKey } from '@/composables/orchestration/useOrchestrations'
import type {
  AgentOption,
  AgentOrchestrationUsage,
  AgentProfileOptions,
  AgentProfileView,
} from '@/composables/orchestration/types'
import { parsePluginError } from '@/utils/pluginError'
import { useAcp, type AcpState } from '@/composables/useAcp'
import { useToast } from '@/composables/useToast'

const props = defineProps<{
  /** `orchestration.meta.agents`：全量已适配 CLI；ready = 已安装，orchestratable = 有桥接 */
  agents: AgentOption[]
}>()
const emit = defineEmits<{
  refresh: []
  changed: []
  'open-orchestration': [id: string]
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)
const api = useAgentProfiles(context)
const acp = useAcp(context)
const toast = useToast()

const profiles = ref<AgentProfileView[]>([])
const acpState = ref<AcpState | null>(null)
const acpEnabled = ref(true)
const acpSaving = ref(false)
const acpError = ref<string | null>(null)
const installingCli = ref<string | null>(null)
const loading = ref(false)
const loadError = ref<string | null>(null)

const editorOpen = ref(false)
const editing = ref<AgentProfileView | null>(null)
const saving = ref(false)
const formError = ref<string | null>(null)
const options = ref<AgentProfileOptions | null>(null)
const optionsError = ref<string | null>(null)

const deleteTarget = ref<AgentProfileView | null>(null)
const deleting = ref(false)
const checkingDelete = ref(false)
const deleteCheckFailed = ref(false)
const blockedOrchestrations = ref<AgentOrchestrationUsage[]>([])
const deleteError = ref<string | null>(null)

/** 程序化回填表单时挂起 CLI watcher：只在用户手动切 CLI 时清空 model / thinkingLevel。 */
let syncing = false

const form = reactive({
  name: '',
  cli: '',
  model: '',
  thinkingLevel: '',
  tagsText: '',
  specialtiesText: '',
  description: '',
  enabled: true,
})

/** 下拉里选「自定义…」时改用自由输入（目录可能滞后，不想丢掉手填新模型的能力） */
const customModel = ref(false)
const CUSTOM_MODEL = '__custom_model__'

/** Agent 类型的可选集 = Agent Hub 已安装的 CLI，未安装项不进入新建 / 切换候选。 */
const agentChoices = computed(() => props.agents.filter((agent) => agent.ready))
const installedAgents = agentChoices
/** 默认选中优先选可编排的已安装 CLI；一个都没装时保持空值，创建入口禁用。 */
const defaultCli = computed(() => {
  const preferred = installedAgents.value.find((agent) => agent.orchestratable)
  return preferred?.id ?? installedAgents.value[0]?.id ?? ''
})

/** 当前选中的 CLI 是否已安装：未安装时只允许保留原值并以停用态保存。 */
const selectedAgent = computed(() => props.agents.find((agent) => agent.id === form.cli) ?? null)
const selectedNotInstalled = computed(() => selectedAgent.value?.ready === false)

/** 编辑已卸载成员时保留当前 CLI 作为唯一不可选项，不让「改个标签」变成换 CLI。 */
const cliOptions = computed(() => {
  const out: { value: string; label: string; disabled?: boolean }[] = installedAgents.value.map(
    (agent) => ({
      value: agent.id,
      label: agent.orchestratable
        ? agent.displayName
        : `${agent.displayName} (${t('orchestration.pool.cliNoBridge')})`,
    }),
  )
  if (form.cli && !out.some((option) => option.value === form.cli)) {
    const known = props.agents.find((agent) => agent.id === form.cli)
    out.push({
      value: form.cli,
      label: `${known?.displayName ?? form.cli} (${t('orchestration.pool.cliNotInstalled')})`,
      disabled: true,
    })
  }
  return out
})

const thinkingOptions = computed(() => {
  const out: { value: string; label: string; disabled?: boolean }[] = (
    options.value?.thinkingLevels ?? []
  ).map((level) => ({ value: level, label: level }))
  // 旧配置里的等级即使当前目录不再返回也要显性保留，避免打开编辑时看似被清空。
  if (form.thinkingLevel && !out.some((option) => option.value === form.thinkingLevel)) {
    out.unshift({ value: form.thinkingLevel, label: form.thinkingLevel, disabled: true })
  }
  return out
})
const thinkingSelectDisabled = computed(
  () => selectedNotInstalled.value || !options.value || options.value.thinkingLevels.length === 0,
)
const modelCatalog = computed(() => options.value?.models ?? [])
/** 目录非空才有下拉意义；claude 等没有枚举入口的 CLI 直接自由输入 */
const hasModelCatalog = computed(() => modelCatalog.value.length > 0)
const showModelSelect = computed(() => hasModelCatalog.value && !customModel.value)

/** 编辑既有成员时，目录里已没有的模型也要留在下拉里（否则一保存就被清空） */
const modelSelectOptions = computed(() => {
  const out = modelCatalog.value.map((model) => ({
    value: model.value,
    label: model.label || model.value,
  }))
  if (form.model && !out.some((option) => option.value === form.model)) {
    out.unshift({ value: form.model, label: form.model })
  }
  out.push({ value: CUSTOM_MODEL, label: t('orchestration.pool.modelCustom') })
  return out
})
const modelSelectValue = computed(() => (customModel.value ? CUSTOM_MODEL : form.model))
const modelInputHelp = computed(() => {
  if (options.value && !hasModelCatalog.value) return t('orchestration.pool.modelCatalogEmpty')
  return ''
})
const thinkingHint = computed(() => {
  if (!options.value) return ''
  if (options.value.thinkingLevels.length === 0) return t('orchestration.pool.thinkingUnsupported')
  return ''
})
/** 无桥接 CLI：配置可保存，但编排节点不会列它（fail-visible，不静默） */
const bridgeHint = computed(() => {
  if (options.value && !options.value.bridgeCapable) return t('orchestration.pool.bridgeHint')
  return ''
})

/** Codex / Claude 走 ACP structured run；其它 CLI 不显示 adapter 三态。 */
function isStructuredCli(cli: string): boolean {
  return cli === 'codex' || cli === 'claude'
}

function adapterStateOf(profile: AgentProfileView): string {
  return profile.adapterState || (profile.ready ? 'ready' : 'cli-missing')
}

function adapterTag(profile: AgentProfileView): string {
  if (!isStructuredCli(profile.cli)) return ''
  if (!acpEnabled.value) return t('orchestration.pool.acpDisabled')
  switch (adapterStateOf(profile)) {
    case 'adapter-missing':
      return t('orchestration.pool.adapterMissing')
    case 'version-mismatch':
      return t('orchestration.pool.adapterVersionMismatch')
    case 'disabled':
      return t('orchestration.pool.acpDisabled')
    default:
      return ''
  }
}

function needsAdapterRepair(profile: AgentProfileView): boolean {
  if (!acpEnabled.value) return false
  if (!profile.enabled || !profile.ready || !isStructuredCli(profile.cli)) return false
  return ['adapter-missing', 'version-mismatch'].includes(adapterStateOf(profile))
}

function loginHint(profile: AgentProfileView): string {
  if (!isStructuredCli(profile.cli)) return ''
  if (profile.login === 'logged-out') return t('orchestration.pool.loginHint')
  return ''
}

async function loadAcp(): Promise<void> {
  try {
    const state = await acp.state()
    acpState.value = state
    acpEnabled.value = state.enabled
  } catch (error) {
    // 探测失败不阻断池列表：卡片按「adapter 缺失」展示，用户可重试安装。
    console.warn('[orchestration-pool] acp probe failed', error)
    acpState.value = null
  }
}

async function setAcpEnabled(value: boolean): Promise<void> {
  if (acpSaving.value) return
  acpSaving.value = true
  acpError.value = null
  try {
    const result = await acp.setEnabled(value)
    acpEnabled.value = result.enabled
    await Promise.all([load(), loadAcp()])
    emit('refresh')
  } catch (error) {
    console.error('[orchestration-pool] acp toggle failed', error)
    acpError.value = resolveAgentProfileError(
      context,
      error,
      'orchestration.pool.acpToggleFailed',
    )
  } finally {
    acpSaving.value = false
  }
}

async function installAdapter(profile: AgentProfileView): Promise<void> {
  if (installingCli.value) return
  installingCli.value = profile.cli
  acpError.value = null
  try {
    acpState.value = await acp.install(profile.cli)
    await load()
    toast.success(t('orchestration.pool.adapterInstalled'))
    emit('refresh')
  } catch (error) {
    console.error('[orchestration-pool] adapter install failed', error)
    acpError.value = resolveAgentProfileError(
      context,
      error,
      'orchestration.pool.adapterInstallFailed',
    )
  } finally {
    installingCli.value = null
  }
}

function onModelSelect(value: string | number) {
  if (value === CUSTOM_MODEL) {
    customModel.value = true
    form.model = ''
    return
  }
  customModel.value = false
  form.model = String(value)
}

function cliLabel(cli: string): string {
  return props.agents.find((agent) => agent.id === cli)?.displayName ?? cli
}

function chips(text: string): string[] {
  const out: string[] = []
  for (const raw of text.split(/[,，\n]/)) {
    const item = raw.trim()
    if (!item) continue
    if (!out.some((existing) => existing.toLowerCase() === item.toLowerCase())) out.push(item)
  }
  return out
}

function toText(values: string[]): string {
  return values.join(', ')
}

async function load() {
  loading.value = true
  loadError.value = null
  try {
    profiles.value = await api.list()
    void loadAcp()
  } catch (error) {
    console.error('[orchestration-pool] load failed', error)
    loadError.value = resolveAgentProfileError(context, error, 'orchestration.pool.loadFailed')
  } finally {
    loading.value = false
  }
}

function resetForm() {
  form.name = ''
  form.model = ''
  form.thinkingLevel = ''
  form.tagsText = ''
  form.specialtiesText = ''
  form.description = ''
  form.enabled = true
  formError.value = null
  customModel.value = false
  options.value = null
  optionsError.value = null
}

async function loadOptions(cli: string) {
  options.value = null
  optionsError.value = null
  if (!cli) return
  // 未安装 CLI 没有可用的模型 / 思考等级能力：不请求后端，也不展示任何目录项。
  const agent = props.agents.find((candidate) => candidate.id === cli)
  if (!agent?.ready) return
  try {
    options.value = await api.options(cli)
    if (!form.thinkingLevel && options.value.thinkingLevels.length === 0) {
      form.thinkingLevel = ''
    }
    // 目录里没有的模型（目录滞后 / CLI 换版本）留在自由输入，不让它静默消失。
    customModel.value =
      !!form.model && !options.value.models.some((model) => model.value === form.model)
  } catch (error) {
    console.error('[orchestration-pool] options failed', error)
    optionsError.value = resolveAgentProfileError(
      context,
      error,
      'orchestration.pool.optionsFailed',
    )
  }
}

function openCreate() {
  // 没有已安装 CLI 时新建没有合法 Agent 类型可选：入口保持禁用，避免提交必失败的表单。
  if (installedAgents.value.length === 0) return
  editing.value = null
  syncing = true
  resetForm()
  form.cli = defaultCli.value
  // 未安装 CLI 只能存为停用：打开表单时就按默认项的真实安装态落「启用」。
  form.enabled = selectedAgent.value?.ready !== false
  editorOpen.value = true
  syncing = false
  void loadOptions(form.cli)
}

function openEdit(profile: AgentProfileView) {
  editing.value = profile
  syncing = true
  resetForm()
  form.name = profile.name
  form.cli = profile.cli
  form.model = profile.model ?? ''
  form.thinkingLevel = profile.thinkingLevel ?? ''
  form.tagsText = toText(profile.tags)
  form.specialtiesText = toText(profile.specialties)
  form.description = profile.description
  // 卸载后保留的成员只能以停用态保存：后端拒绝「启用 + 未安装」。
  form.enabled = profile.enabled && profile.ready
  editorOpen.value = true
  syncing = false
  void loadOptions(form.cli)
}

// `flush: 'sync'` 是必需的：pre/post 回调会在整个回填块之后才执行，届时
// syncing 已复位，会把刚回填的 model / thinkingLevel 清空（H6）。
// 同步 flush 让「程序回填」与「用户手动切 CLI」在赋值当场就能区分。
watch(
  () => form.cli,
  (cli, previous) => {
    if (syncing || !editorOpen.value || cli === previous) return
    // 切到未安装 CLI 时自动落停用；切回已安装不自动启用，避免覆盖用户意图。
    if (selectedAgent.value?.ready === false) form.enabled = false
    form.thinkingLevel = ''
    form.model = ''
    void loadOptions(cli)
  },
  { flush: 'sync' },
)

async function save() {
  if (saving.value) return
  formError.value = null
  // required 标在 <div> 内的控件上不会触发原生约束校验：保存前显式判必填，
  // 空值不得直接进 api.create / update（L17）。
  if (!form.name.trim() || !form.cli || !form.description.trim()) {
    formError.value = t('orchestration.pool.requiredMissing')
    return
  }
  saving.value = true
  const input = {
    name: form.name.trim(),
    cli: form.cli,
    model: form.model.trim() || null,
    thinkingLevel: form.thinkingLevel.trim() || null,
    tags: chips(form.tagsText),
    specialties: chips(form.specialtiesText),
    description: form.description.trim(),
    // 未安装 CLI 不允许启用：表单里的启用开关此时已禁用，提交仍显式归一。
    enabled: selectedNotInstalled.value ? false : form.enabled,
  }
  try {
    if (editing.value) await api.update(editing.value.id, input)
    else await api.create(input)
    editorOpen.value = false
    await load()
    // 池成员变更会影响父视图的编排 Agent 可选清单（M34）
    emit('changed')
  } catch (error) {
    console.error('[orchestration-pool] save failed', error)
    formError.value = resolveAgentProfileError(context, error, 'orchestration.pool.saveFailed')
  } finally {
    saving.value = false
  }
}

async function toggleEnabled(profile: AgentProfileView) {
  // 未安装且当前停用的成员不能启用（后端会拒绝）；按钮此时也禁用。
  if (!profile.ready && !profile.enabled) return
  try {
    await api.update(profile.id, {
      name: profile.name,
      cli: profile.cli,
      model: profile.model,
      thinkingLevel: profile.thinkingLevel,
      tags: profile.tags,
      specialties: profile.specialties,
      description: profile.description,
      enabled: !profile.enabled,
    })
    await load()
    // 池成员变更会影响父视图的编排 Agent 可选清单（M34）
    emit('changed')
  } catch (error) {
    console.error('[orchestration-pool] toggle failed', error)
    loadError.value = resolveAgentProfileError(context, error, 'orchestration.pool.saveFailed')
  }
}

const PROFILE_IN_USE_CODE = 'com.wasmnest.bedcode.orchestration.pool.error.profile-in-use'

/** 打开删除确认：清掉上一次的弹窗内错误，再挂目标 */
async function requestDelete(profile: AgentProfileView) {
  if (checkingDelete.value) return
  checkingDelete.value = true
  deleteError.value = null
  deleteCheckFailed.value = false
  blockedOrchestrations.value = []
  try {
    blockedOrchestrations.value = await api.usage(profile.id)
    deleteTarget.value = profile
  } catch (error) {
    console.error('[orchestration-pool] usage check failed', error)
    deleteCheckFailed.value = true
    deleteError.value = resolveAgentProfileError(
      context,
      error,
      'orchestration.pool.deleteCheckFailed',
    )
    deleteTarget.value = profile
  } finally {
    checkingDelete.value = false
  }
}

function openBlockedOrchestration(id: string) {
  deleteTarget.value = null
  emit('open-orchestration', id)
}

async function confirmDelete() {
  const target = deleteTarget.value
  if (
    !target ||
    deleting.value ||
    blockedOrchestrations.value.length > 0 ||
    deleteCheckFailed.value
  ) {
    return
  }
  deleteError.value = null
  deleting.value = true
  try {
    await api.remove(target.id)
    deleteTarget.value = null
    await load()
    // 池成员变更会影响父视图的编排 Agent 可选清单（M34）
    emit('changed')
  } catch (error) {
    console.error('[orchestration-pool] delete failed', error)
    if (parsePluginError(error)?.code === PROFILE_IN_USE_CODE) {
      try {
        blockedOrchestrations.value = await api.usage(target.id)
      } catch (usageError) {
        console.error('[orchestration-pool] usage refresh failed', usageError)
      }
    }
    if (blockedOrchestrations.value.length === 0) {
      // 失败提示必须留在弹窗内：写进页面级 loadError 会被 Teleport 的 Modal 遮住（M27）
      deleteError.value = resolveAgentProfileError(
        context,
        error,
        'orchestration.pool.deleteFailed',
      )
    }
  } finally {
    deleting.value = false
  }
}

onMounted(load)
</script>

<template>
  <div class="orch-pool" data-testid="orchestration-pool">
    <div class="orch-pool-head">
      <div>
        <h2 class="wb-section-title">{{ t('orchestration.pool.title') }}</h2>
        <p class="orch-pool-sub">{{ t('orchestration.pool.subtitle') }}</p>
      </div>
      <div class="flex items-center gap-4">
        <Toggle
          v-if="acpState"
          :model-value="acpEnabled"
          :label="t('orchestration.pool.acpEnabled')"
          :disabled="acpSaving"
          data-testid="orchestration-pool-acp-toggle"
          @update:model-value="setAcpEnabled"
        />
        <button
          type="button"
          class="wb-btn-primary"
          :disabled="installedAgents.length === 0"
          data-testid="orchestration-pool-create"
          @click="openCreate"
        >
          {{ t('orchestration.pool.create') }}
        </button>
      </div>
    </div>

    <div v-if="installedAgents.length === 0" class="orch-pool-banner">
      <span class="orch-pool-banner-icon">i</span>
      <span class="orch-pool-banner-text">{{ t('orchestration.pool.noCli') }}</span>
      <button
        type="button"
        class="wb-btn-ghost orch-pool-btn-sm"
        data-testid="orchestration-pool-refresh-cli"
        @click="emit('refresh')"
      >
        {{ t('orchestration.pool.refreshCli') }}
      </button>
    </div>

    <div
      v-if="loadError"
      class="orch-pool-banner orch-pool-banner-warn"
      data-testid="orchestration-pool-error"
    >
      <span class="orch-pool-banner-icon">!</span>
      <span class="orch-pool-banner-text">{{ loadError }}</span>
      <button type="button" class="wb-btn-ghost orch-pool-btn-sm" @click="load">
        {{ t('orchestration.pool.retry') }}
      </button>
    </div>

    <div
      v-if="acpError"
      class="orch-pool-banner orch-pool-banner-warn"
      data-testid="orchestration-pool-acp-error"
      role="alert"
    >
      <span class="orch-pool-banner-icon">!</span>
      <span class="orch-pool-banner-text">{{ acpError }}</span>
      <button type="button" class="wb-btn-ghost orch-pool-btn-sm" @click="loadAcp">
        {{ t('orchestration.pool.retry') }}
      </button>
    </div>

    <p v-if="loading" class="orch-pool-empty">{{ t('orchestration.pool.loading') }}</p>
    <div
      v-else-if="profiles.length === 0"
      class="orch-pool-empty"
      data-testid="orchestration-pool-empty"
    >
      <div
        class="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[var(--bg-hover)] text-[var(--text-tertiary)]"
      >
        <svg class="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="1.5"
            d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z"
          />
        </svg>
      </div>
      <p class="text-sm font-medium text-[var(--text-primary)]">
        {{ t('orchestration.pool.emptyTitle') }}
      </p>
      <p class="orch-pool-empty-hint mx-auto max-w-md">
        {{ t('orchestration.pool.emptyHint') }}
      </p>
      <button
        type="button"
        class="wb-btn-primary mt-5"
        :disabled="installedAgents.length === 0"
        data-testid="orchestration-pool-empty-create"
        @click="openCreate"
      >
        <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path
            stroke-linecap="round"
            stroke-linejoin="round"
            stroke-width="1.75"
            d="M12 4v16m8-8H4"
          />
        </svg>
        {{ t('orchestration.pool.create') }}
      </button>
    </div>

    <div v-else class="orch-pool-grid">
      <article
        v-for="profile in profiles"
        :key="profile.id"
        class="orch-pool-surface orch-pool-card"
        :class="{ 'orch-pool-card-disabled': !profile.enabled }"
        data-testid="orchestration-pool-card"
        :data-profile-id="profile.id"
      >
        <div class="orch-pool-card-head">
          <span class="orch-pool-avatar">
            <AgentIcon :adapter="profile.cli" :size="18" />
          </span>
          <div class="min-w-0 flex-1">
            <div class="orch-pool-name-row">
              <span class="orch-pool-name">{{ profile.name }}</span>
              <span class="orch-pool-status" :class="profile.enabled ? 'ok' : 'warn'">
                <span class="orch-pool-dot"></span>
                {{
                  profile.enabled
                    ? t('orchestration.pool.enabled')
                    : t('orchestration.pool.disabled')
                }}
              </span>
              <span v-if="!profile.ready" class="orch-pool-tag orch-pool-tag-warn">
                {{ t('orchestration.pool.cliNotInstalled') }}
              </span>
              <span
                v-else-if="!profile.orchestratable && adapterTag(profile) === ''"
                class="orch-pool-tag orch-pool-tag-warn"
                data-testid="orchestration-pool-no-bridge"
              >
                {{ t('orchestration.pool.noBridgeTag') }}
              </span>
              <span
                v-if="adapterTag(profile)"
                class="orch-pool-tag orch-pool-tag-warn"
                data-testid="orchestration-pool-adapter-state"
              >
                {{ adapterTag(profile) }}
              </span>
              <span
                v-if="isStructuredCli(profile.cli) && profile.login === 'logged-out'"
                class="orch-pool-tag orch-pool-tag-warn"
                :title="loginHint(profile)"
                data-testid="orchestration-pool-login-required"
              >
                {{ t('orchestration.pool.loginRequired') }}
              </span>
              <span
                v-else-if="profile.adapterVersion"
                class="orch-pool-tag orch-pool-tag-muted wb-mono"
                data-testid="orchestration-pool-adapter-version"
              >
                {{ t('orchestration.pool.adapterVersion', { version: profile.adapterVersion }) }}
              </span>
            </div>
            <div class="orch-pool-meta">
              <span>{{ cliLabel(profile.cli) }}</span>
              <span v-if="profile.model" class="wb-mono">{{ profile.model }}</span>
              <span v-if="profile.thinkingLevel" class="orch-pool-tag">
                {{ t('orchestration.pool.thinkingChip', { level: profile.thinkingLevel }) }}
              </span>
            </div>
          </div>
        </div>

        <p class="orch-pool-desc">{{ profile.description }}</p>

        <div v-if="profile.specialties.length" class="orch-pool-chips">
          <span class="orch-pool-chips-label">{{ t('orchestration.pool.specialties') }}</span>
          <span v-for="item in profile.specialties" :key="item" class="orch-pool-tag">{{
            item
          }}</span>
        </div>
        <div v-if="profile.tags.length" class="orch-pool-chips">
          <span class="orch-pool-chips-label">{{ t('orchestration.pool.tags') }}</span>
          <span
            v-for="item in profile.tags"
            :key="item"
            class="orch-pool-tag orch-pool-tag-muted"
            >{{ item }}</span
          >
        </div>

        <div class="orch-pool-foot">
          <button
            v-if="needsAdapterRepair(profile)"
            type="button"
            class="wb-btn-ghost orch-pool-btn-sm"
            :disabled="installingCli !== null"
            data-testid="orchestration-pool-adapter-install"
            @click="installAdapter(profile)"
          >
            {{
              installingCli === profile.cli
                ? t('orchestration.pool.adapterInstalling')
                : t('orchestration.pool.adapterInstall')
            }}
          </button>
          <button
            type="button"
            class="wb-btn-ghost orch-pool-btn-sm"
            data-testid="orchestration-pool-edit"
            @click="openEdit(profile)"
          >
            {{ t('orchestration.pool.edit') }}
          </button>
          <button
            type="button"
            class="wb-btn-ghost orch-pool-btn-sm"
            :disabled="!profile.ready && !profile.enabled"
            data-testid="orchestration-pool-toggle"
            @click="toggleEnabled(profile)"
          >
            {{ profile.enabled ? t('orchestration.pool.disable') : t('orchestration.pool.enable') }}
          </button>
          <button
            type="button"
            class="wb-btn-ghost orch-pool-btn-sm orch-pool-danger"
            :disabled="checkingDelete"
            data-testid="orchestration-pool-delete"
            @click="requestDelete(profile)"
          >
            {{
              checkingDelete
                ? t('orchestration.pool.deleteChecking')
                : t('orchestration.pool.delete')
            }}
          </button>
        </div>
      </article>
    </div>

    <!-- lg：成对网格需要内容宽 ≥ 2×220px + gap，md 扣内边距后只够单列 -->
    <PluginModal
      v-model="editorOpen"
      :title="editing ? t('orchestration.pool.editTitle') : t('orchestration.pool.createTitle')"
      size="lg"
    >
      <div class="orch-pool-form" data-testid="orchestration-pool-form">
        <AppTextField
          v-model="form.name"
          :label="t('orchestration.pool.name')"
          required
          testid="orchestration-pool-name"
        />
        <div class="orch-pool-form-row">
          <AppSelectField
            v-model="form.cli"
            :label="t('orchestration.pool.cli')"
            :options="cliOptions"
            :help="selectedNotInstalled ? t('orchestration.pool.cliNotInstalledHint') : ''"
            required
            testid="orchestration-pool-cli"
          />
          <AppSelectField
            v-model="form.thinkingLevel"
            :label="t('orchestration.pool.thinking')"
            :options="thinkingOptions"
            :placeholder="t('orchestration.pool.thinkingDefault')"
            :help="thinkingHint"
            :disabled="thinkingSelectDisabled"
            testid="orchestration-pool-thinking"
          />
        </div>
        <p
          v-if="bridgeHint"
          class="orch-pool-form-hint"
          data-testid="orchestration-pool-bridge-hint"
        >
          {{ bridgeHint }}
        </p>
        <div>
          <AppSelectField
            v-if="showModelSelect"
            :model-value="modelSelectValue"
            :label="t('orchestration.pool.model')"
            :options="modelSelectOptions"
            :placeholder="t('orchestration.pool.modelPlaceholder')"
            :help="t('orchestration.pool.modelHelp')"
            testid="orchestration-pool-model"
            @update:model-value="onModelSelect"
          />
          <AppTextField
            v-else
            v-model="form.model"
            :label="t('orchestration.pool.model')"
            :placeholder="t('orchestration.pool.modelPlaceholder')"
            :help="modelInputHelp"
            :disabled="selectedNotInstalled"
            testid="orchestration-pool-model-custom"
          />
          <p v-if="optionsError" class="orch-pool-form-hint">{{ optionsError }}</p>
        </div>
        <div class="orch-pool-form-row">
          <AppTextField
            v-model="form.tagsText"
            :label="t('orchestration.pool.tags')"
            :help="t('orchestration.pool.listHelp')"
            testid="orchestration-pool-tags"
          />
          <AppTextField
            v-model="form.specialtiesText"
            :label="t('orchestration.pool.specialties')"
            :help="t('orchestration.pool.specialtiesHelp')"
            testid="orchestration-pool-specialties"
          />
        </div>
        <AppTextField
          v-model="form.description"
          :label="t('orchestration.pool.description')"
          multiline
          :rows="3"
          :help="t('orchestration.pool.descriptionHelp')"
          required
          testid="orchestration-pool-description"
        />
        <div class="orch-pool-switches">
          <Toggle
            v-model="form.enabled"
            :label="t('orchestration.pool.enabled')"
            :disabled="selectedNotInstalled"
            data-testid="orchestration-pool-enabled"
          />
        </div>
        <p
          v-if="formError"
          class="orch-pool-form-error"
          role="alert"
          data-testid="orchestration-pool-form-error"
        >
          {{ formError }}
        </p>
      </div>
      <template #footer>
        <div class="flex justify-end gap-3">
          <button type="button" class="wb-btn-ghost" @click="editorOpen = false">
            {{ t('orchestration.pool.cancel') }}
          </button>
          <button
            type="button"
            class="wb-btn-primary"
            :disabled="saving"
            data-testid="orchestration-pool-save"
            @click="save"
          >
            {{ saving ? t('orchestration.pool.saving') : t('orchestration.pool.save') }}
          </button>
        </div>
      </template>
    </PluginModal>

    <PluginModal
      :model-value="!!deleteTarget"
      :title="
        blockedOrchestrations.length > 0
          ? t('orchestration.pool.deleteBlockedTitle')
          : t('orchestration.pool.deleteTitle')
      "
      size="sm"
      @update:model-value="(open: boolean) => !open && (deleteTarget = null)"
    >
      <template v-if="blockedOrchestrations.length > 0">
        <p class="orch-pool-delete-copy">
          {{
            t('orchestration.pool.deleteBlocked', {
              name: deleteTarget?.name ?? '',
              count: blockedOrchestrations.length,
            })
          }}
        </p>
        <ul
          class="orch-pool-blocked-list"
          role="list"
          data-testid="orchestration-pool-blocked-tasks"
        >
          <li
            v-for="orchestration in blockedOrchestrations"
            :key="orchestration.id"
            class="orch-pool-blocked-item"
          >
            <button
              type="button"
              class="orch-pool-blocked-link"
              data-testid="orchestration-pool-blocked-task"
              @click="openBlockedOrchestration(orchestration.id)"
            >
              {{ orchestration.title }}
            </button>
            <span class="orch-pool-blocked-status">
              {{ t(statusKey(orchestration.status)) }}
            </span>
          </li>
        </ul>
      </template>
      <p v-else-if="!deleteCheckFailed" class="orch-pool-delete-copy">
        {{ t('orchestration.pool.deleteConfirm', { name: deleteTarget?.name ?? '' }) }}
      </p>
      <p
        v-if="deleteError"
        class="orch-pool-form-error"
        role="alert"
        data-testid="orchestration-pool-delete-error"
      >
        {{ deleteError }}
      </p>
      <template #footer>
        <div class="flex justify-end gap-3">
          <button
            v-if="blockedOrchestrations.length > 0 || deleteCheckFailed"
            type="button"
            class="wb-btn-ghost"
            @click="deleteTarget = null"
          >
            {{ t('orchestration.pool.close') }}
          </button>
          <template v-else>
            <button type="button" class="wb-btn-ghost" @click="deleteTarget = null">
              {{ t('orchestration.pool.cancel') }}
            </button>
            <button
              type="button"
              class="orch-pool-btn-danger"
              :disabled="deleting"
              data-testid="orchestration-pool-delete-confirm"
              @click="confirmDelete"
            >
              {{ t('orchestration.pool.delete') }}
            </button>
          </template>
        </div>
      </template>
    </PluginModal>
  </div>
</template>

<style scoped>
.orch-pool {
  padding: 18px 20px 26px;
}

.orch-pool-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 16px;
  margin-bottom: 14px;
}

.orch-pool-sub {
  margin-top: 6px;
  font-size: var(--font-size-tag);
  color: var(--text-tertiary);
  max-width: 78ch;
}

.orch-pool-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 12px;
}

.orch-pool-card {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 190px;
}

.orch-pool-card-disabled {
  opacity: 0.72;
}

.orch-pool-card-head {
  display: flex;
  align-items: flex-start;
  gap: 10px;
}

.orch-pool-avatar {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  border-radius: 9px;
  background: var(--bg-hover);
  border: 1px solid var(--border);
  flex: none;
}

.orch-pool-name-row {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}

.orch-pool-name {
  font-weight: 600;
  font-size: var(--font-size-base);
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 100%;
}

.orch-pool-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 4px;
  font-size: var(--font-size-tag);
  color: var(--text-tertiary);
}

.orch-pool-desc {
  font-size: var(--font-size-tag);
  line-height: 1.55;
  color: var(--text-secondary);
  display: -webkit-box;
  -webkit-line-clamp: 3;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.orch-pool-chips {
  display: flex;
  align-items: center;
  gap: 5px;
  flex-wrap: wrap;
}

.orch-pool-chips-label {
  font-size: var(--font-size-tag);
  color: var(--text-tertiary);
  margin-right: 2px;
}

.orch-pool-tag {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: var(--bg-hover);
  color: var(--text-secondary);
  font-size: var(--font-size-tag);
  line-height: 1.6;
  white-space: nowrap;
}

.orch-pool-tag-muted {
  color: var(--text-tertiary);
  background: transparent;
}

.orch-pool-tag-warn {
  color: var(--color-warning-ink);
  border-color: color-mix(in srgb, var(--color-warning) 40%, transparent);
  background: var(--color-warning-light);
}

.orch-pool-foot {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-top: auto;
  padding-top: 4px;
  border-top: 1px solid var(--border);
}

.orch-pool-danger {
  color: var(--color-danger-ink);
  margin-left: auto;
}

.orch-pool-empty {
  padding: 48px 12px;
  text-align: center;
  color: var(--text-tertiary);
  font-size: var(--font-size-base);
}

.orch-pool-empty-hint {
  margin-top: 6px;
  font-size: var(--font-size-tag);
}

.orch-pool-form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

/* 短字段成对排布：auto-fit 按弹窗实际宽度回退单列，不依赖视口断点 */
.orch-pool-form-row {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(220px, 100%), 1fr));
  gap: 14px;
}

.orch-pool-form-hint,
.orch-pool-form-error {
  margin-top: 4px;
  font-size: var(--font-size-tag);
}

.orch-pool-form-hint {
  color: var(--text-tertiary);
}

.orch-pool-form-error {
  color: var(--color-danger-ink);
}

.orch-pool-switches {
  display: flex;
  gap: 22px;
  flex-wrap: wrap;
}

.orch-pool-delete-copy {
  font-size: var(--font-size-base);
  color: var(--text-secondary);
  line-height: 1.6;
}

.orch-pool-blocked-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 12px;
}

.orch-pool-blocked-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 10px;
  border: 1px solid var(--border);
  border-radius: var(--radius-button);
  background: var(--bg-hover);
}

.orch-pool-blocked-link {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  border: 0;
  background: transparent;
  color: var(--color-primary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.orch-pool-blocked-status {
  flex: none;
  color: var(--text-tertiary);
  font-size: var(--font-size-tag);
}

.orch-pool-surface {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-card);
  padding: 14px 16px;
}

.orch-pool-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 12px;
  margin-bottom: 14px;
  border: 1px solid color-mix(in srgb, var(--color-info) 30%, transparent);
  border-radius: var(--radius-card);
  background: var(--color-info-light);
  color: var(--text-secondary);
  font-size: var(--font-size-tag);
}

.orch-pool-banner-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--color-info);
  color: var(--color-primary-contrast);
  font-size: 11px;
  font-weight: 600;
  flex: none;
}

.orch-pool-banner-text {
  flex: 1;
  min-width: 0;
}

.orch-pool-status {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 7px;
  border-radius: 999px;
  border: 1px solid var(--border);
  font-size: var(--font-size-tag);
  line-height: 1.6;
  white-space: nowrap;
}

.orch-pool-status.ok {
  color: var(--color-success-ink);
  border-color: color-mix(in srgb, var(--color-success) 35%, transparent);
  background: var(--color-success-light);
}

.orch-pool-status.warn {
  color: var(--color-warning-ink);
  border-color: color-mix(in srgb, var(--color-warning) 40%, transparent);
  background: var(--color-warning-light);
}

.orch-pool-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--text-tertiary);
}

.orch-pool-status.ok .orch-pool-dot {
  background: var(--color-success);
}

.orch-pool-status.warn .orch-pool-dot {
  background: var(--color-warning);
}

.orch-pool-btn-sm {
  height: 26px;
  padding: 0 10px;
  font-size: var(--font-size-tag);
}

.orch-pool-btn-danger {
  height: 32px;
  padding: 0 14px;
  border-radius: var(--radius-button);
  background: var(--color-danger);
  color: var(--color-primary-contrast);
  font: inherit;
  font-size: var(--font-size-base);
  cursor: pointer;
}

.orch-pool-btn-danger:disabled {
  opacity: 0.55;
  cursor: default;
}
.orch-pool-banner-warn {
  border-color: color-mix(in srgb, var(--color-danger) 35%, transparent);
  background: var(--color-danger-light);
}

.orch-pool-banner-warn .orch-pool-banner-icon {
  background: var(--color-danger);
}
</style>
