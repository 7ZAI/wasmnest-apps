# File Transfer NSH 设计说明（桌面 + 移动）

## 设计系统

- 语义色全部来自 `theme.json`（浅色 / 深色两套）：`background` / `foreground` / `card` / `muted` / `primary` / `accent` / `border` / `destructive` / `success` / `warning` / `info` 及对应 `*-ink`。组件不写裸色值；二维码黑白色块属于数据展示。
- 半径消费 `rounded-(--radius)`，间距使用 0.5 / 1 / 1.5 / 2 / 3 / 4 的 4px 栅格；数字使用等宽/表格数字（进度、并发、超时）。
- 字体：默认语义 `font-sans`，指纹与地址使用小号等宽视觉（分块 / 截断展示）。
- 控件全部经自有 `shared/ui.tsx` 包装 `nsh/base`：`Button`（primary / secondary / ghost / danger，sm / md / lg，支持 selected / busy / disabled）、`Segmented`（接收策略 / 队列筛选 / 中继开关）、`Stepper`（并发 / 超时）、`TextField`、`Modal`、`ConfirmDialog`、`ProgressBar`、`Tag`、`Notice`、`EmptyState`。图标使用几何 View 绘制，不使用字符或 emoji 充当图标。
- 键盘 / 无障碍：所有按钮可聚焦，`accessibilityLabel`、`role="dialog"`、`role="tablist"` / `tab`、`role="button"`、`aria-live` 语义由 `nsh/base` 或自有组件补齐；移动端操作最小高度 40–44px，底部导航与安全区（`safeArea()`）适配。

## 双端布局

- **桌面**：顶栏（连接状态 pill、附近设备开关、上传、下载所选、刷新、队列开关、设置）+ 左栏远端共享目录浏览器 + 右栏可收起传输队列（全部 / 正在发送 / 正在接收 / 历史）+ 设置覆盖层；首连确认与批请求为全局弹窗。
- **移动**：顶部标题与连接状态 + 主面内三页签（探索连接 / 浏览 / 传输）+ 底部行动条（多选后可下载，否则上传）+ 底部导航（三页签 + 设置）。设置改主面内自绘二级页并 `reportRoute('/settings')`，不再声明 `contributes.settings` / `contributes.routes`。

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
- **真机 / 真宿主验收**：本环境仅完成双端 `nsh check` / `nsh test` / `pnpm run build` / Rust native 测试；Android 嵌套 `AppView` 真机与真实宿主窗口视觉核对（明暗 / reduced-motion）仍为待补验项。
