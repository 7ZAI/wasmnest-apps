# 代码智能自建在插件侧，不引入编辑器内核与语言服务

**状态**：accepted（2026-12-05）

## 背景与问题

要做的能力是：跨语言的定义跳转、当前文件的符号大纲，以及一组「方便读代码」的增强。目标是**与 agent vibe coding 适配的轻量阅读工具**，不是 IDE。

三条候选路，各有硬约束（均来自读码与实测）：

| 路 | 能做到 | 卡在哪 |
| --- | --- | --- |
| 前端 JS 解析（webview） | 当前打开文件的解析与渲染 | CSP `connect-src 'none'`、blob Worker 被挡、构建是单文件 bundle（`dist/index.js` 6,822,908 字节，shiki 的 wasm 以 base64 内联）；前端只能拿到「已打开文件」的文本，做不了项目级索引 |
| 插件 wasm 内自带 parser | 项目级索引、符号表、跨文件定位 | 64MiB 线性内存硬顶（`limits.rs:65`）、单实例串行、不能开线程（`cap-task.wit:11-16`）；`fs.read` 只能整文件读文本、无 offset（`core.wit:135`） |
| 外部 LSP（rust-analyzer / tsserver） | 语义精确（类型、trait 实现、诊断） | 唯一双向通道是 PTY 且默认非 raw（canonical + ONLCR，实测须先 `stty raw -echo`）；`process.run` 的 stdin 是 null，做不了 LSP；仓内零 LSP 客户端；语言服务器不保证安装，需自建下载分发 |

另有一条岔路：换编辑器内核（CodeMirror 6 / Monaco）白拿折叠、查找、peek 定义、LSP 客户端。

四仓检索确认：**没有任何 LSP / tree-sitter / 语言服务基础设施**，宿主也没有 grep 原语。

## 决定

1. **不引入编辑器内核。** 渲染继续是自研只读视图 + shiki。理由：单文件 bundle 已 6.8MB；CodeMirror 会引入第二套渲染与主题口径（现有 `--code-bg` / `--code-fg` 派生与 shiki 双主题全部要重接）；Monaco 自带 LSP 客户端但没有 server 可连，体量也直接否掉「轻量」。
2. **代码智能来自插件侧的轻量语法分析，不是语言服务。** v1 语言白名单：Rust、TypeScript / JavaScript、HTML。每种只做该语言有意义的导航：Rust 的 `impl` / `trait` / `fn` / `struct` / `enum`；TS / JS 的 class / interface / function 与方法归属；HTML 的 id / class 定义与引用、DOM 层级。
3. **精度档位 = 语法树级，明确接受近似。** 同文件精确（按 AST 边界）；跨文件按符号名 best-effort，不做类型推导、不做宏展开、不做 trait 实现解析。**歧义时不猜**：命中多个就给候选让人选，找不到就显性报「未找到」，禁止静默跳到错误位置。
4. **索引是懒的、按需的、可丢弃的，不做全项目预解析。** 打开文件才解析并缓存；跨文件定位先用文本预筛（`git grep` / `rg`，bedcode 已有 `git ls-files` 先例）缩到候选文件，再解析候选。索引落在插件私有 SQLite，不进 KV、不进前端内存。
5. **外部 LSP 不进 v1，也不作为「顺手加」的增量。** 若将来要做，走独立票，并且必须同时解决 PTY raw 与 LSP 客户端两块。
6. **索引不绑 UI 形态。** 命令返回结构化数据（`code.outline` / `code.definition`），v1 只服务 UI 出口；终局是同一套索引以命令面复用到 agent。v1 不注册进 agent 工具面——agent 已有 `rg` / `Grep` / `Glob`（`orchestration/gate.rs:295-308`）。

## 后果

- **语言清单是白名单，不是「支持所有语言」。** 每加一种 = 一个 parser + 一套测试面。vue / svelte 不做 SFC 语义，降级为「HTML + 内嵌 script」；css / json / md 不做符号，只有高亮。
- 64MiB 内存意味着索引必须增量、分片、及时释放，不能把整个项目的 AST 留在内存里。
- 宿主没有 fs watcher，索引失效只能靠主动触发：打开文件时按 mtime / size 校验、运行结束、手动刷新。
- 前端的角色被限定为三件事：取当前文件文本、调只读命令、渲染。前端不再「自己解析项目」。
- 大文件仍然读不进来：`project.file-content` 的 2MB 上限（`ops.rs:24`）不因本 ADR 放宽；超限文件不做符号，只提示。
