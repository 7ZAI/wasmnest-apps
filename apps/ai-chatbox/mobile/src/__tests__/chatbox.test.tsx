import { expect, open, test } from "nsh/test";
import {
  hostCalls,
  invokes,
  makeBackend,
  makeConversation,
  makeMessage,
  openParams,
  sseContent,
  sseDone,
  streamRequest,
  type FakeBackend,
} from "../../../shared/__tests__/fakeHost";

async function openMobile(backend: FakeBackend) {
  const app = await open("../../App.tsx", {
    host: { params: openParams("android"), handlers: backend.handlers },
    width: 400,
    height: 820,
    platform: "android",
  });
  await app.waitFor("id:chat-view");
  return app;
}

test("移动空态：配置模型直达模板选择，返回键逐级消费并自报路由", async () => {
  const backend = makeBackend({ providers: [], activeProvider: "", activeModel: "" });
  const app = await openMobile(backend);
  await app.waitFor("id:chat-no-provider");

  await app.press("id:chat-configure-model");
  await app.waitFor("id:chat-config-templates");
  expect(
    app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/settings/templates"),
  ).toBe(true);

  // 模板页返回 → 设置页
  await app.press("id:chat-config-back");
  await app.waitFor("id:chat-config-settings");
  expect(
    app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/settings"),
  ).toBe(true);

  // 设置页返回：先走应用内逐级返回，最后交平台
  await app.host.send("backRequest", { requestId: 1 });
  await app.waitUntil(() => app.shows("id:chat-no-provider"));
  await app.waitUntil(() =>
    backend.state.backResults.some((r) => r.id === 1 && r.consumed === true),
  );
  expect(
    app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/"),
  ).toBe(true);

  await app.host.send("backRequest", { requestId: 2 });
  await app.waitUntil(() =>
    backend.state.backResults.some((r) => r.id === 2 && r.consumed === false),
  );
});

test("移动抽屉：打开 / 选择会话 / 返回键关闭 / 新建 / 删除确认", async () => {
  const backend = makeBackend({
    conversations: [makeConversation("c1", "会话一"), makeConversation("c2", "会话二")],
    messages: {
      c1: [makeMessage("user", "问题一"), makeMessage("assistant", "回答一")],
      c2: [makeMessage("user", "问题二"), makeMessage("assistant", "回答二")],
    },
  });
  const app = await openMobile(backend);
  await app.waitFor("id:chat-open-drawer");

  await app.press("id:chat-open-drawer");
  await app.waitFor("id:chat-drawer");
  await app.press("id:chat-conv-select-c1");
  await app.waitUntil(() => !app.shows("id:chat-drawer"));
  await app.waitUntil(() => app.texts().join(" ").includes("回答一"));

  await app.press("id:chat-open-drawer");
  await app.waitFor("id:chat-drawer");
  await app.host.send("backRequest", { requestId: 3 });
  await app.waitUntil(() => !app.shows("id:chat-drawer"));
  await app.waitUntil(() =>
    backend.state.backResults.some((r) => r.id === 3 && r.consumed === true),
  );

  await app.press("id:chat-open-drawer");
  await app.waitFor("id:chat-drawer");
  await app.press("id:chat-drawer-close");
  await app.waitUntil(() => !app.shows("id:chat-drawer"));

  await app.press("id:chat-open-drawer");
  await app.waitFor("id:chat-drawer");
  await app.press("id:chat-new-conversation-drawer");
  await app.waitUntil(() => backend.state.conversations.length === 3);
  await app.waitUntil(() => !app.shows("id:chat-drawer"));
  expect(app.texts().join(" ")).toContain("开始新对话");

  await app.press("id:chat-open-drawer");
  await app.waitFor("id:chat-drawer");
  await app.press("id:chat-conv-delete-c2");
  await app.waitFor("id:conversation-delete-confirm");
  await app.press("id:conversation-delete-confirm-ok");
  await app.waitUntil(() => backend.state.conversations.length === 2);
  expect(backend.state.conversations.some((c) => c.id === "c2")).toBe(false);
  // 删除确认时抽屉仍在；确认后回到抽屉列表
  await app.waitUntil(() => !app.shows("id:conversation-delete-confirm"));
});

test("移动发送与复制：流式增量落盘、剪贴板 toast、设置页隐藏更新检查", async () => {
  const backend = makeBackend();
  const app = await openMobile(backend);
  await app.waitFor("id:chat-input");

  await app.type("id:chat-input", "移动你好");
  await app.press("id:chat-send");
  await app.waitUntil(() => invokes(app, "ai-chatbox.chat-stream").length === 1);
  const stream = streamRequest(app);
  await app.host.send(`ai-chatbox:stream:${stream.streamId}`, {
    chunk: sseContent("移动回复") + sseDone(),
    done: false,
  });
  await app.host.send(`ai-chatbox:stream:${stream.streamId}`, { done: true });
  await app.waitUntil(() => app.texts().join(" ").includes("移动回复"));
  await app.waitUntil(() =>
    invokes(app, "ai-chatbox.save-message").some(
      (call) => call.role === "assistant" && call.content === "移动回复",
    ),
  );

  await app.press("id:chat-msg-copy-1");
  await app.waitUntil(() => hostCalls(app, "host.clipboard_write").length === 1);
  expect(hostCalls(app, "host.clipboard_write")[0].text).toBe("移动回复");
  await app.waitFor("id:chat-toast");
  expect(app.texts().join(" ")).toContain("已复制");

  await app.press("id:chat-settings");
  await app.waitFor("id:chat-config-settings");
  expect(app.shows("id:update-section")).toBe(false);
  expect(app.shows("id:thinking-mode-enabled")).toBe(true);
  expect(app.shows("id:code-palette-hint")).toBe(true);
  expect(app.host.posts().some((post: any) => post.name === "route" && post.data?.route === "/settings")).toBe(
    true,
  );
});
