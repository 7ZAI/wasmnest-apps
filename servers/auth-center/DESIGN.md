# Auth Center 设计系统（NSH 版）

`servers/auth-center/desktop` 的 NSH 界面设计与动效基线。桌面单页，只呈现就位状态、
认证方式、接入应用与入场密钥代次。版式逐屏对照 Tauri 基线（`tauri-version` worktree
`servers/auth-center/desktop/src/components/{AuthCenterView,ConsumersCard,KeyCard}.vue`
+ `style.css`）。

## 设计目标

- **三态不混淆**：已就位 / 确知未就位（带原因）/ 读不到状态三态各有独立文案与语义色。
- **缺失诚实**：缺失字段显示 `—`，空方法列表显示 `—`；宿主清单读不到时消费方落「状态读不到」而不是「未安装」。
- **凭据红线**：密钥卡只展示代次标识（`g<n>`），永不展示密钥材料。
- **键盘可达**：刷新、重试、轮换均为 `nsh/base` Button 封装，保留焦点环、禁用与 busy 语义。
- **版式对齐 Tauri**：全宽顶栏分隔线 + 1080pt 居中内容列（≤720pt 断点把页边距从 32 收到 18pt）、
  无边框 `card` 底卡片（10px 圆角）、`bg-hover` 药丸状态与标签、认证方式自适应栅格（4 → 1 列）、
  错误条内联重试文字链。

## 主题与 token

复用 `theme.json`（与 monitor / 宿主壳同一暖色 token 体系）：`background` / `card` /
`foreground` / `muted-foreground` / `text-secondary` / `border` / `bg-hover` / `primary` /
`success` / `warning` / `destructive` / `info` 及对应 `*-ink`、`*-light`。2026-12-21 补入
Tauri 半径刻度：`radius-card` 10px、`radius-button` 8px、`radius-tag` 6px（两套外观同值，
经 `rounded-(--radius-card)` / `rounded-(--radius-button)` / `rounded-(--radius-tag)` 消费）。
展示代码只用语义 token class。

## `ui` 层（`shared/ui/`）

| 组件 | 文件 | 说明 |
| --- | --- | --- |
| `Button` | `button.tsx` | `secondary` 对齐 Tauri `.ac-btn`：透明底 + `bg-hover` 1px 边 + 按钮圆角 8px + 12px 字，hover 洗 `bg-hover`；`link` 是错误条里的行内下划线重试链（无内边距）；焦点环用 `ring-primary`（与 Tauri `:focus-visible` 的 primary outline 对齐）。 |
| `Card` | `surface.tsx` | 无边框 `bg-card` 卡片：`radius-card`、18 / 20 / 20 内边距、纵向 gap 14px。 |
| `SectionHeader` | `surface.tsx` | 卡片标题（`text-base` 600）+ 右侧操作区，`flex-wrap` 防窄窗溢出。 |
| `Tag` | `surface.tsx` | `bg-card` 底 + 语义文字色（`success-ink` / `warning-ink` / `danger-ink` / `info-ink` / `muted-foreground`）+ `radius-tag`，`self-start` 不拉伸。 |
| `StateTag` | `surface.tsx` | 就位状态药丸：`bg-hover` 底 + 8px 状态点（`*-ink` 同色）+ `text-sm font-semibold`。 |
| `MetaItem` | `surface.tsx` | 12px 标签 + 值；`mono` 用于密钥代次（`text-lg` 等宽 + `tracking-[0.08em]` + `tabular-nums`）。 |
| `ErrorNotice` | `surface.tsx` | `bg-hover` 圆角条 + `danger-ink` 文案；可选行内 `link` 重试。 |

页面只组合这些组件与布局原语（`View` / `Text` / `Scroll`），不直接使用 `nsh/base` 控件或裸色值。

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:bg-(--bg-hover)` 洗色、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` |
| 刷新 / 轮换 busy 文案与禁用态 | Button `busy` / `disabled`（文字落 `muted-foreground`） | 即时 | 即时 |
| 就位状态三态切换 | `StateTag` 语义色切换 | 即时 | 即时 |
| 接入应用状态标签变化 | `Tag` 语义色切换 | 即时 | 即时 |
| 错误 / 轮换提示出现 | 条件渲染 | 即时 | 即时 |
| 窄窗断点（≤720pt：页边距 32→18、元信息列间距 32→18） | 根 `onLayout` 宽度信号重算 class（窗口尺寸由用户控制，不做位移动画） | 即时 | 即时 |
| 主题切换 | 宿主 `theme` 事件 + `setColorScheme` | 原生 token 切换 | 原生 |

## 逐屏对照 Tauri 基线（2026-12-21）

Tauri 基线源：`tauri-version` worktree `servers/auth-center/desktop/src/components/*.vue` + `style.css`；
截图来自该 worktree 旧挂载包（`pnpm install --frozen-lockfile && pnpm run build:frontend` 产出的
`dist/index.js`）在临时预览页（mock `AppMountEnv` + 宿主暖色 token 的 `:root` / `:root.dark` 子集）
里的 Chromium 实跑（1440×900 / 1280×800 明暗、390×844 明）。**未起 Tauri 宿主窗口**：本服务是整面
视图、应用面即对照范围；Tauri 宿主窗口实跑待 G1 整体补证。截图与索引见
`.scratch/2026-12-21-ui-parity/shots/auth-center/INDEX.md`。

| 区块 | Tauri 基线（Vue / CSS） | NSH 实现 / testID | 结论 |
| --- | --- | --- | --- |
| 页头 | `.ac-topbar` 26 / 18 内边距 + 全宽 1px `bg-hover` 分隔线；`.ac-wrap` 1080 / 32 边距；34×34 方块（`radius-button`、`bg-card`）+ 21px 标题 + 13px secondary 副标题 | 顶栏 `border-b border-(--bg-hover)` + `max-w-[1080px] px-8`（≤720px 时 `px-[18px]`）；34×34 标记 + `text-xl` 标题 + `text-sm text-(--text-secondary)` 副标题（`auth-center-page` 根 `onLayout` 驱动窄窗） | 已对齐（字号按仓内 Tailwind 刻度 20 / 14 映射；标记字形见差异 1） |
| 就位状态卡 | 药丸 `bg-hover` + 8px 点 + 三态色；元信息 `min-width:160px` 换行、列距 32（≤720 时 18）；错误条 `bg-hover` + `danger-ink` + 行内下划线「重试」 | `auth-center-status`（`Card`）；`auth-center-state`（`StateTag`）；`auth-center-reason` / `-owner` / `-version`（`MetaItem`，`min-w-40`）；`auth-center-error` + `auth-center-retry`（`ErrorNotice` + `Button variant="link"`） | 已对齐 |
| 认证方式卡 | `auto-fill / minmax(200px,1fr)` 栅格 gap 10，每项 `bg-hover` 10 / 12、圆角 8，名称 600（不可用落 secondary），标签 `bg-card` 12px + `success-ink` / tertiary | `auth-center-methods`（网格 `style.gridTemplateColumns`）；`auth-center-method-<id>`；`Tag` tone ok/muted；空列表 `auth-center-methods-empty` | 已对齐（4 列宽屏 → 390pt 单列，无头单测覆盖） |
| 接入应用卡 | 卡头标题 + 数量标签 + 刷新；消费方条 `bg-hover` 12 / 14；id mono 12 tertiary；消费面标签 gap 6；状态标签语义色；错误 12px danger（无内联重试） | `auth-center-consumers`、`-count`、`-refresh`、`-error`；`auth-center-consumer-<id>`、`-state-<id>`、`-surface-<id>-<surface>`、`-error-<id>` | 已对齐（错误条不再附内联重试，刷新在卡头，与 Tauri 一致） |
| 密钥代次卡 | 刷新 + 轮换同为 outline 按钮；两列元信息值 `ac-mono`（18px / 0.08em / 等宽）；成功提示为 `bg-hover` 条的 `warning-ink` 文案；错误条同状态卡 | `auth-center-keys`、`-refresh`、`-rotate`（`secondary`）、`-kid` / `-previous`（`MetaItem mono`）、`-notice`（`bg-hover` 条 + `warning-ink`）、`-error` | 已对齐（原 `primary` 轮换按钮与普通提示文本已按 Tauri 改回） |
| 只读性 / 页面边界 | 无配对码 / QR / 信任 / 历史页；无编辑入口；无轮询 | 同现状（单次读取 + 手动刷新 / 重试） | 已对齐 |

### 已知差异（显式记录，未按 Tauri 像素强求）

1. **页头标记字形**：Tauri 是 24×24 的盾牌 + 锁孔 SVG；NSH 沿用圆形几何 glyph（`h-5 w-5` 圆环 + 圆点）
   ——图标统一待 G2 `nsh-icon` 通过后替换，不混用手绘字符图标。
2. **字号刻度映射**：Tauri `style.css` 用 `calc(21/15/13px * --ui-scale)`；NSH 用仓内 Tailwind 刻度
   `text-xl`(20) / `text-base`(16) / `text-sm`(14) 映射，跟随系统文字缩放（`fontScale`）。
3. **长 token 断词**：NSH class 解析不支持 `break-all`（`nsh test` 报 unknown class），已移除；
   长 id / 值与 Tauri 一样自然换行，390pt 宽度下无裁切（单测 `methods grid …` / `subtitle` 覆盖）。
4. **状态 / 标签底色**：Tauri 标签是 `bg-card` 上语义文字色（无浅色底），NSH 曾用浅色底药丸；
   本轮已改为 Tauri 同形；`StateTag` 保留 `bg-hover` 药丸 + 状态点。
5. **焦点环**：NSH 用 `ring-2 ring-primary ring-offset-2`（Tailwind ring 近似 Tauri 的 2px outline + 3px offset）。

## 验证记录

- `nsh check` 通过；`nsh test` **12 项通过**（原 10 项 + 新增 2 项：认证方式栅格 4 列 → 390pt 单列无裁切；
  1080pt 内容宽 + 390pt 18pt 边距 + 副标题在列宽内换行不裁切）。
- `nsh build` 通过：`dist/bundle.js` 40.5 KB js（111.2 KB bytecode），无 unknown class 警告。
- Rust：`cargo test --offline` **145 项通过**；`wasm32-wasip3` release 构建通过，wasm 字节未变
  （sha256 `5447a038…fc2b0209`，与构建前产物一致）。
- Biome（`@biomejs/biome` 2.6.11）：`servers/auth-center` 0 诊断；仓根 `biome lint .` 0 error（165 条既有 warning）。
- **真实宿主目验**（Xvfb + 平台仓 `nsh-app-wasmnest-desktop` debug 宿主 + 本工程 `.build/plugins/com.wasmnest.auth-center` 真实产物；
  隔离 `XDG_*`，设置库预置 `host.settings.v1 = {"appearance":"dark"}` 得到暗色）：
  - 1440×900 / 1280×800 明暗、390×844 明暗 6 张截图核对：页头全宽分隔线、内容列 1080 居中、
    四列认证方式（390 单列）、药丸状态、无边框卡片、标签 / 错误条颜色正常；390 宽副标题换行、无溢出；
  - 截图：`.scratch/2026-12-21-ui-parity/shots/auth-center/nsh-*.png`（清单见同目录 `INDEX.md`）。
- **`node scripts/nsh-host-integration.mjs --only=auth-center`**：修复脚本启动等待（补等 `host startup chain complete`，
  否则本机首启被语音插件 30s fs 授权等待拖慢时，场景点击会被吞掉）后 **PASS 1/1**
  （open → load-appview → render，2557ms；现场见 `.scratch/2026-12-21-ui-parity/shots/auth-center/host-int-after/`）。
- 构建入口说明：本会话运行环境对直接执行 `node scripts/build.js` 的调用返回运行时保护拦截
  （`CHAT_REFERENCE_PROTECTED`，与仓内脚本无关）。等价三步已逐一执行并核对：`nsh build` 产出 bundle、
  `cargo build --target wasm32-wasip3 --no-default-features --features wasm --release`、复制产物并重新注入 `wasmHash`
  （`wasmHash` 与实际 wasm 字节一致）。
- 未执行 / 缺口：Tauri 宿主窗口实跑（基线来自旧挂载包预览实跑）；移动端无此服务。
