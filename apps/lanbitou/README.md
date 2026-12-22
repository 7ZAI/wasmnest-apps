# 烂笔头（`com.wasmnest.lanbitou`）

轻量级 Markdown 记事本：纯文本编辑 + 实时预览，自动保存，时间分隔符，归档与临时记事，系统剪贴板集成。

| 项       | 值                                                                 |
| -------- | ------------------------------------------------------------------ |
| 端       | 仅桌面                                                             |
| 前端入口 | `desktop/App.tsx` → `mount(LanbitouApp)`（NSH TSX；共享界面与纯逻辑在 `shared/`，产物 `bundle.js`） |
| 插件形态 | `full`                                                             |
| 后端产物 | `wasmnest_plugin_lanbitou.wasm`（`wasm32-wasip3`）                 |
| 权限     | `clipboard:read` / `clipboard:write` / `fs:read` / `fs:write`      |
| 宿主能力 | `app.invoke` / `app.backResult` / `route`                          |

## 功能特性

- **临时记事（默认文档）**：固定 id `scratch`、常驻置顶、不可重命名 / 删除，激活期自愈（`ensure-scratch`）。
- **归档**：把临时记事内容剪切进 `archives/<起日_今日>.md`（源文档清空），归档页只读打开；同名归档由后端追加 `_2` / `_3`。
- **笔记管理**：新建 / 打开 / 重命名 / 删除 / 搜索（200ms 防抖）；打开、新建、删除前先落盘待保存内容。
- **保存模式**：实时（默认 500ms 防抖）/ 失焦 / 手动（工具栏或 `mod+s`）；状态栏显示就绪 / 未保存 / 保存中 / 已保存 / 保存失败。
- **工作上下文**：恢复最后打开的笔记、光标位置与滚动位置；手动删除分隔符的笔记不再自动插入（`deletedDividerNotes`）。
- **时间分隔符**：顶部 / 底部 / 光标处，模板 `{{date}} {{time}} {{datetime}} {{weekday}} {{timestamp}}`；距上次编辑超过阈值自动插入，可手动插入。
- **编辑 / 预览**：NSH `Editor`（Markdown 语言、软换行、行号、字体族 / 字号）与 NSH `TextView`（原生 Markdown 渲染，预览 300ms 防抖）；视图模式 编辑 / 分屏 / 预览，切换即持久化。
- **设置**：自动保存模式与防抖、字号、字体、主题、界面语言（zh-CN / en，立即生效）、时间分隔符（开关 / 格式 / 位置 / 间隔）。
- **返回键**：确认框 → 设置 → 归档只读面依次消费；根页面交平台兜底（`app.backResult`）。
- **剪贴板**：只经后端命令 `lanbitou.clipboard-read/write`；读失败 / 空内容 / 写失败均有可见提示。

## 实现结构

| 路径                                   | 职责                                                                 |
| -------------------------------------- | -------------------------------------------------------------------- |
| `desktop/App.tsx`                      | NSH 入口：`mount(LanbitouApp)`                                       |
| `desktop/nsh.json` / `theme.json`      | 宿主能力声明与语义 token                                             |
| `shared/LanbitouApp.tsx`               | 主界面：侧栏 / 工具栏 / 编辑区 / 预览 / 状态栏 / 弹层               |
| `shared/store.ts`                      | signal store：笔记 / 归档 / 设置 / 上下文 / 自动保存 / 剪贴板 / 返回键 |
| `shared/components/`                   | Toolbar / NoteList / ArchiveList / StatusBar / SettingsDialog        |
| `shared/autoSave.ts`                   | 自动保存控制器（防抖、串行链、失败保留待保存内容）                   |
| `shared/timeDivider.ts` / `notes.ts` / `settings.ts` / `archive.ts` | 纯逻辑                                                  |
| `shared/i18n/`                         | zh-CN / en 全量文案与 `{param}` 插值                                 |
| `shared/ui/`                        | 自有 UI 层                                                           |
| `desktop/src/__tests__/`               | `nsh test`：纯逻辑 + 无头界面                                        |
| `rust/`                                | Rust 后端（18 条命令，行为与数据格式不变）                           |

## 开发与验证

```sh
cd apps/lanbitou/desktop
nsh check
nsh test
node scripts/build.js
cargo test --offline --manifest-path apps/lanbitou/desktop/rust/Cargo.toml
```

产物目录 `.build/plugins/com.wasmnest.lanbitou/` 含 `bundle.js` / `plugin.json` / `icon.svg` / `wasmnest_plugin_lanbitou.wasm`（`wasmHash` 构建期注入）。

## 文档

- 设计系统 / 编辑器差异 / 动效清单 / 验证记录：`apps/lanbitou/DESIGN.md`
- 结构导航：`docs/CODE-MAP.md`；前端契约与红线：`docs/FRONTEND.md`；裁决口径：`AGENTS.md`
