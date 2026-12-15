<script setup lang="ts">
/**
 * 概览分区（票据 02 交付范围 + 票据 03 测速行）：目录授权横幅 + 环境条
 * （含 npm 源测速与推荐）+ agent 卡片（清单/顺序来自注册表）
 *
 * 票 07：CLI 卡片的第六态「已装 · 未初始化」由 usage 域给出（父层经
 * `sessionStates` 下传），本分区不自行探测会话数据。
 *
 * 卸载（本次新增）：卡片上的「卸载」经 `uninstall` 事件上抛，父层执行
 * 命令并回传结果；本分区只负责把 busy / uninstalling / 失败信号下传给卡。
 *
 * 安装：卡片上的「安装」经 `install` 事件上抛（与「安装」页同一条链式路径，
 * 缺 node 时父层转引导并自动重入）；在途由 `installing` 下传。
 */
import { computed, inject } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type {
  AgentDescriptor,
  AgentHubState,
  BootstrapState,
  CliId,
  InstallDomainState,
} from '../types'
import type { CliSessionState } from '../composables/useUsage'
import { BUILTIN_AGENTS } from '../registry'
import CliCard from './CliCard.vue'

const props = defineProps<{
  state: AgentHubState | null
  detecting: boolean
  installState: InstallDomainState | null
  speedTesting: boolean
  /** 各 CLI 的会话数据状态（票 07；缺项=不下结论） */
  sessionStates?: Partial<Record<CliId, CliSessionState>>
  /** 卸载失败信号：{ cli, error }（guest 拒绝/异常；瞬态提示，成功后由父层清除）
   * error 为友好 i18n 文案（ADR 0030：guest 业务码优先，原文不携带） */
  uninstallFailed?: { cli: CliId; error: string } | null
  /** 注册表 agent 清单（顺序/能力来自后端；缺省回退内置注册表） */
  agents?: AgentDescriptor[]
  /** Node.js 引导状态（P3；缺失=不渲染引导动作） */
  bootstrap?: BootstrapState | null
}>()
const emit = defineEmits<{
  detect: []
  auth: []
  'speed-test': []
  'goto-install': []
  launch: [cli: CliId]
  install: [cli: CliId]
  uninstall: [cli: CliId]
  'bootstrap-start': []
  'bootstrap-cancel': []
  'node-remove': []
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

/** 卡片清单：注册表派生（顺序即展示顺序） */
const agentList = computed(() => props.agents ?? BUILTIN_AGENTS)

/** 平台名（std::env::consts::OS 值域）→ 展示名；未知值回退原样 */
const OS_LABELS: Record<string, string> = {
  linux: 'Linux',
  windows: 'Windows',
  macos: 'macOS',
  android: 'Android',
  ios: 'iOS',
  freebsd: 'FreeBSD',
  openbsd: 'OpenBSD',
  netbsd: 'NetBSD',
  dragonfly: 'DragonFly BSD',
  solaris: 'Solaris',
}
function osLabel(os: string | null | undefined): string | null {
  if (!os) return null
  return OS_LABELS[os] ?? os
}

const envRows = computed(() => {
  const env = props.state?.env
  // 环境采集成功（envStatus=ok）时，字段缺值是「确认没装」——给「未安装」，
  // 不能落成通用「未检测」（那会被读成探测失败）；采集本身失败（unavailable）
  // 时整块不可信，各字段一律显示通用「未检测」
  const envOk = props.state?.envStatus === 'ok'
  const missing = t('hub.env.notInstalled')
  return [
    { label: t('hub.env.os'), value: osLabel(env?.os) },
    { label: t('hub.env.arch'), value: env?.arch },
    { label: t('hub.env.osVersion'), value: env?.osVersion },
    { label: t('hub.env.shell'), value: env?.shell },
    {
      label: t('hub.env.node'),
      value: env?.node ?? (envOk ? t('hub.env.nodeMissing') : null),
    },
    { label: t('hub.env.npm'), value: env?.npm ?? (envOk ? missing : null) },
    { label: t('hub.env.pnpm'), value: env?.pnpm ?? (envOk ? missing : null) },
    { label: t('hub.env.registry'), value: env?.registry },
    { label: t('hub.env.python'), value: env?.python ?? (envOk ? missing : null) },
  ]
})

/** 环境采集没结论（进程失败/超时/输出不可解析）：整块不可信，只给重试 */
const envUnavailable = computed(() => props.state?.envStatus === 'unavailable')

/**
 * 采集成功且确认没有 node（P3）：给「安装 Node.js（含 npm）」入口。
 * `unavailable` 时**不**出现该入口——探测故障不等于缺环境（否则用户会装第二份）。
 */
const nodeMissing = computed(
  () => props.state?.envStatus === 'ok' && !props.state?.env?.node,
)

/** 引导是否在途（在途时按钮换成阶段 + 取消） */
const bootRunning = computed(() => props.bootstrap?.active === true)
const bootPhaseKey = computed(() => {
  const phase = props.bootstrap?.phase
  return phase && phase !== 'idle' ? `hub.boot.phase.${phase}` : 'hub.boot.phase.preflight'
})

/** 本插件落位过的运行时版本（P4：升级 / 移除入口的真源；null = 没装过） */
const managedVersion = computed(() => props.bootstrap?.placedVersion ?? null)
/** 钉住版本（guest 常量）；与已落位版本不同 = 有新版本可升级 */
const upgradable = computed(
  () =>
    !!managedVersion.value &&
    !!props.bootstrap?.version &&
    managedVersion.value !== props.bootstrap?.version,
)
/** 删不掉的旧目录（占用 / 杀软）：只提示「重启后再清理」，不谎报已清干净 */
const cleanupPending = computed(() => props.bootstrap?.cleanupPending ?? [])

/** 是否有任意在途 run（安装/更新/卸载共用同一 run 管线，busy 期间全禁） */
const busy = computed(() => !!props.installState?.active)

/** 正在被卸载的 CLI（active run 属主；其余卡片照常禁用） */
const uninstalling = computed<CliId | null>(() => {
  const a = props.installState?.active
  return a?.action === 'uninstall' ? (a.cli as CliId) : null
})

/** 正在被安装/更新的 CLI（active run 属主；卡片按钮变「进行中…」） */
const installing = computed<CliId | null>(() => {
  const a = props.installState?.active
  return a && a.action !== 'uninstall' ? (a.cli as CliId) : null
})

/** node 环境是否就绪（npm-global 卸载依赖） */
const nodeReady = computed(() => !!props.state?.env?.node)

const speed = computed(() => props.installState?.mirror?.speed ?? null)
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

/** 推荐源（最快可达者，来自多源测速列表） */
const recommended = computed(() => {
  if (!speedDone.value || !speed.value?.recommend) return null
  return (speed.value.sources ?? []).find((s) => s.id === speed.value?.recommend) ?? null
})
const recommendMirror = computed(() => speed.value?.recommend === 'npmmirror')
</script>

<template>
  <div data-testid="panel-overview">
    <div v-if="state && !state.authGranted" class="ah-banner">
      <span class="ah-banner-ic">⚠</span>
      <span class="ah-banner-text">{{ t('hub.auth.banner') }}</span>
      <button type="button" class="ah-btn ah-btn-sm" data-testid="overview-auth" @click="emit('auth')">
        {{ t('hub.auth.action') }}
      </button>
    </div>

    <div class="ah-card" data-testid="overview-env">
      <div class="ah-env-head">
        <span class="ah-section-title">{{ t('hub.env.title') }}</span>
        <button
          type="button"
          class="ah-btn ah-btn-ghost ah-btn-sm"
          :disabled="detecting"
          data-testid="overview-detect"
          @click="emit('detect')"
        >
          {{ detecting ? t('hub.env.detecting') : envUnavailable ? t('hub.card.retry') : t('hub.env.detect') }}
        </button>
      </div>
      <div class="ah-env-rows">
        <div v-for="row in envRows" :key="row.label" class="ah-env-row">
          <span class="ah-env-label">{{ row.label }}</span>
          <span class="ah-env-value ah-mono">{{ row.value ?? t('hub.env.none') }}</span>
        </div>
      </div>

      <!-- 环境采集没结论：整块不可信（不逐字段下结论），只给重试入口 -->
      <div v-if="envUnavailable" class="ah-cli-error" data-testid="overview-env-unavailable">
        {{ t('hub.env.detectFailed') }}
      </div>

      <!-- 采集成功但没装 node：一键引导入口（P3）。在途时显示阶段 + 取消 -->
      <div v-if="nodeMissing" class="ah-speed-line" data-testid="overview-node-missing">
        <span class="ah-speed-text">{{ t('hub.env.node.missing') }}</span>
        <span class="ah-speed-line-btns">
          <button
            v-if="!bootRunning"
            type="button"
            class="ah-btn ah-btn-primary ah-btn-sm"
            data-testid="overview-node-install"
            @click="emit('bootstrap-start')"
          >
            {{ t('hub.env.node.install') }}
          </button>
          <template v-else>
            <span class="ah-cli-tag warn" data-testid="overview-node-phase">
              <span class="ah-cli-dot"></span>{{ t(bootPhaseKey) }}
            </span>
            <button
              type="button"
              class="ah-btn ah-btn-ghost ah-btn-sm"
              data-testid="overview-node-cancel"
              @click="emit('bootstrap-cancel')"
            >
              {{ t('hub.boot.cancel') }}
            </button>
          </template>
        </span>
      </div>

      <!-- 本插件装过运行时（P4）：给出升级 / 移除入口（都不静默执行，走确认弹窗） -->
      <div v-if="managedVersion" class="ah-speed-line" data-testid="overview-node-managed">
        <span class="ah-speed-text">
          {{ t('hub.env.node.managed', { version: managedVersion }) }}
        </span>
        <span class="ah-speed-line-btns">
          <!-- 升级在途：与「缺 node 安装」同一个阶段文案来源（guest phase） -->
          <span
            v-if="bootRunning"
            class="ah-cli-tag warn"
            data-testid="overview-node-managed-phase"
          >
            <span class="ah-cli-dot"></span>{{ t(bootPhaseKey) }}
          </span>
          <button
            v-if="upgradable && !bootRunning"
            type="button"
            class="ah-btn ah-btn-ghost ah-btn-sm"
            data-testid="overview-node-upgrade"
            @click="emit('bootstrap-start')"
          >
            {{ t('hub.env.node.upgrade', { version: props.bootstrap?.version }) }}
          </button>
          <button
            v-if="!bootRunning"
            type="button"
            class="ah-btn ah-btn-ghost ah-btn-sm"
            data-testid="overview-node-remove"
            @click="emit('node-remove')"
          >
            {{ t('hub.env.node.remove') }}
          </button>
        </span>
      </div>

      <!-- 旧版本目录删不掉（文件占用 / 杀软）：守住「不谎报清干净」 -->
      <div v-if="cleanupPending.length" class="ah-cli-error" data-testid="overview-cleanup-pending">
        {{ t('hub.env.node.cleanupPending', { paths: cleanupPending.join(', ') }) }}
      </div>

      <!-- npm 源测速（原型 b-ov：两源计时 + 推荐；动作在安装与更新页） -->
      <div class="ah-speed-line">
        <span v-if="speedDone && recommended" class="ah-speed-text">
          {{ t('hub.speed.recommended') }}
          <b class="ah-mono">{{ sourceLabel(recommended.id) }} {{ recommended.ms ?? '—' }} ms</b>
          <span class="ah-cli-tag ah-speed-tag" :class="recommendMirror ? 'warn' : 'ok'">
            <span class="ah-cli-dot"></span>{{ recommendMirror ? t('hub.speed.recommendMirror') : t('hub.speed.recommendOfficial') }}
          </span>
        </span>
        <span v-else-if="speedFailed" class="ah-speed-text ah-cli-error">{{ speedErrorText }}</span>
        <span v-else class="ah-speed-text"></span>
        <span class="ah-speed-line-btns">
          <button
            type="button"
            class="ah-btn ah-btn-ghost ah-btn-sm"
            :disabled="speedTesting"
            data-testid="overview-speed"
            @click="emit('speed-test')"
          >
            {{ speedTesting ? t('hub.speed.testing') : t('hub.speed.action') }}
          </button>
          <button
            v-if="recommendMirror"
            type="button"
            class="ah-btn ah-btn-ghost ah-btn-sm"
            data-testid="overview-goto-install"
            @click="emit('goto-install')"
          >
            {{ t('hub.speed.goto') }}
          </button>
        </span>
      </div>
    </div>

    <div class="ah-grid" data-testid="overview-clis">
      <CliCard
        v-for="agent in agentList"
        :key="agent.id"
        :cli-id="agent.id"
        :name="agent.displayName"
        :info="state?.clis?.[agent.id] ?? null"
        :session-state="props.sessionStates?.[agent.id]"
        :busy="busy"
        :uninstalling="uninstalling === agent.id"
        :installing="installing === agent.id"
        :uninstall-failed="props.uninstallFailed?.cli === agent.id ? props.uninstallFailed.error : undefined"
        :node-ready="nodeReady"
        @launch="(cli) => emit('launch', cli)"
        @install="(cli) => emit('install', cli)"
        @uninstall="(cli) => emit('uninstall', cli)"
        @retry="emit('detect')"
      />
    </div>
  </div>
</template>
