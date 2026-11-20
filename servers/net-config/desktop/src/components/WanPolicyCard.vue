<script setup lang="ts">
/**
 * 业务 WAN 注册表（逐业务开关）
 *
 * 只展示**自注册**的业务（注册表条目）；开关写 `net-config.wan-policy.set`。
 * 关闭后业务下次配置时自然不再建立中继预留（LAN 入口不受影响）；本卡片不参与
 * 任何业务的 `expose` / `connect`。
 *
 * 注册由业务在激活时经 `wan-register` 互调完成（缺则建、有则不覆盖）；
 * 未登记的生效值是**允许**（与后端默认一致）；首次点击写入显式 `false`。
 */
import { computed } from 'vue'
import { effectiveAllowWan, type WanPolicyRow } from '@/composables/useWanPolicy'

const props = defineProps<{
  rows: WanPolicyRow[]
  /** 读取 / 切换失败原因（null = 正常）；文案统一走 `error.body` */
  errorText: string | null
  busy: boolean
  t: (key: string, params?: Record<string, unknown>) => string
}>()

const emit = defineEmits<{
  (e: 'toggle', pluginId: string, allowWan: boolean): void
}>()

const allowedCount = computed(() => props.rows.filter((row) => effectiveAllowWan(row.entry)).length)

function toggle(row: WanPolicyRow): void {
  if (props.busy) return
  emit('toggle', row.pluginId, !effectiveAllowWan(row.entry))
}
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
    <p class="nc-hint">{{ t('wan.desc') }}</p>

    <p v-if="errorText" class="nc-error" role="alert" data-testid="net-config-wan-error">
      {{ t('error.body', { message: errorText }) }}
    </p>

    <p v-if="rows.length === 0" class="nc-hint" data-testid="net-config-wan-empty">
      {{ t('wan.empty') }}
    </p>

    <ul v-else class="nc-rows">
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
            {{ row.entry?.updatedAt || '—' }}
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
  </section>
</template>
