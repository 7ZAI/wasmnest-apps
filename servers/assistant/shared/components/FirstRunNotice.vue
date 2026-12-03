<script setup lang="ts">
/**
 * 首次使用非人声明（票 11 / spec §2.1、§5.5）
 *
 * 进入对话后首次展示：明确 Nest 是系统助手、不是人，不替代真实关系与
 * 专业帮助。用户点「我知道了」后写设置标记（firstRun.noticeShown），
 * 不再弹出（重设数据 / 清库后按新用户对待，重新声明）。
 *
 * 纯展示组件：只吃 props 与 emit，状态由宿主页面（ChatView）持有，
 * 保持共享核端无关（D3）。
 */
defineProps<{
  title: string
  body: string
  dismissLabel: string
}>()

const emit = defineEmits<{
  (e: 'dismiss'): void
}>()

function onDismiss(): void {
  emit('dismiss')
}
</script>

<template>
  <div class="nest-notice" data-testid="nest-first-run-notice">
    <div class="nest-notice__head">
      <svg
        class="nest-notice__icon"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.6"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M4 15c3-1 5-4 8-9 3 5 5 8 8 9M5 18h14M8 7c1-2 3-3 4-3s3 1 4 3" />
      </svg>
      <strong class="nest-notice__title">{{ title }}</strong>
    </div>
    <p class="nest-notice__body">{{ body }}</p>
    <div class="nest-notice__actions">
      <button
        type="button"
        class="nest-notice__dismiss"
        data-testid="nest-notice-dismiss"
        @click="onDismiss"
      >
        {{ dismissLabel }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.nest-notice {
  box-sizing: border-box;
  width: calc(100% - 56px);
  max-width: 800px;
  margin: 12px auto 0;
  padding: 14px 16px;
  border: 1px solid var(--nest-border);
  border-radius: var(--nest-radius-card);
  background: var(--nest-surface-2);
  color: var(--nest-text);
}

.nest-notice__head {
  display: flex;
  align-items: center;
  gap: 8px;
}

.nest-notice__icon {
  flex-shrink: 0;
  color: var(--nest-accent);
}

.nest-notice__title {
  font-size: 14px;
}

.nest-notice__body {
  margin: 8px 0 0;
  font-size: 13px;
  line-height: 1.6;
  color: var(--nest-muted);
}

.nest-notice__actions {
  display: flex;
  justify-content: flex-end;
  margin-top: 10px;
}

.nest-notice__dismiss {
  border: 1px solid var(--nest-accent);
  background: transparent;
  color: var(--nest-accent);
  border-radius: var(--nest-radius-ctl);
  min-height: 38px;
  padding: 7px 14px;
  font-size: 13px;
  cursor: pointer;
}

.nest-notice__dismiss:hover {
  background: var(--nest-accent);
  color: var(--nest-on-accent);
}

@media (max-width: 760px) {
  /* 移动端侧栏开关悬浮在左上，首次提示卡需让出按钮高度 */
  .nest-notice {
    width: calc(100% - 32px);
    margin-top: 56px;
  }
}
</style>
