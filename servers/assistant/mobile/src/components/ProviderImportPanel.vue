<script setup lang="ts">
/**
 * 移动端「从桌面导入供应商配置」面板
 *
 * 扫描桌面端设置页生成的二维码，预览后导入。二维码含 API Key，只在内存中
 * 解析与传递，不写日志、不落草稿。
 */
import { ref } from 'vue'
import type { AssistantProviderShare } from '@nest-shared/provider-share'
import type { AssistantInvoke, ProviderRecord } from '@nest-shared/types'
import ScanPanel from './ScanPanel.vue'
import { importProviderShare } from '../composables/providerImport'

const props = defineProps<{
  invoke: AssistantInvoke
  t: (key: string, params?: Record<string, unknown>) => string
  /**
   * 供应商设置插槽对桌面 / 移动的统一传参；本面板导入后重新拉取列表，不直接
   * 使用该数组。显式声明避免它作为 attribute 落到根节点。
   */
  providers?: ProviderRecord[]
}>()
const emit = defineEmits<{
  (e: 'imported'): void
}>()

const scanning = ref(false)
const pending = ref<AssistantProviderShare | null>(null)
const importing = ref(false)
const imported = ref(false)
const errorText = ref('')

function openScan(): void {
  if (importing.value) return
  imported.value = false
  errorText.value = ''
  scanning.value = true
}

function onScanned(share: AssistantProviderShare): void {
  scanning.value = false
  imported.value = false
  errorText.value = ''
  pending.value = share
}

function cancelImport(): void {
  pending.value = null
}

async function confirmImport(): Promise<void> {
  const share = pending.value
  if (!share || importing.value) return
  importing.value = true
  errorText.value = ''
  try {
    await importProviderShare(props.invoke, share)
    pending.value = null
    imported.value = true
    emit('imported')
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    errorText.value = props.t('assistant.settings.importErrorGeneric', { message })
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <section class="nest-provider-import" data-testid="nest-provider-import">
    <div class="nest-provider-import__head">
      <div class="nest-provider-import__intro">
        <h4>{{ t('assistant.settings.importTitle') }}</h4>
        <p class="nest-provider-import__hint">{{ t('assistant.settings.importHint') }}</p>
      </div>
      <button
        type="button"
        class="nest-provider-import__btn"
        data-testid="nest-provider-import-scan"
        :disabled="importing"
        @click="openScan"
      >
        {{ t('assistant.settings.importScan') }}
      </button>
    </div>

    <p
      v-if="imported"
      class="nest-provider-import__ok"
      role="status"
      data-testid="nest-provider-imported"
    >
      {{ t('assistant.settings.importImported') }}
    </p>
    <p
      v-if="errorText"
      class="nest-provider-import__error"
      role="alert"
      data-testid="nest-provider-import-error"
    >
      {{ errorText }}
    </p>

    <div
      v-if="pending"
      class="nest-provider-import__preview"
      data-testid="nest-provider-import-preview"
    >
      <h5>{{ t('assistant.settings.importPreviewTitle') }}</h5>
      <p class="nest-provider-import__hint">{{ t('assistant.settings.importOverwriteHint') }}</p>
      <dl class="nest-provider-import__meta">
        <dt>{{ t('assistant.settings.name') }}</dt>
        <dd>{{ pending.provider.name }}</dd>
        <dt>{{ t('assistant.settings.baseUrl') }}</dt>
        <dd>{{ pending.provider.baseUrl }}</dd>
        <dt>{{ t('assistant.settings.model') }}</dt>
        <dd>{{ pending.provider.model }}</dd>
        <dt>{{ t('assistant.settings.apiKey') }}</dt>
        <dd>
          {{
            pending.apiKey
              ? t('assistant.settings.importKeyIncluded')
              : t('assistant.settings.importKeyMissing')
          }}
        </dd>
      </dl>
      <div class="nest-provider-import__actions">
        <button
          type="button"
          class="nest-provider-import__btn nest-provider-import__btn--primary"
          data-testid="nest-provider-import-confirm"
          :disabled="importing"
          @click="confirmImport"
        >
          {{
            importing
              ? t('assistant.settings.importImporting')
              : t('assistant.settings.importConfirm')
          }}
        </button>
        <button
          type="button"
          class="nest-provider-import__btn"
          :disabled="importing"
          @click="cancelImport"
        >
          {{ t('assistant.settings.importCancel') }}
        </button>
      </div>
    </div>

    <ScanPanel v-if="scanning" :t="t" @share="onScanned" @close="scanning = false" />
  </section>
</template>

<style scoped>
.nest-provider-import {
  display: flex;
  flex-direction: column;
  gap: 10px;
  border: 1px solid var(--nest-border);
  border-radius: 10px;
  padding: 12px;
}

.nest-provider-import__head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
}

.nest-provider-import__intro {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.nest-provider-import__intro h4 {
  margin: 0;
  font-size: 14px;
  color: var(--nest-text);
}

.nest-provider-import__hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--nest-muted);
}

.nest-provider-import__ok {
  margin: 0;
  font-size: 13px;
  color: var(--nest-ok);
}

.nest-provider-import__error {
  margin: 0;
  font-size: 13px;
  color: var(--nest-danger-ink);
}

.nest-provider-import__preview {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border: 1px solid var(--nest-border);
  border-radius: 8px;
  background: var(--nest-surface-2);
}

.nest-provider-import__preview h5 {
  margin: 0;
  font-size: 13px;
  color: var(--nest-text);
}

.nest-provider-import__meta {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 4px 12px;
  margin: 0;
  font-size: 12px;
}

.nest-provider-import__meta dt {
  color: var(--nest-muted);
}

.nest-provider-import__meta dd {
  margin: 0;
  overflow-wrap: anywhere;
  color: var(--nest-text);
}

.nest-provider-import__actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.nest-provider-import__btn {
  border: 1px solid var(--nest-border);
  background: transparent;
  color: var(--nest-text);
  border-radius: var(--nest-radius-ctl);
  min-height: 40px;
  padding: 7px 12px;
  font-size: var(--nest-font-sm);
  cursor: pointer;
}

.nest-provider-import__btn--primary {
  background: var(--nest-accent);
  border-color: var(--nest-accent);
  color: var(--nest-on-accent);
}

.nest-provider-import__btn:disabled {
  opacity: 0.45;
  cursor: default;
}
</style>
