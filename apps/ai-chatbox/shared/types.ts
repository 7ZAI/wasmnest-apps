/**
 * AI Chatbox 共享类型与常量（桌面 / 移动共用）
 */

/** 供应商协议方言（适配层分派键） */
export type ApiStyle = "openai" | "anthropic" | "gemini" | "custom";

/** API 供应商配置（storage key `apiProviders` 持久化） */
export interface ApiProvider {
  id: string;
  name: string;
  apiKey: string;
  baseUrl: string;
  apiStyle: ApiStyle;
  models: string[];
  activeModel: string;
  /** 创建来源的预设模板 id（旧数据缺失时走名称首字头像） */
  presetId?: string;
  /** 对话级临时模型覆盖（发给后端时优先于 activeModel，不持久化） */
  model?: string;
}

/** token 用量（流尾 usage 块透传） */
export interface Usage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** 聊天消息（`key` 是前端行标识，不落盘） */
export interface ChatMessage {
  key?: string;
  role: "user" | "assistant" | "system";
  content: string;
  timestamp: string;
  model?: string;
  usage?: Usage;
  reasoning?: string;
}

/** 对话元数据（index.jsonl 与对话文件首行同构） */
export interface ConversationMeta {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  providerId: string;
  providerName: string;
  model: string;
}

export type PresetId = "deepseek" | "qwen" | "openai" | "anthropic";

export interface ProviderPreset {
  id: PresetId;
  name: string;
  baseUrl: string;
  models: string[];
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: "deepseek",
    name: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    models: ["deepseek-chat", "deepseek-reasoner"],
  },
  {
    id: "qwen",
    name: "通义千问 (Qwen)",
    baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    models: ["qwen-turbo", "qwen-plus", "qwen-max"],
  },
  {
    id: "openai",
    name: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    models: ["gpt-4o-mini", "gpt-4o", "gpt-4-turbo"],
  },
  {
    id: "anthropic",
    name: "Anthropic",
    baseUrl: "https://api.anthropic.com/v1",
    models: ["claude-sonnet-4-20250514", "claude-haiku-4-20250414"],
  },
];

export type ThinkingMode = "default" | "enabled" | "disabled";
export type ReasoningEffort = "low" | "high" | "max";

export type CodeLineHeight = number;
export const CODE_LINE_HEIGHT_MIN = 0.5;
export const CODE_LINE_HEIGHT_MAX = 2;
export const DEFAULT_CODE_LINE_HEIGHT = 1.6;

export type CodeTheme = "auto" | "light" | "dark" | "github-light" | "github-dark" | "dracula";

export const CODE_FONT_SIZE_MIN = 11;
export const CODE_FONT_SIZE_MAX = 18;

export const RATE_LIMIT_MAX_RETRIES_MIN = 0;
export const RATE_LIMIT_MAX_RETRIES_MAX = 10;
export const RATE_LIMIT_INITIAL_DELAY_MS_MIN = 100;
export const RATE_LIMIT_INITIAL_DELAY_MS_MAX = 60000;
export const RATE_LIMIT_MAX_DELAY_MS_MIN = 1000;
export const RATE_LIMIT_MAX_DELAY_MS_MAX = 300000;

/** 应用级全局配置（storage key `config`，读取侧必须合并默认值） */
export interface PluginConfig {
  thinkingMode: ThinkingMode;
  reasoningEffort: ReasoningEffort;
  showReasoning: boolean;
  codeLineHeight: number;
  codeFontSize: number;
  codeTheme: CodeTheme;
  rateLimitMaxRetries: number;
  rateLimitInitialDelayMs: number;
  rateLimitMaxDelayMs: number;
}

export const DEFAULT_PLUGIN_CONFIG: PluginConfig = {
  thinkingMode: "default",
  reasoningEffort: "high",
  showReasoning: true,
  codeLineHeight: DEFAULT_CODE_LINE_HEIGHT,
  codeFontSize: 13,
  codeTheme: "auto",
  rateLimitMaxRetries: 3,
  rateLimitInitialDelayMs: 1000,
  rateLimitMaxDelayMs: 30000,
};

/** 新对话占位标题（历史桌面数据使用此键；移动旧数据使用带 `.chat.` 的键） */
export const PLACEHOLDER_TITLE = "com.wasmnest.ai-chatbox.newConversation";
export const LEGACY_MOBILE_PLACEHOLDER_TITLE = "com.wasmnest.ai-chatbox.chat.newConversation";

export function isPlaceholderTitle(title: string | undefined | null): boolean {
  return !title || title === PLACEHOLDER_TITLE || title === LEGACY_MOBILE_PLACEHOLDER_TITLE;
}

/** 存储键（与历史版本保持同一组 key） */
export const STORAGE_PROVIDERS = "apiProviders";
export const STORAGE_ACTIVE_PROVIDER = "activeProvider";
export const STORAGE_ACTIVE_MODEL = "activeModel";
export const STORAGE_PLUGIN_CONFIG = "config";
export const STORAGE_SIDEBAR_COLLAPSED = "chatSidebarCollapsed";

/** 插件命令 id（双端同名） */
export const COMMANDS = {
  chatStream: "ai-chatbox.chat-stream",
  chatComplete: "ai-chatbox.chat-complete",
  fetchModels: "ai-chatbox.fetch-models",
  listConversations: "ai-chatbox.list-conversations",
  getMessages: "ai-chatbox.get-messages",
  saveConversation: "ai-chatbox.save-conversation",
  saveMessage: "ai-chatbox.save-message",
  deleteConversation: "ai-chatbox.delete-conversation",
} as const;

/** 流式事件主题前缀（plugin.json `contributes.uiEvents` 需声明 `ai-chatbox:stream:*`） */
export const STREAM_EVENT_PREFIX = "ai-chatbox:stream:";

/** 生成简短 ID（时间戳 + 随机段） */
export function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function nowIso(): string {
  return new Date().toISOString();
}
