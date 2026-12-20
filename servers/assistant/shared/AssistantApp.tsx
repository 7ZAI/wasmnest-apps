/**
 * Nest 助手 NSH 根组件：按宿主启动参数 `surface` 渲染独立界面
 *
 * - `main`：整页对话（桌面 / 移动共享）
 * - `settings_panel`：宿主设置 → 应用设置面板（贡献面窄白名单）
 * - `overlay`：全局悬浮球（贡献面窄白名单）
 */
import { platform } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { createAssistantEnv } from "./env";
import { createChatStore } from "./store";
import { createSettingsStore } from "./settings-store";
import { ChatScreen } from "./components/ChatScreen";
import { SettingsPanel } from "./components/SettingsPanel";
import { OverlayBall } from "./components/OverlayBall";

export function AssistantApp() {
  const bridge = createHostBridge();
  const surface = bridge.params.surface;
  const desktop = platform.desktop;
  const log = (level: "info" | "warn" | "error", message: string) => {
    if (level === "error") console.error(`[nest] ${message}`);
    else console.warn(`[nest] ${message}`);
  };

  if (surface === "overlay") {
    return <OverlayBall />;
  }

  const env = createAssistantEnv(bridge);
  if (surface === "settings_panel") {
    const store = createSettingsStore({ env, locale: bridge.params.locale, log });
    bridge.onLocaleChange((next) => store.setLocale(next));
    return (
      <SettingsPanel
        bridge={bridge}
        store={store}
        platform={desktop ? "desktop" : "mobile"}
      />
    );
  }

  const store = createChatStore({
    env,
    locale: bridge.params.locale,
    platform: desktop ? "desktop" : "mobile",
    features: { voice: desktop, attachments: desktop },
    log,
  });
  bridge.onLocaleChange((next) => store.setLocale(next));
  bridge.reportRoute("/");
  void store.start();
  return (
    <ChatScreen
      bridge={bridge}
      store={store}
      platform={desktop ? "desktop" : "mobile"}
    />
  );
}
