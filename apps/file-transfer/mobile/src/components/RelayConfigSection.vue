<script setup lang="ts">
/**
 * RelayConfigSection — 移动端设置页「内网穿透」区块（只读）
 *
 * 形态改造（2026-12）：内网穿透配置已集中到「远程服务」服务
 * （`com.wasmnest.net-config`）的移动端页面；本应用不再提供第二份地址编辑器，
 * 也不在设置页扫码导入 / 从对端同步。本区块只读展示当前生效配置（来源 / 状态 /
 * 空间码 / 获取时间），并把「去远程服务管理」的出路写清楚。
 *
 * 拨号策略（中继开关 / 提示阈值）仍由父组件经 `#relay` 插槽注入——它表达的是
 * 「本应用用不用外网通道」，不是全局 relay 地址配置。
 */
import { computed, inject, onMounted, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import { useMyDevice } from '../composables/useMyDevice'
import { formatSyncedAt, maskRelayAddr, relaySourceKey, relayStateKey } from '../utils/relayConfig'

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const my = useMyDevice(context)
const revealed = ref(false)

onMounted(() => {
  void my.load()
})

const addrs = computed(() => my.info.value.relayAddrs)
const sourceText = computed(() => t(relaySourceKey(my.info.value.relaySource)))
const stateText = computed(() => t(relayStateKey(my.info.value.relayState)))
const syncedAtText = computed(() => formatSyncedAt(my.info.value.relaySyncedAt ?? 0))

function displayAddr(addr: string): string {
  return revealed.value ? addr : maskRelayAddr(addr)
}
</script>

<template>
  <section class="space-y-2" data-testid="mobile-settings-section-relay-config">
    <h2 class="settings-section-title">{{ t('transfer.relayConfig.title') }}</h2>

    <p v-if="my.loading.value" class="settings-desc" data-testid="mobile-relay-config-loading">
      {{ t('transfer.relayConfig.loading') }}
    </p>
    <p
      v-else-if="my.loadError.value"
      class="ft-device-error"
      data-testid="mobile-relay-config-load-error"
    >
      {{ t('transfer.relayConfig.loadFailed') }}
    </p>

    <div v-else class="settings-group">
      <div v-if="addrs.length === 0" class="settings-row">
        <div class="flex-1 min-w-0" data-testid="mobile-relay-config-empty">
          <div class="settings-label">{{ t('transfer.relayConfig.emptyTitle') }}</div>
          <div class="settings-desc">{{ t('transfer.relayConfig.empty') }}</div>
        </div>
      </div>
      <template v-else>
        <div class="settings-row">
          <div class="flex-1 min-w-0">
            <div class="settings-label">{{ t('transfer.relayConfig.addresses') }}</div>
            <div class="ft-relay-addrs" data-testid="mobile-relay-config-list">
              <code v-for="addr in addrs" :key="addr" data-testid="mobile-relay-config-addr">{{
                displayAddr(addr)
              }}</code>
            </div>
          </div>
          <button
            class="ft-relay-mini-btn flex-shrink-0"
            data-testid="mobile-relay-config-reveal"
            @click="revealed = !revealed"
          >
            {{ revealed ? t('transfer.relayConfig.hideAddr') : t('transfer.relayConfig.showAddr') }}
          </button>
        </div>

        <div class="settings-row">
          <div class="settings-label">{{ t('transfer.relayConfig.source') }}</div>
          <div class="settings-value" data-testid="mobile-relay-config-source">
            {{ sourceText }}
          </div>
        </div>
        <div class="settings-row">
          <div class="settings-label">{{ t('transfer.relayConfig.relayState') }}</div>
          <div class="settings-value" data-testid="mobile-relay-config-state">
            {{ stateText }}
          </div>
        </div>
        <div v-if="my.info.value.relayRoom" class="settings-row">
          <div class="settings-label">{{ t('transfer.relayConfig.room') }}</div>
          <code class="settings-value" data-testid="mobile-relay-config-room">{{
            my.info.value.relayRoom
          }}</code>
        </div>
        <div v-if="syncedAtText" class="settings-row">
          <div class="settings-label">{{ t('transfer.relayConfig.syncedAt') }}</div>
          <div class="settings-value" data-testid="mobile-relay-config-synced-at">
            {{ syncedAtText }}
          </div>
        </div>
      </template>
    </div>

    <!-- 拨号策略（中继开关 / 提示阈值）：由设置页以 #relay 插槽注入 -->
    <slot name="relay" />

    <p class="settings-desc" data-testid="mobile-relay-config-managed-in-service">
      {{ t('transfer.relayConfig.managedInService') }}
    </p>

    <p
      v-if="my.info.value.relayError"
      class="ft-device-error"
      data-testid="mobile-relay-config-error"
    >
      {{ t('transfer.relayConfig.centerError', { message: my.info.value.relayError }) }}
    </p>

    <div class="ft-relay-actions">
      <button class="fv2-btn-text" data-testid="mobile-relay-config-refresh" @click="my.load()">
        {{ t('transfer.relayConfig.refresh') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.ft-relay-addrs {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin-top: 0.25rem;
}

.ft-relay-addrs code {
  padding: 0.375rem 0.5rem;
  border-radius: 0.375rem;
  background: var(--ft-bg-tertiary);
  font-family: Consolas, Monaco, monospace;
  font-size: var(--font-size-xs);
  color: var(--ft-text-secondary);
  overflow-wrap: anywhere;
}

.ft-relay-mini-btn {
  min-height: 2.75rem;
  padding: 0 0.75rem;
  border-radius: 0.5rem;
  border: 1px solid var(--ft-border);
  background: var(--ft-bg-elevated);
  color: var(--ft-accent-text);
  font-size: var(--font-size-sm);
}

.ft-relay-actions {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
}

.ft-device-error {
  margin: 0;
  font-size: var(--font-size-sm);
  color: var(--ft-error);
}
</style>
