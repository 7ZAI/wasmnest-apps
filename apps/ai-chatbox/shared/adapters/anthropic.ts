/**
 * Anthropic Messages 方言适配器
 *
 * 请求侧 x-api-key + anthropic-version 头、system 独立顶层字段；
 * 解析侧提取 content_block_delta.delta.text / delta.thinking 与分事件 usage，
 * message_stop 作为终结标记。
 */
import type { ApiProvider } from "../types";
import type { HttpRequestPayload, ProviderAdapter, StreamEvent } from "./types";
import { streamEventFor } from "./types";
import { effectiveModel, joinUrl, parseDataIdModels, tryParseJson } from "./utils";

const ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_MAX_TOKENS = 4096;

export const anthropicAdapter: ProviderAdapter = {
  apiStyle: "anthropic",

  buildRequest(provider, messages, streamId) {
    const body = buildMessagesBody(provider, messages, true);
    return {
      method: "POST",
      url: joinUrl(provider.baseUrl, "/messages"),
      headers: {
        "x-api-key": provider.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      stream: true,
      streamEvent: streamEventFor(streamId),
      sseFormat: "",
    };
  },

  buildCompleteRequest(provider, messages) {
    const body = buildMessagesBody(provider, messages, false);
    return {
      method: "POST",
      url: joinUrl(provider.baseUrl, "/messages"),
      headers: {
        "x-api-key": provider.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      sseFormat: "",
    };
  },

  buildModelsRequest(provider) {
    return {
      method: "GET",
      url: joinUrl(provider.baseUrl, "/models"),
      headers: {
        "x-api-key": provider.apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "Content-Type": "application/json",
      },
      sseFormat: "",
    };
  },

  parseStreamEvent(data) {
    const parsed = tryParseJson(data);
    if (!parsed) return null;
    switch (parsed.type) {
      case "content_block_delta": {
        const event: StreamEvent = {};
        const delta = parsed.delta;
        if (typeof delta?.text === "string" && delta.text) {
          event.chunk = delta.text;
        }
        if (typeof delta?.thinking === "string" && delta.thinking) {
          event.reasoning = delta.thinking;
        }
        return event.chunk || event.reasoning ? event : null;
      }
      case "message_start": {
        if (parsed.message?.usage) {
          const usage: StreamEvent["usage"] = {
            promptTokens: parsed.message.usage.input_tokens ?? 0,
          };
          if (typeof parsed.message.usage.output_tokens === "number") {
            usage.completionTokens = parsed.message.usage.output_tokens;
          }
          return { usage };
        }
        return null;
      }
      case "message_delta": {
        if (parsed.usage && typeof parsed.usage.output_tokens === "number") {
          return { usage: { completionTokens: parsed.usage.output_tokens } };
        }
        return null;
      }
      case "message_stop":
        return { done: true };
      default:
        return null;
    }
  },

  parseCompleteResponse(body) {
    const parsed = tryParseJson(body);
    const content = parsed?.content;
    if (!Array.isArray(content)) return "";
    return content
      .filter((block: any) => block?.type === "text")
      .map((block: any) => block?.text ?? "")
      .join("");
  },

  parseModelsResponse(body) {
    return parseDataIdModels(body);
  },
};

function buildMessagesBody(
  provider: ApiProvider,
  messages: { role: string; content: string }[],
  stream: boolean,
): Record<string, unknown> {
  const system = messages
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n");
  const body: Record<string, unknown> = {
    model: effectiveModel(provider),
    max_tokens: DEFAULT_MAX_TOKENS,
    messages: messages
      .filter((m) => m.role !== "system")
      .map((m) => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      })),
    stream,
  };
  if (system) body.system = system;
  return body;
}
