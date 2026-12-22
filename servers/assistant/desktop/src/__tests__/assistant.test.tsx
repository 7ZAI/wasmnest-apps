/**
 * Nest 助手 NSH 无头界面测试（桌面 + 贡献面 + 移动降级路径）
 *
 * 用假宿主驱动真实 App.tsx：主会话面（首次声明 / 发送与流式增量 / 停止生成 /
 * 工具确认 / 记忆页 / 设置抽屉与导出 / 返回键）、settings_panel 贡献面（窄白名单
 * 调用面 + 通用设置 + 清空数据）、overlay 贡献面（零 host 调用）与移动端主面
 * （无附件/语音入口、粘贴导入供应商）。
 */
import { expect, open, test, type App } from "nsh/test";
import { encodeProviderShare } from "../../../shared/provider-share";
import {
  invokeCalls,
  lastInvoke,
  mainParams,
  makeBackend,
  sseFinishStream,
  sseTextStream,
  surfaceParams,
  type FakeCall,
} from "./backend";

const DESKTOP_VIEW = { width: 1000, height: 700, platform: "linux" as const };
const PHONE_VIEW = { width: 390, height: 844, platform: "ios" as const };

function chatStreamCalls(calls: FakeCall[]) {
  return invokeCalls(calls, "assistant.chat-stream");
}

async function waitForChatStream(app: App, calls: FakeCall[], index = 0): Promise<string> {
  await app.waitUntil(() => chatStreamCalls(calls).length > index, { timeout: 5000 });
  const call = chatStreamCalls(calls)[index];
  return String(call.data.args.request.streamEvent);
}

test("主面：启动取数、首次声明、发送消息与流式增量", async () => {
  const backend = makeBackend({ settings: { "firstRun.noticeShown": "" } });
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: mainParams(), handlers: backend.handlers },
  });

  await app.waitFor("id:nest-first-run-notice");
  expect(invokeCalls(backend.calls, "assistant.crypto-init").length).toBe(1);
  expect(invokeCalls(backend.calls, "assistant.providers-list").length).toBeGreaterThanOrEqual(1);
  expect(invokeCalls(backend.calls, "assistant.conversations-list").length).toBeGreaterThanOrEqual(1);
  expect(invokeCalls(backend.calls, "assistant.messages-list").length).toBeGreaterThanOrEqual(1);
  expect(app.texts().join("")).toContain("Local");

  await app.press("id:nest-notice-dismiss");
  await app.waitUntil(() =>
    invokeCalls(backend.calls, "assistant.settings-set").some(
      (call) => call.data.args?.key === "firstRun.noticeShown" && call.data.args?.value === "1",
    ),
  );

  await app.type("id:nest-composer-input", "你好");
  await app.press("id:nest-composer-send");
  const streamEvent = await waitForChatStream(app, backend.calls);
  expect(streamEvent.startsWith("assistant:stream:")).toBe(true);

  await app.host.send(streamEvent, { chunk: sseTextStream("r1", "您好"), done: false });
  await app.waitUntil(() => app.texts().join("").includes("您好"));
  await app.host.send(streamEvent, { chunk: sseTextStream("r1", "！"), done: false });
  await app.host.send(streamEvent, { chunk: sseFinishStream(), done: false });
  await app.host.send(streamEvent, { done: true });

  await app.waitUntil(() =>
    invokeCalls(backend.calls, "assistant.messages-append").some(
      (call) => call.data.args?.role === "assistant" && call.data.args?.content === "您好！",
    ),
  );
  expect(app.texts().join("")).toContain("您好！");
  expect(app.value("id:nest-composer-input")).toBe("");

  const userAppend = invokeCalls(backend.calls, "assistant.messages-append").find(
    (call) => call.data.args?.role === "user",
  );
  expect(userAppend?.data.args?.content).toBe("你好");
  expect((backend.storage["nest.prefs"] as { lastConversationId?: string })?.lastConversationId).toBe(
    "nest-companion",
  );
});

test("主面：停止生成编码 aborted 并落库已生成部分", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: mainParams(), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-composer-input");
  await app.type("id:nest-composer-input", "请生成一段长回复");
  await app.press("id:nest-composer-send");
  const streamEvent = await waitForChatStream(app, backend.calls);
  await app.host.send(streamEvent, { chunk: sseTextStream("r1", "部分回复"), done: false });
  await app.waitFor("id:nest-composer-stop");
  await app.press("id:nest-composer-stop");

  await app.waitFor("id:nest-msg-aborted");
  await app.waitUntil(() =>
    invokeCalls(backend.calls, "assistant.messages-append").some((call) => {
      if (call.data.args?.role !== "assistant") return false;
      const meta = String(call.data.args?.meta ?? "");
      return meta.includes('"aborted":true');
    }),
  );
  expect(app.texts().join("")).toContain("已停止生成");
});

test("主面：write 工具确认后才执行，approve 后回灌结果并继续流式回复", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: mainParams(), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-composer-input");
  await app.type("id:nest-composer-input", "记住我喜欢茶");
  await app.press("id:nest-composer-send");
  const firstStream = await waitForChatStream(app, backend.calls, 0);

  const toolCallChunk = `data: ${JSON.stringify({
    id: "r1",
    choices: [
      {
        delta: {
          tool_calls: [
            {
              index: 0,
              id: "tc1",
              type: "function",
              function: {
                name: "memory.remember",
                arguments: JSON.stringify({ key: "饮品", value: "喜欢茶" }),
              },
            },
          ],
        },
      },
    ],
  })}\n\n`;
  await app.host.send(firstStream, { chunk: toolCallChunk, done: false });
  await app.host.send(firstStream, {
    chunk: `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: "tool_calls" }] })}\n\ndata: [DONE]\n\n`,
    done: false,
  });
  await app.host.send(firstStream, { done: true });

  await app.waitFor("id:nest-tool-approve");
  expect(invokeCalls(backend.calls, "assistant.memory-upsert").length).toBe(0);
  await app.press("id:nest-tool-approve");

  await app.waitUntil(() => invokeCalls(backend.calls, "assistant.memory-upsert").length === 1);
  const upsert = lastInvoke(backend.calls, "assistant.memory-upsert")!;
  expect(upsert.data.args?.key).toBe("饮品");
  expect(upsert.data.args?.value).toBe("喜欢茶");
  expect(upsert.data.args?.status).toBe("pending");
  expect(backend.state.facts.length).toBe(1);

  await app.waitUntil(() => chatStreamCalls(backend.calls).length >= 2);
  const secondStream = await waitForChatStream(app, backend.calls, 1);
  await app.host.send(secondStream, { chunk: sseTextStream("r2", "记下了！"), done: false });
  await app.host.send(secondStream, { chunk: sseFinishStream(), done: false });
  await app.host.send(secondStream, { done: true });

  await app.waitUntil(() => app.texts().join("").includes("记下了！"));
  await app.waitUntil(() => invokeCalls(backend.calls, "assistant.audit-record").length >= 1);
  const audit = lastInvoke(backend.calls, "assistant.audit-record")!;
  expect(audit.data.args?.toolId).toBe("memory.remember");
  expect(audit.data.args?.decision).toBe("allowed");
  expect(String(audit.data.args?.argsDigest ?? "").startsWith("sha256:")).toBe(true);
});

test("主面：记忆页确认收件箱、清空二次确认与返回键", async () => {
  const backend = makeBackend({
    facts: [
      {
        id: "mem-1",
        scope: "global",
        scopeRef: null,
        key: "饮食",
        value: "不吃辣",
        sourceConversationId: "nest-companion",
        sourceMessageId: "m1",
        status: "pending",
        createdAt: "0",
        updatedAt: "0",
      },
    ],
  });
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: mainParams(), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-open-memory");
  await app.press("id:nest-open-memory");
  await app.waitFor("id:nest-memory-view");
  await app.waitUntil(() => app.texts().join("").includes("不吃辣"));

  await app.press("id:nest-memory-confirm");
  await app.waitUntil(() =>
    invokeCalls(backend.calls, "assistant.memory-set-status").some(
      (call) => call.data.args?.id === "mem-1" && call.data.args?.status === "confirmed",
    ),
  );

  await app.press("id:nest-memory-clear-all");
  expect(invokeCalls(backend.calls, "assistant.memory-clear").length).toBe(0);
  await app.press("id:nest-memory-clear-all");
  await app.waitUntil(() => invokeCalls(backend.calls, "assistant.memory-clear").length === 1);

  await app.host.send("backRequest", { requestId: 7 });
  await app.waitUntil(() => app.shows("id:nest-memory-view") === false);
  await app.waitUntil(() =>
    backend.calls.some(
      (call) => call.name === "app.backResult" && call.data?.id === 7 && call.data?.consumed === true,
    ),
  );
});

test("主面：设置抽屉新增供应商、导出落盘与返回键关闭", async () => {
  const backend = makeBackend({ providers: [] });
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: mainParams(), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-open-settings");
  await app.press("id:nest-open-settings");
  await app.waitFor("id:nest-settings-layer");

  await app.type("id:nest-provider-name", "Local");
  await app.type("id:nest-provider-baseurl", "http://127.0.0.1:1234/v1");
  await app.type("id:nest-provider-model", "test-model");
  await app.type("id:nest-provider-apikey", "sk-secret");
  await app.press("id:nest-provider-save");
  await app.waitUntil(() => invokeCalls(backend.calls, "assistant.providers-upsert").length === 1);
  const upsert = lastInvoke(backend.calls, "assistant.providers-upsert")!;
  expect(upsert.data.args?.isDefault).toBe(true);
  await app.waitUntil(() =>
    invokeCalls(backend.calls, "assistant.vault-set-secret").some(
      (call) =>
        String(call.data.args?.key ?? "").startsWith("provider:") &&
        call.data.args?.value === "sk-secret",
    ),
  );

  await app.press("id:nest-export-data");
  await app.waitUntil(() =>
    backend.calls.some((call) => call.name === "host.save_file"),
  );
  const save = backend.calls.find((call) => call.name === "host.save_file")!;
  expect(String(save.data?.content ?? "")).toContain("nest-companion");
  await app.waitFor("id:nest-settings-notice");

  await app.host.send("backRequest", { requestId: 9 });
  await app.waitUntil(() => app.shows("id:nest-settings-layer") === false);
  await app.waitUntil(() =>
    backend.calls.some(
      (call) => call.name === "app.backResult" && call.data?.id === 9 && call.data?.consumed === true,
    ),
  );
});

test("设置面板贡献面：供应商与通用设置只走 app.invoke / storage", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: surfaceParams("settings_panel"), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-settings-panel");
  await app.waitUntil(() => app.shows("id:nest-provider-item"));
  expect(app.texts().join("")).toContain("Local");

  await app.press("id:nest-settings-motion");
  await app.clear("id:nest-settings-context-limit");
  await app.type("id:nest-settings-context-limit", "12");
  await app.press("id:nest-settings-general-save");
  await app.waitUntil(() =>
    invokeCalls(backend.calls, "assistant.settings-set").some(
      (call) => call.data.args?.key === "conversation.contextLimit" && call.data.args?.value === "12",
    ),
  );
  expect((backend.storage["nest.prefs"] as { motionEnabled?: boolean })?.motionEnabled).toBe(false);

  await app.press("id:nest-settings-clear-data");
  await app.press("id:nest-settings-clear-data");
  await app.waitUntil(() => invokeCalls(backend.calls, "assistant.clear-data").length === 1);

  const names = new Set(backend.calls.map((call) => call.name));
  for (const name of names) {
    expect(["app.invoke", "app.storage.get", "app.storage.set", "route"].includes(name)).toBe(true);
  }
  expect(backend.calls.some((call) => call.name === "host.save_file")).toBe(false);
  expect(backend.calls.some((call) => call.name === "apps.list")).toBe(false);
});

test("overlay 贡献面：只渲染球体，零 host 调用", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: surfaceParams("overlay"), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-global-overlay");
  expect(backend.calls.length).toBe(0);
  const node = app.accessibility("id:nest-global-overlay");
  expect(String(node?.label ?? "")).toContain("Nest");
});

test("移动端主面：无附件/语音入口，设置抽屉保留粘贴导入供应商", async () => {
  const backend = makeBackend({ providers: [{ ...makeBackend().state.providers[0] }] });
  const app = await open("../../App.tsx", {
    ...PHONE_VIEW,
    host: { params: surfaceParams("main"), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-composer-input");
  expect(app.shows("id:nest-composer-attach")).toBe(false);
  expect(app.shows("id:nest-composer-mic")).toBe(false);

  await app.press("id:nest-sidebar-toggle");
  await app.waitFor("id:nest-open-settings");
  await app.press("id:nest-open-settings");
  await app.waitFor("id:nest-provider-import");
  await app.waitFor("id:nest-provider-import-scan-unavailable");

  const share = encodeProviderShare(
    {
      id: "prov-import",
      name: "Remote",
      apiStyle: "openai-compatible",
      baseUrl: "https://api.example.com/v1",
      model: "demo-model",
      isDefault: false,
    },
    "sk-imported",
    1_700_000_000_000,
  );
  await app.type("id:nest-provider-import-paste", share);
  await app.press("id:nest-provider-import-parse");
  await app.waitFor("id:nest-provider-import-confirm");
  await app.press("id:nest-provider-import-confirm");
  await app.waitUntil(() =>
    invokeCalls(backend.calls, "assistant.providers-upsert").some(
      (call) => call.data.args?.id === "prov-import" && call.data.args?.isDefault === true,
    ),
  );
  await app.waitUntil(() =>
    invokeCalls(backend.calls, "assistant.vault-set-secret").some(
      (call) =>
        call.data.args?.key === "provider:prov-import" && call.data.args?.value === "sk-imported",
    ),
  );
  await app.waitFor("id:nest-provider-imported");
});
test("桌面主面：宽屏常驻侧栏、圆形输入按钮、无移动顶栏", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: mainParams(), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-composer-input");
  expect(app.shows("id:nest-sidebar")).toBe(true);
  expect(app.shows("id:nest-composer-send")).toBe(true);
  expect(app.shows("id:nest-new-conversation")).toBe(true);
  expect(app.shows("id:nest-sidebar-toggle")).toBe(false);
});

test("桌面记忆页：顶栏标题 / 关闭按钮 / 开关整行", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: mainParams(), handlers: backend.handlers },
  });
  await app.press("id:nest-open-memory");
  await app.waitFor("id:nest-memory-view");
  expect(app.shows("id:nest-memory-title")).toBe(true);
  expect(app.shows("id:nest-memory-close")).toBe(true);
  expect(app.shows("id:nest-memory-enabled")).toBe(true);
  await app.press("id:nest-memory-close");
  await app.waitUntil(() => app.shows("id:nest-memory-view") === false);
});

test("桌面审计页：顶栏标题 / 关闭按钮 / 底部清空操作", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: mainParams(), handlers: backend.handlers },
  });
  await app.press("id:nest-open-audit");
  await app.waitFor("id:nest-audit-view");
  expect(app.shows("id:nest-audit-title")).toBe(true);
  expect(app.shows("id:nest-audit-close")).toBe(true);
  expect(app.shows("id:nest-audit-clear")).toBe(true);
});

test("桌面设置抽屉：供应商分区与分享二维码入口", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...DESKTOP_VIEW,
    host: { params: mainParams(), handlers: backend.handlers },
  });
  await app.press("id:nest-open-settings");
  await app.waitFor("id:nest-settings-layer");
  expect(app.shows("id:nest-settings")).toBe(true);
  expect(app.shows("id:nest-provider-share")).toBe(true);
  expect(app.shows("id:nest-provider-share-create")).toBe(true);
});
