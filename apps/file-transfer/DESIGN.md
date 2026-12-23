# File Transfer NSH 设计说明（桌面 + 移动）

## 设计系统

- 语义色全部来自 `theme.json`（浅色 / 深色两套）：`background` / `foreground` / `card` / `muted` / `primary` / `accent` / `border` / `destructive` / `success` / `warning` / `info` 及对应 `*-ink`。组件不写裸色值；二维码黑白色块属于数据展示。
- 半径消费 `rounded-(--radius)`，间距使用 0.5 / 1 / 1.5 / 2 / 3 / 4 的 4px 栅格；数字使用等宽/表格数字（进度、并发、超时）。
- 字体：默认语义 `font-sans`，指纹与地址使用小号等宽视觉（分块 / 截断展示）。
- 控件全部经自有 `shared/ui/` 包装 `nsh/base`：`Button`（primary / secondary / ghost / danger，sm / md / lg，支持 selected / busy / disabled）、`Segmented`（接收策略 / 队列筛选 / 中继开关）、`Stepper`（并发 / 超时）、`TextField`、`Modal`、`ConfirmDialog`、`ProgressBar`、`Tag`、`Notice`、`EmptyState`。图标使用几何 View 绘制，不使用字符或 emoji 充当图标。
- 键盘 / 无障碍：所有按钮可聚焦，`accessibilityLabel`、`role="dialog"`、`role="tablist"` / `tab`、`role="button"`、`aria-live` 语义由 `nsh/base` 或自有组件补齐；移动端操作最小高度 40–44px，底部导航与安全区（`safeArea()`）适配。

## 双端布局

- **桌面**：顶栏（对端 pill：状态点 + 名称 + 状态；附近设备开关带连接数；上传 / 下载所选 / 刷新 / 队列 / 设置带线性图标）+ 左栏远端共享目录浏览器（面包屑 + 表头「名称 / 大小 / 修改时间」+ 复选框列 + 按扩展名着色的文件类型图标 + 行选中高亮 + 空态图标卡）+ 右栏可收起传输队列（全部 / 正在发送 / 正在接收 / 历史，任务行带上传/下载方向徽章）+ 设置覆盖层；首连确认与批请求为全局弹窗。
- **移动**：`AppHeader`（当前页标题）+ 主面内三页签（探索连接 / 浏览 / 传输，横滑切换，扫描时显示同心圆雷达）+ `SummaryBar`（浏览勾选 → 取消选择 + 批量下载；有活跃传输 → 总体进度，整条可点回传输页；空闲整条不渲染）+ 常驻整宽发送条 + `BottomNav`（探索 / 浏览 / 传输 / 设置四图标项，带角标与 ≥44pt 触控）。设置改主面内自绘二级页并 `reportRoute('/settings')`，不再声明 `contributes.settings` / `contributes.routes`。

## 动效清单（Motion inventory）

| 变化 | 工具 / 时长 | 说明 |
| --- | --- | --- |
| 按钮 hover / pressed | `transition-colors 150ms ease-out`、选中 `/ 可用态 active:scale-95` | 减弱动效下关闭过渡 |
| 列表出现 / 行变化 | `nsh` `List` 原生单元格复用；无每行自建 signal | 设备 / 目录 / 任务 / 历史均虚拟化 |
| 进度条 | `ProgressBar` 宽度按百分比更新，300ms 内自然刷新 | 高频快照在 store 内整表替换，避免逐条重绘 |
| 弹窗出现 | 绝对定位遮罩 + 卡片（即时呈现） | 倒计时每秒刷新由 store tick 驱动 |
| 队列 / 设置页切换 | 主面内条件渲染；移动底部导航选中态立即切换 | 无整页重排动画，避免无 GPU 环境下闪烁 |
| 提示 toast | 2.8s 自动消失；接收 toast 批量 5s / 逐文件 3s 合并 | 移动端 toast 上移避免遮挡底部导航 |

## 状态与数据流

- `shared/store.ts`：单一 signal store；`HostBridge.appInvoke` 访问 38 / 36 条业务命令；`onPluginEvent` 订阅 12 个 `plugin:file-transfer:*` 主题（`tasks-changed` / `batches-changed` / `receiving-changed` / `history-changed` / `queued-pulls-changed` / `peer-cancelled` / `toast` / `mdns-found` / `mdns-lost` / `relay-devices` / `consent-requested` / `connection-changed`）。后端没有 `peer-connected` / `peer-disconnected` 的插件事件 emit 点，因此不声明、不订阅。
- 纯逻辑：`deviceState.ts`（发现 / 合并 / TTL / 拨号失败分类）、`mappers.ts`（wire → 视图模型）、`format.ts`、`taskReason.ts`、`pairingLink.ts`（设备连接串 + 穿透配置分享）、`qr.ts`（纯 TS 二维码矩阵）。
- 设置：共享目录（桌面多选目录 / 移动 SAF）、下载目录、接收策略与同意超时、并发 1–8、中继开关与提示阈值、加密固定开启只读；所有写入经 `file-transfer.set-settings`。
- 生命周期：`cleanup` 释放事件订阅、快照防抖定时器、批次 / toast / 同意倒计时；`onActiveChange(false)` 清理 toast 定时器。

## 平台能力与缺口

- **通知（A3）**：当前 NSH 宿主未装配可用通知能力；接收批到达到时以应用内全局批请求弹窗 + 接收中 toast 呈现，不调用系统通知、不伪造成功。
- **移动扫码（A5 / H4）**：宿主无相机 / 扫码能力；移动设置页显式标注「相机扫码暂不可用」，保留粘贴 `wasmnest://relay-config/...` 文本导入；桌面设置页可使用纯 TS 矩阵 + `nsh` `Canvas` 绘制穿透配置二维码并通过 `host.clipboard_write` 复制。
- **移动贡献面（A7）**：`contributes.settings` / `contributes.routes` 已移除；设置页在主面内自绘，`reportRoute` 上报 `/devices` `/browse` `/transfers` `/settings`。
- **打开文件夹**：桌面 `file-transfer.reveal-in-dir` 走宿主平台原语；移动端该命令显式 unsupported，界面给出失败提示（不静默）。
- **二维码粘贴导入**：`import-relay-config`（source=qr）仅写本机 relay 地址 / 空间码，不改接收策略 / 中继开关。
- **真机 / 真宿主验收**：本环境仅完成双端 `nsh check` / `nsh test` / `node scripts/build.js` / Rust native 测试；Android 嵌套 `AppView` 真机与真实宿主窗口视觉核对（明暗 / reduced-motion）仍为待补验项。
## 逐屏对齐验证记录（2026-12-22，NSH vs Tauri 基线）

> 对齐口径：按 Tauri worktree `apps/file-transfer/{desktop,mobile}/src/{styles.css,components/*.vue}` 的尺寸 / 间距 / 字号 / 圆角 / 颜色语义逐屏核对，颜色改绑本 app `theme.json` 语义 token（新增 `radius-card` / `radius-tag` / `radius-button` / `radius-nav`）。Tauri 基线为蓝调主题，本仓统一暖中性主题，故仅对齐语义（primary/success/warning/info/danger）与版式，不照搬其蓝色 hex。

| 端点 | 屏 / 区块 | 结论 | 说明 |
| --- | --- | --- | --- |
| 桌面 | 顶栏 pill + 按钮组 | 差异已修 | 对端 pill（状态圆点 + 名称省略 + 状态文案）；设备开关带连接数；上传/下载/刷新/队列/设置按钮加线性图标（几何 View），下载为主操作；保持 `ft-peer-status` 等 testID |
| 桌面 | 共享目录浏览器 | 差异已修 | 由卡片列表改为类表格布局：面包屑 + 固定表头（名称/大小/修改时间）+ 复选框列（含全选/半选）+ 文件类型图标 + 目录 `—` + 行选中 `accent` 高亮；空态改为大图标卡（`EmptyState` icon） |
| 桌面 | 文件类型图标 | 差异已修 | 新增 `components/FileTypeIcon.tsx`，按扩展名分支（音频/视频/图片/PDF/文档/表格/演示/压缩/代码/安装包/光盘/目录/通用），几何 View 绘制、语义色着色，无 emoji/字符 |
| 桌面 | 传输队列页签与任务行 | 差异已修 | 保留全部/发送/接收/历史页签；任务/接收/历史行加方向徽章（上传↑/下载↓），进度条与 meta/操作保持 |
| 桌面 | 设置分组 | 已对齐 | 共享目录 / 下载目录 / 接收策略+超时 / 并发 / 我的设备 / 中继配置 / 中继开关+阈值 / 加密 / 二维码分享+导入 / 可信对端，均 `Section` 卡片分组 |
| 桌面 | 首连 / 批请求 / consent / 确认弹窗 | 已对齐 | `Modal` + 倒计时 + 同意/拒绝按钮；指纹分块与复制；清空历史/撤销/中继提示走 `ConfirmDialog` |
| 移动 | AppHeader | 差异已修 | 仅标题（`text-xl` 粗体），连接状态与操作移到对应页 / 行动条，贴合 Tauri `AppHeader` |
| 移动 | 三页签 + 底栏 | 差异已修 | `BottomNav` 四图标项（探索/浏览/传输/设置）+ 角标，≥44pt，`ft-tab-*` / `mobile-ft-settings` testID 保持；横滑切页逻辑不变 |
| 移动 | SummaryBar | 差异已修 | 勾选态：取消选择 + 批量下载（`mobile-ft-download`）；活跃态：呼吸点 + 总体进度 + 速率，整条点回传输页；空闲不渲染 |
| 移动 | TaskCard | 差异已修 | 复用共享任务行，新增方向徽章与进度/状态；移动卡片样式 |
| 移动 | ScanRadar | 差异已修 | 扫描中显示同心圆刻度环 + 脉冲，替代单圆脉冲 |
| 移动 | EmptyState | 差异已修 | 大图标卡（`EmptyState` icon）+ 标题/说明居中 |
| 移动 | 设置二级页 | 已对齐 | 与桌面共用 `SettingsPanel` 全页；`reportRoute('/settings')` 与返回键消费不变 |

**验证命令与结果（本机实跑，2026-12-22）**

- `cd apps/file-transfer/desktop && nsh check` → 通过（exit 0）。
- `cd apps/file-transfer/desktop && nsh test` → 11 tests passed / 0 failed（原 10 项 + 新增「桌面表格布局 / 文件图标 / 队列页签 @1280 宽」1 项）。
- `cd apps/file-transfer/desktop && node scripts/build.js` → Build complete，wasmHash `192e6884…34ae`。
- `cd apps/file-transfer/mobile && nsh check` → 通过（exit 0）。
- `cd apps/file-transfer/mobile && nsh test` → 13 tests passed / 0 failed（新增表格表头/文件图标/清理按钮/雷达空态断言）。
- `cd apps/file-transfer/mobile && node scripts/build.js` → Build complete，wasmHash `192e6884…34ae`（与桌面同 hash，不回归）。
- 应用仓根 `npx @biomejs/biome@2.6.11 lint apps/file-transfer` → 0 error（19 warning 均为既有 `store.ts` 可选链等，非本次改动文件）。

**遗留差异 / 平台阻塞（不伪造）**

- A3 系统通知：仍无宿主通知能力，接收以应用内批请求弹窗 + toast 呈现，未调用系统通知。
- H4 移动扫码：宿主无相机/扫码，移动设置页显式标注不可用，仅保留文本粘贴导入。
- 移动打开目录 / Android 全文件权限：`reveal-in-dir` 移动端显式 unsupported，界面给出失败提示。
- 真实宿主窗口与 Tauri 基线已于 2026-12-22 补证（见下方「G1 补证」节）；Android 真机仍受 H7 平台前置阻塞。
- 设备面板（桌面/移动）仍为共享卡片列表，未按 Tauri `PeerDevicesPanel` / `DevicesTab` 的「已连接/附近」分组再细分（属可选增强，视觉已一致）。

## G1 补证：Tauri 基线 + NSH 真实宿主（2026-12-22）

- **Tauri 基线**：`tauri-version/apps/file-transfer/desktop` 的 `pnpm run build:frontend` 产出旧挂载包，经临时预览页
  `.scratch/2026-12-21-ui-parity/preview/tauri-file-transfer.html`（mock `AppMountEnv` + Tauri event 桥：
  mDNS 2 台设备 / connection-changed / 任务、接收、历史 / 设置 / 可信对端 / my-device / 远端目录）实跑截图：
  1440×900 明暗、1280×800 明、队列（全部 / 历史）、设置覆盖层、附近设备面板、首连确认弹窗、无共享根空态，共 9 张；
  索引与 Tauri 源组件 ↔ NSH testID 对照见 `.scratch/2026-12-21-ui-parity/shots/file-transfer/INDEX.md`。
- **NSH 真实宿主**：`node scripts/nsh-host-integration.mjs --only=file-transfer` **PASS 1/1**（10909ms；
  `open → load-appview → render`，现场 `shots/file-transfer/host-int/`）；隔离 XDG 独立宿主补拍
  `host-1280x800-light.png` / `host-1440x900-dark.png`（隔离环境无共享根，按空态渲染，不是回归）。
- **结论**：Tauri 基线明暗与关键二级面已与 NSH 逐屏对照，无新增版式差异；A3 / H4 平台阻塞与移动真机 H7 保持显式记录。
