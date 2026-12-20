import { expect, open, test } from "nsh/test";
import {
  DEFAULT_PROVIDER,
  hostCalls,
  invokes,
  makeBackend,
  makeConversation,
  makeMessage,
  openParams,
  sseContent,
  sseDone,
  sseReasoning,
  sseUsage,
  streamRequest,
  type FakeBackend,
} from "../../../shared/__tests__/fakeHost";

async function openDesktop(backend: FakeBackend) {
  const app = await open("../../App.tsx", {
    host: { params: openParams("linux"), handlers: backend.handlers },
    width: 1200,
    height: 820,
    platform: "linux",
  });
  await app.waitFor("id:chat-view");
  return app;
}

test("未配置供应商：空态直达模板 → 表单保存 → 返回聊天", async () => {
  const backend = makeBackend({ providers: [], activeProvider: "", activeModel: "" });
  const app = await openDesktop(backend);

  await app.waitFor("id:chat-no-provider");
  expect(app.texts().join(" ")).toContain("请先配置 AI 模型");
  await app.press("id:chat-configure-model");
  await app.waitFor("id:chat-config-templates");
  expect(
    app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/settings/templates"),
  ).toBe(true);

  await app.press("id:chat-config-template-deepseek");
  await app.waitFor("id:provider-form");
  expect(app.value("id:provider-form-name")).toBe("DeepSeek");
  expect(app.value("id:provider-form-base-url")).toBe("https://api.deepseek.com/v1");

  await app.type("id:provider-form-api-key", "sk-new");
  await app.press("id:provider-form-save");
  await app.waitUntil(() => ((backend.state.storage.apiProviders as any[]) ?? []).length === 1);
  const saved = (backend.state.storage.apiProviders as any[])[0];
  expect(saved.name).toBe("DeepSeek");
  expect(saved.apiKey).toBe("sk-new");
  expect(saved.presetId).toBe("deepseek");
  expect(backend.state.storage.activeProvider).toBe(saved.id);

  await app.waitFor("id:provider-summary-row");
  expect(app.texts().join(" ")).toContain("DeepSeek");
  await app.press("id:chat-config-back");
  await app.waitUntil(() => app.shows("id:chat-input"));
  expect(app.shows("id:chat-no-provider")).toBe(false);
});

test("发送消息：raw 请求形状、跨 chunk SSE、思考过程、usage 与落盘", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);
  await app.waitFor("id:chat-input");

  await app.type("id:chat-input", "你好");
  await app.press("id:chat-send");
  await app.waitUntil(() => invokes(app, "ai-chatbox.chat-stream").length === 1);
  const stream = streamRequest(app);
  expect(stream.streamId).toBeTruthy();
  expect(stream.request.method).toBe("POST");
  expect(stream.request.url).toBe("https://api.deepseek.com/v1/chat/completions");
  expect(stream.request.sseFormat).toBe("");
  expect(stream.request.streamEvent).toBe(`ai-chatbox:stream:${stream.streamId}`);
  const body = JSON.parse(stream.request.body);
  expect(body.model).toBe("deepseek-chat");
  expect(body.messages).toEqual([{ role: "user", content: "你好" }]);
  expect(body.stream_options).toEqual({ include_usage: true });

  const topic = `ai-chatbox:stream:${stream.streamId}`;
  const reasoning = sseReasoning("先想一想");
  await app.host.send(topic, { chunk: reasoning.slice(0, 12), done: false });
  await app.host.send(topic, { chunk: reasoning.slice(12), done: false });
  await app.waitUntil(() => app.texts().join(" ").includes("先想一想"));

  const content = sseContent("你好！");
  await app.host.send(topic, { chunk: content.slice(0, 15), done: false });
  await app.host.send(topic, { chunk: content.slice(15), done: false });
  await app.waitUntil(() => app.texts().join(" ").includes("你好！"));

  await app.host.send(topic, { chunk: sseUsage(3, 4, 7), done: false });
  await app.host.send(topic, { chunk: sseDone(), done: false });
  await app.host.send(topic, { done: true });

  await app.waitUntil(() =>
    invokes(app, "ai-chatbox.save-message").some(
      (call) => call.role === "assistant" && call.content === "你好！",
    ),
  );
  const saves = invokes(app, "ai-chatbox.save-message");
  expect(saves.some((call) => call.role === "user" && call.content === "你好")).toBe(true);
  const assistant = saves.find((call) => call.role === "assistant");
  expect(assistant.reasoning).toBe("先想一想");
  expect(assistant.usage).toEqual({ promptTokens: 3, completionTokens: 4, totalTokens: 7 });
  expect(assistant.replaceLastAssistant).toBe(false);
  await app.waitUntil(() => app.texts().join(" ").includes("↑3 ↓4 Σ7"));
  expect(app.value("id:chat-input")).toBe("");

  // 对话自动创建并写入首条消息生成的标题
  const conv = invokes(app, "ai-chatbox.save-conversation").find((call) => call.conversation.title === "你好");
  expect(conv).toBeTruthy();

  // 重新生成：覆盖旧回复行（replaceLastAssistant=true）
  await app.waitFor("id:chat-regenerate");
  await app.press("id:chat-regenerate");
  await app.waitUntil(() => invokes(app, "ai-chatbox.chat-stream").length === 2);
  const retry = streamRequest(app, 1);
  expect(retry.request.body).toContain("你好");
  await app.host.send(`ai-chatbox:stream:${retry.streamId}`, {
    chunk: sseContent("新的回答") + sseDone(),
    done: false,
  });
  await app.host.send(`ai-chatbox:stream:${retry.streamId}`, { done: true });
  await app.waitUntil(() =>
    invokes(app, "ai-chatbox.save-message").some(
      (call) => call.role === "assistant" && call.content === "新的回答" && call.replaceLastAssistant === true,
    ),
  );
  await app.waitUntil(() => app.texts().join(" ").includes("新的回答"));
});

test("停止生成：推理-only 阶段可中断，保留已接收内容并落盘", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);
  await app.waitFor("id:chat-input");
  await app.type("id:chat-input", "长回复");
  await app.press("id:chat-send");
  await app.waitUntil(() => invokes(app, "ai-chatbox.chat-stream").length === 1);
  const stream = streamRequest(app);
  const topic = `ai-chatbox:stream:${stream.streamId}`;

  await app.host.send(topic, { chunk: sseReasoning("部分思考"), done: false });
  await app.waitFor("id:chat-stop");
  await app.host.send(topic, { chunk: sseContent("部分正文"), done: false });
  await app.waitUntil(() => app.texts().join(" ").includes("部分正文"));

  await app.press("id:chat-stop");
  await app.waitUntil(() =>
    invokes(app, "ai-chatbox.save-message").some(
      (call) => call.role === "assistant" && call.content === "部分正文",
    ),
  );
  const saved = invokes(app, "ai-chatbox.save-message").find((call) => call.role === "assistant");
  expect(saved.reasoning).toBe("部分思考");
  await app.waitUntil(() => app.shows("id:chat-send"));

  // 停止后迟到事件不再累积
  await app.host.send(topic, { chunk: sseContent("迟到"), done: false });
  await app.host.send(topic, { done: true });
  await app.waitUntil(() => app.shows("id:chat-input"));
  expect(app.texts().join(" ")).not.toContain("迟到");
});

test("限流 429：显示退避等待条并以新 streamId 重发直至完成", async () => {
  const backend = makeBackend({
    pluginConfig: { rateLimitMaxRetries: 2, rateLimitInitialDelayMs: 300, rateLimitMaxDelayMs: 1000 },
  });
  const app = await openDesktop(backend);
  await app.waitFor("id:chat-input");
  await app.type("id:chat-input", "限流测试");
  await app.press("id:chat-send");
  await app.waitUntil(() => invokes(app, "ai-chatbox.chat-stream").length === 1);
  const first = streamRequest(app, 0);
  await app.host.send(`ai-chatbox:stream:${first.streamId}`, {
    error: "API error 429: rate limited",
  });

  await app.waitFor("id:rate-limit-banner");
  await app.waitUntil(() => app.texts().join(" ").includes("秒后自动重试"));
  await app.waitUntil(() => invokes(app, "ai-chatbox.chat-stream").length === 2);
  const second = streamRequest(app, 1);
  expect(second.streamId).not.toBe(first.streamId);
  await app.host.send(`ai-chatbox:stream:${second.streamId}`, {
    chunk: sseContent("重试成功") + sseDone(),
    done: false,
  });
  await app.host.send(`ai-chatbox:stream:${second.streamId}`, { done: true });
  await app.waitUntil(() => app.texts().join(" ").includes("重试成功"));
  await app.waitUntil(() => invokes(app, "ai-chatbox.save-message").some((c) => c.content === "重试成功"));
  await app.waitUntil(() => !app.shows("id:rate-limit-banner"));
});

test("错误可见：缺 API Key 不发送；命令失败显示兜底文案；复制走 host 剪贴板", async () => {
  const noKey = makeBackend({
    providers: [{ ...DEFAULT_PROVIDER, apiKey: "" }],
  });
  const app1 = await openDesktop(noKey);
  await app1.waitFor("id:chat-input");
  await app1.type("id:chat-input", "测试");
  await app1.press("id:chat-send");
  await app1.waitFor("id:chat-error");
  expect(app1.texts().join(" ")).toContain("请先填写 API Key");
  expect(invokes(app1, "ai-chatbox.chat-stream").length).toBe(0);

  const failing = makeBackend({
    conversations: [makeConversation("c1", "旧对话")],
    messages: { c1: [makeMessage("user", "旧问题"), makeMessage("assistant", "旧回答")] },
    failCommands: { "ai-chatbox.get-messages": "ERR_INTERNAL" },
  });
  const app2 = await openDesktop(failing);
  await app2.waitFor("id:chat-conv-select-c1");
  await app2.press("id:chat-conv-select-c1");
  await app2.waitFor("id:chat-error");
  expect(app2.texts().join(" ")).toContain("请求失败，请稍后重试");

  const ok = makeBackend({
    conversations: [makeConversation("c1", "旧对话")],
    messages: { c1: [makeMessage("user", "旧问题"), makeMessage("assistant", "旧回答")] },
  });
  const app3 = await openDesktop(ok);
  await app3.waitFor("id:chat-conv-select-c1");
  await app3.press("id:chat-conv-select-c1");
  await app3.waitUntil(() => app3.texts().join(" ").includes("旧回答"));
  await app3.press("id:chat-msg-copy-1");
  await app3.waitUntil(() => hostCalls(app3, "host.clipboard_write").length === 1);
  expect(hostCalls(app3, "host.clipboard_write")[0].text).toBe("旧回答");
  await app3.waitFor("id:chat-toast");
  expect(app3.texts().join(" ")).toContain("已复制");

  ok.state.failClipboard = true;
  await app3.press("id:chat-msg-copy-1");
  await app3.waitUntil(() => app3.texts().join(" ").includes("复制失败"));
  expect(app3.texts().join(" ")).toContain("请检查宿主剪贴板权限");
});

test("会话管理：新建 / 重命名 / 删除确认 / 返回键消费", async () => {
  const backend = makeBackend({
    conversations: [makeConversation("c1", "会话一"), makeConversation("c2", "会话二")],
    messages: {
      c1: [makeMessage("user", "问题一"), makeMessage("assistant", "回答一")],
      c2: [makeMessage("user", "问题二"), makeMessage("assistant", "回答二")],
    },
  });
  const app = await openDesktop(backend);
  await app.waitFor("id:chat-conv-select-c1");
  await app.press("id:chat-conv-select-c1");
  await app.waitUntil(() => app.texts().join(" ").includes("回答一"));
  await app.press("id:chat-conv-select-c2");
  await app.waitUntil(() => app.texts().join(" ").includes("回答二"));

  await app.press("id:chat-new-conversation");
  await app.waitUntil(() => backend.state.conversations.length === 3);
  const created = backend.state.conversations.find((c) => c.id !== "c1" && c.id !== "c2");
  expect(created).toBeTruthy();

  await app.press(`id:chat-conv-rename-${created!.id}`);
  await app.waitFor("id:chat-rename-input");
  await app.type("id:chat-rename-input", "改名后的会话");
  await app.press("id:chat-rename-save");
  await app.waitUntil(() =>
    backend.state.conversations.some((c) => c.id === created!.id && c.title === "改名后的会话"),
  );
  await app.waitUntil(() => app.texts().join(" ").includes("改名后的会话"));

  await app.press(`id:chat-conv-delete-${created!.id}`);
  await app.waitFor("id:conversation-delete-confirm");
  // 返回键先消费确认框
  await app.host.send("backRequest", { requestId: 7 });
  await app.waitUntil(() => !app.shows("id:conversation-delete-confirm"));
  await app.waitUntil(() =>
    backend.state.backResults.some((r) => r.id === 7 && r.consumed === true),
  );
  expect(backend.state.conversations.some((c) => c.id === created!.id)).toBe(true);

  await app.press(`id:chat-conv-delete-${created!.id}`);
  await app.waitFor("id:conversation-delete-confirm");
  await app.press("id:conversation-delete-confirm-ok");
  await app.waitUntil(() => backend.state.conversations.length === 2);
  expect(invokes(app, "ai-chatbox.delete-conversation").some((c) => c.conversationId === created!.id)).toBe(true);

  // 根页面返回不消费，交平台兜底
  await app.host.send("backRequest", { requestId: 8 });
  await app.waitUntil(() =>
    backend.state.backResults.some((r) => r.id === 8 && r.consumed === false),
  );
});

test("供应商配置：编辑 / 拉取模型 / 测试连接 / 保存 / 删除确认", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);
  await app.waitFor("id:chat-settings");
  await app.press("id:chat-settings");
  await app.waitFor("id:provider-summary-row");
  await app.press("id:provider-summary-row");
  await app.waitFor("id:provider-form");
  expect(app.value("id:provider-form-name")).toBe("DeepSeek");

  await app.press("id:provider-form-test-connection");
  await app.waitUntil(() => app.texts().join(" ").includes("连接正常"));
  expect(backend.state.completeCalls).toBe(1);
  backend.state.failCommands["ai-chatbox.chat-complete"] = "ERR_INTERNAL";
  await app.press("id:provider-form-test-connection");
  await app.waitUntil(() => app.texts().join(" ").includes("连接测试失败，请稍后重试"));
  delete backend.state.failCommands["ai-chatbox.chat-complete"];

  await app.press("id:provider-form-fetch-models");
  await app.waitUntil(() => app.texts().join(" ").includes("m1"));
  expect(backend.state.modelsCalls).toBe(1);
  await app.waitUntil(() => app.texts().join(" ").includes("m2"));
  await app.type("id:provider-form-model-input", "m3");
  await app.press("id:provider-form-model-add");
  await app.waitUntil(() => app.texts().join(" ").includes("m3"));

  await app.press("id:provider-form-save");
  await app.waitUntil(() => {
    const saved = (backend.state.storage.apiProviders as any[])[0];
    return (
      saved?.models?.includes("m1") &&
      saved?.models?.includes("m2") &&
      saved?.models?.includes("m3")
    );
  });
  const saved = (backend.state.storage.apiProviders as any[])[0];
  expect(saved.activeModel).toBe("m1");
  expect(saved.apiKey).toBe("sk-test");
  await app.waitFor("id:provider-summary-row");

  await app.press("id:provider-summary-row");
  await app.waitFor("id:provider-form-delete");
  await app.press("id:provider-form-delete");
  await app.waitFor("id:provider-delete-confirm");
  expect(app.texts().join(" ")).toContain("确定删除「DeepSeek」");
  await app.press("id:provider-delete-confirm-ok");
  await app.waitUntil(() => (backend.state.storage.apiProviders as any[]).length === 0);
  await app.waitUntil(() => app.texts().join(" ").includes("暂无已配置的供应商"));
});

test("应用设置：思考 / 代码主题 / 更新检查即改即存与界面联动", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);
  await app.waitFor("id:chat-settings");
  await app.press("id:chat-settings");
  await app.waitFor("id:chat-config-settings");

  await app.press("id:thinking-mode-enabled");
  await app.waitUntil(() => (backend.state.storage.config as any).thinkingMode === "enabled");
  await app.waitFor("id:reasoning-effort-row");
  await app.press("id:reasoning-effort-max");
  await app.waitUntil(() => (backend.state.storage.config as any).reasoningEffort === "max");

  await app.press("id:show-reasoning-off");
  await app.waitUntil(() => (backend.state.storage.config as any).showReasoning === false);

  await app.waitFor("id:code-palette-hint");
  expect(app.texts().join(" ")).toContain("NSH 统一色板");

  await app.press("id:check-update");
  await app.waitUntil(() => app.texts().join(" ").includes("已是最新版本"));

  // 返回聊天后 showReasoning=false 生效（历史/新消息不渲染思考块）
  await app.press("id:chat-config-back");
  await app.waitUntil(() => app.shows("id:chat-input"));
  expect(app.shows("id:chat-input")).toBe(true);
  const config = backend.state.storage.config as any;
  expect(config.thinkingMode).toBe("enabled");
  expect(config.reasoningEffort).toBe("max");
  expect(config.showReasoning).toBe(false);
  expect(config.codeTheme).toBe("auto");
});

test("模型切换：跨供应商复合键写回 activeModel 并持久化", async () => {
  const backend = makeBackend({
    providers: [{ ...DEFAULT_PROVIDER, models: ["m1", "m2"], activeModel: "m1" }],
    activeModel: "m1",
  });
  const app = await openDesktop(backend);
  await app.waitFor("id:chat-model-select-trigger");
  await app.press("id:chat-model-select-trigger");
  await app.waitFor("text:DeepSeek / m2");
  await app.press("text:DeepSeek / m2");
  await app.waitUntil(() => backend.state.storage.activeModel === "m2");
  await app.waitUntil(
    () => (backend.state.storage.apiProviders as any[])[0]?.activeModel === "m2",
  );
});

test("思考过程按配置显示 / 隐藏，可折叠展开，locale 事件切换文案", async () => {
  const backend = makeBackend({
    pluginConfig: { showReasoning: false },
    conversations: [makeConversation("c1", "旧对话")],
    messages: {
      c1: [
        makeMessage("user", "旧问题"),
        makeMessage("assistant", "旧回答", { reasoning: "隐藏的思考" }),
      ],
    },
  });
  const app = await openDesktop(backend);
  await app.waitFor("id:chat-conv-select-c1");
  await app.press("id:chat-conv-select-c1");
  await app.waitUntil(() => app.texts().join(" ").includes("旧回答"));
  expect(app.texts().join(" ")).not.toContain("隐藏的思考");
  expect(app.shows("id:chat-msg-reasoning-1")).toBe(false);

  await app.press("id:chat-settings");
  await app.waitFor("id:show-reasoning-on");
  await app.press("id:show-reasoning-on");
  await app.waitUntil(() => (backend.state.storage.config as any).showReasoning === true);
  await app.press("id:chat-config-back");
  await app.waitUntil(() => app.shows("id:chat-input"));
  await app.waitFor("id:chat-msg-reasoning-1");
  expect(app.texts().join(" ")).not.toContain("隐藏的思考");
  await app.press("id:chat-msg-reasoning-1");
  await app.waitUntil(() => app.texts().join(" ").includes("隐藏的思考"));

  await app.host.send("locale", { locale: "en" });
  await app.waitUntil(() => app.texts().join(" ").includes("Copy"));
  expect(app.texts().join(" ")).toContain("Thinking");
});

test("会话重命名：Escape 取消不保存", async () => {
  const backend = makeBackend({
    conversations: [makeConversation("c1", "会话一")],
    messages: { c1: [] },
  });
  const app = await openDesktop(backend);
  await app.waitFor("id:chat-conv-rename-c1");
  await app.press("id:chat-conv-rename-c1");
  await app.waitFor("id:chat-rename-input");
  await app.type("id:chat-rename-input", "不应保存");
  await app.keyboard.press("escape");
  await app.waitUntil(() => !app.shows("id:chat-rename-input"));
  expect(backend.state.conversations[0]?.title).toBe("会话一");
});

test("测试连接：网络错误与 API 错误给出分类文案", async () => {
  const backend = makeBackend();
  const app = await openDesktop(backend);
  await app.waitFor("id:chat-settings");
  await app.press("id:chat-settings");
  await app.waitFor("id:provider-summary-row");
  await app.press("id:provider-summary-row");
  await app.waitFor("id:provider-form");

  backend.state.failCommands["ai-chatbox.chat-complete"] = "ERR_NETWORK";
  await app.press("id:provider-form-test-connection");
  await app.waitUntil(() => app.texts().join(" ").includes("网络连接失败"));

  backend.state.failCommands["ai-chatbox.chat-complete"] = "API error 500: upstream broken";
  await app.press("id:provider-form-test-connection");
  await app.waitUntil(() => app.texts().join(" ").includes("API 返回错误（500）"));
  delete backend.state.failCommands["ai-chatbox.chat-complete"];
});
