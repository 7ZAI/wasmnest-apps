/**
 * 供应商协议适配层共享类型
 */
import type { ApiProvider, ApiStyle, ReasoningEffort, ThinkingMode, Usage } from "../types";

/** 请求消息（只带 role / content） */
export interface AdapterMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export type PartialUsage = Partial<Usage>;

/** 一条 SSE data 载荷解析后的增量事件 */
export interface StreamEvent {
  chunk?: string;
  reasoning?: string;
  usage?: PartialUsage;
  done?: boolean;
}

/** 发给宿主 http_fetch 的 raw 模式载荷（sseFormat 锁定空串，SSE 由前端解析） */
export interface HttpRequestPayload {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  stream?: boolean;
  streamEvent?: string;
  sseFormat: "";
}

export interface ThinkingOptions {
  thinkingMode: ThinkingMode;
  reasoningEffort: ReasoningEffort;
}

export interface ProviderAdapter {
  apiStyle: ApiStyle;
  buildRequest(
    provider: ApiProvider,
    messages: AdapterMessage[],
    streamId: string,
    options?: ThinkingOptions,
  ): HttpRequestPayload;
  buildCompleteRequest(provider: ApiProvider, messages: AdapterMessage[]): HttpRequestPayload;
  buildModelsRequest(provider: ApiProvider): HttpRequestPayload;
  parseStreamEvent(data: string): StreamEvent | null;
  parseCompleteResponse(body: string): string;
  parseModelsResponse(body: string): string[];
}

/** 后端 `chat-stream` / `chat-complete` / `fetch-models` 的透传应答 */
export interface HttpResult {
  status: number;
  body: string;
  headers?: Record<string, string>;
}

/** 流事件主题（与后端校验逐字一致） */
export function streamEventFor(streamId: string): string {
  return `ai-chatbox:stream:${streamId}`;
}
