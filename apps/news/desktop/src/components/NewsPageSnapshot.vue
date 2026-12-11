<template>
  <section
    ref="root"
    class="news-snapshot"
    tabindex="-1"
    data-testid="news-reader-snapshot"
    aria-live="polite"
  >
    <div
      v-if="status === 'loading' || status === 'idle'"
      class="news-snapshot-state"
      role="status"
      data-testid="news-reader-snapshot-loading"
    >
      {{ t('news.reader.snapshot.loading') }}
    </div>

    <div
      v-else-if="failure"
      class="news-snapshot-state news-snapshot-error"
      role="alert"
      data-testid="news-reader-snapshot-error"
    >
      <p class="news-snapshot-error-title">{{ t(`news.error.${failure.code}`) }}</p>
      <p v-if="failure.detail" class="news-snapshot-error-detail">{{ failure.detail }}</p>
      <div class="news-snapshot-actions">
        <button
          type="button"
          class="news-snapshot-action"
          data-testid="news-reader-snapshot-retry"
          @click="emit('retry')"
        >
          {{ t('news.reader.snapshot.retry') }}
        </button>
        <button
          type="button"
          class="news-snapshot-action"
          data-testid="news-reader-snapshot-open-browser"
          @click="emit('open-external', itemUrl)"
        >
          {{ t('news.detail.openBrowser') }}
        </button>
        <button
          v-if="failure.code === 'reader.disabled' || failure.code === 'net.denied'"
          type="button"
          class="news-snapshot-action"
          data-testid="news-reader-snapshot-open-settings"
          @click="emit('open-settings')"
        >
          {{ t('news.reader.openSettings') }}
        </button>
      </div>
    </div>

    <template v-else-if="view?.image">
      <p
        v-if="view.truncated"
        class="news-snapshot-notice"
        role="status"
        data-testid="news-reader-snapshot-truncated"
      >
        {{ t('news.reader.snapshot.truncated') }}
      </p>
      <figure class="news-snapshot-figure">
        <img
          class="news-snapshot-image"
          :src="view.image"
          :alt="itemTitle"
          decoding="async"
          data-testid="news-reader-snapshot-image"
        />
        <figcaption class="news-snapshot-hint">
          {{ t('news.reader.snapshot.hint') }}
        </figcaption>
      </figure>
    </template>
  </section>
</template>

<script setup lang="ts">
import { computed, inject, ref } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { PageSnapshotView } from '../types'
import type { NewsError } from '../utils/errors'

const props = defineProps<{
  view: PageSnapshotView | null
  status: 'idle' | 'loading' | 'ready' | 'failed'
  error: NewsError | null
  itemTitle: string
  itemUrl: string
}>()
const emit = defineEmits<{
  retry: []
  'open-external': [url: string]
  'open-settings': []
}>()
const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)
const root = ref<HTMLElement | null>(null)

const failure = computed<NewsError | null>(() => {
  if (props.error) return props.error
  if (props.view?.state === 'failed') {
    return {
      code: props.view.errorKind ?? 'reader.snapshot_failed',
      detail: props.view.errorDetail ?? '',
    }
  }
  return null
})

function focus(): void {
  root.value?.focus()
}

defineExpose({ focus })
</script>

<style scoped>
.news-snapshot {
  max-width: 100%;
  outline: none;
}
.news-snapshot:focus-visible {
  outline: 2px solid var(--color-info);
  outline-offset: 4px;
}
.news-snapshot-state {
  padding: 18px 0;
  color: var(--text-secondary);
}
.news-snapshot-error {
  border: 1px solid var(--border-strong);
  border-radius: var(--radius-card, 10px);
  padding: 14px 16px;
  background: var(--bg-card);
}
.news-snapshot-error-title {
  margin: 0 0 6px;
  font-weight: 600;
  color: var(--text-primary);
}
.news-snapshot-error-detail {
  margin: 0 0 12px;
  font-size: 0.85em;
  color: var(--text-tertiary);
  overflow-wrap: anywhere;
}
.news-snapshot-actions {
  display: flex;
  gap: 16px;
  flex-wrap: wrap;
}
.news-snapshot-action {
  border: 0;
  border-bottom: 1px solid var(--border-strong);
  background: none;
  padding: 2px 0;
  color: var(--text-secondary);
  font-size: 0.9em;
  cursor: pointer;
}
.news-snapshot-action:hover {
  color: var(--text-primary);
  border-bottom-color: var(--text-primary);
}
.news-snapshot-action:focus-visible {
  outline: 2px solid var(--color-info);
  outline-offset: 2px;
}
.news-snapshot-notice {
  margin: 0 0 14px;
  padding: 8px 10px;
  border-radius: var(--radius-button, 8px);
  background: var(--bg-input);
  color: var(--text-secondary);
  font-size: 0.85em;
  line-height: 1.5;
}
.news-snapshot-figure {
  margin: 0;
}
.news-snapshot-image {
  display: block;
  width: 100%;
  height: auto;
  border: 1px solid var(--border);
  border-radius: var(--radius-card, 10px);
  background: #fff;
}
.news-snapshot-hint {
  margin-top: 10px;
  color: var(--text-tertiary);
  font-size: 0.8em;
  line-height: 1.6;
}
</style>