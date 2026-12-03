<script setup lang="ts">
/**
 * 回到顶部按钮：挂在可滚动容器旁，容器滚动超过一屏后出现，点一下滚回顶部。
 * 容器 ref 为 null（未渲染目标）时不显示。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'

const props = defineProps<{
  target: HTMLElement | null
  label: string
  testId?: string
}>()

const visible = ref(false)

function onScroll() {
  visible.value = props.target ? props.target.scrollTop > 60 : false
}

function scrollToTop() {
  props.target?.scrollTo({ top: 0, behavior: 'smooth' })
}

watch(
  () => props.target,
  (el) => {
    visible.value = false
    if (el) onScroll()
  },
)

onMounted(() => {
  props.target?.addEventListener('scroll', onScroll, { passive: true })
  onScroll()
})

onBeforeUnmount(() => {
  props.target?.removeEventListener('scroll', onScroll)
})
</script>

<template>
  <button
    v-if="target"
    type="button"
    class="ah-back-to-top"
    :data-testid="testId"
    :title="label"
    :class="{ 'ah-back-to-top-visible': visible }"
    @click="scrollToTop"
  >
    <svg
      class="w-4 h-4"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
      stroke-width="2"
    >
      <path stroke-linecap="round" stroke-linejoin="round" d="M5 15l7-7 7 7" />
    </svg>
  </button>
</template>

<style scoped>
.ah-back-to-top {
  position: absolute;
  right: 16px;
  bottom: 16px;
  z-index: 10;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-btn, 8px);
  border: 1px solid var(--border-input, #d1d5db);
  background: var(--bg-input, #fff);
  color: inherit;
  cursor: pointer;
  opacity: 0;
  pointer-events: none;
  transition: opacity 0.15s ease;
}
.ah-back-to-top-visible {
  opacity: 1;
  pointer-events: auto;
}
.ah-back-to-top:hover {
  border-color: var(--border-strong, #9ca3af);
}
</style>
