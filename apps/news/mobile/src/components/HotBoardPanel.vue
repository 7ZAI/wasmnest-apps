<template>
  <section class="news-hot" data-mobile-news-hot data-testid="mobile-news-hot">
    <header class="news-hot-head">
      <div class="news-hot-heading">
        <b>{{ t('news.hot.title') }}</b>
        <span v-if="board?.entries.length" class="news-hot-count">
          {{ t('news.hot.count', { count: board.entries.length }) }}
        </span>
      </div>
      <button
        type="button"
        class="news-hot-icon-btn"
        :disabled="loading"
        :title="loading ? t('news.hot.refreshing') : t('news.hot.refresh')"
        :aria-label="loading ? t('news.hot.refreshing') : t('news.hot.refresh')"
        data-mobile-news-hot-refresh
        data-testid="mobile-news-hot-refresh"
        @click="emit('refresh')"
      >
        <svg
          class="news-hot-ic"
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

    <p class="news-hot-hint">{{ t('news.hot.hint') }}</p>

    <div
      class="news-hot-chips"
      role="group"
      :aria-label="t('news.hot.providers')"
      data-news-swipe-ignore
      data-mobile-news-hot-providers
      data-testid="mobile-news-hot-providers"
    >
      <button
        v-for="providerOption in providers"
        :key="providerOption.id"
        ref="chipRefs"
        type="button"
        class="news-hot-chip"
        :class="{
          on: providerOption.id === provider,
          'needs-auth': providerOption.requiresAuth && !providerOption.available,
        }"
        :aria-pressed="providerOption.id === provider"
        :aria-label="chipLabel(providerOption)"
        :data-mobile-news-hot-provider="providerOption.id"
        :data-mobile-news-hot-auth="
          providerOption.requiresAuth ? (providerOption.available ? 'ready' : 'missing') : 'public'
        "
        :data-testid="`mobile-news-hot-provider-${providerOption.id}`"
        @click="emit('select', providerOption.id)"
      >
        {{ t(`news.hot.provider.${providerOption.id}`) }}
        <span
          v-if="providerOption.requiresAuth && !providerOption.available"
          class="news-hot-chip-auth"
          aria-hidden="true"
        ></span>
        <span v-if="providerOption.requiresAuth && !providerOption.available" class="news-sr-only">
          {{ t('news.hot.authMissing') }}
        </span>
      </button>
    </div>

    <p
      v-if="error"
      class="news-hot-error"
      role="alert"
      data-mobile-news-hot-error
      data-testid="mobile-news-hot-error"
    >
      {{ errorLabel }}
    </p>

    <template v-else>
      <div
        v-if="board?.stale"
        class="news-hot-stale"
        role="status"
        data-mobile-news-hot-stale
        data-testid="mobile-news-hot-stale"
      >
        <b>{{ t('news.hot.stale') }}</b>
        <span v-if="board.errorKind">· {{ errorKindText(t, board.errorKind) }}</span>
      </div>

      <div v-if="loading && !board" class="news-hot-loading" aria-busy="true">
        <span v-for="n in 4" :key="n" class="news-hot-skeleton"></span>
      </div>

      <div
        v-else-if="board?.state === 'failed'"
        class="news-hot-failure"
        role="alert"
        data-mobile-news-hot-error
        :data-mobile-news-hot-auth-required="
          board.errorKind === 'auth.required' ? 'true' : undefined
        "
        data-testid="mobile-news-hot-error"
      >
        <b>{{ t('news.hot.errorTitle') }}</b>
        <p>{{ errorKindText(t, board.errorKind) }}</p>
        <p v-if="board.errorDetail" class="news-hot-failure-detail">{{ board.errorDetail }}</p>
        <p v-if="board.errorKind === 'auth.required'" class="news-hot-auth-hint">
          {{ t('news.hot.authHint') }}
        </p>
        <div class="news-hot-actions">
          <button
            type="button"
            class="news-hot-primary"
            data-testid="mobile-news-hot-retry"
            @click="emit('refresh')"
          >
            {{ t('news.hot.retry') }}
          </button>
          <button
            v-if="board.errorKind === 'auth.expired' || board.errorKind === 'auth.required'"
            type="button"
            class="news-hot-link"
            data-testid="mobile-news-hot-open-settings"
            @click="emit('open-settings')"
          >
            {{ t('news.hot.openSettings') }}
          </button>
        </div>
      </div>

      <template v-else-if="board?.entries.length">
        <p
          v-if="updatedLabel"
          class="news-hot-updated"
          data-mobile-news-hot-updated
          data-testid="mobile-news-hot-updated"
        >
          {{ t('news.hot.updated', { time: updatedLabel }) }}
        </p>
        <ol
          class="news-hot-list"
          role="list"
          data-mobile-news-hot-list
          data-testid="mobile-news-hot-list"
        >
          <li v-for="entry in board.entries" :key="`${entry.rank}-${entry.url}`">
            <button
              type="button"
              class="news-hot-row"
              :aria-label="rowLabel(entry)"
              :data-mobile-news-hot-rank="entry.rank"
              :data-testid="`mobile-news-hot-row-${entry.rank}`"
              @click="emit('open', entry)"
            >
              <span class="news-hot-rank" :class="{ top: entry.rank <= 3 }" aria-hidden="true">
                {{ entry.rank }}
              </span>
              <span class="news-hot-body">
                <span class="news-hot-title">{{ entry.title }}</span>
                <span v-if="entry.summary" class="news-hot-summary">{{ entry.summary }}</span>
              </span>
              <span v-if="entry.metric" class="news-hot-metric">{{ entry.metric }}</span>
            </button>
          </li>
        </ol>
      </template>

      <div
        v-else
        class="news-hot-empty"
        data-mobile-news-hot-empty
        data-testid="mobile-news-hot-empty"
      >
        <b>{{ t('news.hot.empty') }}</b>
        <span>{{ t('news.hot.emptyBody') }}</span>
        <button
          type="button"
          class="news-hot-link"
          data-testid="mobile-news-hot-empty-retry"
          @click="emit('refresh')"
        >
          {{ t('news.hot.retry') }}
        </button>
      </div>
    </template>

    <p class="news-hot-source">{{ t('news.hot.sourceNote') }}</p>
  </section>
</template>

<script setup lang="ts">
/**
 * 平台热榜：平台筛选 + 排名列表（移动运行面）。
 *
 * 榜单顺序有语义，因此用 `<ol>`；每一行是一个按钮（唯一动作层）。平台芯片是
 * 带 `aria-pressed` 的筛选按钮而不是 ARIA tab——切换平台会触发一次取数，属于
 * 「按激活选择」的低频动作，不需要 roving tabindex。
 */
import { computed, inject, nextTick, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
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
.news-hot {
  display: flex;
  flex-direction: column;
  gap: var(--news-space-2);
  max-width: 560px;
  margin: 0 auto;
  padding-top: var(--news-space-4);
}
.news-hot-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--news-space-3);
}
.news-hot-heading {
  display: flex;
  align-items: baseline;
  gap: var(--news-space-2);
  min-width: 0;
}
.news-hot-heading b {
  font-family: var(--news-font-display);
  font-size: var(--news-text-title);
  font-weight: 600;
  color: var(--news-text-primary);
}
.news-hot-count {
  font-family: var(--news-font-mono);
  font-size: var(--news-text-meta);
  font-variant-numeric: tabular-nums;
  color: var(--news-text-tertiary);
}
.news-hot-icon-btn {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  flex: none;
  padding: 0;
  border: 1px solid var(--news-border);
  border-radius: 50%;
  background: var(--news-bg-card);
  color: var(--news-text-secondary);
  cursor: pointer;
}
.news-hot-icon-btn:active {
  background: var(--news-bg-hover);
}
.news-hot-icon-btn:focus-visible {
  outline: 2px solid var(--news-accent);
  outline-offset: 2px;
}
.news-hot-ic {
  width: 18px;
  height: 18px;
}
.news-hot-hint {
  margin: 0;
  font-size: 12px;
  color: var(--news-text-tertiary);
}
.news-hot-chips {
  display: flex;
  gap: var(--news-space-2);
  overflow-x: auto;
  overscroll-behavior-x: contain;
  padding-bottom: 2px;
  scrollbar-width: none;
}
.news-hot-chips::-webkit-scrollbar {
  display: none;
}
.news-hot-chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  height: auto;
  padding: 8px 12px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--news-bg-card);
  color: var(--news-text-secondary);
  font-size: 12px;
  cursor: pointer;
}
.news-hot-chip.on {
  border-color: var(--news-border-strong);
  background: var(--news-bg-hover);
  color: var(--news-text-primary);
  font-weight: 600;
}
.news-hot-chip.needs-auth {
  border-style: dashed;
}
.news-hot-chip-auth {
  display: inline-block;
  width: 5px;
  height: 5px;
  margin-inline-start: 5px;
  border-radius: 50%;
  background: var(--news-warning);
  vertical-align: middle;
}
.news-hot-updated {
  margin: 0;
  font-family: var(--news-font-mono);
  font-size: var(--news-text-meta);
  color: var(--news-text-tertiary);
  font-variant-numeric: tabular-nums;
}
.news-hot-list {
  display: flex;
  flex-direction: column;
  gap: var(--news-space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}
.news-hot-row {
  display: flex;
  align-items: flex-start;
  gap: var(--news-space-2);
  width: 100%;
  min-height: 44px;
  padding: 12px;
  border: 1px solid var(--news-border);
  border-radius: var(--news-radius-card);
  background: var(--news-bg-card);
  color: inherit;
  text-align: start;
  cursor: pointer;
  transition: background-color 120ms ease-out;
}
.news-hot-row:active {
  background: var(--news-bg-hover);
}
.news-hot-row:focus-visible {
  outline: 2px solid var(--news-accent);
  outline-offset: 2px;
}
.news-hot-rank {
  display: inline-grid;
  place-items: center;
  width: 24px;
  height: 24px;
  flex: none;
  border-radius: 6px;
  background: var(--news-bg-page);
  color: var(--news-text-tertiary);
  font-family: var(--news-font-mono);
  font-size: var(--news-text-meta);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.news-hot-rank.top {
  color: var(--news-text-primary);
}
.news-hot-body {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}
.news-hot-title {
  font-size: var(--news-text-title);
  line-height: 1.5;
  color: var(--news-text-primary);
  text-wrap: pretty;
}
.news-hot-summary {
  display: -webkit-box;
  font-size: 12px;
  line-height: 1.5;
  color: var(--news-text-secondary);
  overflow: hidden;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
}
.news-hot-metric {
  flex: none;
  max-width: 34%;
  color: var(--news-text-tertiary);
  font-family: var(--news-font-mono);
  font-size: var(--news-text-meta);
  font-variant-numeric: tabular-nums;
  text-align: end;
}
.news-hot-loading {
  display: flex;
  flex-direction: column;
  gap: var(--news-space-2);
}
.news-hot-skeleton {
  display: block;
  height: 64px;
  border-radius: var(--news-radius-card);
  background: var(--news-bg-card);
  animation: hot-pulse 1.2s ease-in-out infinite;
}
@keyframes hot-pulse {
  50% {
    opacity: 0.55;
  }
}
.news-hot-failure,
.news-hot-empty,
.news-hot-stale {
  display: flex;
  flex-direction: column;
  gap: var(--news-space-2);
  padding: var(--news-space-4);
  border-radius: var(--news-radius-card);
  background: var(--news-bg-card);
  color: var(--news-text-secondary);
  font-size: 12px;
}
.news-hot-failure b,
.news-hot-empty b,
.news-hot-stale b {
  color: var(--news-text-primary);
  font-size: var(--news-text-body);
}
.news-hot-failure p,
.news-hot-empty span {
  margin: 0;
}
.news-hot-failure-detail {
  color: var(--news-text-tertiary);
  overflow-wrap: anywhere;
}
.news-hot-auth-hint {
  color: var(--news-text-secondary);
}
.news-hot-actions {
  display: flex;
  align-items: center;
  gap: var(--news-space-3);
  margin-top: var(--news-space-1);
}
.news-hot-primary {
  min-height: 44px;
  padding: 0 var(--news-space-4);
  border: 0;
  border-radius: var(--news-radius-control);
  background: var(--news-accent);
  color: var(--news-on-accent);
  font-size: var(--news-text-body);
  font-weight: 600;
  cursor: pointer;
}
.news-hot-link {
  min-height: 44px;
  padding: 0;
  border: 0;
  background: none;
  color: var(--news-text-tertiary);
  font-size: 12px;
  cursor: pointer;
}
.news-hot-link:active {
  color: var(--news-text-primary);
}
.news-hot-source {
  margin: var(--news-space-1) 0 0;
  font-size: var(--news-text-meta);
  color: var(--news-text-tertiary);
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
  .news-hot-skeleton {
    animation: none;
  }
  .spinning {
    animation: none;
  }
}
</style>
