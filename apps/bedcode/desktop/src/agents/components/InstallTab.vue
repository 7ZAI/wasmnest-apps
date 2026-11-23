<script setup lang="ts">
/**
 * 安装与更新分区（票据 03）：镜像/测速卡片 + CLI 安装/更新行 + 执行输出控制台
 *
 * 设计真源：原型 `.scratch/agent-hub/prototype/index.html` #b-in。
 * 动作一律 emit 给宿主组件（useInstall 单实例在 AgentHubView），
 * 状态经 `plugin:bedcode:install` 事件回流。
 */
import { COMMANDS } from '@/commands'
import { invokeCommand } from '@/commands/invoke'
import { computed, inject, nextTick, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import { resolvePluginErrorText } from '@/utils/pluginError'
import type {
  AgentDescriptor,
  AgentHubState,
  CliDetectInfo,
  CliId,
  CliUpdateInfo,
  InstallDomainState,
} from '../types'
import { BUILTIN_AGENTS } from '../registry'
import CliIcon from './CliIcon.vue'

const props = defineProps<{
  detection: AgentHubState | null
  state: InstallDomainState | null
  output: string | null
  checking: boolean
  speedTesting: boolean
  /** 注册表 agent 清单（顺序/能力来自后端；缺省回退内置注册表） */
  agents?: AgentDescriptor[]
  /** 安装命令被拒的友好文案（业务码 / 异常；原文只进日志） */
  commandError?: string | null
}>()

const emit = defineEmits<{
  'speed-test': []
  'apply-mirror': [target: string]
  restore: []
  'check-updates': []
  install: [cli: CliId, useMirror: boolean]
  cancel: []
  auth: []
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

/** 安装行清单：注册表派生（顺序即展示顺序） */
const agentList = computed(() => props.agents ?? BUILTIN_AGENTS)

/**
 * 目录授权结果：fs 类动作（安装/换源/还原）依赖授权过的宿主 fs 通道；
 * 拒绝时置灰降级（避免逐次弹窗），测速/检查更新走 host-http 不受限
 */
const authGranted = computed(() => props.detection?.authGranted ?? false)

const nodeReady = computed(() => !!props.detection?.env?.node)

/** 本次安装临时镜像（spec：默认临时 --registry=npmmirror） */
const useMirror = ref(true)

/**
 * 命令描述缓存（guest `describe-install` 单一真源）：
 * - node 缺失时展示白名单安装命令（手工执行路径）
 * - 已装且 PATH 生效副本在 Hub prefix 外（C 口径：Hub 不代为更新）时，
 *   展示外部管理器的原地更新命令，不再给「更新」按钮
 */
interface DescribedCommand {
  command: string | null
  /** false = 生效副本由外部管理器持有（Hub 不写它） */
  managed: boolean
  /** 外部管理器 id（nvm / npm / pnpm / volta / native / standalone / system / unknown） */
  owner: string | null
}

const commands = ref<Record<string, DescribedCommand>>({})
const copiedCli = ref<CliId | null>(null)
let copiedTimer: ReturnType<typeof setTimeout> | null = null

async function loadCommands() {
  for (const agent of agentList.value) {
    const cli = agent.id
    try {
      const d = await invokeCommand(context, COMMANDS.AGENT_DESCRIBE_INSTALL, {
        cli,
        mirror: useMirror.value,
      })
      commands.value[cli] = {
        command: typeof d?.command === 'string' ? d.command : null,
        // 旧 guest 无 managed 字段：按 Hub 管理（不改变旧行为）
        managed: d?.managed !== false,
        owner: typeof d?.owner === 'string' ? d.owner : null,
      }
    } catch (e) {
      // 解析失败（无对应 recipe / unknown method）：行内不展示命令
      delete commands.value[cli]
      console.error('[Agent Hub] describe-install failed', cli, e)
    }
  }
}

watch([useMirror, () => props.detection], loadCommands, { immediate: true })

/** node 缺失降级行展示的命令（外部副本行有自己的一条，不复用） */
function degradedCommand(row: Row): string {
  return commands.value[row.cli]?.command ?? ''
}

async function copyCommand(cli: CliId, command: string) {
  try {
    await navigator.clipboard.writeText(command)
    copiedCli.value = cli
    if (copiedTimer) clearTimeout(copiedTimer)
    copiedTimer = setTimeout(() => {
      copiedCli.value = null
    }, 2000)
  } catch (e) {
    console.error('[Agent Hub] copy command failed', cli, e)
  }
}

const speed = computed(() => props.state?.mirror?.speed ?? null)
const npmrc = computed(() => props.state?.mirror?.npmrc ?? null)
/** 用户自定义源列表（可增删，测速/换源白名单一并纳入） */
const customSources = computed(() => props.state?.mirror?.customSources ?? [])
const activeRun = computed(() => props.state?.active ?? null)
const lastRun = computed(() => props.state?.last ?? null)

/** 当前生效源（npm config 实测值优先，npmrc 文件值兜底） */
const currentRegistry = computed(() => props.detection?.env?.registry ?? npmrc.value?.fileRegistry ?? null)

const speedDone = computed(() => speed.value?.status === 'ok')
const speedFailed = computed(() => speed.value?.status === 'error')

/** 测速失败文案：批量授权错误按稳定码给可操作提示，其余保持通用失败 */
const speedErrorText = computed(() => {
  const code = speed.value?.error
  if (code === 'consent.always-ask') return t('hub.speed.consentAlwaysAsk')
  if (typeof code === 'string' && code.startsWith('consent.')) {
    return t('hub.speed.consentFailed', { code })
  }
  return t('hub.speed.fail')
})

/** 批量落账触顶提示：放行方向不变，但用户必须知道下次仍会询问 */
const speedNoticeText = computed(() =>
  speed.value?.notice === 'consent.dropped-records'
    ? t('hub.speed.consentDroppedRecords')
    : null,
)

/** 单个源的不可达文案：授权被拒不得伪装成网络不可达 */
function sourceFailureText(reason?: string | null): string {
  return reason === 'denied' ? t('hub.speed.denied') : t('hub.speed.fail')
}

/** 内置源展示名（i18n；自定义源统一 "hub.speed.source.custom"） */
const SOURCE_LABELS: Record<string, string> = {
  npmmirror: 'hub.speed.source.npmmirror',
  npmjs: 'hub.speed.source.npmjs',
  huawei: 'hub.speed.source.huawei',
  tencent: 'hub.speed.source.tencent',
  yarn: 'hub.speed.source.yarn',
}
function sourceLabel(id: string): string {
  return t(SOURCE_LABELS[id] ?? 'hub.speed.source.custom')
}

/** 列表选择确认（两击防误触改 npmrc；4s 未确认自动复位） */
const confirmUrl = ref<string | null>(null)
let confirmTimer: ReturnType<typeof setTimeout> | null = null

function onSelectSource(url: string) {
  if (confirmUrl.value !== url) {
    confirmUrl.value = url
    if (confirmTimer) clearTimeout(confirmTimer)
    confirmTimer = setTimeout(() => {
      confirmUrl.value = null
    }, 4000)
    return
  }
  confirmUrl.value = null
  if (confirmTimer) clearTimeout(confirmTimer)
  emit('apply-mirror', url)
}

/** 自定义源输入：URL 校验在 guest 端，失败就地提示 */
const customUrl = ref('')
const customError = ref<string | null>(null)

async function onAddCustom() {
  const url = customUrl.value.trim()
  if (!url) return
  try {
    await invokeCommand(context, COMMANDS.AGENT_ADD_CUSTOM_SOURCE, { url })
    customUrl.value = ''
    customError.value = null
  } catch (e) {
    // ADR 0030：命令面错误原文只进日志；界面显示友好 i18n（guest 业务码优先）
    console.error('[Agent Hub] add-custom-source failed:', e)
    customError.value = resolvePluginErrorText(context, e, 'hub.inst.failed')
  }
}

async function onRemoveCustom(url: string) {
  try {
    await invokeCommand(context, COMMANDS.AGENT_REMOVE_CUSTOM_SOURCE, { url })
  } catch (e) {
    console.error('[Agent Hub] remove-custom-source failed', e)
  }
}

// ==================== CLI 行状态机 ====================

type RowAction = 'install' | 'update' | 'latest' | 'waiting'

interface Row {
  cli: CliId
  name: string
  info: CliDetectInfo | null
  update: CliUpdateInfo | null
  hint: string | null
  action: RowAction
  disabled: boolean
  /** 生效副本由外部管理器持有（C 口径）：非 null 时不给「更新」按钮 */
  external: { owner: string; command: string | null } | null
}

const rows = computed<Row[]>(() =>
  agentList.value.map((agent) => {
    const cli = agent.id
    const info = props.detection?.clis?.[cli] ?? null
    const update = props.state?.updates?.[cli] ?? null
    const busy = activeRun.value !== null
    const described = commands.value[cli]
    const external =
      described && described.managed === false
        ? { owner: described.owner ?? 'unknown', command: described.command }
        : null

    const row: Row = {
      cli,
      name: agent.displayName,
      info,
      update,
      hint: null,
      action: 'waiting',
      disabled: true,
      external,
    }

    if (!authGranted.value) {
      // 页顶已有授权横幅，行内不重复提示
      return row
    }
    if (!info || info.status === 'idle' || info.status === 'detecting') {
      row.hint = t('hub.card.detecting')
      return row
    }
    if (info.status === 'unavailable') {
      // 票 P0：探测没结论（不是「未安装」）——详情只进日志，行内给「检测失败」
      // + 重试入口（由概览页的检测按钮触发），不提供安装动作
      if (info.error) console.error('[Agent Hub] cli detect error:', info.error)
      row.hint = t('hub.card.unavailable')
      return row
    }
    // standalone 安装自带官方更新器（如 opencode 的 `upgrade`：curl 安装重跑
    // 官方脚本 / npm·pnpm 走包管理器），不依赖 node；npm-global 的安装/更新
    // 需要 node。
    //
    // 缺 node 时**仍给安装动作**：点了由 guest 以 `nodeMissing` 业务码拒绝，
    // 前端据此弹链式引导（装完 node 自动重入本次安装）。白名单命令照旧展示，
    // 供用户手动执行——两条路并存，不把用户堵死。
    const standalone = info.method === 'standalone'
    if (!nodeReady.value && !standalone) {
      row.hint = t('hub.inst.nodeGuide')
    }
    if (info.status === 'not-installed') {
      row.action = 'install'
      row.disabled = busy
      return row
    }
    if (update?.latest && update.outdated === false) {
      row.action = 'latest'
      row.disabled = busy
      return row
    }
    row.action = 'update'
    row.disabled = busy
    return row
  }),
)

// ==================== 输出控制台 ====================

const consoleEl = ref<HTMLElement | null>(null)
const consoleText = computed(() => {
  if (activeRun.value) return props.output
  return lastRun.value?.output ?? props.output
})
const consoleCommand = computed(() => activeRun.value?.command ?? lastRun.value?.command ?? null)
const consoleStatus = computed<'running' | 'ok' | 'error' | 'cancelled' | null>(() => {
  if (activeRun.value) return 'running'
  if (!lastRun.value) return null
  if (lastRun.value.ok) return 'ok'
  return lastRun.value.cancelled ? 'cancelled' : 'error'
})

// 输出增长时贴底滚动（终端回显惯例）
watch(
  () => consoleText.value,
  async () => {
    await nextTick()
    const el = consoleEl.value
    if (el) el.scrollTop = el.scrollHeight
  },
)
</script>

<template>
  <div class="ah-inst" data-testid="panel-install">
    <div v-if="!authGranted" class="ah-banner">
      <span class="ah-banner-ic">⚠</span>
      <span class="ah-banner-text">{{ t('hub.auth.banner') }}</span>
      <button type="button" class="ah-btn ah-btn-sm" @click="emit('auth')">
        {{ t('hub.auth.action') }}
      </button>
    </div>

    <!-- 镜像 / 测速 -->
    <div class="ah-card">
      <div class="ah-inst-head">
        <span class="ah-section-title">{{ t('hub.speed.title') }}</span>
        <button type="button" class="ah-btn ah-btn-ghost ah-btn-sm" :disabled="speedTesting" @click="emit('speed-test')">
          {{ speedTesting ? t('hub.speed.testing') : t('hub.speed.action') }}
        </button>
      </div>

      <div class="ah-speed-rows">
        <div class="ah-env-row">
          <span class="ah-env-label">{{ t('hub.speed.current') }}</span>
          <span class="ah-env-value ah-mono">{{ currentRegistry ?? '—' }}</span>
        </div>

        <!-- 测速结果：无框四列表格（源名称/地址/测速/操作，左对齐，不加表头） -->
        <div v-if="speed?.sources?.length" class="ah-speed-table">
          <div
            v-for="s in speed.sources"
            :key="s.id"
            class="ah-speed-row"
            :class="{ active: s.url === currentRegistry }"
          >
            <span class="ah-speed-name">
              {{ sourceLabel(s.id) }}
              <span v-if="s.id === speed?.recommend" class="ah-cli-tag ok ah-speed-mini">
                <span class="ah-cli-dot"></span>{{ t('hub.speed.recommended') }}
              </span>
              <span v-if="s.url === currentRegistry" class="ah-cli-tag ah-speed-mini">
                <span class="ah-cli-dot"></span>{{ t('hub.speed.currentTag') }}
              </span>
            </span>
            <span class="ah-speed-url ah-mono" :title="s.url">{{ s.url }}</span>
            <span class="ah-speed-ms ah-mono">{{ s.reachable ? `${s.ms} ms` : sourceFailureText(s.reason) }}</span>
            <button
              type="button"
              class="ah-btn ah-btn-ghost ah-btn-sm"
              :class="{ 'ah-btn-warn': confirmUrl === s.url }"
              :disabled="!authGranted || s.url === currentRegistry"
              @click="onSelectSource(s.url)"
            >
              {{ confirmUrl === s.url ? t('hub.mirror.persistConfirm') : t('hub.speed.select') }}
            </button>
          </div>
        </div>
        <div v-else-if="speedFailed" class="ah-cli-error">{{ speedErrorText }}</div>
        <div v-if="speedNoticeText" class="ah-cli-error">{{ speedNoticeText }}</div>

        <!-- 用户自定义源：添加 / 管理 -->
        <div class="ah-speed-custom">
          <input
            v-model="customUrl"
            class="ah-input ah-mono"
            type="text"
            :placeholder="t('hub.speed.addCustomPlaceholder')"
            data-testid="inst-custom-url"
            @keyup.enter="onAddCustom"
          />
          <button
            type="button"
            class="ah-btn ah-btn-ghost ah-btn-sm"
            :disabled="!customUrl.trim()"
            data-testid="inst-custom-add"
            @click="onAddCustom"
          >
            {{ t('hub.speed.addCustom') }}
          </button>
        </div>
        <div v-for="c in customSources" :key="c.id" class="ah-speed-row">
          <span class="ah-speed-name">{{ sourceLabel(c.id) }}</span>
          <span class="ah-speed-url ah-mono" :title="c.url">{{ c.url }}</span>
          <span class="ah-speed-ms"></span>
          <button
            type="button"
            class="ah-btn ah-btn-ghost ah-btn-sm"
            :disabled="!authGranted"
            @click="onRemoveCustom(c.url)"
          >
            {{ t('hub.speed.removeCustom') }}
          </button>
        </div>
        <div v-if="customError" class="ah-cli-error">{{ customError }}</div>
      </div>

      <div v-if="speedFailed" class="ah-cli-error">{{ t('hub.speed.fail') }}</div>

      <div v-if="speedDone || npmrc?.backupExists" class="ah-speed-actions">
        <span v-if="npmrc?.backupExists" class="ah-speed-actions-btns">
          <button
            type="button"
            class="ah-btn ah-btn-ghost ah-btn-sm"
            :disabled="!authGranted"
            @click="emit('restore')"
          >
            {{ t('hub.mirror.restore') }}
          </button>
        </span>
      </div>
    </div>

    <!-- CLI 安装 / 更新 -->
    <div class="ah-card">
      <div class="ah-inst-head">
        <span class="ah-section-title">{{ t('hub.inst.title') }}</span>
        <button
          type="button"
          class="ah-btn ah-btn-ghost ah-btn-sm"
          :disabled="checking || activeRun !== null"
          data-testid="inst-check-updates"
          @click="emit('check-updates')"
        >
          {{ checking ? t('hub.inst.checking') : t('hub.inst.check') }}
        </button>
      </div>

      <!-- 安装命令被拒（busy / 缺环境等）：就地可见，不静默吞掉 -->
      <div v-if="commandError" class="ah-cli-error" data-testid="inst-command-error">
        {{ commandError }}
      </div>

      <label class="ah-mirror-tmp">
        <input
          v-model="useMirror"
          type="checkbox"
          data-testid="inst-use-mirror"
          :data-checked="useMirror"
        />
        <span>{{ t('hub.mirror.tmp') }}</span>
      </label>

      <div class="ah-inst-rows">
        <div
          v-for="row in rows"
          :key="row.cli"
          class="ah-inst-row"
          :data-testid="`inst-row-${row.cli}`"
        >
          <span class="ah-cli-name">
            <CliIcon :cli-id="row.cli" />
            <span class="ah-cli-name-text">{{ row.name }}</span>
          </span>
          <span class="ah-inst-versions ah-mono">
            {{ row.info?.version ?? '—' }}
            <template v-if="row.update?.latest">
              → {{ row.update.latest }}
              <span v-if="row.update.outdated" class="ah-inst-outdated">↓</span>
            </template>
          </span>
          <span class="ah-inst-action">
            <span v-if="row.hint" class="ah-inst-hint">{{ row.hint }}</span>
            <button
              v-if="row.action === 'install'"
              type="button"
              class="ah-btn ah-btn-primary ah-btn-sm"
              :disabled="row.disabled || !authGranted"
              @click="emit('install', row.cli, useMirror)"
            >
              {{ t('hub.inst.install') }}
            </button>
            <span v-else-if="row.action === 'latest'" class="ah-cli-tag ok">
              <span class="ah-cli-dot"></span>{{ t('hub.inst.latest') }}
            </span>
            <!-- C 口径：生效副本由外部管理器持有 → Hub 不代为更新（不写 hub prefix） -->
            <span
              v-else-if="row.action === 'update' && row.external"
              class="ah-inst-hint"
              :data-testid="`inst-external-${row.cli}`"
            >
              {{ t('hub.inst.externalManaged', { manager: t(`hub.inst.owner.${row.external.owner}`) }) }}
            </span>
            <button
              v-else-if="row.action === 'update'"
              type="button"
              class="ah-btn ah-btn-ghost ah-btn-sm"
              :disabled="row.disabled || !authGranted"
              @click="emit('install', row.cli, useMirror)"
            >
              {{ t('hub.inst.update') }}
            </button>
            <span v-else-if="row.action === 'waiting' && nodeReady" class="ah-cli-tag">
              <span class="ah-cli-dot"></span>{{ t('hub.card.detecting') }}
            </span>
          </span>
          <!-- 外部管理器的原地更新命令（C 口径）：可复制到终端执行 -->
          <div
            v-if="row.external?.command"
            class="ah-inst-degraded"
            :data-testid="`inst-external-cmd-${row.cli}`"
          >
            <span class="ah-mono ah-inst-degraded-cmd">{{ row.external.command }}</span>
            <button
              type="button"
              class="ah-btn ah-btn-ghost ah-btn-sm"
              @click="copyCommand(row.cli, row.external.command)"
            >
              {{ copiedCli === row.cli ? t('hub.inst.copied') : t('hub.inst.copy') }}
            </button>
          </div>
          <!-- node 缺失降级：展示白名单解析命令 + 复制（spec §4.2），整行第二行 -->
          <div v-if="!nodeReady && !row.external && degradedCommand(row)" class="ah-inst-degraded">
            <span class="ah-mono ah-inst-degraded-cmd">{{ degradedCommand(row) }}</span>
            <button
              type="button"
              class="ah-btn ah-btn-ghost ah-btn-sm"
              @click="copyCommand(row.cli, degradedCommand(row))"
            >
              {{ copiedCli === row.cli ? t('hub.inst.copied') : t('hub.inst.copy') }}
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- 执行输出控制台 -->
    <div v-if="consoleStatus" class="ah-card">
      <div class="ah-inst-head">
        <span class="ah-section-title">{{ t('hub.inst.console') }}</span>
        <span class="ah-speed-actions-btns">
          <span class="ah-cli-tag" :class="{ ok: consoleStatus === 'ok', warn: consoleStatus === 'running', err: consoleStatus === 'error' }">
            <span class="ah-cli-dot"></span>
            {{ consoleStatus === 'running' ? t('hub.inst.running') : consoleStatus === 'ok' ? t('hub.inst.done') : consoleStatus === 'cancelled' ? t('hub.inst.cancelled') : t('hub.inst.failed') }}
          </span>
          <button v-if="activeRun && !activeRun.cancelRequested" type="button" class="ah-btn ah-btn-ghost ah-btn-sm" @click="emit('cancel')">
            {{ t('hub.inst.cancel') }}
          </button>
        </span>
      </div>
      <div v-if="consoleCommand" class="ah-console-cmd ah-mono">$ {{ consoleCommand }}</div>
      <pre ref="consoleEl" class="ah-console ah-mono">{{ consoleText || t('hub.inst.outputEmpty') }}</pre>
      <!-- 票 04（ADR 0030）：运行失败详情只进 guest 日志，界面显示友好 i18n -->
      <div v-if="lastRun?.error" class="ah-cli-error">{{ t('hub.inst.failed') }}</div>
    </div>
  </div>
</template>
