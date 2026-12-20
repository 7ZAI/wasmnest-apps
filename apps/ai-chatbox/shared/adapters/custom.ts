/**
 * custom 方言槽位（经典协议逃生舱）
 *
 * 为私有网关预留的适配器位：本期不实现请求构建与解析，调用一律抛错，
 * 界面也不提供 custom 入口。
 */
import type { ProviderAdapter } from "./types";

function notImplemented(): never {
  throw new Error("custom api style is not implemented (adapter slot reserved)");
}

export const customAdapter: ProviderAdapter = {
  apiStyle: "custom",
  buildRequest: notImplemented,
  buildCompleteRequest: notImplemented,
  buildModelsRequest: notImplemented,
  parseStreamEvent() {
    return null;
  },
  parseCompleteResponse: notImplemented,
  parseModelsResponse: notImplemented,
};
