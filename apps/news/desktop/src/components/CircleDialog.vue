<template>
  <NewsDialog :open="open" :title="title" test-id="news-circle-dialog" @cancel="emit('cancel')">
    <CircleForm
      v-if="draft"
      :id="draft.id"
      :key="draft.id ?? 'new'"
      :initial-name="draft.name"
      :initial-weight="draft.weight"
      :existing-names="existingNames"
      :busy="busy"
      @submit="emit('submit', $event)"
      @cancel="emit('cancel')"
    />
  </NewsDialog>
</template>

<script setup lang="ts">
/** 圈子新增 / 编辑弹窗：标题与表单接线，外壳交互由 NewsDialog 统一负责。 */
import { computed, inject } from 'vue'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-desktop'
import type { CircleDraft } from '../composables/useSettings'
import NewsDialog from './NewsDialog.vue'
import CircleForm from './CircleForm.vue'

const props = defineProps<{
  draft: CircleDraft | null
  existingNames: string[]
  busy: boolean
}>()
const emit = defineEmits<{ submit: [draft: CircleDraft]; cancel: [] }>()

const context = inject<PluginContext>('pluginContext')!
const t = (key: string, params?: Record<string, unknown>) => context.i18n.t(key, params)

const open = computed(() => props.draft !== null)
const title = computed(() =>
  props.draft?.id ? t('news.settings.circles.titleEdit') : t('news.settings.circles.titleNew'),
)
</script>
