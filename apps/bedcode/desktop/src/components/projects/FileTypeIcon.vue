<template>
  <svg
    class="file-type-icon"
    :class="{ 'file-type-icon--brand': brandColor !== '' }"
    :style="brandColor ? { color: brandColor } : undefined"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    data-testid="file-type-icon"
    :data-kind="kind"
  >
    <rect
      x="1.4"
      y="1.4"
      width="13.2"
      height="13.2"
      rx="3"
      stroke="currentColor"
      stroke-width="1.1"
      opacity="0.35"
    />
    <text
      v-if="abbrev"
      x="8"
      y="11.3"
      text-anchor="middle"
      font-size="6.6"
      font-weight="700"
      fill="currentColor"
    >
      {{ abbrev }}
    </text>
    <path
      v-else-if="kind === 'image'"
      d="M3.6 11.6l2.4-3 2 2.2 1.6-1.8 2.8 2.6"
      stroke="currentColor"
      stroke-width="1.2"
      stroke-linecap="round"
      stroke-linejoin="round"
    />
    <g v-else-if="kind === 'config'" stroke="currentColor" stroke-width="1.2">
      <circle cx="8" cy="8" r="2.2" />
      <path d="M8 2.6v1.6M8 11.8v1.6M2.6 8h1.6M11.8 8h1.6" stroke-linecap="round" />
    </g>
    <g v-else-if="kind === 'lock'" stroke="currentColor" stroke-width="1.2">
      <rect x="3.6" y="7" width="8.8" height="6" rx="1.4" />
      <path d="M5.6 7V5.4a2.4 2.4 0 014.8 0V7" stroke-linecap="round" />
    </g>
    <path
      v-else
      d="M5.2 2.8h3.4l2.2 2.2v8.2H5.2z"
      stroke="currentColor"
      stroke-width="1.1"
      stroke-linejoin="round"
    />
  </svg>
</template>

<script setup lang="ts">
/**
 * 文件类型图标
 *
 * 图形用语言缩写 + 统一圆角轮廓，颜色只在本组件集中定义：高频语言给品牌色，
 * 其余走当前文本色。图标是装饰性信息（文件名本身已可读），对读屏隐藏。
 */
import { computed } from 'vue'
import { resolveFileIcon, type FileIconKind } from '@/utils/projects/fileKinds'

const props = defineProps<{ name: string }>()

const kind = computed<FileIconKind>(() => resolveFileIcon(props.name))

const ABBREVIATIONS: Partial<Record<FileIconKind, string>> = {
  typescript: 'TS',
  javascript: 'JS',
  vue: 'V',
  svelte: 'S',
  python: 'PY',
  rust: 'RS',
  go: 'GO',
  java: 'J',
  kotlin: 'KT',
  c: 'C',
  cpp: 'C+',
  csharp: 'C#',
  ruby: 'RB',
  php: 'PHP',
  swift: 'SW',
  html: '<>',
  css: '#',
  scss: '#',
  less: '#',
  json: '{}',
  yaml: 'Y',
  toml: 'T',
  ini: 'I',
  markdown: 'M',
  shell: '>',
  powershell: 'PS',
  sql: 'DB',
  xml: '<>',
  graphql: 'G',
}

const abbrev = computed(() => ABBREVIATIONS[kind.value] ?? '')

/** 品牌色只给 4 个最高频语言，其余用当前文本色，避免整棵树变成调色盘 */
const BRAND_COLORS: Partial<Record<FileIconKind, string>> = {
  typescript: '#3178c6',
  rust: '#c07a4a',
  vue: '#42b883',
  python: '#3776ab',
}

const brandColor = computed(() => BRAND_COLORS[kind.value] ?? '')
</script>

<style scoped>
.file-type-icon {
  width: calc(14px * var(--ui-scale));
  height: calc(14px * var(--ui-scale));
  flex-shrink: 0;
  color: var(--text-secondary);
}
</style>

<style>
/* 深色主题下品牌色对比不足时退回宿主文本色（保留形状与缩写辨识） */
html.dark .file-type-icon--brand {
  color: var(--text-secondary) !important;
}
</style>
