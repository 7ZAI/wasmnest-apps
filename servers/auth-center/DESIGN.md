# Auth Center 设计系统（NSH 版）

`servers/auth-center/desktop` 的 NSH 界面设计与动效基线。桌面单页，只呈现就位状态、
认证方式、接入应用与入场密钥代次。

## 设计目标

- **三态不混淆**：已就位 / 确知未就位（带原因）/ 读不到状态三态各有独立文案与语义色。
- **缺失诚实**：缺失字段显示 `—`，空方法列表显示 `—`；宿主清单读不到时消费方落「状态读不到」而不是「未安装」。
- **凭据红线**：密钥卡只展示代次标识（`g<n>`），永不展示密钥材料。
- **键盘可达**：刷新、重试、轮换均为 `nsh/base` Button 封装，保留焦点环、禁用与 busy 语义。

## 主题与 token

复用 `theme.json`（与 monitor / 宿主壳同一暖色 token 体系）：`background` / `card` /
`foreground` / `muted-foreground` / `border` / `primary` / `success` / `warning` /
`destructive` / `info` 及对应 `*-ink`、`*-light`。展示代码只用语义 token class。

## `ui` 层（`shared/ui.tsx`）

`Card`、`SectionHeader`、`Button`、`Tag`、`StateTag`、`MetaItem`、`ErrorNotice`；
页面只组合这些组件，不直接使用 `nsh/base` 控件或裸色值。

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` |
| 刷新 / 轮换 busy 文案与禁用态 | Button `busy` / `disabled` 状态 | 即时 | 即时 |
| 就位状态三态切换 | `StateTag` 语义色切换（`transition-colors`） | 150ms ease-out | 即时 |
| 接入应用状态标签变化 | `StateTag` 语义色切换 | 150ms ease-out | 即时 |
| 错误 / 轮换提示出现 | 条件渲染 | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

验证记录：

- `nsh check` 通过；`nsh test` 10 项通过（纯函数 + 无头界面测试）。
- `pnpm run build` 产出 `bundle.js` / `plugin.json` / `icon.svg` / wasm（`wasmHash` 已注入）。
- Rust：`cargo test --offline` 145 项通过；`wasm32-wasip3` release 构建通过。
- 未执行：真实宿主窗口截图 / 明暗视觉逐项核对（本机无桌面宿主产物与浏览器）。
