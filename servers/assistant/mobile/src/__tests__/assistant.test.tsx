/**
 * Nest 助手移动端 NSH 无头测试
 *
 * 移动端点与桌面同一份 bundle：`platform.desktop=false` 时不渲染附件/语音入口；
 * 设置抽屉保留分享链接粘贴导入（H4 扫码能力缺口下显性标注暂不可用）；设置面板
 * 贡献面只走 app.invoke / storage；overlay 面零 host 调用。
 */
import { expect, open, test } from "nsh/test";
import { encodeProviderShare } from "../../../shared/provider-share";
import {
  invokeCalls,
  lastInvoke,
  makeBackend,
  surfaceParams,
} from "./backend";

const PHONE = { width: 390, height: 844, platform: "ios" as const };

test("移动端：主面无附件/语音入口，粘贴导入供应商成功", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...PHONE,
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
  const importCall = lastInvoke(backend.calls, "assistant.providers-upsert")!;
  expect(importCall.data.args?.baseUrl).toBe("https://api.example.com/v1");
  await app.waitFor("id:nest-provider-imported");
});

test("移动端：设置面板与 overlay 贡献面调用面受窄白名单约束", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...PHONE,
    host: { params: surfaceParams("settings_panel"), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-settings-panel");
  await app.waitUntil(() => app.shows("id:nest-provider-item"));
  for (const call of backend.calls) {
    expect(["app.invoke", "app.storage.get", "app.storage.set", "route"].includes(call.name)).toBe(true);
  }
});

test("移动端：overlay 面只渲染球体，零 host 调用", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...PHONE,
    host: { params: surfaceParams("overlay"), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-global-overlay");
  expect(backend.calls.length).toBe(0);
});
test("移动端：窄屏顶栏菜单按钮与抽屉遮罩", async () => {
  const backend = makeBackend();
  const app = await open("../../App.tsx", {
    ...PHONE,
    host: { params: surfaceParams("main"), handlers: backend.handlers },
  });
  await app.waitFor("id:nest-composer-input");
  expect(app.shows("id:nest-sidebar-toggle")).toBe(true);
  expect(app.shows("id:nest-sidebar")).toBe(false);
  await app.press("id:nest-sidebar-toggle");
  await app.waitFor("id:nest-sidebar");
  expect(app.shows("id:nest-sidebar-scrim")).toBe(true);
  expect(app.shows("id:nest-open-settings")).toBe(true);
});
