<script setup lang="ts">
/**
 * Nest 供应商设置（共享组件，双端同构 · 票 08 / spec D6、D17）
 *
 * 供应商 CRUD（name / api_style / base_url / model）+ 密钥写入密钥槽 + 设默认。
 * **密钥不进 provider 表**：随保存一并写入 `provider:<id>` 密钥槽，
 * 由父级经 `assistant.vault-set-secret` 落库。
 * 纯展示 + 表单组件：命令调用由父级（ChatView）经 emit 上交。
 */
import { computed, reactive, ref } from 'vue'
import type { ProviderApiStyle, ProviderRecord } from '@nest-shared/types'

const props = defineProps<{
  providers: ProviderRecord[]
  /** providerId → 是否已设密钥（父级维护，不回显密钥内容） */
  keySet: Record<string, boolean | undefined>
  t: (key: string) => string
  /** 嵌入模式：隐藏标题 / 关闭按钮与外层抽屉卡面（宿主设置模块复用） */
  embedded?: boolean
}>()

const emit = defineEmits<{
  upsert: [
    provider: ProviderRecord,
    apiKey: string,
    complete: (result: { ok: true } | { ok: false; error: string }) => void,
  ]
  delete: [id: string]
  setDefault: [id: string]
  close: []
}>()

const form = reactive({
  id: '',
  name: '',
  apiStyle: 'openai-compatible' as ProviderApiStyle,
  baseUrl: '',
  model: '',
  apiKey: '',
})
const editingId = ref<string | null>(null)
const saving = ref(false)
const error = ref('')

const isEditing = computed(() => editingId.value !== null)
const apiStyles = computed(() => [
  { value: 'openai-compatible' as const, label: props.t('assistant.settings.styleOpenai') },
  { value: 'anthropic' as const, label: props.t('assistant.settings.styleAnthropic') },
  { value: 'gemini' as const, label: props.t('assistant.settings.styleGemini') },
])

/**
 * 常用供应商预设：只填名称 / 方言 / 地址 / 模型，密钥仍需用户输入。
 * 地址是官方公开端点；本地服务默认回环地址，用户可改成局域网地址。
 */
const PRESETS: Array<{
  label: string
  apiStyle: ProviderApiStyle
  baseUrl: string
  model: string
}> = [
  {
    label: 'OpenAI',
    apiStyle: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4o-mini',
  },
  {
    label: 'Anthropic',
    apiStyle: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    model: 'claude-sonnet-4-5',
  },
  {
    label: 'Gemini',
    apiStyle: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-2.5-flash',
  },
  {
    label: 'OpenRouter',
    apiStyle: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'openai/gpt-4o-mini',
  },
  {
    label: 'DeepSeek',
    apiStyle: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
  },
  {
    label: 'Ollama',
    apiStyle: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:11434/v1',
    model: 'llama3.1',
  },
  {
    label: 'LM Studio',
    apiStyle: 'openai-compatible',
    baseUrl: 'http://127.0.0.1:1234/v1',
    model: 'local-model',
  },
]

function applyPreset(preset: (typeof PRESETS)[number]): void {
  const apiKey = form.apiKey
  resetForm()
  form.apiKey = apiKey
  form.name = preset.label
  form.apiStyle = preset.apiStyle
  form.baseUrl = preset.baseUrl
  form.model = preset.model
}

function startEdit(p: ProviderRecord): void {
  editingId.value = p.id
  form.id = p.id
  form.name = p.name
  form.apiStyle = p.apiStyle
  form.baseUrl = p.baseUrl
  form.model = p.model
  form.apiKey = ''
  error.value = ''
}

function resetForm(): void {
  editingId.value = null
  form.id = ''
  form.name = ''
  form.apiStyle = 'openai-compatible'
  form.baseUrl = ''
  form.model = ''
  form.apiKey = ''
  error.value = ''
}

async function save(): Promise<void> {
  if (saving.value) return
  if (!form.name.trim() || !form.baseUrl.trim() || !form.model.trim()) {
    error.value = props.t('assistant.settings.fieldsRequired')
    return
  }
  const provider: ProviderRecord = {
    id: form.id.trim() || `prov-${Date.now().toString(36)}`,
    name: form.name.trim(),
    apiStyle: form.apiStyle,
    baseUrl: form.baseUrl.trim(),
    model: form.model.trim(),
    isDefault: props.providers.length === 0,
  }
  const apiKey = form.apiKey.trim()
  saving.value = true
  error.value = ''
  try {
    const result = await new Promise<{ ok: true } | { ok: false; error: string }>((resolve) => {
      emit('upsert', provider, apiKey, resolve)
    })
    if (!result.ok) {
      error.value = result.error || props.t('assistant.settings.saveFailed')
      return
    }
    resetForm()
  } finally {
    saving.value = false
  }
}

function remove(p: ProviderRecord): void {
  emit('delete', p.id)
  if (editingId.value === p.id) resetForm()
}
</script>

<template>
  <section
    class="nest-settings"
    :class="{ 'nest-settings--embedded': embedded }"
    data-testid="nest-settings"
  >
    <header v-if="!embedded" class="nest-settings__header">
      <h3>{{ t('assistant.settings.title') }}</h3>
      <button
        type="button"
        class="nest-settings__close"
        data-testid="nest-settings-close"
        @click="emit('close')"
      >
        {{ t('assistant.settings.close') }}
      </button>
    </header>

    <div class="nest-settings__scroll">
      <h4 v-if="!embedded" class="nest-settings__section-title">
        {{ t('assistant.settings.providers') }}
      </h4>

      <slot name="transfer"></slot>

      <p v-if="error" class="nest-settings__error" role="alert" data-testid="nest-settings-error">
        {{ error }}
      </p>

      <!-- 供应商列表 -->
      <ul class="nest-settings__list">
        <li
          v-for="p in providers"
          :key="p.id"
          class="nest-settings__item"
          data-testid="nest-provider-item"
        >
          <div class="nest-settings__item-main">
            <span class="nest-settings__name">
              {{ p.name }}
              <span v-if="p.isDefault" class="nest-settings__badge">{{
                t('assistant.settings.default')
              }}</span>
            </span>
            <span class="nest-settings__meta">{{ p.baseUrl }} · {{ p.model }}</span>
            <span
              v-if="keySet[p.id] !== undefined"
              class="nest-settings__key"
              :class="{ 'nest-settings__key--off': !keySet[p.id] }"
            >
              {{
                keySet[p.id] ? t('assistant.settings.keySet') : t('assistant.settings.keyMissing')
              }}
            </span>
          </div>
          <div class="nest-settings__item-actions">
            <button
              v-if="!p.isDefault"
              type="button"
              class="nest-settings__btn"
              data-testid="nest-provider-default"
              @click="emit('setDefault', p.id)"
            >
              {{ t('assistant.settings.setDefault') }}
            </button>
            <button type="button" class="nest-settings__btn" @click="startEdit(p)">
              {{ t('assistant.settings.edit') }}
            </button>
            <button
              type="button"
              class="nest-settings__btn nest-settings__btn--danger"
              data-testid="nest-provider-delete"
              @click="remove(p)"
            >
              {{ t('assistant.settings.delete') }}
            </button>
          </div>
        </li>
        <li v-if="providers.length === 0" class="nest-settings__empty">
          {{ t('assistant.settings.noProviders') }}
        </li>
      </ul>

      <!-- 新增 / 编辑表单 -->
      <form class="nest-settings__form" @submit.prevent="save">
        <h4>
          {{
            isEditing ? t('assistant.settings.editProvider') : t('assistant.settings.addProvider')
          }}
        </h4>
        <div v-if="!isEditing" class="nest-settings__presets" data-testid="nest-provider-presets">
          <span class="nest-settings__presets-label">{{ t('assistant.settings.presets') }}</span>
          <button
            v-for="preset in PRESETS"
            :key="preset.label"
            type="button"
            class="nest-settings__preset"
            @click="applyPreset(preset)"
          >
            {{ preset.label }}
          </button>
        </div>
        <fieldset class="nest-settings__field nest-settings__choices">
          <legend>{{ t('assistant.settings.apiStyle') }}</legend>
          <label v-for="style in apiStyles" :key="style.value" class="nest-settings__choice">
            <input v-model="form.apiStyle" type="radio" name="api-style" :value="style.value" />
            <span>{{ style.label }}</span>
          </label>
        </fieldset>
        <label class="nest-settings__field">
          <span>{{ t('assistant.settings.name') }}</span>
          <input
            v-model="form.name"
            data-testid="nest-provider-name"
            autocomplete="off"
            :disabled="isEditing || saving"
          />
        </label>
        <label class="nest-settings__field">
          <span>{{ t('assistant.settings.baseUrl') }}</span>
          <input
            v-model="form.baseUrl"
            inputmode="url"
            autocomplete="off"
            spellcheck="false"
            data-testid="nest-provider-baseurl"
            :disabled="saving"
            placeholder="https://api.example.com/v1"
          />
        </label>
        <label class="nest-settings__field">
          <span>{{ t('assistant.settings.model') }}</span>
          <input
            v-model="form.model"
            autocomplete="off"
            spellcheck="false"
            data-testid="nest-provider-model"
            :disabled="saving"
            placeholder="gpt-4o-mini"
          />
        </label>
        <label class="nest-settings__field">
          <span>{{ t('assistant.settings.apiKey') }}</span>
          <input
            v-model="form.apiKey"
            type="password"
            data-testid="nest-provider-apikey"
            :disabled="saving"
            :placeholder="isEditing ? t('assistant.settings.keyLeaveBlank') : ''"
            autocomplete="new-password"
          />
        </label>
        <div class="nest-settings__form-actions">
          <button
            type="submit"
            class="nest-settings__btn nest-settings__btn--primary"
            data-testid="nest-provider-save"
            :disabled="saving"
          >
            {{ saving ? t('assistant.settings.saving') : t('assistant.settings.save') }}
          </button>
          <button
            v-if="isEditing"
            type="button"
            class="nest-settings__btn"
            :disabled="saving"
            @click="resetForm"
          >
            {{ t('assistant.settings.cancel') }}
          </button>
        </div>
        <p class="nest-settings__hint">{{ t('assistant.settings.privacyHint') }}</p>
      </form>
    </div>
  </section>
</template>

<style scoped>
.nest-settings {
  background: var(--nest-surface);
  border-left: 1px solid var(--nest-border);
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  min-width: 0;
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

/* 嵌入宿主设置卡：去掉抽屉卡面与固定宽度，由卡片容器负责尺寸 */
.nest-settings--embedded {
  width: 100%;
  height: auto;
  flex: none;
  border-left: none;
  background: transparent;
  display: block;
  overflow: visible;
}

.nest-settings__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-shrink: 0;
  padding: 16px max(clamp(16px, 4vw, 32px), calc((100% - 800px) / 2));
  border-bottom: 1px solid var(--nest-border);
  background: var(--nest-surface);
}

.nest-settings__header h3 {
  margin: 0;
  font-size: var(--nest-font-xl);
  color: var(--nest-text);
}

.nest-settings__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  padding: 20px clamp(16px, 4vw, 32px) 32px;
}

.nest-settings:not(.nest-settings--embedded) .nest-settings__scroll > * {
  max-width: 800px;
  margin-inline: auto;
}

.nest-settings--embedded .nest-settings__scroll {
  display: contents;
}

.nest-settings__section-title {
  margin: 0 auto 12px;
  font-size: var(--nest-font-lg);
  font-weight: 600;
  color: var(--nest-text);
}

.nest-settings__close {
  flex-shrink: 0;
  white-space: nowrap;
  background: none;
  border: none;
  color: var(--nest-muted);
  cursor: pointer;
  min-height: 44px;
  padding: 0 10px;
  border-radius: var(--nest-radius-ctl);
  font-size: var(--nest-font-md);
}

.nest-settings__error {
  color: var(--nest-danger-ink);
  font-size: 13px;
}

.nest-settings__list {
  list-style: none;
  margin: 12px 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.nest-settings__item {
  border: 1px solid var(--nest-border);
  border-radius: 10px;
  padding: 12px;
}

.nest-settings__item-main {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nest-settings__name {
  font-size: 14px;
  color: var(--nest-text);
}

.nest-settings__badge {
  margin-left: 6px;
  font-size: 11px;
  color: var(--nest-accent);
  border: 1px solid var(--nest-accent);
  border-radius: 6px;
  padding: 0 6px;
}

.nest-settings__meta {
  font-size: 12px;
  color: var(--nest-muted);
  word-break: break-all;
}

.nest-settings__key {
  font-size: 12px;
  color: var(--nest-ok);
}

.nest-settings__key--off {
  color: var(--nest-warn);
}

.nest-settings__item-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 8px;
}

.nest-settings__btn {
  border: 1px solid var(--nest-border);
  background: transparent;
  color: var(--nest-text);
  border-radius: var(--nest-radius-ctl);
  min-height: 44px;
  padding: 7px 12px;
  font-size: var(--nest-font-sm);
  cursor: pointer;
}

.nest-settings__btn:hover {
  border-color: var(--nest-accent);
}

.nest-settings__btn--primary {
  background: var(--nest-accent);
  border-color: var(--nest-accent);
  color: var(--nest-on-accent);
}

.nest-settings__btn--danger:hover {
  border-color: var(--nest-danger);
  color: var(--nest-danger-ink);
}

.nest-settings__empty {
  font-size: 13px;
  color: var(--nest-muted);
}

.nest-settings__form {
  border-top: 1px solid var(--nest-border);
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.nest-settings__form h4 {
  margin: 0;
  font-size: 14px;
  color: var(--nest-text);
}

.nest-settings__presets {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}

.nest-settings__presets-label {
  width: 100%;
  font-size: var(--nest-font-xs);
  color: var(--nest-faint);
}

.nest-settings__preset {
  border: 1px solid var(--nest-border);
  background: transparent;
  color: var(--nest-muted);
  border-radius: var(--nest-radius-pill);
  min-height: 44px;
  padding: 4px 10px;
  font-size: var(--nest-font-xs);
  cursor: pointer;
}

.nest-settings__preset:hover {
  border-color: var(--nest-accent);
  color: var(--nest-text);
}

.nest-settings__field {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: none;
  display: flex;
  flex-direction: column;
  gap: 4px;
  font-size: 12px;
  color: var(--nest-muted);
}

.nest-settings__field > input:not([type='radio']) {
  width: 100%;
  min-height: 42px;
  border-radius: var(--nest-radius-input);
  border: 1px solid var(--nest-border-input);
  background: var(--nest-input);
  color: var(--nest-text);
  padding: 9px 11px;
  font-size: var(--nest-font-md);
  font-family: inherit;
}

.nest-settings__field > input:not([type='radio']):focus-visible {
  outline: none;
  border-color: var(--nest-accent);
  box-shadow: var(--nest-shadow-focus);
}

.nest-settings__choices {
  gap: 8px;
}

.nest-settings__choices legend {
  padding: 0;
  margin-bottom: 6px;
}

.nest-settings__choice {
  min-height: 44px;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  border: 1px solid var(--nest-border);
  border-radius: var(--nest-radius-ctl);
  color: var(--nest-text);
  cursor: pointer;
}

.nest-settings__choice:has(input:checked) {
  border-color: var(--nest-accent);
  background: var(--nest-primary-soft);
}

.nest-settings__choice input {
  accent-color: var(--nest-accent);
}

.nest-settings__form-actions {
  display: flex;
  gap: 8px;
}

.nest-settings__hint {
  margin: 0;
  font-size: var(--nest-font-sm);
  color: var(--nest-muted);
  line-height: 1.5;
}

@media (max-width: 760px) {
  /* 窄屏只收紧抽屉内边距；定位与滑入由会话页的设置层负责，
     嵌入宿主设置卡时保持文档流，不脱离卡片覆盖页面。 */
  .nest-settings:not(.nest-settings--embedded) {
    border-left: none;
  }

  .nest-settings:not(.nest-settings--embedded) .nest-settings__header {
    padding: 12px 16px;
  }

  .nest-settings:not(.nest-settings--embedded) .nest-settings__scroll {
    padding: 16px 16px 28px;
  }
}
</style>
