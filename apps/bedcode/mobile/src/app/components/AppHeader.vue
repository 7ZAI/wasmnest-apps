<template>
  <div class="flex items-center gap-2 px-4 pt-3 pb-3 flex-shrink-0">
    <span class="text-base font-semibold" :style="{ color: 'var(--mobile-text-primary)' }">
      {{ title }}
    </span>
    <!-- 连接状态：一处小字 + 一个点。状态是事实不是徽章，不给底色 -->
    <span
      class="flex items-center gap-1.5 shrink-0 ml-1"
      :style="{ color: 'var(--mobile-text-muted)' }"
      :data-connected="connected ? 'true' : 'false'"
      role="status"
      aria-live="polite"
    >
      <span
        class="status-dot"
        :style="{ background: connected ? 'var(--mobile-success)' : 'var(--mobile-text-disabled)' }"
        aria-hidden="true"
      />
      <span class="text-[var(--font-size-sm)]">{{ statusText }}</span>
    </span>
    <div class="flex-1" />
    <button
      v-if="authenticated"
      type="button"
      class="flex items-center justify-center -mr-2 min-w-[44px] min-h-[44px] rounded-[var(--bc-radius-control)] transition-colors active:opacity-70"
      :style="{ color: 'var(--mobile-text-secondary)' }"
      :aria-label="refreshLabel"
      @click="emit('refresh')"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
        <path d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H19" />
      </svg>
    </button>
  </div>
</template>

<script setup lang="ts">
/**
 * 应用级头部：标题 + 连接状态 + 刷新。
 *
 * 渲染在页签面板**内部**（任务 / 设置两个面板各放一份），而不是页签容器上方：
 * 头部在容器上方时，它随页签出现 / 消失会让整个面板区的高度在切页瞬间变化，
 * 正在滑出的旧面板整块上下跳一段。放进面板后，面板区高度恒定，头部跟着面板一起横滑。
 *
 * 纯展示：文案与状态由运行面传入，不自己取数。
 */
defineProps<{
  /** 页签标题（已本地化） */
  title: string
  /** 连接状态小字（已本地化） */
  statusText: string
  /** 是否已连通（决定状态点颜色） */
  connected: boolean
  /** 已认证才显示刷新按钮 */
  authenticated: boolean
  /** 刷新按钮的无障碍名称（已本地化） */
  refreshLabel: string
}>()

const emit = defineEmits<{ refresh: [] }>()
</script>
