<script setup lang="ts">
/**
 * Nest 应用设置面板（宿主「设置 → 应用设置」模块区域）
 *
 * 由应用包导出 `mountSettings` 装载；面板只负责应用自己的业务设置：
 * - 模型供应商 CRUD（明文名称 / 方言 / 地址 / 模型；密钥只进本地加密保险库）
 * - 界面动效与上下文条数 / 摘要阈值（写入应用设置 KV）
 *
 * 全局悬浮球开关由宿主设置卡渲染（壳级通用机制），面板不重复实现。
 */
import { computed, onMounted, ref, type Component } from 'vue'
import ProviderSettings from './ProviderSettings.vue'
import { NONCE_BYTES, formatCommandError, randomHex } from '../crypto'
import {
  ASSISTANT_PROVIDERS_DELETE_COMMAND,
  ASSISTANT_PROVIDERS_LIST_COMMAND,
  ASSISTANT_PROVIDERS_SET_DEFAULT_COMMAND,
  ASSISTANT_PROVIDERS_UPSERT_COMMAND,
  ASSISTANT_SETTINGS_GET_COMMAND,
  ASSISTANT_SETTINGS_SET_COMMAND,
  ASSISTANT_VAULT_DELETE_SECRET_COMMAND,
  ASSISTANT_VAULT_GET_SECRET_COMMAND,
  ASSISTANT_VAULT_SET_SECRET_COMMAND,
  CONTEXT_LIMIT_SETTING,
  DEFAULT_CONTEXT_LIMIT,
  DEFAULT_SUMMARY_THRESHOLD,
  SUMMARY_THRESHOLD_SETTING,
  providerSecretKey,
  type AssistantInvoke,
  type ProviderRecord,
} from '../types'
import { DEFAULT_NEST_PREFERENCES, type NestPrefsAdapter } from '../ui/prefs'

const props = withDefaults(
  defineProps<{
    invoke: AssistantInvoke
    t: (key: string, params?: Record<string, unknown>) => string
    prefs?: NestPrefsAdapter
    /** 是否展示全局悬浮球说明；未声明壳级浮层的端传 false 隐藏 */
    showOverlayHint?: boolean
    /** 端侧供应商配置导入 / 分享面板（桌面分享、移动扫码导入）；缺省不渲染 */
    transfer?: Component | null
  }>(),
  { showOverlayHint: true, prefs: undefined, transfer: undefined },
)

const providers = ref<ProviderRecord[]>([])
const keySet = ref<Record<string, boolean>>({})
const loading = ref(true)
const loadError = ref('')
const saveError = ref('')
const keyStatusError = ref('')
const saved = ref(false)

const motionEnabled = ref(true)

const contextLimit = ref(String(DEFAULT_CONTEXT_LIMIT))
const summaryThreshold = ref(String(DEFAULT_SUMMARY_THRESHOLD))
const savingGeneral = ref(false)

const generalError = computed(() => {
  const context = Number(contextLimit.value)
  if (!Number.isInteger(context) || context < 1 || context > 200) return true
  const summary = Number(summaryThreshold.value)
  if (!Number.isInteger(summary) || summary < 1 || summary > 500) return true
  return false
})

async function refreshProviders(): Promise<void> {
  const res = await props.invoke<{ providers: ProviderRecord[] }>(ASSISTANT_PROVIDERS_LIST_COMMAND)
  providers.value = res?.providers ?? []
}

async function refreshKeySet(): Promise<void> {
  keyStatusError.value = ''
  const next: Record<string, boolean> = {}
  await Promise.all(
    providers.value.map(async (provider) => {
      try {
        const res = await props.invoke<{ value: string }>(ASSISTANT_VAULT_GET_SECRET_COMMAND, {
          key: providerSecretKey(provider.id),
        })
        next[provider.id] = Boolean(res?.value)
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e)
        if (message === '密钥槽不存在' || message.startsWith('密钥槽不存在:')) {
          next[provider.id] = false
        } else {
          keyStatusError.value ||= formatCommandError(e, props.t)
        }
      }
    }),
  )
  keySet.value = next
}

async function load(): Promise<void> {
  loading.value = true
  loadError.value = ''
  try {
    await refreshProviders()
    await refreshKeySet()
    const prefs = await props.prefs?.read()
    motionEnabled.value = prefs?.motionEnabled ?? true
    const context = await readSetting(CONTEXT_LIMIT_SETTING)
    if (context) contextLimit.value = context
    const summary = await readSetting(SUMMARY_THRESHOLD_SETTING)
    if (summary) summaryThreshold.value = summary
  } catch (e) {
    loadError.value = formatCommandError(e, props.t)
  } finally {
    loading.value = false
  }
}

async function readSetting(key: string): Promise<string | null> {
  const res = await props.invoke<{ value: string | null }>(ASSISTANT_SETTINGS_GET_COMMAND, { key })
  return res?.value ?? null
}

async function onUpsertProvider(
  provider: ProviderRecord,
  apiKey: string,
  complete: (result: { ok: true } | { ok: false; error: string }) => void,
): Promise<void> {
  saveError.value = ''
  try {
    await props.invoke(ASSISTANT_PROVIDERS_UPSERT_COMMAND, {
      id: provider.id,
      name: provider.name,
      apiStyle: provider.apiStyle,
      baseUrl: provider.baseUrl,
      model: provider.model,
      isDefault: provider.isDefault,
    })
    if (apiKey) {
      await props.invoke(ASSISTANT_VAULT_SET_SECRET_COMMAND, {
        key: providerSecretKey(provider.id),
        value: apiKey,
        nonce: randomHex(NONCE_BYTES),
        ts: Date.now().toString(),
      })
    }
    await refreshProviders()
    await refreshKeySet()
    complete({ ok: true })
  } catch (e) {
    const message = formatCommandError(e, props.t)
    complete({ ok: false, error: message })
  }
}

async function onDeleteProvider(id: string): Promise<void> {
  saveError.value = ''
  try {
    try {
      await props.invoke(ASSISTANT_VAULT_DELETE_SECRET_COMMAND, { key: providerSecretKey(id) })
    } catch {
      // 未设密钥也要允许删除供应商
    }
    await props.invoke(ASSISTANT_PROVIDERS_DELETE_COMMAND, { id })
    await refreshProviders()
    await refreshKeySet()
  } catch (e) {
    saveError.value = formatCommandError(e, props.t)
  }
}

async function onSetDefault(id: string): Promise<void> {
  saveError.value = ''
  try {
    await props.invoke(ASSISTANT_PROVIDERS_SET_DEFAULT_COMMAND, { id })
    await refreshProviders()
  } catch (e) {
    saveError.value = formatCommandError(e, props.t)
  }
}

async function onProviderImported(): Promise<void> {
  saveError.value = ''
  try {
    await refreshProviders()
    await refreshKeySet()
  } catch (e) {
    saveError.value = formatCommandError(e, props.t)
  }
}

async function saveGeneral(): Promise<void> {
  if (generalError.value || savingGeneral.value) return
  savingGeneral.value = true
  saveError.value = ''
  saved.value = false
  try {
    if (props.prefs) {
      const current = await props.prefs.read()
      await props.prefs.write({
        ...(current ?? DEFAULT_NEST_PREFERENCES),
        motionEnabled: motionEnabled.value,
      })
    }
    await setSetting(CONTEXT_LIMIT_SETTING, contextLimit.value.trim())
    await setSetting(SUMMARY_THRESHOLD_SETTING, summaryThreshold.value.trim())
    saved.value = true
  } catch (e) {
    saveError.value = formatCommandError(e, props.t)
  } finally {
    savingGeneral.value = false
  }
}

async function setSetting(key: string, value: string): Promise<void> {
  await props.invoke(ASSISTANT_SETTINGS_SET_COMMAND, { key, value })
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="nest-app nest-settings-panel" data-testid="nest-settings-panel">
    <p v-if="loadError" class="nest-settings-panel__error" role="alert">
      {{ loadError }}
    </p>
    <p v-else-if="loading" class="nest-settings-panel__hint">
      {{ t('assistant.settingsPanel.loading') }}
    </p>

    <template v-else>
      <section class="nest-settings-panel__section">
        <h4 class="nest-settings-panel__title">{{ t('assistant.settings.providers') }}</h4>
        <p class="nest-settings-panel__hint">{{ t('assistant.settingsPanel.providersHint') }}</p>
        <p v-if="keyStatusError" class="nest-settings-panel__error" role="alert">
          {{ keyStatusError }}
        </p>
        <ProviderSettings
          embedded
          :providers="providers"
          :key-set="keySet"
          :t="t"
          @upsert="onUpsertProvider"
          @delete="onDeleteProvider"
          @set-default="onSetDefault"
          @close="() => {}"
        >
          <template #transfer>
            <component
              :is="transfer"
              v-if="transfer"
              :invoke="invoke"
              :t="t"
              :providers="providers"
              @imported="onProviderImported"
            />
          </template>
        </ProviderSettings>
      </section>

      <section class="nest-settings-panel__section">
        <h4 class="nest-settings-panel__title">{{ t('assistant.settingsPanel.general') }}</h4>
        <div class="nest-settings-panel__row">
          <div class="nest-settings-panel__row-text">
            <b>{{ t('assistant.settingsPanel.motion') }}</b>
            <span>{{ t('assistant.settingsPanel.motionDesc') }}</span>
          </div>
          <label class="nest-settings-panel__switch">
            <input
              v-model="motionEnabled"
              type="checkbox"
              role="switch"
              :aria-label="t('assistant.settingsPanel.motion')"
              data-testid="nest-settings-motion"
            />
            <span class="nest-settings-panel__track"></span>
            <span class="nest-settings-panel__knob"></span>
          </label>
        </div>

        <label class="nest-settings-panel__field">
          <span>{{ t('assistant.settingsPanel.contextLimit') }}</span>
          <input
            v-model="contextLimit"
            inputmode="numeric"
            autocomplete="off"
            data-testid="nest-settings-context-limit"
          />
          <small>{{ t('assistant.settingsPanel.contextLimitDesc') }}</small>
        </label>

        <label class="nest-settings-panel__field">
          <span>{{ t('assistant.settingsPanel.summaryThreshold') }}</span>
          <input
            v-model="summaryThreshold"
            inputmode="numeric"
            autocomplete="off"
            data-testid="nest-settings-summary-threshold"
          />
          <small>{{ t('assistant.settingsPanel.summaryThresholdDesc') }}</small>
        </label>

        <p v-if="generalError" class="nest-settings-panel__error" role="alert">
          {{ t('assistant.settingsPanel.invalidNumber') }}
        </p>
        <p v-if="saveError" class="nest-settings-panel__error" role="alert">{{ saveError }}</p>
        <p v-if="saved" class="nest-settings-panel__saved" role="status">
          {{ t('assistant.settingsPanel.saved') }}
        </p>

        <div class="nest-settings-panel__actions">
          <button
            type="button"
            class="nest-settings-panel__btn nest-settings-panel__btn--primary"
            :disabled="generalError || savingGeneral"
            data-testid="nest-settings-general-save"
            @click="saveGeneral"
          >
            {{ savingGeneral ? t('assistant.settings.saving') : t('assistant.settings.save') }}
          </button>
        </div>

        <p v-if="showOverlayHint !== false" class="nest-settings-panel__hint">
          {{ t('assistant.settingsPanel.overlayHint') }}
        </p>
      </section>
    </template>
  </div>
</template>

<style scoped>
.nest-settings-panel {
  height: auto;
  overflow: visible;
  background: transparent;
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.nest-settings-panel__section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.nest-settings-panel__section + .nest-settings-panel__section {
  border-top: 1px solid var(--nest-border);
  padding-top: 16px;
}

.nest-settings-panel__title {
  margin: 0;
  font-size: var(--nest-font-lg);
  font-weight: 600;
  color: var(--nest-text);
}

.nest-settings-panel__hint {
  margin: 0;
  font-size: var(--nest-font-sm);
  line-height: 1.5;
  color: var(--nest-faint);
}

.nest-settings-panel__error {
  margin: 0;
  font-size: var(--nest-font-sm);
  color: var(--nest-danger-ink);
}

.nest-settings-panel__saved {
  margin: 0;
  font-size: var(--nest-font-sm);
  color: var(--nest-ok);
}

.nest-settings-panel__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 8px 0;
}

.nest-settings-panel__row-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.nest-settings-panel__row-text b {
  font-size: var(--nest-font-md);
  color: var(--nest-text);
}

.nest-settings-panel__row-text span {
  font-size: var(--nest-font-sm);
  color: var(--nest-faint);
}

.nest-settings-panel__switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  cursor: pointer;
}

.nest-settings-panel__switch input {
  position: absolute;
  inset: 0;
  opacity: 0;
  margin: 0;
  cursor: pointer;
}

.nest-settings-panel__track {
  width: 40px;
  height: 24px;
  border-radius: 999px;
  background: var(--nest-surface-2);
  border: 1px solid var(--nest-border);
  transition: background var(--nest-motion-fast) ease;
}

.nest-settings-panel__knob {
  position: absolute;
  left: 3px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: var(--nest-surface);
  box-shadow: var(--nest-shadow-1);
  transition: transform var(--nest-motion-fast) ease;
}

.nest-settings-panel__switch input:checked + .nest-settings-panel__track {
  background: var(--nest-primary);
  border-color: var(--nest-primary);
}

.nest-settings-panel__switch input:checked ~ .nest-settings-panel__knob {
  transform: translateX(16px);
}

.nest-settings-panel__switch input:focus-visible + .nest-settings-panel__track {
  outline: var(--nest-focus-width) solid var(--nest-focus);
  outline-offset: var(--nest-focus-offset);
}

.nest-settings-panel__field {
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: var(--nest-font-sm);
  color: var(--nest-muted);
}

.nest-settings-panel__field input {
  width: 100%;
  min-height: 40px;
  border-radius: var(--nest-radius-input);
  border: 1px solid var(--nest-border-input);
  background: var(--nest-input);
  color: var(--nest-text);
  padding: 8px 11px;
  font-size: var(--nest-font-md);
  font-family: inherit;
}

.nest-settings-panel__field input:focus-visible {
  outline: none;
  border-color: var(--nest-accent);
  box-shadow: var(--nest-shadow-focus);
}

.nest-settings-panel__field small {
  font-size: var(--nest-font-xs);
  color: var(--nest-faint);
}

.nest-settings-panel__actions {
  display: flex;
  gap: 8px;
}

.nest-settings-panel__btn {
  border: 1px solid var(--nest-border);
  background: transparent;
  color: var(--nest-text);
  border-radius: var(--nest-radius-ctl);
  min-height: 40px;
  padding: 7px 14px;
  font-size: var(--nest-font-sm);
  cursor: pointer;
}

.nest-settings-panel__btn--primary {
  background: var(--nest-accent);
  border-color: var(--nest-accent);
  color: var(--nest-on-accent);
}

.nest-settings-panel__btn:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
