/**
 * 适配器注册表
 *
 * 按供应商 apiStyle 分派请求构建与流解析；缺失 / 未知值按 openai 处理。
 */
import type { ApiProvider, ApiStyle } from "../types";
import type {
  AdapterMessage,
  HttpRequestPayload,
  ProviderAdapter,
  StreamEvent,
  ThinkingOptions,
} from "./types";
import { openaiAdapter } from "./openai";
import { anthropicAdapter } from "./anthropic";
import { geminiAdapter } from "./gemini";
import { customAdapter } from "./custom";

const ADAPTERS: Record<ApiStyle, ProviderAdapter> = {
  openai: openaiAdapter,
  anthropic: anthropicAdapter,
  gemini: geminiAdapter,
  custom: customAdapter,
};

export function getAdapter(apiStyle: ApiStyle | undefined | null): ProviderAdapter {
  return (apiStyle && ADAPTERS[apiStyle]) || openaiAdapter;
}

export function buildStreamRequest(
  provider: ApiProvider,
  messages: AdapterMessage[],
  streamId: string,
  options?: ThinkingOptions,
): HttpRequestPayload {
  return getAdapter(provider.apiStyle).buildRequest(provider, messages, streamId, options);
}

export function buildCompleteRequest(
  provider: ApiProvider,
  messages: AdapterMessage[],
): HttpRequestPayload {
  return getAdapter(provider.apiStyle).buildCompleteRequest(provider, messages);
}

export function buildModelsRequest(provider: ApiProvider): HttpRequestPayload {
  return getAdapter(provider.apiStyle).buildModelsRequest(provider);
}

export function parseStreamEvent(
  apiStyle: ApiStyle | undefined | null,
  data: string,
): StreamEvent | null {
  return getAdapter(apiStyle).parseStreamEvent(data);
}

export function parseModelsResponse(
  apiStyle: ApiStyle | undefined | null,
  body: string,
): string[] {
  return getAdapter(apiStyle).parseModelsResponse(body);
}
