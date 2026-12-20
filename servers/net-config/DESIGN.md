# Remote Services 设计系统（NSH 版）

`servers/net-config` 双端 NSH 界面的设计与动效基线。桌面与移动共用同一份 TSX、
语义 token 与 `ui` 层；移动端按 `platform.desktop` 隐藏桌面专属下载按钮并展示扫码入口。

## 设计目标

- **配置真源一眼可见**：概览条给中继配置、允许外网的业务数与连通性摘要；当前配置卡展示 PeerId / 本地复算指纹 / 准入 / 配额 / 地址 / 来源。
- **失败可见**：读取失败、指纹不一致、保存 / 移除失败、探测错误码、宿主清单不可用都显性上屏，不降级成「未配置」或「成功」。
- **不可逆操作二次确认**：移除中继配置与清除失效条目都经原生 `Dialog` 确认；平台返回键先关闭确认框（`backResult consumed=true`）。
- **凭据不展示**：只展示 PeerId 与本地复算指纹，不展示任何密钥材料。
- **桌面与移动差异**：桌面端提供复制（NSH 原生 `Clipboard`）与 compose 下载按钮（宿主无保存文件能力时显式报失败）；移动端保留文本 / 分享链接粘贴导入，扫码入口显式标注暂不可用（宿主无相机能力）。

## 主题与 token

`theme.json` 复用 monitor / auth-center 的暖色语义 token（浅 / 深两套）：`background` /
`card` / `foreground` / `muted-foreground` / `border` / `input` / `ring` / `primary` /
`destructive` / `success` / `warning` / `info` 及 `*-ink` / `*-light`。展示代码只用语义
token class（`bg-card`、`text-danger-ink`、`border-border` 等），不写裸色值与任意圆角。

## `ui` 层（`shared/ui.tsx`）

| 组件 | 包装的 `nsh/base` 元素 | 用途 |
| --- | --- | --- |
| `Button` | `Button` | primary / secondary / ghost / danger，sm / md，busy / disabled / selected |
| `TextField` | `Input` | 单行与多行输入（导入框） |
| `Switch` | `Switch` | 业务远程访问开关（track / thumb 完整样式） |
| `ConfirmDialog` | `Dialog` | 不可逆操作的 alertdialog 确认框 |
| `Card` / `SectionHeader` / `MetaItem` | `View` / `Text` | 卡片、分区标题、键值对 |
| `Tag` / `Hint` / `ErrorNotice` / `EmptyState` / `MonoText` | `View` / `Text` | 状态标记、提示、错误横幅、空态、等宽文本 |

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 刷新 / 导入 busy 状态 | Button `busy` / `disabled` 状态 | 即时 | 即时 |
| 状态标签切换（已配置 / 空 / 已移除） | 条件渲染 + 语义色切换 | 即时 | 即时 |
| 业务开关切换 | `Switch` track / thumb `transition-colors` + `transition-transform` | 150ms ease-out | `motion-reduce:transition-none` |
| 确认对话框打开 / 关闭 | 原生 `Dialog` 动画（slide / fade） | 原生 | 原生减少动效 |
| 部署形态切换 | 按钮 `selected` 样式切换 | 150ms ease-out | 即时 |
| 错误 / 成功提示出现 | 条件渲染 | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

验证记录：

- 桌面：`nsh check` 通过；`nsh test` 37 项通过（纯逻辑 15 + 无头界面 22）；`pnpm run build` 产出 `bundle.js` / `plugin.json` / `icon.svg` / wasm（`wasmHash` 已注入）。
- 移动：`nsh check` 通过；`nsh test` 17 项通过（纯逻辑 15 + 无头移动界面 2）；`pnpm run build` 产出同上（共享同一 Rust crate）。
- Rust：`cargo test --offline --manifest-path rust/Cargo.toml` 35 项通过；`wasm32-wasip3` release 构建通过。
- 未执行：真实宿主窗口截图 / 明暗两套视觉逐项核对（本机未准备桌面宿主窗口产物，仅无头行为验证）。
  因此 Finishing checklist 中依赖真实渲染的像素级项目（圆角 / 对齐 / 对比度 / 真实焦点路径）尚未确认。
- 未验证：真实手机扫描分享二维码（扫码能力缺口，见 README 已知缺口）；compose 下载（宿主无保存文件能力，按设计显性报失败）。
