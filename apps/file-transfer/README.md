# File Transfer（`com.wasmnest.file-transfer`）

内网文件传输：mDNS / 中继发现、首连确认、共享目录浏览、双向传输、暂停 / 恢复 / 重试 / 取消、接收策略与超时、历史、可信对端与穿透配置展示。桌面端与移动端前端均为 **NSH TSX**，共享界面 / signal store / 纯逻辑位于 `shared/`，双端加载同一份 Rust wasm 产物（`rust/plugin`，共享业务核 `rust/core`）。

## 端点与产物

| 端 | 入口 | 说明 | 产物 |
| --- | --- | --- | --- |
| 桌面 | `desktop/App.tsx` + `desktop/nsh.json` | 双栏工作台（顶栏 + 共享目录浏览 + 可收起传输队列 + 设置覆盖层） | `desktop/.build/plugins/com.wasmnest.file-transfer/{bundle.js,plugin.json,icon.svg,wasmnest_plugin_file_transfer.wasm}` |
| 移动 | `mobile/App.tsx` + `mobile/nsh.json` | 主面内三页签（探索连接 / 浏览 / 传输）+ 底部行动条 + 主面内自绘设置页 | `mobile/.build/plugins/com.wasmnest.file-transfer/{...}`（同一 wasm） |

`plugin.json` 已移除旧 `main` / `contributes.settings` / `contributes.routes`，补充 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }` 与 12 个 `contributes.uiEvents` 主题。双端 `capabilities.host` 为 `app.invoke` / `app.backResult` / `route` / `host.clipboard_write`，桌面另含 `app.update.check`。

## 功能

- 设备发现与连接：mDNS `mdns-found` / `mdns-lost`、中继会合 `relay-devices`、`connection-changed`；设备缓存 TTL / 快照持久化 / 多地址候选；内网 / 外网显式拨号、断开、设活跃、移除远程设备、直达发送。
- 共享目录与浏览：桌面本地目录挂载、移动 SAF 树；两级浏览（共享根 → 根内目录）、面包屑、文件勾选全选、下载所选。
- 传输队列：发送 / 接收任务、排队下载、暂停 / 恢复 / 全部恢复 / 取消 / 重试、历史清空确认、失败原因 i18n 归一化；历史下载可打开所在文件夹。
- 接收：`batches-changed` 批请求弹窗（倒计时、接受全部 / 拒绝全部）、接收中任务、接收 toast（批 / 逐文件合并）。
- 设置：共享目录、下载目录、接收策略（ask / accept / reject）、同意超时、并发 1–8、中继开关与提示阈值、加密固定开启；我的设备、穿透配置只读展示 / 来源、可信对端撤销、版本更新检查（桌面）。
- 安全：首连确认队列（30 秒倒计时、指纹复制）；`host.clipboard_write` 失败可见；穿透配置二维码桌面用纯 TS 矩阵 + `nsh` `Canvas` 绘制，移动端粘贴导入，扫码入口显式标注暂不可用。
- 生命周期：清理事件 / 定时器 / 倒计时；返回键逐层消费（中继提示 / 历史确认 → 设置 → 设备面板 → 队列 → 目录 → 移动回到探索连接 → 交平台）。

## 本地逻辑布局

| 路径 | 职责 |
| --- | --- |
| `shared/store.ts` | 单一 signal store：设置、设备、目录、任务 / 接收 / 历史、同意、可信对端、更新 |
| `shared/deviceState.ts` | 发现载荷解析、TTL 清扫、中继合并、设备行派生与拨号失败分类 |
| `shared/mappers.ts` | wire → 视图模型归一化（任务 / 批 / 接收 / 历史 / 设置 / 设备 / 可信） |
| `shared/taskReason.ts` `shared/format.ts` `shared/errors.ts` | 原因、字节 / 时间格式化、错误信封与分类 |
| `shared/pairingLink.ts` `shared/qr.ts` | 设备 / 穿透分享载荷解析与生成、纯 TS 二维码矩阵 |
| `shared/FileTransferApp.tsx` `shared/components/*` `shared/ui/` | 双端界面、自有 UI 层与弹窗 / 设置 / 队列 / 目录 / 设备组件 |
| `rust/core` `rust/plugin` | 双端共享业务核与 wasm 命令面（保持既有行为，未改契约） |

## 开发与验证

```sh
cd apps/file-transfer/desktop && nsh check && nsh test && node scripts/build.js
cd apps/file-transfer/mobile  && nsh check && nsh test && node scripts/build.js
cargo test --offline --manifest-path apps/file-transfer/rust/core/Cargo.toml
cargo test --offline --manifest-path apps/file-transfer/rust/plugin/Cargo.toml
```

已跑结果：桌面 `nsh check` 通过、`nsh test` **10 passed**、`node scripts/build.js` 通过；移动 `nsh check` 通过、`nsh test` **9 passed**、`node scripts/build.js` 通过；两处 wasm hash 一致；Rust core **105 passed**、plugin **140 passed**。

## 已知缺口

- 系统通知（A3）：当前宿主无可用通知链路，改用应用内批请求弹窗 / 接收 toast，不伪造通知。
- 移动扫码（A5 / H4）：宿主无相机能力，扫码不可用并显式提示；保留粘贴穿透配置导入。
- 移动贡献面（A7）：设置 / 二级页全部在主面内自绘并 `reportRoute`，不再依赖宿主 `routes` / `settings`。
- 真实宿主窗口视觉与移动真机验收（A6 / H7）受平台能力限制待补验；无头测试覆盖首屏、事件流、批确认 / 同意、设置保存、返回键逐层消费。
- 旧 Tauri / Vue / Vite / Vitest / qrcode / html5-qrcode 前端链与旧 E2E 链路均已删除。
