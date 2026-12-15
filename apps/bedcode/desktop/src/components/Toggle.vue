<template>
  <label class="flex items-center gap-3 cursor-pointer select-none">
    <div class="relative shrink-0">
      <input
        type="checkbox"
        role="switch"
        :checked="modelValue"
        :aria-checked="modelValue"
        :disabled="disabled"
        class="sr-only peer"
        @change="$emit('update:modelValue', !modelValue)"
      />
      <div
        class="relative w-10 h-5 rounded-[4px] border transition-colors peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[var(--color-primary)]"
        :class="[
          modelValue
            ? 'bg-[var(--color-primary)] border-[var(--color-primary)]'
            : 'bg-[var(--bg-page)] border-[var(--border-strong)]',
          { 'opacity-50 cursor-not-allowed': disabled },
        ]"
      ></div>
      <!-- 滑块垂直居中：top-1/2 + -translate-y-1/2 与轨道高度解耦；
           左右边距同为 3px（开启态 right=3px），不再出现两侧不等宽。 -->
      <div
        class="pointer-events-none absolute top-1/2 w-3 h-3 -translate-y-1/2 rounded-[2px] transition-[left,background-color]"
        :class="[
          modelValue
            ? 'left-[calc(100%_-_0.75rem_-_3px)] bg-[var(--color-primary-contrast)]'
            : 'left-[3px] bg-[var(--border-strong)]',
        ]"
      ></div>
    </div>
    <span v-if="label" class="text-sm text-[var(--text-secondary)]">{{ label }}</span>
  </label>
</template>

<script setup lang="ts">
interface Props {
  modelValue: boolean
  label?: string
  disabled?: boolean
}

withDefaults(defineProps<Props>(), {
  label: '',
  disabled: false,
})

defineEmits(['update:modelValue'])
</script>
