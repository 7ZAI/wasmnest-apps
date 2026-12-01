<script setup lang="ts">
/**
 * Skill 只读预览：整篇 SKILL.md 渲染为阅读视图（无编辑框、无保存动作）
 *
 * 与 SkillEditor 的分工：行内「编辑」进编辑器（MarkdownEditor + 保存/diff），
 * 点击条目进本预览（renderMarkdown 只读渲染）。元信息（name / description /
 * allowed-tools）来自 read-skill 的结构化字段，正文剥离 frontmatter 后渲染——
 * 避免把 YAML 头当正文重复展示。
 *
 * 失败态显性：read-skill 返回 null 时给横幅 + 重试，不渲染空白页。
 */
import { computed, inject, onMounted, onUnmounted, ref, watch } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import BackToTop from '@binblink/wasmnest-plugin-sdk-desktop/ui/back-to-top'
import type { SkillDetail } from '../types'
import type { UseSkillsReturn } from '../composables/useSkills'
import { renderMarkdown, stripFrontmatter } from '../utils/markdown'

const props = defineProps<{
  skills: UseSkillsReturn
  dir: string
}>()

const emit = defineEmits<{ close: [] }>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const detail = ref<SkillDetail | null>(null)
const loading = ref(false)
const loadError = ref(false)
/** 预览正文滚动容器（回到顶部跟随它） */
const previewBodyEl = ref<HTMLElement | null>(null)

async function load(dir: string) {
  loading.value = true
  loadError.value = false
  detail.value = null
  try {
    const d = await props.skills.readSkill(dir)
    detail.value = d
    loadError.value = d === null
  } finally {
    loading.value = false
  }
}

function retryLoad() {
  void load(props.dir)
}

watch(() => props.dir, (dir) => void load(dir), { immediate: true })

const bodyHtml = computed(() => renderMarkdown(stripFrontmatter(detail.value?.content ?? '')))

/** Esc 关闭：与平台关闭弹层的习惯一致（本视图是列表的面板内替换） */
function onKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => document.addEventListener('keydown', onKeydown))
onUnmounted(() => document.removeEventListener('keydown', onKeydown))
</script>

<template>
  <div class="ah-sk-editor" data-testid="skill-preview">
    <div class="ah-inst-head">
      <span class="ah-section-title">
        {{ t('hub.skill.preview.title') }} ·
        <span class="ah-mono">{{ dir }}</span>
      </span>
      <span class="ah-speed-actions-btns">
        <button
          type="button"
          class="ah-btn ah-btn-ghost ah-btn-sm"
          data-testid="skill-preview-close"
          @click="emit('close')"
        >
          {{ t('hub.skill.preview.back') }}
        </button>
      </span>
    </div>

    <div v-if="loading" class="ah-sk-loading">{{ t('hub.card.detecting') }}</div>
    <div v-else-if="loadError" class="ah-banner" data-testid="skill-preview-load-error">
      <span class="ah-banner-ic">⚠</span>
      <span class="ah-banner-text">{{ t('hub.skill.preview.loadFailed') }}</span>
      <button
        type="button"
        class="ah-btn ah-btn-ghost ah-btn-sm"
        data-testid="skill-preview-retry"
        @click="retryLoad"
      >
        {{ t('hub.skill.preview.retry') }}
      </button>
    </div>

    <template v-else-if="detail">
      <div class="ah-sk-meta">
        <span class="ah-env-row">
          <span class="ah-env-label">name</span>
          <span class="ah-env-value ah-mono">{{ detail.name }}</span>
        </span>
        <span v-if="detail.allowedTools" class="ah-env-row">
          <span class="ah-env-label">allowed-tools</span>
          <span class="ah-env-value ah-mono">{{ detail.allowedTools }}</span>
        </span>
      </div>
      <div v-if="detail.description" class="ah-inst-hint ah-sk-preview-desc">
        {{ detail.description }}
      </div>

      <div class="ah-sk-editor-body">
        <div
          ref="previewBodyEl"
          class="ah-sk-preview-body ah-md"
          data-testid="skill-preview-body"
          v-html="bodyHtml"
        ></div>
      </div>
    </template>

    <BackToTop
      v-if="detail"
      :target="previewBodyEl"
      :label="t('hub.skill.preview.backToTop')"
      test-id="skill-back-to-top"
    />
  </div>
</template>