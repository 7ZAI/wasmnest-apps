# NSH 应用层迁移 M0 findings（基础准备）

> 日期：2026-12-19
> 认领：CodeArts 会话（计划认领表 M0）；M1–M7 由并行会话实施
> 关联计划：`docs/plans/2026-12-19-nsh-apps-migration.md`
> 结论：M0 完成（SDK 封装、Rust SDK 依赖切换、组件与宿主能力探针、findings）；A2 / A3 / A8 / A9 仍受平台前置阻塞，已按 A1–A15 逐项给出结论与处理口径。

---

## 1. 交付物与实跑结果

### 1.1 `shared/nsh-sdk` 类型化封装（additive）

在既有 `HostBridge` 上新增（不改旧方法行为）：

- 类型：`LinkCryptoMode` / `LinkCryptoPolicy` / `AppUpdateCheck` / `HostPluginInfo` / `SaveFileRequest` / `SaveFileResult`。
- 方法：`linkCryptoGet` / `linkCryptoSet` / `checkForUpdate` / `appsList` / `appsInvoke` / `appsOpen` / `clipboardWrite` / `openExternalUrl` / `saveFile` / `pluginListLoaded` / `getAppSettings`。

参数形状与平台 `wasmnest-desktop/crates/host-core/src/channel.rs`、`core.rs` 对齐：

| `host.call` 名 | 参数 | 返回 |
| --- | --- | --- |
| `app.linkCrypto.get` | `{}` | `{ app_id, mode, allow_plaintext_fallback }` |
| `app.linkCrypto.set` | `{ mode, allow_plaintext_fallback }` | 同上；`required` 不允许明文回退 |
| `app.update.check` | `{}` | `{ app_id, available, current_version, latest_version }`；manifest 需 `updates:check` |
| `apps.list` | `{}` | `PluginInfo[]`；manifest 需 `apps:control` |
| `apps.invoke` | `{ appId, command, args }` | 目标命令结果 |
| `apps.open` | `{ appId }` | `{ ok, app_id }` |
| `host.clipboard_write` | `{ text }` | `{ ok }`；≤ 1 MiB |
| `host.open_external_url` | `{ url }` | `{ ok }`，仅 http/https |
| `host.save_file` | `{ content, title?, defaultName?, filters? }` | `{ saved: true, path }` 或 `{ saved: false }`；≤ 8 MiB |
| `host.plugin_list_loaded` | `{}` | `PluginInfo[]` |
| `host.get_app_settings` | `{}` | 壳设置 |

### 1.2 Rust SDK 依赖切换（10 个端点 / 8 个 crate）

全部由平台仓本地 `path` 依赖切到 crates.io 精确版本 `=0.0.5`（桌面 `wasmnest-plugin-api`、移动 `wasmnest-plugin-api-mobile`），`Cargo.lock` 已更新：

| crate | 依赖 | `cargo test --offline` |
| --- | --- | --- |
| `apps/latency-bench/desktop/rust` | `wasmnest-plugin-api = "=0.0.5"` | 5 passed |
| `apps/lanbitou/desktop/rust` | 同上 | 34 passed |
| `apps/news/rust/plugin`（双端共享） | 同上 | 29 passed |
| `apps/ai-chatbox/desktop/rust` | 同上 | 15 passed |
| `apps/ai-chatbox/mobile/rust` | `wasmnest-plugin-api-mobile = "=0.0.5"` | 17 passed |
| `apps/file-transfer/rust/plugin`（双端共享） | `wasmnest-plugin-api = "=0.0.5"` | 140 passed |
| `apps/bedcode/desktop/rust` | 同上 | 1468 passed / 1 ignored |
| `apps/bedcode/mobile/rust` | `wasmnest-plugin-api-mobile = "=0.0.5"` | 81 passed |

合计 **1789 passed / 1 ignored / 0 failed**。本地 cargo 为独立 fork，native 测试不受 target 目录影响。

### 1.3 工具链与临时探针

- 工具链：`nsh 0.9.0 (24aaed6)`；`nsh test` / `nsh check` / `nsh build` / `nsh run` 可用。
- 探针工程：`.box-agent-scratch/nsh-probe/probe`（临时目录，不随仓库交付）；`nsh test .` → **3 tests passed**；`nsh check .` → **通过（TypeScript 7）**。
- 实测覆盖：
  - `TextView` 以 Markdown 渲染标题、表格与代码块文本（文本面可读 `Title` / `a` / `b` / `1` / `2` / `const x = 1;`）。
  - `Editor` 只读 + `language="rust"` + 行号渲染不崩溃（编辑区为自绘，`app.texts()` 不暴露内容）。
  - `Terminal` 创建、`ref.write("hello\nworld\n")`、`ref.text()` 回读成功；回读内容含 `hello`（VTE 行尾空格填充）。
  - `List` 在给定高度下虚拟化渲染条目（`alpha` / `beta` / `gamma`）。
  - `Canvas` 的 `draw` 回调执行；`Plot` + `Line` 渲染不崩溃。
  - `HostBridge.onPluginEvent("probe:event")` 收到假宿主事件并驱动界面更新。
  - `HostBridge.pluginListLoaded()` / `clipboardWrite()` 以闭协议名落到 `host.call`（假宿主记录 `host.plugin_list_loaded` / `host.clipboard_write`）。

---

## 2. A1–A15 探针结论

| 编号 | 结论 | 证据 / 依据 | 应用迁移处理 |
| --- | --- | --- | --- |
| A1 插件→UI 事件 | **能力已有，应用均未接入**。平台已实现 `contributes.uiEvents` 闭合白名单、`AppEvent::PluginEvent` 与 SDK `onPluginEvent`；探针已验证订阅链路 | `host-core/src/domain.rs`（`Contributions.ui_events`）、`channel.rs::accept_plugin_event`；探针 2 通过；服务层 `assistant` 已有 8 项无头事件测试 | 各 app 按后端实际 `emit` 点声明 `contributes.uiEvents`，TSX 用 `onPluginEvent` 订阅并在 cleanup 释放；真实宿主端到端待补验 |
| A2 多窗口 / bareWindow | **平台未接** | `wasmnest-desktop/IMPLEMENTATION.md` §12 / §100 / §101：`terminal-*` / bareWindow 未实现 | bedcode 独立终端窗口首期不可用，主面内终端面板 / 分屏 + 入口显性提示 |
| A3 系统通知 | **宿主端口有、插件能力域未装配**。`HostPorts::notify` 存在且桌面 `NshPorts` 用 `notify-send`；`host-real` 未见 `notify_show` 能力域装配 | `host-core/src/ports.rs`、`wasmnest-desktop/src/ports.rs:123`；`host-real/Cargo.toml` 与 `src/*` 无 notify | 前端不再直调 Tauri 通知；后端命令 + 平台补装配前界面显性标注不可用 |
| A4 文件 / 目录选择 | **桌面已装配**：`host-real/src/lib.rs:318` 装 `HostPortsPlatformPicker`，`pick_files` / `pick_folders` 走平台对话框；移动端 `Unavailable` | `host-real/src/platform_picker.rs`；`wasmnest-mobile/IMPLEMENTATION.md` 已知缺口 2 | 桌面选目录改后端命令或 `fs:pick`；移动显性提示 |
| A5 相机扫码 | **平台无相机 / 扫码能力**（H4 未变） | `wasmnest-mobile/IMPLEMENTATION.md`；`shared/qr-scanner` 为 Vue + DOM 实现 | 保留粘贴 / 手工输入；扫码入口显式标注不可用 |
| A6 移动宿主能力 | **Android 嵌套 `AppView` 未接**；Android 原生能力（选文件 / 目录、剪贴板、外开 URL）返回 `Unavailable` | `wasmnest-mobile/IMPLEMENTATION.md` 已知缺口 1 / 2 | 移动端做到 `nsh check` / `nsh test` / `pnpm run build`，真机验收标平台前置 |
| A7 移动贡献面与二级页 | **`Contributions` 只解析 `global_entries` / `global_overlay` / `settings_panel` / `monitor_panels` / `ui_events`**；`routes` / `settings` / `configuration` 不在结构内；移动快捷卡片 slots 未接 | `host-core/src/domain.rs:450-464`；`wasmnest-mobile/IMPLEMENTATION.md` §16 / 缺口 4 | 设置 / 二级页改应用主面内自绘 + `reportRoute`；tab / capsule 自绘；slot 记缺口 |
| A8 浏览器渲染抓取 | **未装配**：`host-real` Cargo.toml / 源码无 `wasmnest-server-browser` 依赖或能力域 | `host-real/Cargo.toml` | news 原文快照入口显性禁用并给出原因 |
| A9 PTY / 进程 / 任务 / worker | **未装配**：`host-real` 无 `wasmnest-pty-engine` 或无对应能力域安装文件 | `host-real/Cargo.toml`；`src/*` 仅 audio / http / tunnel / ws / platform-picker 等 | bedcode 终端 / 任务主链路按平台前置登记；未就绪切片不做假实现 |
| A10 剪贴板 / 外链 / 保存文件 | **桌面可用**：`host.clipboard_write` / `host.open_external_url` / `host.save_file` 均在白名单并有实现；移动部分端口 `Unavailable` | `host-core/src/allowlist.rs`、`core.rs`、`ports.rs` | TSX 改 `hostCall`；失败可见；移动显式提示 |
| A11 插件资源 / 图标 URL | **编译期资源导入可用**：`ui.assets` 声明 + `import icon from "./icon.svg"` → `ImageAsset`；启动参数含 `assets` 列表。磁盘任意路径不能直接引用 | `.nsh/types/nsh/assets.d.ts`；`shared/nsh-sdk` 的 `LaunchParams.assets` | 打包进应用的图标用 `Image` + 资源导入；磁盘图标改后端返回数据或退化应用图标 |
| A12 WebView 专有组件替代 | **原生承载齐全**：`nsh/base` 导出 `DiffView` / `Editor` / `Terminal` / `TextView`；`nsh/base/plot` 导出 `Plot` / `Line` / `Bar` / `Pie` 等；`nsh` 导出 `List` / `Canvas` / `Image` | `.nsh/types/nsh/base.d.ts`、`base/plot.d.ts`、`index.d.ts`；探针实测 6 类组件 | 按 app 映射；界面只用 `shared/ui` 组合语义组件，不直接堆裸控件 |
| A13 终端字节语义 / 回滚 / 主题 | `TerminalRef.write(data: string)` 仅字符串；`scrollback` 默认 1000、可显式设 10000；无主题对象 / `letterSpacing` / web-links 字段；固定 ANSI 16 色板 | `base.d.ts:5426-5470` | bedcode 前端按 UTF-8 边界缓冲解码；显式 scrollback 10000；主题 / web-links 按 Q-01 / Q-06 显性收敛 |
| A14 `host.call` 超时与错误信封 | 默认 **30s**（`DEFAULT_CALL_TIMEOUT_MS = 30_000`）；`appInvoke` 支持 `options.timeout`；错误信封只含 code / request_id / params | `host-core/src/channel.rs:17`；`shared/nsh-sdk` `parseHostError` | 长命令显式传 timeout 或两段式轮询；错误经 `describeHostError` 映射文案 |
| A15 验证与 E2E | `nsh test` 无头可用；DOM / Tauri E2E 链不可复用；真实窗口需 `nsh run` / 平台预览宿主（Xvfb） | `nsh 0.9.0 --help`；本文件 §1.3 | 各 app 用 `nsh check` / `nsh test` / `pnpm run build`；真实窗口截图按平台可用性执行并记录缺口 |

---

## 3. NSH 0.9 组件基线核对

| 组件 | 导出位置 | 关键能力 | 已知边界 |
| --- | --- | --- | --- |
| `TextView` | `nsh/base` | Markdown / GFM / 流式（`options.streaming`）/ 代码块语言标签与复制 / 链接 `onLinkPress` / 图片自定义渲染 | HTML 按简单标记渲染，不执行脚本；无 DOM 清洗器依赖 |
| `Editor` | `nsh/base` | 只读 / `language` / 行号 / 折叠 / 搜索 / 跳行 / 装饰 / 块内自定义内容 | 固定 token 色板；主题映射受平台限制 |
| `DiffView` | `nsh/base` | 统一 / 分栏、行内 diff、折叠 | — |
| `Terminal` | `nsh/base` | VTE、回滚、宽字符、IME、bracketed paste、备用屏幕、选择复制、`onResize` / `onTitleChange` / `onBell` | `write` 仅 `string`；固定 ANSI 16 色；无主题对象 / letterSpacing / web-links；`scrollback` 默认 1000 |
| `Plot` | `nsh/base/plot` | Line / Area / Bar / Pie / Cell / Treemap 等、双轴、hover、无障碍属性 | 固定 token 色板；动画需显式 `motion` |
| `List` | `nsh` | 虚拟化、`each` / `keyExtractor` / header / footer / empty / 下拉刷新 / 加载更多 | 需要可测量高度；children 接收 `item()` / `index()` getter，不是值本身；无头测试下需显式高度类 |
| `Canvas` | `nsh` | 2D 上下文、`draw(cx, size)`、动画值 | 无 DOM `<canvas>`；纯 NSH 绘制面 |

---

## 4. bedcode 组件决策 Q-01–Q-08（沿用 spec 推荐默认）

M0 未改变 spec 的推荐默认，M6 实施按以下口径执行（评审仍以 `.codeartsdoer/specs/bedcode_nsh_component_migration/spec.md` 为准）：

1. **Q-01**：终端主题首期收敛内置 ANSI 16 色板，字号可调。
2. **Q-02**：代码主题首期收敛单一内置色板 + 明暗跟随。
3. **Q-03**：接受 NSH 固定 token 色板。
4. **Q-04**：优先推动平台扩展 `nsh/base`（`Terminal.writeBytes`、主题 / web-links），应用侧不自造渲染。
5. **Q-05**：移动端同构迁移，真机验收受 H7 阻塞如实标注。
6. **Q-06**：`Terminal` 无 web-links 时首期不提供可点击链接并显性说明。
7. **Q-07**：前端 UTF-8 边界缓冲解码 + 中期推动平台 `writeBytes`。
8. **Q-08**：高亮上限沿用 200k，按 `Editor` 预算实测可上调并记录。

---

## 5. 待补验 / 阻塞项

1. **A2 多窗口**：平台未接，bedcode 独立终端窗口待平台契约。
2. **A3 通知**：`host-real` 未装配 `notify_show` 能力域，应用后端通知命令不可用前界面显性标注。
3. **A8 browser**：`host-real` 未装配 browser 能力域，news 原文快照不可用。
4. **A9 PTY / 进程 / 任务 / worker**：`host-real` 未装配，bedcode 终端 / 任务主链路待平台前置。
5. **A5 / A6 / A7 移动**：相机扫码、Android 嵌套 `AppView`、移动原生能力与 slot 均受平台前置；移动端只声明 `nsh check` / `nsh test` / `pnpm run build` 通过，不冒充真机验收。
6. **真实宿主端到端**：`contributes.uiEvents` 经真实 HttpEventSink → AppView → TSX 的链路、真实窗口明暗 / reduced-motion 截图均未在 M0 执行；各 app 收口时按平台 `nsh run` / Xvfb 可用性补验。
7. **SDK 独立单测**：`shared/nsh-sdk` 自身不是 app 工程，`nsh test` 需 app 上下文；探针已覆盖新增方法，正式回归由各 app 测试工程（import 该 SDK）承担。