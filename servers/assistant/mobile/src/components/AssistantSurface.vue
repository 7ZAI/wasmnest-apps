<script setup lang="ts">
/**
 * Nest 移动侧运行面包装（票 08 对话主链路）
 *
 * 宿主壳注入 `pluginContext` 与宿主全局 vue-i18n；共享全屏会话页
 * （`shared/components/ChatView.vue`）保持端无关（只吃 `invoke` / `subscribe`
 * / `t` / `lang`），移动侧适配由本包装承担：
 * - 命令调用绑定 `context.commands.execute`（共享 crate 命令面）；
 * - 事件订阅绑定 `context.events.on`（宿主流式事件 `assistant:stream:*`
 *   经插件事件总线推送，与桌面 Tauri listen 同语义）；
 * - 译文绑定宿主 i18n（插件 ID 前缀），语言取宿主当前 locale。
 */
import { computed, inject, onBeforeUnmount, ref, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { PluginContext } from '@binblink/wasmnest-plugin-sdk-mobile'
import ChatView from '@nest-shared/components/ChatView.vue'
import type { AppInvokeBridge, AssistantInvoke } from '@nest-shared/types'
import type { VoiceInputFactory } from '@nest-shared/composables/useVoiceInput'
import { useKeyboardAvoidance } from '../composables/useKeyboardAvoidance'
import { useMobileVoiceInput } from '../composables/useMobileVoiceInput'
import ProviderImportPanel from './ProviderImportPanel.vue'

/** 插件 ID 命名空间（与宿主注册消息时的前缀一致） */
const NAMESPACE = 'com.wasmnest.assistant'

const { t: rawT, locale } = useI18n()
/** 域内 key → 全命名空间 key 翻译（透传插值参数，供计数等文案使用） */
const t = (key: string, params?: Record<string, unknown>): string =>
  rawT(`${NAMESPACE}.${key}`, params ?? {})

const context = inject<PluginContext>('pluginContext')!

/** 整页实例句柄：系统返回键先交给应用内的二级面处理 */
const chatViewRef = ref<{ back?: () => boolean } | null>(null)
const backSubscription = context.ui.onBackPressed(() => chatViewRef.value?.back?.() === true)
onBeforeUnmount(() => backSubscription.dispose())

/**
 * 宿主注入的应用调用桥。移动宿主版本未在 PluginContext 上声明该字段时，
 * 视为无桥能力，聊天与记忆仍可用；应用类工具执行时显性报缺失。
 */
const appBridge: AppInvokeBridge | null =
  (context as PluginContext & { apps?: AppInvokeBridge | null }).apps ?? null

/** 命令调用绑定（宿主 commands.execute → 共享 crate 命令面） */
const invoke: AssistantInvoke = <T = unknown,>(command: string, args?: Record<string, unknown>) =>
  context.commands.execute(command, args) as Promise<T>

/** 事件订阅绑定（宿主事件总线 → 共享核；返回退订函数） */
const subscribe = (event: string, handler: (payload: unknown) => void): (() => void) => {
  const disposable = context.events.on(event, (payload: unknown) => handler(payload))
  return () => disposable.dispose()
}

const lang = computed<'zh-CN' | 'en'>(() => (locale.value === 'en' ? 'en' : 'zh-CN'))

const safeArea = inject<Ref<{ top?: number; bottom?: number; navigationBar?: number }> | null>(
  'safeArea',
  null,
)
const keyboardInfo = inject<Ref<{ keyboardHeight: number; isVisible: boolean }> | null>(
  'keyboardInfo',
  null,
)
const { bottomInset } = useKeyboardAvoidance({
  safeArea: safeArea ?? undefined,
  keyboardInfo: keyboardInfo ?? undefined,
})

/** 语音入口依赖应用调用桥（跨应用调语音服务）；无桥时显性降级为不渲染入口 */
const voiceAvailable = Boolean(appBridge)
const createVoiceInput: VoiceInputFactory = (handlers) =>
  useMobileVoiceInput({ apps: appBridge, ...handlers })
</script>

<template>
  <ChatView
    ref="chatViewRef"
    :invoke="invoke"
    :subscribe="subscribe"
    :t="t"
    :lang="lang"
    :apps="appBridge"
    :bottom-inset="bottomInset"
    :features="voiceAvailable ? { voice: true } : undefined"
    :voice-input-factory="voiceAvailable ? createVoiceInput : undefined"
    :provider-transfer="ProviderImportPanel"
  />
</template>
