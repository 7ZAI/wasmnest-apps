<script setup lang="ts">
/**
 * 业务 WAN 注册表（逐业务开关）
 *
 * 主列表只展示**当前已安装且非服务型**的注册条目；未安装残留条目单独列在
 * 失效区，可显式清除（不参与业务计数，也不提供开关）。宿主清单读不到时
 * 显性提示并保留全部条目，不凭猜测隐藏。
 *
 * 开关写 `net-config.wan-policy.set`。关闭后业务下次配置时自然不再建立中继
 * 预留（LAN 入口不受影响）；本卡片不参与任何业务的 `expose` / `connect`。
 */
import { computed, ref } from 'vue'
import { effectiveAllowWan, type WanPolicyRow } from '@/composables/useWanPolicy'

const props = defineProps<{
  rows: WanPolicyRow[]
  orphanRows: WanPolicyRow[]
  hostsError: string | null
  clearedCount: number
  /** 读取 / 切换 / 清理失败原因（null = 正常）；文案统一走 `error.body` */
  errorText: string | null
  busy: boolean
  t: (key: string, params?: Record<string, unknown>) => string
}>()

const emit = defineEmits<{
  (e: 'toggle', pluginId: string, allowWan: boolean): void
  (e: 'clear-orphans'): void
}>()

const allowedCount = computed(() => props.rows.filter((row) => effectiveAllowWan(row.entry)).length)
const clearButton = ref<HTMLButtonElement | null>(null)

function toggle(row: WanPolicyRow): void {
  if (props.busy) return
  emit('toggle', row.pluginId, !effectiveAllowWan(row.entry))
}

function focusClearButton(): void {
  clearButton.value?.focus()
}

defineExpose({ focusClearButton })
</script>

<template>
  <section class="nc-card" data-testid="net-config-wan">
    <div class="nc-card-head">
      <div class="nc-card-title">
        <h2 class="nc-h2">{{ t('wan.title') }}</h2>
      </div>
      <span class="nc-tag" data-testid="net-config-wan-count">
        {{ allowedCount }} / {{ rows.length }}
      </span>
    </div>

    <p v-if="errorText" class="nc-error" role="alert" data-testid="net-config-wan-error">
      {{ t('error.body', { message: errorText }) }}
    </p>

    <p v-if="hostsError" class="nc-warn" data-testid="net-config-wan-hosts-unavailable">
      {{ t('wan.hostsUnavailable') }}
      <code class="nc-mono nc-break nc-block">{{ hostsError }}</code>
    </p>

    <p
      v-if="rows.length === 0 && orphanRows.length === 0"
      class="nc-hint"
      data-testid="net-config-wan-empty"
    >
      {{ t('wan.empty') }}
    </p>

    <ul v-if="rows.length > 0" class="nc-rows">
      <li
        v-for="row in rows"
        :key="row.pluginId"
        class="nc-row"
        :data-testid="`net-config-wan-row-${row.pluginId}`"
      >
        <div class="nc-row-main">
          <span class="nc-row-name" :data-testid="`net-config-wan-name-${row.pluginId}`">
            {{ row.name }}
          </span>
          <p class="nc-row-id nc-mono">{{ row.pluginId }}</p>
        </div>

        <div class="nc-row-meta">
          <span
            class="nc-tag nc-tag-dot"
            :class="effectiveAllowWan(row.entry) ? 'is-ok' : 'is-muted'"
            :data-testid="`net-config-wan-state-${row.pluginId}`"
            :data-allowed="effectiveAllowWan(row.entry) ? 'true' : 'false'"
          >
            <span class="nc-dot" aria-hidden="true"></span>
            {{ effectiveAllowWan(row.entry) ? t('wan.state.allowed') : t('wan.state.blocked') }}
          </span>
          <span
            class="nc-row-updated"
            :data-testid="`net-config-wan-updated-${row.pluginId}`"
          >
            {{ row.entry.updatedAt || '—' }}
          </span>
          <span
            class="nc-switch"
            :class="{ 'is-on': effectiveAllowWan(row.entry), 'is-disabled': busy }"
          >
            <input
              type="checkbox"
              role="switch"
              class="nc-switch-input"
              :checked="effectiveAllowWan(row.entry)"
              :disabled="busy"
              :aria-label="t('wan.switchLabel')"
              :data-testid="`net-config-wan-toggle-${row.pluginId}`"
              @change="toggle(row)"
            />
            <span class="nc-switch-track" aria-hidden="true">
              <span class="nc-switch-knob"></span>
            </span>
          </span>
        </div>
      </li>
    </ul>

    <div v-if="orphanRows.length > 0" class="nc-orphans" data-testid="net-config-wan-orphans">
      <div class="nc-orphans-head">
        <span class="nc-orphans-title">{{ t('wan.orphanTitle') }}</span>
        <span class="nc-tag">{{ orphanRows.length }}</span>
      </div>
      <p class="nc-orphans-hint">{{ t('wan.orphanHint', { count: orphanRows.length }) }}</p>
      <ul class="nc-orphan-list">
        <li
          v-for="row in orphanRows"
          :key="row.pluginId"
          class="nc-orphan-row"
          :data-testid="`net-config-wan-orphan-row-${row.pluginId}`"
        >
          <span class="nc-mono nc-break">{{ row.pluginId }}</span>
          <span class="nc-orphan-date">{{ row.entry.updatedAt || '—' }}</span>
        </li>
      </ul>
      <div class="nc-actions">
        <button
          ref="clearButton"
          class="nc-btn nc-btn-danger"
          data-testid="net-config-wan-orphan-clear"
          :disabled="busy"
          @click="emit('clear-orphans')"
        >
          {{ t('wan.orphanClear') }}
        </button>
      </div>
    </div>

    <p
      v-if="clearedCount > 0"
      class="nc-ok"
      role="status"
      data-testid="net-config-wan-orphans-cleared"
    >
      {{ t('wan.orphanCleared', { count: clearedCount }) }}
    </p>
  </section>
</template>
