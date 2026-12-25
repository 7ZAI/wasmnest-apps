# Monitor（NSH 版）

`com.wasmnest.monitor` 是只读运行监控服务：读取宿主 `monitor.snapshot` 指标、合并
`host.plugin_list_loaded` 清单，并展示平台总览、宿主进程、wasm 台账 / 详情与阈值预警。

桌面与移动端共享同一份 NSH TSX 界面（`shared/`），各自只保留 `App.tsx` 入口、`nsh.json`
与 `theme.json`。Rust wasm 后端（`rust/`）提供 `monitor.snapshot` / `monitor.notify` 命令。

## 目录

| 路径 | 内容 |
| --- | --- |
| `shared/MonitorApp.tsx` | 根组件（桌面 / 移动共用，按 `platform.desktop` 与窗口宽度响应） |
| `shared/store.ts` | 1s 单飞轮询、结构复用（未变化行 / 段保持对象身份）、宿主清单合并、预警引擎调度、KV 设置 |
| `shared/format.ts` / `platform.ts` / `process.ts` / `alerts.ts` / `signal.ts` | 纯函数层（快照校验、聚合、进程段解析、预警判据、调用速率图几何） |
| `shared/i18n/` | zh-CN / en 文案与轻量翻译器（`{name}` 插值） |
| `shared/ui/` | 应用自有 styled 组件层（Button / Card / Tabs / Switch / NumberField / Disclosure / Meter / EmptyState…） |
| `shared/components/` | Hero、RuntimeSignal（Canvas）、PlatformOverview、HostProcessPanel、SystemPanel、PluginInspector、LedgerSection、AlertsSection |
| `shared/__tests__/fixtures.ts` | 共享测试夹具（NSH 宿主清单形状 + 指标快照） |
| `desktop/` / `mobile/` | 端入口（`App.tsx`）、`nsh.json`、`theme.json`、`plugin.json`、Rust crate 与构建脚本 |
| `DESIGN.md` | 设计系统与动效清单 |
| `shared/nsh-sdk`（仓根 `shared/nsh-sdk/`） | apps 侧 NSH HostBridge（`nsh-ui/1` 闭合 `host.call` 契约） |

## 构建与测试

```sh
# 类型检查 / 无头测试（桌面与移动）
cd servers/monitor/desktop && nsh check && nsh test
cd servers/monitor/mobile && nsh check && nsh test

# 构建插件产物（bundle.js + plugin.json + icon.svg + wasm，默认写 .build/plugins/com.wasmnest.monitor/）
cd servers/monitor/desktop && node scripts/build.js
cd servers/monitor/mobile && node scripts/build.js

# 仓库编排（双端）
node scripts/run-apps.mjs test:run --only=servers/monitor
```

NSH 界面构建只需要 `nsh` CLI；Rust 后端使用 pinned nightly 工具链（`wasm32-wasip3`）与已发布
`wasmnest-plugin-api(-mobile) =0.0.5`。产物 `plugin.json` 声明 `ui: { contract: "nsh-ui/1", entry: "bundle.js" }`，
`wasmHash` 只在产物目录注入，源 `plugin.json` 不携带。

## 与旧 WebView/Tauri 版本的差异

- 界面由 Vue + `mountApp(root, env)` 改为 NSH TSX `bundle.js`，通过 `host.call` 访问
  `app.invoke` / `app.storage.*` / `host.plugin_list_loaded` / `app.backResult` / `route`。
- 宿主清单兼容 NSH `PluginInfo`（`service` / `has_backend` / `state: "active" | "needs_approval" | "enabled" | "disabled"`）
  与旧 `kind` / `pluginType` 形状；无指标但异常的服务仍进入台账并标注「指标不可用」。
- 移动端补齐 `storage` / `notify` 权限，与桌面共享预警设置与通知能力。
- **已知缺口**：旧版「提供方自定义监控面板」依赖宿主 DOM 中介装载 `mountMonitorPanel`；NSH 宿主目前没有对应的
  `host.call` 装载契约，因此监控页不再渲染提供方面板页签（宿主侧已有 `SurfaceKind::MonitorPanel` 定义但未接装载 API）。
  2026-12-22 已完成真实桌面宿主 1440/1280/390 明暗截图核对（见 `DESIGN.md` 与 `.scratch/2026-12-21-ui-parity/shots/monitor/INDEX.md`）；Tauri 宿主窗口实跑待 G1，移动真机受 H7 阻塞。
