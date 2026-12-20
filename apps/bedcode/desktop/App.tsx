import { cleanup, mount } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { AppShell } from "../shared/AppShell";
import { createBedcodeStore } from "../shared/store";

/**
 * BedCode 桌面入口：创建根 store（路由 / 主题 / i18n / 服务状态）并渲染工作台外壳。
 */
export function BedcodeApp() {
  const bridge = createHostBridge();
  const store = createBedcodeStore(bridge);
  cleanup(() => store.dispose());
  queueMicrotask(() => {
    void store.loadPalette();
    void store.loadLinkCrypto();
  });
  return <AppShell store={store} />;
}

mount(BedcodeApp);