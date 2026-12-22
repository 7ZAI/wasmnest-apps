# Auth Center（NSH 版）

`com.wasmnest.auth-center` 是本机入站连接的唯一裁决者。页面只读呈现：就位三态、
声明的认证方式及可用性、接入应用运行态与入场密钥代次（只展示代次号 `g<n>`，不展示密钥材料）。

Rust wasm 后端（`desktop/rust/`）继续提供 `auth-center.*` 命令面与互调 api；前端从 Vue +
`mountApp(root, env)` 迁移为 NSH TSX `bundle.js`，通过闭合 `host.call` 访问 `app.invoke` 与
`host.plugin_list_loaded`。

## 目录

| 路径 | 内容 |
| --- | --- |
| `shared/AuthCenterApp.tsx` | 根组件与状态 / 方法 / 接入应用 / 密钥四张卡片 |
| `shared/store.ts` | 取数与动作（状态、宿主清单、密钥代次 / 轮换） |
| `shared/consumers.ts` | 消费方声明与宿主运行态映射（兼容 NSH `PluginState` 与旧形状） |
| `shared/i18n/` | zh-CN / en 文案与 `{param}` 翻译器 |
| `shared/ui/` | 应用自有 styled 控件层（Card / Button / Tag / StateTag / ErrorNotice…） |
| `desktop/App.tsx`、`nsh.json`、`theme.json`、`plugin.json` | NSH 入口、清单与主题 |
| `DESIGN.md` | 设计系统与动效清单 |

## 构建与测试

```sh
cd servers/auth-center/desktop
nsh check && nsh test
node scripts/build.js   # 产出 .build/plugins/com.wasmnest.auth-center/{bundle.js,plugin.json,icon.svg,wasm}
cargo test --offline --manifest-path rust/Cargo.toml
```

## 已知差异 / 缺口

- 旧 `mountPreview` 预览面已随 NSH 宿主契约退役，不再提供多任务卡片自绘预览。
- 接入应用清单仍为声明式登记（`shared/consumers.ts`）；宿主清单读不到时消费方显式显示「状态读不到」。
- 真实宿主窗口已目验（明 / 暗 × 1440×900 / 1280×800 / 390×844；截图与索引见 `.scratch/2026-12-21-ui-parity/shots/auth-center/`，2026-12-21 逐屏对照 Tauri 基线）；Tauri 宿主窗口实跑待 G1 统一补证。
