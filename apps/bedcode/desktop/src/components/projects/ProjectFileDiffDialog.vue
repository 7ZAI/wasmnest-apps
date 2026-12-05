<template>
  <PluginModal :model-value="!!path" size="full" @update:model-value="onModalToggle">
    <template #header>
      <div class="flex items-center gap-2 min-w-0 pr-8">
        <span
          class="min-w-0 truncate text-lg font-semibold text-[var(--text-primary)]"
          data-testid="file-diff-name"
        >
          {{ diff?.fileName || fileName }}
        </span>
        <span
          class="shrink-0 px-1.5 py-0.5 rounded border border-[var(--border-strong)] text-[calc(10.5px*var(--ui-scale))] text-[var(--text-secondary)]"
          data-testid="file-diff-baseline"
        >
          {{ t('project.fileDiff.baseline') }}
        </span>
      </div>
    </template>

    <div class="wb-diff" data-testid="file-diff-dialog">
      <div
        v-if="isLoading"
        class="flex items-center justify-center py-16 text-[calc(12px*var(--ui-scale))] text-[var(--text-secondary)]"
        data-testid="file-diff-loading"
      >
        {{ t('project.fileDiff.loading') }}
      </div>

      <div
        v-else-if="error"
        class="px-4 py-10 text-center text-[calc(12.5px*var(--ui-scale))] text-[var(--text-primary)]"
        data-testid="file-diff-error"
      >
        <p>{{ errorText }}</p>
        <button class="wb-btn-ghost mt-3" data-testid="file-diff-retry" @click="reload">
          {{ t('project.files.retry') }}
        </button>
      </div>

      <template v-else-if="diff">
        <div
          v-if="notice"
          class="wb-diff-notice"
          role="status"
          data-testid="file-diff-notice"
          :data-notice="notice"
        >
          {{ noticeText }}
        </div>
        <!-- 行由字符串拼成：一万行 diff 也不会造出一万个 vnode。
             截断时先给说明再给前 N 行，不因为「太长」就什么都不显示。 -->
        <div
          v-if="diff.lines.length > 0"
          class="wb-diff-body wb-code"
          :style="codeStyle"
          data-testid="file-diff-lines"
          v-html="linesHtml"
        ></div>
      </template>
    </div>

    <template #footer>
      <div class="flex items-center gap-2">
        <span
          class="min-w-0 flex-1 truncate wb-mono text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]"
          :title="path"
        >
          {{ path }}
        </span>
        <span
          v-if="diff && diff.lines.length > 0"
          class="wb-mono shrink-0 text-[calc(11px*var(--ui-scale))] text-[var(--text-tertiary)]"
          data-testid="file-diff-count"
        >
          {{ t('project.fileDiff.lines', { n: diff.lines.length }) }}
        </span>
        <button class="wb-btn-ghost" data-testid="file-diff-close" @click="close">
          {{ t('project.fileDiff.close') }}
        </button>
      </div>
    </template>
  </PluginModal>
</template>

<script setup lang="ts">
/**
 * 单文件 diff（相对最近一次提交）
 *
 * 打开即重取，不做缓存：diff 的结论只对「此刻」成立。行由纯函数拼成一段 HTML，
 * 一万行也不会造出一万个组件实例。无改动 / 二进制 / 非 git / 超长四种情况都给
 * 显性说明，不显示一片空白让人猜。
 */
import { computed, inject, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import PluginModal from '@/components/PluginModal.vue'
import { useProjectFileDiff } from '@/composables/useProjectFileDiff'
import {
  clampDiffLines,
  diffLinesHtml,
  diffNotice,
  type DiffNotice,
} from '@/utils/projects/diffView'
import { resolvePluginErrorText } from '@/utils/pluginError'
import {
  DEFAULT_CODE_APPEARANCE,
  DEFAULT_CODE_THEME_ID,
  resolveThemeColors,
  type CodeAppearance,
  type CodeThemeId,
} from '@/utils/projects/codeThemes'

const props = withDefaults(
  defineProps<{
    projectId: string
    /** 要看的文件（相对项目根的路径）；空串 = 关闭 */
    path: string
    /** 与代码面板同一套主题（缺省跟随深色默认，不引入第二套配色口径） */
    themeId?: CodeThemeId
    appearance?: CodeAppearance
  }>(),
  { themeId: DEFAULT_CODE_THEME_ID, appearance: DEFAULT_CODE_APPEARANCE },
)

const emit = defineEmits<{
  close: []
}>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, any>) => context.i18n.t(key, params)

const { isLoading, error, diff, load, reset } = useProjectFileDiff(
  context,
  computed(() => props.projectId),
)

const fileName = computed(() => props.path.split('/').pop() || props.path)
const errorText = computed(() =>
  resolvePluginErrorText(context, error.value, 'project.fileDiff.loadFailed'),
)
const notice = computed<DiffNotice>(() => diffNotice(diff.value))
const linesHtml = computed(() => diffLinesHtml(clampDiffLines(diff.value?.lines ?? [])))

const NOTICE_TEXT: Record<Exclude<DiffNotice, null>, string> = {
  'not-repo': 'project.fileDiff.noticeNotRepo',
  binary: 'project.fileDiff.noticeBinary',
  empty: 'project.fileDiff.noticeEmpty',
  truncated: 'project.fileDiff.noticeTruncated',
}
const noticeText = computed(() => {
  const key = notice.value ? NOTICE_TEXT[notice.value] : ''
  return key ? t(key) : ''
})

const themeColors = computed(() => resolveThemeColors(props.themeId, props.appearance))
/** 面板与代码区同口径：底色 / 前景成对取自同一套主题色 */
const codeStyle = computed(() => ({
  '--code-bg': themeColors.value.background,
  '--code-fg': themeColors.value.foreground,
  colorScheme: props.appearance,
}))

async function reload(): Promise<void> {
  await load(props.path)
}

watch(
  () => [props.path, props.projectId] as const,
  ([path]) => {
    if (!path) {
      reset()
      return
    }
    void load(path)
  },
  { immediate: true },
)

function close(): void {
  reset()
  emit('close')
}

function onModalToggle(value: boolean): void {
  if (!value) close()
}
</script>

<style scoped>
.wb-diff {
  min-height: 40vh;
}

.wb-diff-notice {
  padding: 12px 14px;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--bg-hover);
  color: var(--text-secondary);
  font-size: calc(12px * var(--ui-scale));
  line-height: 1.6;
}

/* 代码区自成一体的配色（与工程文件面板同一套变量），不跟随宿主明暗 */
.wb-diff-body {
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--code-bg);
  color: var(--code-fg);
  line-height: 1.5;
}

.wb-diff-body :deep(.wb-diff-line) {
  display: grid;
  grid-template-columns: 3.5ch 3.5ch 1.5ch 1fr;
  gap: 0 6px;
  padding: 0 10px 0 6px;
  white-space: pre;
}

.wb-diff-body :deep(.wb-diff-no) {
  text-align: right;
  color: color-mix(in srgb, var(--code-fg) 45%, transparent);
  font-variant-numeric: tabular-nums;
  user-select: none;
}

.wb-diff-body :deep(.wb-diff-sign) {
  color: color-mix(in srgb, var(--code-fg) 55%, transparent);
  user-select: none;
}

/* 增删行：底色 + 行号同色，扫一眼就能分清改了什么 */
.wb-diff-body :deep(.wb-diff-line[data-type='added']) {
  background: color-mix(in srgb, var(--color-success) 16%, transparent);
}

.wb-diff-body :deep(.wb-diff-line[data-type='removed']) {
  background: color-mix(in srgb, var(--color-danger) 16%, transparent);
}

.wb-diff-body :deep(.wb-diff-line[data-type='added'] .wb-diff-sign) {
  color: var(--color-success);
}

.wb-diff-body :deep(.wb-diff-line[data-type='removed'] .wb-diff-sign) {
  color: var(--color-danger);
}
</style>
