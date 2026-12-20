# Changelog

本文件记录 **烂笔头（Lanbitou）**（`com.wasmnest.lanbitou`）的版本变更。

- 版本真源：`apps/lanbitou/desktop/plugin.json` 的 `version`。
- 发布 tag：`lanbitou-v<X.Y.Z>`；发布流程见 [`docs/CI.md`](../../docs/CI.md) §2。
- 当前 `0.0.1` 为开发版本，尚未发布（没有 `lanbitou-v0.0.1` tag）。
- 结构参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。
- 发布时把 `[Unreleased]` 收为 `## [<version>] - <YYYY-MM-DD>`，与版本号、tag 同一批提交。

## [Unreleased]

### 变更

- 前端从 Vue 3 + Vite 挂载包迁到 NSH TSX（`nsh-ui/1`）：新增 `desktop/App.tsx` / `nsh.json` / `theme.json`、`shared/LanbitouApp.tsx` / `store.ts` / `components/` / `i18n/` / `ui.tsx` 与无头测试；删除 `src/entry.ts` / `App.vue` / preview / Vitest / Tailwind 旧链及 Vue / CodeMirror 6 / `marked` / `dompurify` / `vue-i18n` / 旧 SDK 依赖。
- 编辑改用 NSH `Editor`（Markdown / 软换行 / 行号 / 字体族与字号），预览改用 NSH `TextView`（原生 Markdown，无 HTML 注入）；移除 CodeMirror、marked、DOMPurify。设置、确认框改用 `nsh/base` Dialog / Select / NumberInput / Slider / Switch。
- 自动保存抽取为框架无关的 `AutoSaveController`，保留实时防抖 / 失焦 / 手动、保存串行链与「保存中继续输入不丢最新内容」；工作上下文、时间分隔符、笔记列表逻辑迁为纯函数（`shared/`）。
- `plugin.json` 移除 `main`、补 `ui`；`scripts/build.js` 改为 `nsh build` + cargo wasm32-wasip3；`test:run` 改为 `nsh test`；新增 `DESIGN.md` 与 `README.md`。Rust 后端 18 条命令与数据格式不变。

### 修复

- Windows 下应用打不开 / 笔记操作全部报路径逃逸：宿主 `fs_canonicalize` 返回反斜杠
  路径（`\\?\C:\...`），而插件编译到 wasm、`std::path` 按 Unix 语义把整串当成单个
  组件，目录包含判定把合法笔记路径误判为逃逸（第二次激活起 `ensure_scratch` 即失败）。
  改为分隔符归一的逐段比较，Windows / POSIX 两种 canonical 形态同一判据。

## [0.0.1] - 2026-11-18

### 新增

- 首个桌面应用：轻量级 Markdown 记事本，纯文本编辑 + 实时预览。
- 临时记事（默认文档）：固定 id `scratch`、常驻置顶、不可重命名 / 删除，激活期自愈（被外部删掉后自动重建）。
- 归档：把临时记事内容**剪切**进 `archives/<起日_今日>.md`（源文档随后清空），归档页只读打开；同名归档追加 `_2` / `_3`，不覆盖旧记录。
- 笔记管理：新建 / 打开 / 重命名 / 删除 / 搜索；笔记文件为 `~/.wasmnest/lanbitou/notes/<id>.md`，列表由 `index.json` 元数据与目录扫描合并，外部新增 / 删除自动同步，索引损坏时按目录重建。
- 保存模式：实时（默认 500ms 防抖）/ 失焦 / 手动（Ctrl+S）；状态栏显示保存状态。
- 工作上下文：恢复最后打开的笔记、光标位置与滚动位置。
- 时间分隔符：支持顶部 / 底部 / 光标处，格式可配置；距上次编辑超过阈值自动插入，手动删除后该笔记不再自动插入。
- 编辑 / 预览 / 分屏三种视图模式。
- 系统剪贴板：复制选中内容 / 从剪贴板粘贴（经宿主 clipboard 能力，权限 `clipboard:read` / `clipboard:write`）。
- 外观与编辑器设置：主题（跟随系统 / 浅色 / 深色）、字号、字体、界面语言（zh-CN / en）。
- 侧边栏笔记列表、字数 / 字符统计。
- 桌面端支持多任务卡片只读预览（`mountPreview`）。

### 修复

- 自动保存并发：落盘串行化（防抖 / Ctrl+S / 切换笔记并发时旧内容后落覆盖新内容），保存完成只在目标未被推进时清空待保存状态（否则状态栏谎报「已保存」）。
- 卸载前先落盘：关闭应用时先 flush 未保存正文与工作上下文，再卸载（原先 fire-and-forget 不保证完成）。
- 路径包含判定按路径组件比较（不再用字符串前缀，`/x/notes-evil/a.md` 不会被误判为在 `notes/` 内）。
- 笔记目录读取失败不再伪装成空列表（权限 / IO 错误上抛，避免「笔记全没了」的错觉）；索引损坏整份回退为空索引后按目录重建。
- 多任务预览不再改写主应用语言（预览挂载 / 卸载不得动用户的语言选择）。
- 工作上下文写入失败留痕（写失败不阻断编辑，但不再静默吞掉）。
- 补齐笔记迁移遗漏：诊断命令 `lanbitou.status`（装机排查确认插件版本）、Ctrl/Cmd+F 展开侧栏并聚焦搜索、Ctrl/Cmd+\ 切换侧栏、`viewMode` 持久化到 `settings.json`（重启恢复上次编辑 / 预览 / 分屏模式）；剪贴板命令面抽到 `clipboard.ts`。

### 变更

- 去掉 `storage` 权限：数据全部落在 `~/.wasmnest/lanbitou` 的文件与索引，不再用插件私有库。
- 应用图标改为水墨散锋样式（宣纸底 + 墨杆 + 白毫按纸散开，全部由几何路径画出，去掉滤镜形状依然成立）。

### 安全

- i18n 消息改为构建期预编译，移除运行时编译与 CSP `unsafe-eval` 前提（安全审查 #50）。
