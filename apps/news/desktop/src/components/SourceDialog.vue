<template>
  <NewsDialog :open="open" :title="title" test-id="news-source-dialog" @cancel="emit('cancel')">
    <SourceForm
      v-if="draft"
      :key="draft.id ?? 'new'"
      :draft="draft"
      :circles="circles"
      :credentials="credentials"
      :busy="busy"
      :existing-urls="existingUrls"
      @submit="emit('submit', $event)"
      @cancel="emit('cancel')"
    />
  </NewsDialog>
</template>

<script setup lang="ts">
/** 源新增 / 编辑弹窗：标题与表单接线，外壳交互由 NewsDialog 统一负责。 */
import { computed, inject } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { CredentialSummary, NewsCircle } from '../types'
import type { SourceDraft } from '../composables/useSettings'
import NewsDialog from './NewsDialog.vue'
import SourceForm from './SourceForm.vue'

const props = defineProps<{
  draft: SourceDraft | null
  circles: NewsCircle[]
  credentials: CredentialSummary[]
  busy: boolean
  existingUrls: string[]
}>()
const emit = defineEmits<{ submit: [draft: SourceDraft]; cancel: [] }>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const open = computed(() => props.draft !== null)
const title = computed(() =>
  props.draft?.id
    ? t('news.settings.sourceForm.titleEdit')
    : t('news.settings.sourceForm.titleNew'),
)
</script>
