<script setup lang="ts">
/**
 * 单 CLI 卡片：官方图标 + 状态徽章 + 版本/安装方式 + 双安装警告 + 卸载动作
 *
 * 徽章色语义：ok=success；双安装=warning；unavailable=danger（探测无结论）；其余中性
 *
 * 三态语义（票 P0）：`not-installed`（探测成功且确认未装）给安装入口；
 * `unavailable`（探测没结论：进程失败/超时/输出不可解析）只给「重试检测」——
 * 两者不可混同，否则用户会把「没测出来」当成「没装」而重复安装。
 *
 * 票 07 新增第六态「已装 · 未初始化」：`sessionState === 'empty'`（装了但
 * 扫描后零会话数据，如本机 codex —— `~/.codex/` 存在却从未跑过会话）。
 * 该信号由 usage 域给出（`useUsage.cliSessionState`），本组件不自行探测；
 * 三种未定状态（未扫描 / 未授权 / 扫描中）由上游归为 `unknown`，此时仍走
 * 常规「已装」——**宁可少一次提醒也不误报**。
 *
 * 卸载（本次新增）：仅已装卡片出现；确认弹窗防误触（点「卸载」开弹窗，
 * 弹窗内确认才发命令）。busy（任意在途 run）禁用；双安装 / 未知安装方式 /
 * npm-global 缺 node 不提供自动卸载（手动）。运行中由父层经 `uninstalling`
 * 标注。
 *
 * 安装：仅 `not-installed` 卡片出现（概览即闭环入口，干净机器不必先切到
 * 「安装」页）。缺 node 时 guest 以业务码拒绝，父层转链式引导（装完 node
 * 自动重入），本组件不判断 node 是否就绪。
 */
import { computed, inject, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { CliDetectInfo, CliId } from '../types'
import type { CliSessionState } from '../composables/useUsage'
import { builtinAgentName } from '../registry'
import CliIcon from './CliIcon.vue'
import UninstallConfirmDialog from './UninstallConfirmDialog.vue'

const props = defineProps<{
  cliId: CliId
  /** 展示名（后端清单优先；缺省回退 UI 注册表） */
  name?: string
  info: CliDetectInfo | null
  /** usage 域的会话数据状态（缺省=不下结论） */
  sessionState?: CliSessionState
  /** 是否有任意在途 run（busy 期间禁用一切动作） */
  busy?: boolean
  /** 该 CLI 是否正被卸载（active run 属于本卡；按钮变“卸载中…”） */
  uninstalling?: boolean
  /** 该 CLI 是否正在安装/更新（active run 属于本卡；按钮变“进行中…”） */
  installing?: boolean
  /** 卸载失败信号（guest 拒绝/异常；瞬态提示，成功后由父层清除）。
   * 值为友好 i18n 文案（ADR 0030：guest 业务码优先，原文不携带） */
  uninstallFailed?: string | null
  /** node 环境是否就绪（npm-global 卸载依赖 npm） */
  nodeReady?: boolean
}>()

const emit = defineEmits<{
  launch: [cli: CliId]
  install: [cli: CliId]
  uninstall: [cli: CliId]
  retry: []
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const displayName = computed(() => props.name ?? builtinAgentName(props.cliId))

/**
 * 外部副本表（path → 清理命令）：不在表中 = hub 自持 prefix 下的生效副本。
 * `paths` 首条是 PATH 生效者；后端只把「非 hub 管理」的逐条放进 `external`
 * （含可复制的清理命令），本组件不做路径推断（管理器知识只在 guest 侧）。
 */
const externalByPath = computed(
  () => new Map((props.info?.external ?? []).map((entry) => [entry.path, entry])),
)

const badge = computed(() => {
  const s = props.info?.status ?? 'idle'
  if (s === 'ok') {
    // **双安装优先于第六态**：双安装是可行动问题（PATH 生效的是哪一个），
    // 「没数据」只是缺席信号。两者同现时用可行动的那条。
    if (props.info?.dual) return { tone: 'warn', label: t('hub.card.installed') }
    // 已装但未初始化：中性色（不是错误也不是警告，是「还没数据」）
    if (props.sessionState === 'empty') {
      return { tone: 'neutral', label: t('hub.card.installedNoSessions') }
    }
    return { tone: 'ok', label: t('hub.card.installed') }
  }
  if (s === 'not-installed') return { tone: 'neutral', label: t('hub.card.notInstalled') }
  // unavailable = 探测没结论（不是「未安装」）：区别于 not-installed 的中性色，
  // 用错误色提示「这里没有答案」，并给出重试入口
  if (s === 'unavailable') return { tone: 'err', label: t('hub.card.unavailable') }
  if (s === 'detecting') return { tone: 'neutral', label: t('hub.card.detecting') }
  return { tone: 'neutral', label: t('hub.card.idle') }
})

const methodLabel = computed(() => {
  const m = props.info?.method
  return m && m !== 'unknown' ? t(`hub.card.method.${m}`) : null
})

// ==================== 卸载动作（确认弹窗，防误触） ====================

/** 卸载不可用原因（null=可自动卸载；hidden=不渲染按钮） */
type UninstallReason = 'dual' | 'unknown-method' | 'no-node' | 'hidden' | null

const uninstallReason = computed<UninstallReason>(() => {
  const info = props.info
  if (info?.status !== 'ok' || info?.installed !== true) return 'hidden'
  if (info.dual) return 'dual'
  if (info.method === 'unknown') return 'unknown-method'
  // npm-global 卸载走 npm，node 缺失时不可用（native/standalone 不依赖）
  if (info.method === 'npm-global' && !props.nodeReady) return 'no-node'
  return null
})

const uninstallReasonLabel = computed(() => {
  switch (uninstallReason.value) {
    case 'dual':
      return t('hub.card.uninstallHintDual')
    case 'unknown-method':
      return t('hub.card.uninstallHintMethod')
    case 'no-node':
      return t('hub.card.uninstallHintNode')
    default:
      return null
  }
})

/** 确认弹窗：点「卸载」开弹窗，弹窗内确认后才上抛命令（危险动作先讲后果） */
const confirmOpen = ref(false)

/** 安装入口只给「探测成功且确认未装」；`unavailable` 是没结论，只给重试 */
const canInstall = computed(() => props.info?.status === 'not-installed')

/** 动作行是否渲染（安装 / 启动 / 卸载三者之一） */
const showFoot = computed(
  () =>
    canInstall.value ||
    props.info?.installed === true ||
    uninstallReason.value !== 'hidden',
)

function onUninstall() {
  confirmOpen.value = true
}

function onConfirmUninstall() {
  confirmOpen.value = false
  emit('uninstall', props.cliId)
}
</script>

<template>
  <div class="ah-card" :data-testid="`cli-card-${cliId}`">
    <div class="ah-cli-head">
      <span class="ah-cli-name">
        <CliIcon :cli-id="cliId" />
        <span class="ah-cli-name-text" :data-testid="`cli-name-${cliId}`">{{ displayName }}</span>
      </span>
      <span class="ah-cli-tag" :class="badge.tone" :data-testid="`cli-badge-${cliId}`">
        <span class="ah-cli-dot"></span>{{ badge.label }}
      </span>
    </div>

    <div class="ah-cli-meta">
      <span class="ah-mono">{{ props.info?.version ?? t('hub.card.versionUnknown') }}</span>
      <span v-if="methodLabel" class="ah-cli-method">{{ methodLabel }}</span>
    </div>

    <!-- 探测无结论（unavailable）：显示「检测失败」+ 重试入口。
         原始错误明细只进日志（ADR 0030），界面不展示原文 -->
    <div
      v-if="props.info?.error || props.info?.status === 'unavailable'"
      class="ah-cli-error"
      :data-testid="`cli-unavailable-${cliId}`"
    >
      <span>{{ t('hub.card.unavailable') }}</span>
      <button
        v-if="props.info?.status === 'unavailable'"
        type="button"
        class="ah-btn ah-btn-ghost ah-btn-sm"
        :data-testid="`cli-retry-${cliId}`"
        @click="emit('retry')"
      >
        {{ t('hub.card.retry') }}
      </button>
    </div>

    <div v-if="props.info?.dual" class="ah-cli-dual">
      <div>{{ t('hub.card.dualWarning', { n: props.info.paths.length }) }}</div>
      <div v-for="p in props.info.paths" :key="p" class="ah-cli-path-row">
        <span class="ah-mono ah-cli-path">{{ p }}</span>
        <span class="ah-cli-path-tag">
          {{ externalByPath.has(p) ? t('hub.card.pathExternal') : t('hub.card.pathManaged') }}
        </span>
        <template v-if="externalByPath.get(p)?.cleanup">
          <span class="ah-cli-cleanup-label">{{ t('hub.card.cleanupHint') }}</span>
          <code class="ah-mono ah-cli-cleanup">{{ externalByPath.get(p)!.cleanup }}</code>
        </template>
      </div>
    </div>

    <!-- 动作行：主行动（启动会话 / 安装）在左、卸载（危险动作）在右，同一行两端分离 -->
    <div v-if="showFoot" class="ah-cli-foot">
      <button
        v-if="props.info?.installed"
        type="button"
        class="ah-btn ah-btn-primary ah-btn-sm"
        :disabled="busy || uninstalling"
        :data-testid="`cli-launch-${cliId}`"
        @click="emit('launch', props.cliId)"
      >
        {{ t('hub.launch.open') }}
      </button>

      <!-- 安装入口：仅确认未装时出现；缺 node 由 guest 拒绝后转链式引导 -->
      <button
        v-if="canInstall"
        type="button"
        class="ah-btn ah-btn-primary ah-btn-sm"
        :disabled="busy || installing"
        :data-testid="`cli-install-${cliId}`"
        @click="emit('install', props.cliId)"
      >
        {{ installing ? t('hub.inst.running') : t('hub.inst.install') }}
      </button>

      <!-- 卸载动作：仅已装；确认弹窗防误触；busy/双安装/未知安装方式/缺 node 不可用 -->
      <span v-if="uninstallReason !== 'hidden'" class="ah-cli-foot-end">
        <span v-if="uninstallReasonLabel" class="ah-cli-error">{{ uninstallReasonLabel }}</span>
        <button
          v-else
          type="button"
          class="ah-btn ah-btn-ghost ah-btn-danger ah-btn-sm"
          :disabled="busy || uninstalling"
          :data-testid="`cli-uninstall-${cliId}`"
          @click="onUninstall"
        >
          {{ uninstalling ? t('hub.card.uninstallRunning') : t('hub.card.uninstall') }}
        </button>
      </span>
    </div>
    <div v-if="uninstallFailed" class="ah-cli-error">{{ uninstallFailed }}</div>

    <UninstallConfirmDialog
      :open="confirmOpen"
      :name="displayName"
      :busy="busy || uninstalling"
      @close="confirmOpen = false"
      @confirm="onConfirmUninstall"
    />
  </div>
</template>
