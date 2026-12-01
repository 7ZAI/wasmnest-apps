<template>
  <svg
    class="file-type-icon"
    :style="{ '--file-icon-brand': brandColor }"
    viewBox="0 0 16 16"
    fill="none"
    aria-hidden="true"
    data-testid="file-type-icon"
    :data-kind="kind"
  >
    <template v-if="kind === 'image'">
      <rect x="2.2" y="3.2" width="11.6" height="9.6" rx="1.4" fill="currentColor" opacity="0.16" />
      <path
        d="M3.6 11.4l2.5-3 2 2.2 1.5-1.8 2.8 2.6"
        stroke="currentColor"
        stroke-width="1.2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      <circle cx="10.9" cy="5.9" r="1.1" fill="currentColor" />
    </template>
    <template v-else-if="kind === 'config'">
      <path d="M3.2 1.5h5.4l3.9 3.9v9.1H3.2z" fill="currentColor" opacity="0.14" />
      <path d="M8.6 1.5v3.9h3.9" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
      <g stroke="currentColor" stroke-width="1.15">
        <circle cx="8" cy="9.2" r="2" />
        <path d="M8 5.6v1.2M8 11.6v1.2M4.4 9.2h1.2M10.4 9.2h1.2" stroke-linecap="round" />
      </g>
    </template>
    <template v-else-if="kind === 'lock'">
      <path d="M3.2 1.5h5.4l3.9 3.9v9.1H3.2z" fill="currentColor" opacity="0.14" />
      <path d="M8.6 1.5v3.9h3.9" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
      <rect
        x="4.7"
        y="8.1"
        width="6.6"
        height="4.6"
        rx="1"
        stroke="currentColor"
        stroke-width="1.1"
      />
      <path
        d="M6.3 8.1V6.9a1.7 1.7 0 013.4 0v1.2"
        stroke="currentColor"
        stroke-width="1.1"
        stroke-linecap="round"
      />
    </template>
    <template v-else>
      <path d="M3.2 1.5h5.4l3.9 3.9v9.1H3.2z" fill="currentColor" opacity="0.14" />
      <path d="M8.6 1.5v3.9h3.9" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" />
      <text
        v-if="abbrev"
        x="8"
        y="11.6"
        text-anchor="middle"
        font-size="7.1"
        font-weight="700"
        fill="currentColor"
      >
        {{ abbrev }}
      </text>
      <g v-else stroke="currentColor" stroke-width="1.05" stroke-linecap="round">
        <path d="M5.2 8.6h5.6M5.2 10.2h5.6M5.2 11.8h3.4" opacity="0.7" />
      </g>
    </template>
  </svg>
</template>

<script setup lang="ts">
/**
 * 文件类型图标
 *
 * 视觉参照 VSCode 的资源管理器：文档轮廓内放语言标记，高频语言使用各自品牌色，
 * 未知类型退回灰色文档图标。图标是装饰性信息（文件名本身已可读），对读屏隐藏。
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

const BRAND_COLORS: Partial<Record<FileIconKind, string>> = {
  typescript: '#3178c6',
  javascript: '#d7ba3f',
  vue: '#42b883',
  svelte: '#ff3e00',
  python: '#4b8bbe',
  rust: '#c07a4a',
  go: '#00add8',
  java: '#b07219',
  kotlin: '#a97bff',
  c: '#7d8590',
  cpp: '#f34b7d',
  csharp: '#2ea043',
  ruby: '#cc342d',
  php: '#777bb4',
  swift: '#f05138',
  html: '#e34c26',
  css: '#563d7c',
  scss: '#c6538c',
  less: '#1d365d',
  json: '#cbcb41',
  yaml: '#cb171e',
  toml: '#9c4221',
  ini: '#6d8086',
  markdown: '#519aba',
  shell: '#89e051',
  powershell: '#4d9be5',
  sql: '#e38c00',
  xml: '#0060ac',
  graphql: '#e10098',
  image: '#a074c4',
  config: '#8a9aa8',
  lock: '#d4a72c',
  generic: '#9aa4b2',
}

const brandColor = computed(() => BRAND_COLORS[kind.value] ?? 'var(--text-secondary)')
</script>

<style scoped>
.file-type-icon {
  width: calc(16px * var(--ui-scale));
  height: calc(16px * var(--ui-scale));
  flex-shrink: 0;
  color: var(--file-icon-brand, var(--text-secondary));
}
</style>

<style>
/* 深色背景下品牌色整体提亮，避免深蓝 / 深绿一类图标沉进背景 */
html.dark .file-type-icon {
  color: color-mix(in srgb, var(--file-icon-brand, var(--text-secondary)) 72%, #ffffff);
}
</style>
