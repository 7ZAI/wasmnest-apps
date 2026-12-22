# 烂笔头设计系统（NSH 版）

`apps/lanbitou` 桌面 NSH TSX 界面的设计、编辑器 / 预览承载、动效与验证基线。单面应用：根路由 `/` 自报，返回键消费确认框 → 设置 → 归档只读面。

## 设计目标

- **编辑与预览原生承载（A12）**：旧 CodeMirror 6 + `marked` + `dompurify` 全部移除。编辑用 NSH `Editor`（`language="markdown"`、软换行、行号、字体族 / 字号跟随设置），预览用 NSH `TextView`（`markdown`，AST 渲染，无 HTML 注入，无 DOM 清洗器）；预览保留 300ms 防抖（`previewContent`）。
- **业务口径不变**：18 条 Rust 命令、数据格式（notes 文件 / `index.json` / `settings.json` / `context.json` / archives）与行为不变；临时记事固定置顶、不可重命名 / 删除；归档剪切 + 只读打开；自动保存三模式与并发串行纪律沿用 `AutoSaveController`。
- **失败可见**：打开、删除、重命名、设置、归档、剪贴板读写失败都有本地化 toast / 状态栏错误；`list-notes` / `search-notes` 失败在状态栏显示经 `describeHostError` 的稳定错误码。
- **凭据 / 内容不回显日志**：剪贴板与笔记正文只在界面内使用；控制台只记失败原因。
- **主题**：`theme.json` 复用统一暖色语义 token（浅 / 深）；设置里的主题模式（system / light / dark）经 `setColorScheme` 生效。

## `ui` 层（`shared/ui/`）

`Button`（primary / secondary / ghost / danger，selected / busy / disabled，可带 tooltip）、`TextField`、`SelectField`（`nsh/base` Select + 自绘 trigger）、`NumberField`（`nsh/base` NumberInput + 自绘加减 glyph）、`SliderField`（`nsh/base` Slider）、`Switch`、`Checkbox`（自绘方形勾选行，设置的时间分隔符开关用）、`ConfirmDialog` / `Dialog`（`nsh/base` Dialog）、`Hint`、`FieldLabel`、`EmptyState`、`glyph`（菜单 / 加号 / 垃圾桶 / 保存 / 粘贴 / 复制 / 时钟 / 归档 / 设置 / 关闭 / 铅笔 / 勾，用 View 线条自绘）。页面只组合这些组件与 `nsh/base` 的 `Editor` / `TextView`。

## Editor 能力差异与取舍

- **光标 / 选区**：旧 `CursorPosition { line(1 起), ch }` 与 NSH `EditorPosition { line(0 起), column }` 在 store 中换算；`onSelectionChange` 记录主选区 head，恢复时用 `setSelections`。
- **滚动位置**：`onScroll` 取 `offset.y` 记入工作上下文；恢复用 `setScrollOffset({ x: 0, y })`。
- **复制选中内容**：`Editor.selectedText()` 是异步接口，`copySelection` 相应为异步；空选区不写剪贴板。
- **粘贴 / 插入**：从剪贴板粘贴走 `Editor.insert(text)`（触发 `onChange` → 自动保存）；手动 / 自动时间分隔符仍用纯函数 `insertAtCursor` / `buildInsertion` 计算新内容与光标后回写。
- **重命名首行**：与旧实现一致由 Rust 命令写入；重命名当前笔记后把返回内容载入编辑器并同步保存状态。
- **旧 `matchMedia` 窄窗收起**：改为根 `onLayout` 的 `bounds.size.width <= 920` 切换侧栏（用户仍可手动切换）。
- **键盘**：`keymap.bind` 绑定 `mod+s`（保存）、`mod+n`（新建）、`mod+shift+t`（插入分隔符）；编辑器自己的快捷键（如 Ctrl+F 查找）由编辑器优先。

## 动效清单（Motion inventory）

| 变化 | 工具 | token | reduced motion |
| --- | --- | --- | --- |
| 按钮 hover / press | `hover:` wash、`active:scale-95`、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` / 不缩放 |
| 侧栏标签 / 视图模式切换（selected） | `variant="primary"` + `selected` 样式切换 | 150ms ease-out | 即时 |
| 笔记 / 归档行 hover / 选中 | `hover:bg-muted` / `bg-accent` + 左侧 3px 选中条、`transition-colors` | 150ms ease-out | `motion-reduce:transition-none` |
| 设置弹窗复选行 | `Checkbox` 勾选底色切换 | 150ms ease-out | 即时 |
| 选择框 / Dialog / 保存状态 / toast | NSH 原生 Dialog 动画 + 条件渲染 | 原生 | 原生 |
| 主题切换 | `setColorScheme` + 宿主 `theme` token | 原生 | 原生 |

## 验证记录

- `nsh check`：通过。
- `nsh test`：25 项通过（纯逻辑 15 + 无头界面 10：首屏取数与临时记事打开 / 选择·新建·搜索 / 重命名与删除确认 / 立即保存·分隔符·视图模式持久化 / 设置变更与语言切换 / 剪贴板失败与粘贴 / 归档·只读归档·返回键消费 / 键盘 mod+\、mod+f / 重命名 Esc 与失焦提交 / 窄窗自动收起与工具栏恢复）。
- `node scripts/build.js`：通过，产物含 `bundle.js`、`plugin.json`、`icon.svg`、`wasmnest_plugin_lanbitou.wasm`，`wasmHash` 已注入。
- `cargo test --offline --manifest-path apps/lanbitou/desktop/rust/Cargo.toml`：34 项通过。
- **真实宿主截图与逐屏对照（2026-12-21）**：Tauri 基线（Vite 构建 + mock 挂载预览）与 NSH 真实宿主（Xvfb + `.build/plugins` 产物）各取 1440×900 / 1280×800 / 900×700 明暗与设置弹窗；截图与索引见 `.scratch/2026-12-21-ui-parity/shots/lanbitou/INDEX.md`。结论：侧栏（分段 / 新建 / 搜索 / 行选中高亮条 / 空态）、工具栏（图标组 / 分隔线 / 状态 / 分段 / 设置）、分屏编辑预览、设置弹窗（居中 448px / 横向数字步进 / 复选行）与 Tauri 对齐；预览正文与标题字号已按 Tauri 版式收紧。
- **保留差异**：NSH `Editor` / `TextView` 自带 Markdown 语法着色（Tauri CodeMirror / marked 无代码高亮）；编辑器选区 / 查找等能力差异见上节。宿主窗口 chrome 不随应用主题（暗色截图中顶栏保持浅色），属宿主边界。
