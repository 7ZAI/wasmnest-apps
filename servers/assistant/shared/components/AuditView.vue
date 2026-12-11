<script setup lang="ts">
/**
 * 审计页（票 13 / spec §5.6、§5.7）
 *
 * 每次工具调用一行：工具 / 目标应用 / 命令 / 风险 / 决定 / 参数与结果摘要。
 * 只存摘要不存原文（spec §6 日志红线）。用户可查看、清空（二次确认）；
 * 导出走应用级「导出」（含审计摘要，密钥不导出）。
 *
 * 纯展示组件：命令经 props.invoke 注入，保持端无关（D3）。
 */
import { onMounted, ref } from 'vue'
import {
  ASSISTANT_AUDIT_CLEAR_COMMAND,
  ASSISTANT_AUDIT_LIST_COMMAND,
  type AuditEntry,
} from '../types'

const props = defineProps<{
  invoke: <T = unknown>(command: string, args?: Record<string, unknown>) => Promise<T>
  t: (key: string) => string
}>()

const emit = defineEmits<{
  (e: 'close'): void
}>()

const entries = ref<AuditEntry[]>([])
const errorMessage = ref('')
const notice = ref('')
/** 清空二次确认：第一次点击进入确认态，第二次执行 */
const clearArmed = ref(false)

async function refresh(): Promise<void> {
  errorMessage.value = ''
  try {
    const res = await props.invoke<{ entries: AuditEntry[] }>(ASSISTANT_AUDIT_LIST_COMMAND, {
      limit: 100,
    })
    entries.value = res?.entries ?? []
  } catch (e) {
    errorMessage.value = e instanceof Error ? e.message : String(e)
  }
}

function flash(msg: string): void {
  notice.value = msg
  window.setTimeout(() => {
    if (notice.value === msg) notice.value = ''
  }, 2500)
}

async function onClear(): Promise<void> {
  if (!clearArmed.value) {
    clearArmed.value = true
    return
  }
  try {
    await props.invoke(ASSISTANT_AUDIT_CLEAR_COMMAND, {})
    clearArmed.value = false
    await refresh()
    flash(props.t('assistant.audit.clearDone'))
  } catch (e) {
    errorMessage.value = e instanceof Error ? e.message : String(e)
  }
}

function decisionLabel(decision: string): string {
  return decision === 'allowed'
    ? props.t('assistant.audit.decisionAllowed')
    : props.t('assistant.audit.decisionDenied')
}

onMounted(() => {
  void refresh()
})
</script>

<template>
  <div class="nest-page nest-audit" data-testid="nest-audit-view">
    <header class="nest-page__header">
      <div class="nest-page__header-inner">
        <div class="nest-page__heading">
          <h2 class="nest-page__title">{{ t('assistant.audit.title') }}</h2>
          <p class="nest-page__subtitle">{{ t('assistant.audit.subtitle') }}</p>
        </div>
        <button
          type="button"
          class="nest-page__close"
          data-testid="nest-audit-close"
          @click="emit('close')"
        >
          {{ t('assistant.settings.close') }}
        </button>
      </div>
    </header>

    <div class="nest-page__body">
      <div class="nest-page__content">
        <div v-if="errorMessage" class="nest-page__error">{{ errorMessage }}</div>
        <div v-if="notice" class="nest-page__notice">{{ notice }}</div>

        <ul v-if="entries.length > 0" class="nest-audit__list" data-testid="nest-audit-list">
          <li
            v-for="e in entries"
            :key="e.id"
            class="nest-audit__item"
            data-testid="nest-audit-item"
          >
            <div class="nest-audit__row">
              <span class="nest-audit__tool">{{ e.toolId }}</span>
              <span v-if="e.appId" class="nest-audit__app">{{ e.appId }}</span>
              <span class="nest-audit__decision" :data-decision="e.decision">{{
                decisionLabel(e.decision)
              }}</span>
              <span class="nest-audit__time">{{ e.ts }}</span>
            </div>
            <div class="nest-audit__meta">
              <span class="nest-audit__meta-item">
                <span class="nest-audit__meta-label">{{ t('assistant.audit.command') }}：</span>
                <span class="nest-audit__meta-value">{{ e.command }}</span>
              </span>
              <span class="nest-audit__meta-item">
                <span class="nest-audit__meta-label">{{ t('assistant.audit.risk') }}：</span>
                <span class="nest-audit__meta-value">{{ e.risk }}</span>
              </span>
            </div>
            <div v-if="e.argsDigest" class="nest-audit__digest">{{ e.argsDigest }}</div>
          </li>
        </ul>
        <p v-else class="nest-page__empty" data-testid="nest-audit-empty">
          {{ t('assistant.audit.empty') }}
        </p>
      </div>
    </div>

    <footer class="nest-page__footer">
      <div class="nest-page__footer-inner">
        <button
          type="button"
          class="nest-page__btn nest-page__btn--danger"
          data-testid="nest-audit-clear"
          @click="onClear"
        >
          {{ t('assistant.audit.clear') }}
        </button>
        <span v-if="clearArmed" class="nest-page__footer-note">{{
          t('assistant.audit.clearConfirm')
        }}</span>
      </div>
    </footer>
  </div>
</template>

<style scoped>
.nest-audit__list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.nest-audit__item {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px 16px;
  border: 1px solid var(--nest-border);
  border-radius: var(--nest-radius-card);
  background: var(--nest-surface-2);
  color: var(--nest-text);
  font-size: var(--nest-font-md);
  line-height: 1.5;
}

.nest-audit__row {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;
}

.nest-audit__tool {
  color: var(--nest-text);
  font-weight: 600;
  line-height: 1.4;
  overflow-wrap: anywhere;
}

.nest-audit__app {
  color: var(--nest-faint);
  font-size: var(--nest-font-sm);
  overflow-wrap: anywhere;
}

.nest-audit__time {
  margin-left: auto;
  color: var(--nest-faint);
  font-size: var(--nest-font-sm);
  font-variant-numeric: tabular-nums;
}

.nest-audit__decision {
  padding: 2px 9px;
  border: 1px solid;
  border-radius: 999px;
  font-size: var(--nest-font-sm);
  line-height: 1.5;
}

.nest-audit__decision[data-decision='allowed'] {
  border-color: var(--nest-accent);
  background: var(--nest-primary-soft);
  color: var(--nest-accent);
}

.nest-audit__decision[data-decision='denied'] {
  border-color: var(--nest-danger);
  background: var(--nest-danger-bg);
  color: var(--nest-danger-ink);
}

.nest-audit__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  color: var(--nest-muted);
  font-size: var(--nest-font-sm);
  line-height: 1.5;
}

.nest-audit__meta-item {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 2px;
  min-width: 0;
}

.nest-audit__meta-label {
  color: var(--nest-faint);
}

.nest-audit__meta-value {
  color: var(--nest-muted);
  overflow-wrap: anywhere;
}

.nest-audit__digest {
  margin-top: 4px;
  padding: 8px 10px;
  border: 1px solid var(--nest-border);
  border-radius: var(--nest-radius-input);
  background: var(--nest-surface);
  color: var(--nest-muted);
  font-family: var(--nest-font-mono);
  font-size: var(--nest-font-xs);
  line-height: 1.5;
  word-break: break-all;
}

@media (max-width: 640px) {
  .nest-audit__time {
    flex-basis: 100%;
    margin-left: 0;
  }
}
</style>
