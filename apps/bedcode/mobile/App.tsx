import { cleanup, mount } from "nsh";
import { createHostBridge } from "../../../shared/nsh-sdk/index";
import { AppShell } from "../shared/AppShell";
import { createBedcodeStore } from "../shared/store";

/**
 * BedCode 移动入口：与桌面同构（同 store / 同外壳，布局按 platform 切移动形态）。
 */
export function BedcodeMobileApp() {
  const bridge = createHostBridge();
  const store = createBedcodeStore(bridge);
  cleanup(() => store.dispose());
  queueMicrotask(() => {
    void store.loadPalette();
    void store.loadLinkCrypto();
  });
  return <AppShell store={store} />;
}

mount(BedcodeMobileApp);