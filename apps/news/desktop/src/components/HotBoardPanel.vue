<template>
  <section class="hot-board" aria-labelledby="news-hot-title" data-news-hot-board>
    <header class="hot-head">
      <div class="hot-heading">
        <h2 id="news-hot-title">{{ t('news.hot.title') }}</h2>
        <span v-if="board?.entries.length" class="hot-count">
          {{ t('news.hot.count', { count: board.entries.length }) }}
        </span>
      </div>
      <button
        type="button"
        class="news-icon-btn"
        :disabled="loading"
        :title="loading ? t('news.hot.refreshing') : t('news.hot.refresh')"
        :aria-label="loading ? t('news.hot.refreshing') : t('news.hot.refresh')"
        data-news-hot-refresh
        data-testid="news-hot-refresh"
        @click="emit('refresh')"
      >
        <svg
          class="news-ic"
          :class="{ spinning: loading }"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="1.6"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M21 12a9 9 0 1 1-2.6-6.4" />
          <path d="M21 3v6h-6" />
        </svg>
      </button>
    </header>

    <p class="hot-hint">{{ t('news.hot.hint') }}</p>

    <div
      class="hot-chips"
      role="group"
      :aria-label="t('news.hot.providers')"
      data-news-hot-providers
      data-testid="news-hot-providers"
    >
      <button
        v-for="providerOption in providers"
        :key="providerOption.id"
        ref="chipRefs"
        type="button"
        class="hot-chip"
        :class="{
          on: providerOption.id === provider,
          'needs-auth': providerOption.requiresAuth && !providerOption.available,
        }"
        :aria-pressed="providerOption.id === provider"
        :aria-label="chipLabel(providerOption)"
        :title="chipLabel(providerOption)"
        :data-news-hot-provider="providerOption.id"
        :data-news-hot-auth="
          providerOption.requiresAuth ? (providerOption.available ? 'ready' : 'missing') : 'public'
        "
        :data-testid="`news-hot-provider-${providerOption.id}`"
        @click="emit('select', providerOption.id)"
      >
        {{ t(`news.hot.provider.${providerOption.id}`) }}
        <span
          v-if="providerOption.requiresAuth && !providerOption.available"
          class="hot-chip-auth"
          aria-hidden="true"
        ></span>
        <span v-if="providerOption.requiresAuth && !providerOption.available" class="news-sr-only">
          {{ t('news.hot.authMissing') }}
        </span>
      </button>
    </div>

    <p
      v-if="error"
      class="news-error"
      role="alert"
      data-news-hot-error
      data-testid="news-hot-error"
    >
      {{ errorLabel }}
    </p>

    <template v-else>
      <div
        v-if="board?.stale"
        class="hot-stale"
        role="status"
        data-news-hot-stale
        data-testid="news-hot-stale"
      >
        <b>{{ t('news.hot.stale') }}</b>
        <span v-if="board.errorKind">· {{ errorKindText(t, board.errorKind) }}</span>
      </div>

      <div v-if="loading && !board" class="hot-loading" aria-busy="true">
        <span v-for="n in 4" :key="n" class="hot-skeleton"></span>
      </div>

      <div
        v-else-if="board?.state === 'failed'"
        class="hot-failure"
        role="alert"
        data-news-hot-error
        :data-news-hot-auth-required="board.errorKind === 'auth.required' ? 'true' : undefined"
        data-testid="news-hot-error"
      >
        <b>{{ t('news.hot.errorTitle') }}</b>
        <p>{{ errorKindText(t, board.errorKind) }}</p>
        <p v-if="board.errorDetail" class="hot-failure-detail">{{ board.errorDetail }}</p>
        <p v-if="board.errorKind === 'auth.required'" class="hot-auth-hint">
          {{ t('news.hot.authHint') }}
        </p>
        <div class="hot-actions">
          <button
            type="button"
            class="hot-primary"
            data-testid="news-hot-retry"
            @click="emit('refresh')"
          >
            {{ t('news.hot.retry') }}
          </button>
          <button
            v-if="board.errorKind === 'auth.expired' || board.errorKind === 'auth.required'"
            type="button"
            class="hot-link"
            data-testid="news-hot-open-settings"
            @click="emit('open-settings')"
          >
            {{ t('news.hot.openSettings') }}
          </button>
        </div>
      </div>

      <template v-else-if="board?.entries.length">
        <p
          v-if="updatedLabel"
          class="hot-updated"
          data-news-hot-updated
          data-testid="news-hot-updated"
        >
          {{ t('news.hot.updated', { time: updatedLabel }) }}
        </p>
        <ol class="hot-list" role="list" data-news-hot-list data-testid="news-hot-list">
          <li v-for="entry in board.entries" :key="`${entry.rank}-${entry.url}`">
            <button
              type="button"
              class="hot-row"
              :aria-label="rowLabel(entry)"
              :data-news-hot-rank="entry.rank"
              :data-testid="`news-hot-row-${entry.rank}`"
              @click="emit('open', entry)"
            >
              <span class="hot-rank" :class="{ top: entry.rank <= 3 }" aria-hidden="true">
                {{ entry.rank }}
              </span>
              <span class="hot-body">
                <span class="hot-title">{{ entry.title }}</span>
                <span v-if="entry.summary" class="hot-summary">{{ entry.summary }}</span>
              </span>
              <span v-if="entry.metric" class="hot-metric">{{ entry.metric }}</span>
            </button>
          </li>
        </ol>
      </template>

      <div v-else class="hot-empty" data-news-hot-empty data-testid="news-hot-empty">
        <b>{{ t('news.hot.empty') }}</b>
        <span>{{ t('news.hot.emptyBody') }}</span>
        <button
          type="button"
          class="hot-link"
          data-testid="news-hot-empty-retry"
          @click="emit('refresh')"
        >
          {{ t('news.hot.retry') }}
        </button>
      </div>
    </template>

    <p class="hot-source-note">{{ t('news.hot.sourceNote') }}</p>
  </section>
</template>

<script setup lang="ts">
/**
 * 平台热榜：平台筛选 + 排名列表。
 *
 * 榜单顺序有语义，因此用 `<ol>`；每一行是一个按钮（唯一动作层）。平台芯片是
 * 带 `aria-pressed` 的筛选按钮而不是 ARIA tab——切换平台会触发一次取数，属于
 * 「按激活选择」的低频动作，不需要 roving tabindex。
 */
import { computed, inject, nextTick, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { HotBoard, HotEntry, HotProvider } from '../types'
import type { NewsError } from '../utils/errors'
import { errorKindText } from '../utils/errors'
import { clockLabel } from '../utils/format'

const props = defineProps<{
  providers: HotProvider[]
  provider: string
  board: HotBoard | null
  loading: boolean
  error: NewsError | null
}>()
const emit = defineEmits<{
  select: [id: string]
  refresh: []
  open: [entry: HotEntry]
  'open-settings': []
}>()
const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const chipRefs = ref<HTMLButtonElement[]>([])

const updatedLabel = computed(() => clockLabel(props.board?.fetchedAt ?? 0))

const errorLabel = computed(() => {
  if (!props.error) return ''
  const base = t(`news.error.${props.error.code}`)
  return props.error.detail ? `${base}（${props.error.detail}）` : base
})

function chipLabel(providerOption: HotProvider): string {
  const name = t(`news.hot.provider.${providerOption.id}`)
  if (!providerOption.requiresAuth) return name
  return providerOption.available
    ? `${name} · ${t('news.hot.authReady')}`
    : `${name} · ${t('news.hot.authMissing')}`
}

function rowLabel(entry: HotEntry): string {
  const metric = entry.metric ? ` — ${entry.metric}` : ''
  return `${entry.rank}. ${entry.title}${metric}`
}

/** 芯片溢出时把当前选中项滚进视口（只滚芯片行，不滚页面）。 */
watch(
  () => props.provider,
  async (id) => {
    await nextTick()
    const index = props.providers.findIndex((item) => item.id === id)
    if (index < 0) return
    chipRefs.value[index]?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  },
)
</script>

<style scoped>
.hot-board {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 0;
}
.hot-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.hot-heading {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}
.hot-heading h2 {
  margin: 0;
  font-size: var(--font-size-xl, 16px);
  font-weight: 600;
  color: var(--text-primary);
}
.hot-count {
  font-size: var(--font-size-tag, 11px);
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
}
.hot-hint {
  margin: 0;
  font-size: var(--font-size-label, 12px);
  color: var(--text-tertiary);
}
/* 芯片单行横向滚动：不换行，保证排序与焦点顺序一致。 */
.hot-chips {
  display: flex;
  gap: 6px;
  overflow-x: auto;
  padding-bottom: 2px;
  scrollbar-width: none;
}
.hot-chips::-webkit-scrollbar {
  display: none;
}
.hot-chip {
  flex: none;
  height: 28px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: var(--font-size-label, 12px);
  cursor: pointer;
  transition:
    background-color 0.12s,
    color 0.12s,
    border-color 0.12s;
}
.hot-chip:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}
.hot-chip.on {
  border-color: var(--border-strong);
  background: var(--bg-hover);
  color: var(--text-primary);
  font-weight: 600;
}
.hot-chip.needs-auth {
  border-style: dashed;
}
.hot-chip-auth {
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-inline-start: 5px;
  border-radius: 50%;
  background: var(--color-warning, var(--color-info));
  vertical-align: middle;
}
.hot-auth-hint {
  margin: 0;
  color: var(--text-secondary);
}
.hot-chip:focus-visible,
.hot-row:focus-visible {
  outline: 2px solid var(--color-info);
  outline-offset: -2px;
}
.hot-stale {
  padding: 8px 10px;
  border-radius: var(--radius-card, 10px);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: var(--font-size-label, 12px);
}
.hot-updated {
  margin: 0;
  font-size: var(--font-size-tag, 11px);
  color: var(--text-tertiary);
  font-variant-numeric: tabular-nums;
}
.hot-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.hot-row {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  width: 100%;
  padding: 10px 12px;
  border: 0;
  border-radius: var(--radius-card, 10px);
  background: var(--bg-card);
  color: inherit;
  text-align: start;
  cursor: pointer;
  transition: background-color 0.12s;
}
.hot-row:hover {
  background: var(--bg-hover);
}
.hot-rank {
  display: inline-grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 6px;
  background: var(--bg-page);
  color: var(--text-tertiary);
  font-size: var(--font-size-tag, 11px);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
/* 前三名用字重而不是色块堆叠；颜色只作辅助，排名数字本身仍可读。 */
.hot-rank.top {
  color: var(--text-primary);
}
.hot-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.hot-title {
  font-size: var(--font-size-lg, 14px);
  line-height: 1.5;
  color: var(--text-primary);
  text-wrap: pretty;
}
.hot-summary {
  display: -webkit-box;
  font-size: var(--font-size-label, 12px);
  line-height: 1.5;
  color: var(--text-secondary);
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.hot-metric {
  flex: none;
  max-width: 34%;
  color: var(--text-tertiary);
  font-size: var(--font-size-tag, 11px);
  font-variant-numeric: tabular-nums;
  text-align: end;
}
.hot-loading {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.hot-skeleton {
  display: block;
  height: 56px;
  border-radius: var(--radius-card, 10px);
  background: var(--bg-card);
  animation: hot-pulse 1.2s ease-in-out infinite;
}
@keyframes hot-pulse {
  50% {
    opacity: 0.55;
  }
}
.hot-failure,
.hot-empty {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 16px;
  border-radius: var(--radius-card, 10px);
  background: var(--bg-card);
  color: var(--text-secondary);
  font-size: var(--font-size-label, 12px);
}
.hot-failure b,
.hot-empty b {
  color: var(--text-primary);
  font-size: var(--font-size-body, 13px);
}
.hot-failure p,
.hot-empty span {
  margin: 0;
}
.hot-failure-detail {
  color: var(--text-tertiary);
  overflow-wrap: anywhere;
}
.hot-actions {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-top: 4px;
}
.hot-primary {
  height: 30px;
  padding: 0 12px;
  border: 0;
  border-radius: var(--radius-button, 8px);
  background: var(--color-primary);
  color: var(--bg-page);
  font-size: var(--font-size-label, 12px);
  font-weight: 600;
  cursor: pointer;
}
.hot-link {
  padding: 0;
  border: 0;
  background: none;
  color: var(--text-tertiary);
  font-size: var(--font-size-label, 12px);
  cursor: pointer;
}
.hot-link:hover {
  color: var(--text-primary);
}
.hot-source-note {
  margin: 2px 0 0;
  font-size: var(--font-size-tag, 11px);
  color: var(--text-tertiary);
}
.news-sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.spinning {
  animation: hot-spin 0.9s linear infinite;
}
@keyframes hot-spin {
  to {
    transform: rotate(360deg);
  }
}
@media (prefers-reduced-motion: reduce) {
  .hot-skeleton {
    animation: none;
  }
  .spinning {
    animation: none;
  }
}
</style>
