import { describe, expect, test } from "nsh/test";
import { buildStreamRequest, buildCompleteRequest, buildModelsRequest, getAdapter, parseModelsResponse, parseStreamEvent } from "../../../shared/adapters/registry";
import { SseBuffer } from "../../../shared/adapters/sse";
import { mergeUsage } from "../../../shared/adapters/usage";
import { isValidBaseUrl, effectiveModel, joinUrl } from "../../../shared/adapters/utils";
import {
  codeBlockTextStyle,
  normalizePluginConfig,
  normalizeProvider,
  parseModelKey,
  parseStoredProviders,
  modelKey,
} from "../../../shared/config";
import {
  classifyError,
  errorDisplayText,
  isRateLimitError,
  lastErrorFrom,
  parseErrorStatus,
  rawErrorText,
} from "../../../shared/errors";
import { formatSeconds, relativeTimeText } from "../../../shared/format";
import { translate, normalizeLocale } from "../../../shared/i18n/index";
import { providerAvatarColor, providerInitial, providerAvatarTone } from "../../../shared/providerAvatar";
import {
  DEFAULT_PLUGIN_CONFIG,
  PROVIDER_PRESETS,
  isPlaceholderTitle,
  type ApiProvider,
} from "../../../shared/types";

const provider: ApiProvider = {
  id: "p1",
  name: "DeepSeek",
  apiKey: "sk-test",
  baseUrl: "https://api.deepseek.com/v1/",
  apiStyle: "openai",
  models: ["deepseek-chat", "deepseek-reasoner"],
  activeModel: "deepseek-chat",
  presetId: "deepseek",
};

describe("adapters", () => {
  test("openai 流式请求与思考参数映射", () => {
    const req = buildStreamRequest(
      provider,
      [{ role: "user", content: "hi" }],
      "s1",
      { thinkingMode: "enabled", reasoningEffort: "max" },
    );
    expect(req.method).toBe("POST");
    expect(req.url).toBe("https://api.deepseek.com/v1/chat/completions");
    expect(req.headers.Authorization).toBe("Bearer sk-test");
    expect(req.stream).toBe(true);
    expect(req.sseFormat).toBe("");
    expect(req.streamEvent).toBe("ai-chatbox:stream:s1");
    const body = JSON.parse(req.body ?? "{}");
    expect(body.model).toBe("deepseek-chat");
    expect(body.stream).toBe(true);
    expect(body.stream_options).toEqual({ include_usage: true });
    expect(body.thinking).toEqual({ type: "enabled", reasoning_effort: "max" });
    expect(body.messages).toEqual([{ role: "user", content: "hi" }]);
  });

  test("openai 思考参数：default 不写 thinking，disabled 不写 reasoning_effort", () => {
    const def = JSON.parse(
      buildStreamRequest(provider, [], "s", {
        thinkingMode: "default",
        reasoningEffort: "max",
      }).body ?? "{}",
    );
    expect(def.thinking).toBe(undefined);
    const disabled = JSON.parse(
      buildStreamRequest(provider, [], "s", {
        thinkingMode: "disabled",
        reasoningEffort: "low",
      }).body ?? "{}",
    );
    expect(disabled.thinking).toEqual({ type: "disabled" });
  });

  test("openai 流解析：content / reasoning / usage / [DONE] / 非法 JSON", () => {
    expect(
      parseStreamEvent("openai", JSON.stringify({ choices: [{ delta: { content: "你" } }] })),
    ).toEqual({ chunk: "你" });
    expect(
      parseStreamEvent(
        "openai",
        JSON.stringify({ choices: [{ delta: { reasoning_content: "想" } }] }),
      ),
    ).toEqual({ reasoning: "想" });
    expect(
      parseStreamEvent(
        "openai",
        JSON.stringify({
          choices: [],
          usage: { prompt_tokens: 3, completion_tokens: 4, total_tokens: 7 },
        }),
      ),
    ).toEqual({ usage: { promptTokens: 3, completionTokens: 4, totalTokens: 7 } });
    expect(parseStreamEvent("openai", "[DONE]")).toEqual({ done: true });
    expect(parseStreamEvent("openai", "not json")).toBe(null);
    expect(parseStreamEvent("openai", JSON.stringify({ choices: [{ delta: {} }] }))).toBe(null);
  });

  test("openai 非流式 / 模型列表响应解析与对话级模型覆盖", () => {
    expect(
      getAdapter("openai").parseCompleteResponse(
        JSON.stringify({ choices: [{ message: { content: "pong" } }] }),
      ),
    ).toBe("pong");
    expect(parseModelsResponse("openai", JSON.stringify({ data: [{ id: "m1" }, { id: "m2" }] }))).toEqual([
      "m1",
      "m2",
    ]);
    const complete = buildCompleteRequest(
      { ...provider, model: "override-model" },
      [{ role: "user", content: "ping" }],
    );
    expect(complete.stream).toBe(undefined);
    expect(complete.streamEvent).toBe(undefined);
    expect(JSON.parse(complete.body ?? "{}").model).toBe("override-model");
    expect(effectiveModel({ ...provider, model: "x" })).toBe("x");
    const modelsReq = buildModelsRequest(provider);
    expect(modelsReq.method).toBe("GET");
    expect(modelsReq.url).toBe("https://api.deepseek.com/v1/models");
    expect(isValidBaseUrl("ftp://x")).toBe(false);
    expect(isValidBaseUrl("https://x/v1")).toBe(true);
    expect(joinUrl("https://x/v1///", "/models")).toBe("https://x/v1/models");
  });

  test("anthropic 请求形状、system 独立与事件解析", () => {
    const anth: ApiProvider = { ...provider, apiStyle: "anthropic", baseUrl: "https://api.anthropic.com/v1" };
    const req = buildStreamRequest(
      anth,
      [
        { role: "system", content: "规则" },
        { role: "user", content: "hi" },
        { role: "assistant", content: "yo" },
      ],
      "s2",
    );
    expect(req.url).toBe("https://api.anthropic.com/v1/messages");
    expect(req.headers["x-api-key"]).toBe("sk-test");
    expect(req.headers["anthropic-version"]).toBe("2023-06-01");
    expect(req.streamEvent).toBe("ai-chatbox:stream:s2");
    const body = JSON.parse(req.body ?? "{}");
    expect(body.system).toBe("规则");
    expect(body.max_tokens).toBe(4096);
    expect(body.messages).toEqual([
      { role: "user", content: "hi" },
      { role: "assistant", content: "yo" },
    ]);
    const noSystem = JSON.parse(
      buildCompleteRequest(anth, [{ role: "user", content: "hi" }]).body ?? "{}",
    );
    expect(noSystem.system).toBe(undefined);

    expect(
      parseStreamEvent(
        "anthropic",
        JSON.stringify({ type: "content_block_delta", delta: { text: "正文" } }),
      ),
    ).toEqual({ chunk: "正文" });
    expect(
      parseStreamEvent(
        "anthropic",
        JSON.stringify({ type: "content_block_delta", delta: { thinking: "思考" } }),
      ),
    ).toEqual({ reasoning: "思考" });
    expect(
      parseStreamEvent(
        "anthropic",
        JSON.stringify({ type: "message_start", message: { usage: { input_tokens: 5 } } }),
      ),
    ).toEqual({ usage: { promptTokens: 5 } });
    expect(
      parseStreamEvent(
        "anthropic",
        JSON.stringify({ type: "message_delta", usage: { output_tokens: 2 } }),
      ),
    ).toEqual({ usage: { completionTokens: 2 } });
    expect(parseStreamEvent("anthropic", JSON.stringify({ type: "message_stop" }))).toEqual({
      done: true,
    });
    expect(
      getAdapter("anthropic").parseCompleteResponse(
        JSON.stringify({ content: [{ type: "text", text: "a" }, { type: "thinking", text: "x" }, { type: "text", text: "b" }] }),
      ),
    ).toBe("ab");
  });

  test("gemini 请求形状、解析与模型列表形状", () => {
    const gem: ApiProvider = {
      ...provider,
      apiStyle: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      models: ["gemini-2.5-flash"],
      activeModel: "gemini-2.5-flash",
    };
    const req = buildStreamRequest(
      gem,
      [
        { role: "system", content: "规则" },
        { role: "user", content: "hi" },
        { role: "assistant", content: "yo" },
      ],
      "s3",
    );
    expect(req.url).toBe(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse",
    );
    expect(req.headers["x-goog-api-key"]).toBe("sk-test");
    const body = JSON.parse(req.body ?? "{}");
    expect(body.systemInstruction).toEqual({ parts: [{ text: "规则" }] });
    expect(body.contents).toEqual([
      { role: "user", parts: [{ text: "hi" }] },
      { role: "model", parts: [{ text: "yo" }] },
    ]);
    expect(
      parseStreamEvent(
        "gemini",
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: "回复" }] } }],
          usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 3, totalTokenCount: 5 },
        }),
      ),
    ).toEqual({
      chunk: "回复",
      usage: { promptTokens: 2, completionTokens: 3, totalTokens: 5 },
    });
    expect(
      getAdapter("gemini").parseModelsResponse(
        JSON.stringify({ models: [{ name: "models/gemini-a" }, { name: "models/" }] }),
      ),
    ).toEqual(["gemini-a"]);
    expect(() => parseModelsResponse("gemini", JSON.stringify({ data: [] }))).toThrow(
      "bad models response",
    );
    expect(
      getAdapter("gemini").parseCompleteResponse(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "a" }, { text: "b" }] } }] }),
      ),
    ).toBe("ab");
  });

  test("custom 槽位抛未实现；未知 apiStyle 回落 openai；usage 合并", () => {
    expect(() => buildStreamRequest({ ...provider, apiStyle: "custom" }, [], "s")).toThrow(
      "not implemented",
    );
    expect(parseStreamEvent("custom", "{}")).toBe(null);
    expect(getAdapter(undefined).apiStyle).toBe("openai");
    expect(mergeUsage(undefined, { promptTokens: 2 })).toEqual({
      promptTokens: 2,
      completionTokens: 0,
      totalTokens: 2,
    });
    expect(mergeUsage({ promptTokens: 2, completionTokens: 0, totalTokens: 2 }, { completionTokens: 3 })).toEqual({
      promptTokens: 2,
      completionTokens: 3,
      totalTokens: 5,
    });
    expect(
      mergeUsage({ promptTokens: 2, completionTokens: 3, totalTokens: 5 }, { totalTokens: 9 }),
    ).toEqual({ promptTokens: 2, completionTokens: 3, totalTokens: 9 });
  });
});

describe("sse buffer", () => {
  test("跨 chunk 断行、一包多事件、CRLF、多行 data 与 flush", () => {
    const buf = new SseBuffer();
    expect(buf.push("data: {\"a\":")).toEqual([]);
    expect(buf.push("1}\n\n")).toEqual(['{"a":1}']);
    expect(buf.push("data: one\n\ndata: two\r\n\r\n")).toEqual(["one", "two"]);
    expect(buf.push("data: line1\ndata: line2\n\n")).toEqual(["line1\nline2"]);
    expect(buf.push("event: ping\n\n")).toEqual([]);
    expect(buf.push("data: tail")).toEqual([]);
    expect(buf.flush()).toEqual(["tail"]);
    expect(buf.flush()).toEqual([]);
    const done = new SseBuffer();
    expect(done.push("data: [DONE]\n\n")).toEqual(["[DONE]"]);
  });
});

describe("config normalization", () => {
  test("插件配置默认值、旧行距枚举与非法值回退", () => {
    expect(normalizePluginConfig(null)).toEqual(DEFAULT_PLUGIN_CONFIG);
    const legacy = normalizePluginConfig({
      codeLineHeight: "compact",
      codeFontSize: 99,
      thinkingMode: "bogus",
      reasoningEffort: "max",
      showReasoning: false,
      codeTheme: "dracula",
      rateLimitMaxRetries: 99,
      rateLimitInitialDelayMs: 10,
      rateLimitMaxDelayMs: 99999999,
    });
    expect(legacy.codeLineHeight).toBe(1.35);
    expect(legacy.codeFontSize).toBe(DEFAULT_PLUGIN_CONFIG.codeFontSize);
    expect(legacy.thinkingMode).toBe("default");
    expect(legacy.reasoningEffort).toBe("max");
    expect(legacy.showReasoning).toBe(false);
    expect(legacy.codeTheme).toBe("dracula");
    expect(legacy.rateLimitMaxRetries).toBe(10);
    expect(legacy.rateLimitInitialDelayMs).toBe(100);
    expect(legacy.rateLimitMaxDelayMs).toBe(300000);
    expect(normalizePluginConfig({ codeLineHeight: 9 }).codeLineHeight).toBe(2);
    expect(normalizePluginConfig({ codeLineHeight: 0 }).codeLineHeight).toBe(0.5);
  });

  test("供应商归一化与旧 apiFormat 映射", () => {
    const legacy = normalizeProvider({
      id: "",
      name: "",
      apiFormat: "anthropic",
      models: ["a", 3 as unknown as string],
    } as any);
    expect(legacy.id).not.toBe("");
    expect(legacy.name).toBe("Unnamed");
    expect(legacy.apiStyle).toBe("anthropic");
    expect(legacy.models).toEqual(["a"]);
    expect(legacy.activeModel).toBe("a");
    const fromString = parseStoredProviders(JSON.stringify([{ id: "x", name: "N", apiFormat: "gemini" }]));
    expect(fromString.length).toBe(1);
    expect(fromString[0].apiStyle).toBe("gemini");
    expect(parseStoredProviders("not-json")).toEqual([]);
  });

  test("模型复合键与占位标题", () => {
    expect(modelKey("p1", "m::1")).toBe("p1::m::1");
    expect(parseModelKey("p1::m::1")).toEqual({ providerId: "p1", model: "m::1" });
    expect(parseModelKey("::m")).toBe(null);
    expect(isPlaceholderTitle("com.wasmnest.ai-chatbox.newConversation")).toBe(true);
    expect(isPlaceholderTitle("com.wasmnest.ai-chatbox.chat.newConversation")).toBe(true);
    expect(isPlaceholderTitle("真实标题")).toBe(false);
    expect(PROVIDER_PRESETS.length).toBe(4);
    expect(codeBlockTextStyle({ codeFontSize: 13, codeLineHeight: 1.6 })).toEqual({
      fontSize: 13,
      lineHeight: 21,
    });
  });
});

describe("errors / format / avatar / i18n", () => {
  test("错误分类与本地化兜底", () => {
    expect(classifyError("context_length exceeded")).toBe("contextLimitExceeded");
    expect(classifyError("permission denied")).toBe("authRevoked");
    expect(classifyError("something else")).toBe(null);
    expect(parseErrorStatus("API error 429: slow down")).toBe(429);
    expect(parseErrorStatus("no status")).toBe(null);
    expect(isRateLimitError("API error 503: busy")).toBe(true);
    expect(isRateLimitError("rate limit reached")).toBe(true);
    expect(isRateLimitError("API error 500: oops")).toBe(false);
    const t = (key: string) => translate("zh-CN", key);
    expect(errorDisplayText(t, "apiKeyRequired")).toBe("请先填写 API Key");
    expect(errorDisplayText(t, "permission denied")).toBe("目录授权已失效，请在设置中重新授权");
    expect(errorDisplayText(t, "weird raw text")).toBe("请求失败，请稍后重试");
    expect(errorDisplayText(t, "")).toBe("");
    const panic = Object.assign(new Error(JSON.stringify({ code: "ERR_PERMISSION_DENIED", request_id: "r1" })), {
      code: "ERR_NSH_HOST_ERROR",
    });
    expect(lastErrorFrom(panic)).toBe("authRevoked");
    expect(rawErrorText("plain")).toBe("plain");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("zh-TW")).toBe("zh-CN");
  });

  test("时间 / 秒格式化与头像确定性", () => {
    expect(formatSeconds(1000)).toBe("1s");
    expect(formatSeconds(1500)).toBe("1.5s");
    const now = 1_800_000_000_000;
    const t = (key: string, params?: Record<string, unknown>) => translate("zh-CN", key, params);
    expect(relativeTimeText(new Date(now - 30_000).toISOString(), now, "zh-CN", t)).toBe("刚刚");
    expect(relativeTimeText(new Date(now - 120_000).toISOString(), now, "zh-CN", t)).toBe("2 分钟前");
    expect(relativeTimeText(new Date(now - 7_200_000).toISOString(), now, "zh-CN", t)).toBe("2 小时前");
    expect(relativeTimeText("bad", now, "zh-CN", t)).toBe("");
    expect(providerAvatarColor("Alpha")).toBe(providerAvatarColor("Alpha"));
    expect(providerInitial("DeepSeek", "deepseek")).toBe("D");
    expect(providerInitial("自定义")).toBe("自");
    expect(providerAvatarTone("DeepSeek", "deepseek")).toBe("#4D6BFE");
    expect(providerAvatarTone("X")).not.toBe("");
  });
});
