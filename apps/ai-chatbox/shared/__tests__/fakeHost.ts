/**
 * AI Chatbox 无头测试假宿主：内存 storage / 会话 / 消息 / 命令记录。
 */
import type { ApiProvider, ChatMessage, ConversationMeta, PluginConfig } from "../types";
import { DEFAULT_PLUGIN_CONFIG } from "../types";
import type { HostBridge } from "../../../../shared/nsh-sdk/index";

export const APP_ID = "com.wasmnest.ai-chatbox";

export interface FakeCall {
  name: string;
  data: any;
}

export function hostError(code: string, params?: Record<string, unknown>) {
  return Object.assign(
    new Error(JSON.stringify({ code, request_id: "r-test", params })),
    { code: "ERR_NSH_HOST_ERROR" },
  );
}

export function openParams(platform = "linux", overrides: Record<string, unknown> = {}) {
  return {
    appId: APP_ID,
    uiContract: "nsh-ui/1",
    initialRoute: "/",
    locale: "zh-CN",
    theme: { preset: "default", mode: "system", resolved: "light" as const },
    platform,
    surface: "main",
    contribution: false,
    appsControl: false,
    assets: [],
    ...overrides,
  };
}

export const DEFAULT_PROVIDER: ApiProvider = {
  id: "p1",
  name: "DeepSeek",
  apiKey: "sk-test",
  baseUrl: "https://api.deepseek.com/v1",
  apiStyle: "openai",
  models: ["deepseek-chat", "deepseek-reasoner"],
  activeModel: "deepseek-chat",
  presetId: "deepseek",
};

export interface FakeBackendOptions {
  providers?: ApiProvider[];
  activeProvider?: string;
  activeModel?: string;
  conversations?: ConversationMeta[];
  messages?: Record<string, ChatMessage[]>;
  pluginConfig?: Partial<PluginConfig>;
  storage?: Record<string, unknown>;
  failCommands?: Record<string, string>;
  failClipboard?: boolean;
  modelsBody?: string;
  completeBody?: string;
  updateAvailable?: { version: string };
}

export function makeBackend(options: FakeBackendOptions = {}) {
  const providers = (options.providers ?? [DEFAULT_PROVIDER]).map((p) => ({
    ...p,
    models: [...p.models],
  }));
  const storage: Record<string, unknown> = {
    apiProviders: providers,
    activeProvider: options.activeProvider ?? providers[0]?.id ?? "",
    activeModel: options.activeModel ?? providers[0]?.activeModel ?? providers[0]?.models[0] ?? "",
    config: { ...DEFAULT_PLUGIN_CONFIG, ...(options.pluginConfig ?? {}) },
    ...(options.storage ?? {}),
  };
  const state = {
    storage,
    conversations: (options.conversations ?? []).map((c) => ({ ...c })),
    messages: Object.fromEntries(
      Object.entries(options.messages ?? {}).map(([id, list]) => [
        id,
        list.map((m) => ({ ...m })),
      ]),
    ) as Record<string, ChatMessage[]>,
    clipboard: "",
    failClipboard: options.failClipboard === true,
    failCommands: { ...(options.failCommands ?? {}) },
    backResults: [] as any[],
    streamRequests: [] as any[],
    completeCalls: 0,
    modelsCalls: 0,
    nextId: 1,
  };

  const handlers: Record<string, unknown> = {
    route: () => undefined,
    "app.backResult": (data: any) => {
      state.backResults.push(data);
      return { ok: true };
    },
    "app.storage.get": (data: any) => {
      const key = String(data?.key ?? "");
      const value = state.storage[key];
      return value === undefined ? null : value;
    },
    "app.storage.set": (data: any) => {
      state.storage[String(data?.key ?? "")] = data?.value;
      return { ok: true };
    },
    "app.update.check": () => ({
      app_id: APP_ID,
      available: !!options.updateAvailable,
      current_version: "0.0.2",
      latest_version: options.updateAvailable?.version ?? null,
    }),
    "host.clipboard_write": (data: any) => {
      if (state.failClipboard) {
        throw hostError("ERR_PERMISSION_DENIED", { name: "host.clipboard_write" });
      }
      state.clipboard = String(data?.text ?? "");
      return { ok: true };
    },
    "app.invoke": (data: any) => {
      const command = String(data?.command ?? "");
      const args = (data?.args ?? {}) as Record<string, any>;
      if (state.failCommands[command]) {
        throw hostError(state.failCommands[command], { command });
      }
      switch (command) {
        case "ai-chatbox.list-conversations":
          return { conversations: state.conversations.map((c) => ({ ...c })) };
        case "ai-chatbox.get-messages":
          return {
            messages: (state.messages[String(args.conversationId)] ?? []).map((m) => ({ ...m })),
          };
        case "ai-chatbox.save-conversation": {
          const conv = { ...(args.conversation as ConversationMeta) };
          const idx = state.conversations.findIndex((c) => c.id === conv.id);
          if (idx >= 0) state.conversations[idx] = conv;
          else state.conversations.unshift(conv);
          return { success: true };
        }
        case "ai-chatbox.save-message": {
          const convId = String(args.conversationId ?? "");
          const list = state.messages[convId] ?? (state.messages[convId] = []);
          const message: ChatMessage = {
            role: args.role,
            content: String(args.content ?? ""),
            timestamp: String(args.timestamp ?? ""),
            model: args.model ?? undefined,
            usage: args.usage ?? undefined,
            reasoning: args.reasoning ?? undefined,
          };
          if (args.replaceLastAssistant === true) {
            for (let i = list.length - 1; i >= 0; i--) {
              if (list[i].role === "assistant") {
                list[i] = message;
                return { success: true };
              }
            }
          }
          list.push(message);
          return { success: true };
        }
        case "ai-chatbox.delete-conversation": {
          const id = String(args.conversationId ?? "");
          state.conversations = state.conversations.filter((c) => c.id !== id);
          delete state.messages[id];
          return { success: true };
        }
        case "ai-chatbox.fetch-models": {
          state.modelsCalls += 1;
          return {
            status: 200,
            body:
              options.modelsBody ??
              JSON.stringify({ data: [{ id: "m1" }, { id: "m2" }] }),
          };
        }
        case "ai-chatbox.chat-complete": {
          state.completeCalls += 1;
          return {
            status: 200,
            body:
              options.completeBody ??
              JSON.stringify({ choices: [{ message: { content: "pong" } }] }),
          };
        }
        case "ai-chatbox.chat-stream": {
          state.streamRequests.push(args);
          return { streamId: args.streamId, streamEvent: args.request?.streamEvent };
        }
        default:
          throw hostError("ERR_INVALID_REQUEST", { command });
      }
    },
  };

  return { state, handlers };
}

export type FakeBackend = ReturnType<typeof makeBackend>;

export function invokes(app: any, command: string): any[] {
  return app
    .host
    .calls()
    .filter((call: any) => call.name === "app.invoke" && call.data?.command === command)
    .map((call: any) => call.data?.args ?? {});
}

export function hostCalls(app: any, name: string): any[] {
  return app
    .host
    .calls()
    .filter((call: any) => call.name === name)
    .map((call: any) => call.data ?? {});
}

export function streamRequest(app: any, index = 0): any {
  return invokes(app, "ai-chatbox.chat-stream")[index];
}

export function sseContent(text: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`;
}

export function sseReasoning(text: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: text } }] })}\n\n`;
}

export function sseUsage(prompt: number, completion: number, total: number): string {
  return `data: ${JSON.stringify({
    choices: [],
    usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: total },
  })}\n\n`;
}

export function sseDone(): string {
  return "data: [DONE]\n\n";
}

export function setStorageValue(backend: FakeBackend, key: string, value: unknown): void {
  backend.state.storage[key] = value;
}

export function makeConversation(id: string, title: string): ConversationMeta {
  const now = "2026-12-20T00:00:00.000Z";
  return {
    id,
    title,
    createdAt: now,
    updatedAt: now,
    providerId: "p1",
    providerName: "DeepSeek",
    model: "deepseek-chat",
  };
}

export function makeMessage(
  role: "user" | "assistant",
  content: string,
  extra: Partial<ChatMessage> = {},
): ChatMessage {
  return {
    role,
    content,
    timestamp: "2026-12-20T00:00:00.000Z",
    ...extra,
  };
}

export type { HostBridge };
