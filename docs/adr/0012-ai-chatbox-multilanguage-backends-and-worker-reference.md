# ai-chatbox 保留为多语言 wasm 后端与 worker 机制的验证载体

**状态**：accepted（2026-11-27，用户裁决）

## 背景与问题

2026-11-27 用户连续裁定 ai-chatbox（`com.wasmnest.ai-chatbox`）的长期定位：

1. 不再作为构建产物随宿主平台打包；产品默认 AI 助手由 Nest 助手承担。
2. 保留在应用仓，作为 **apps 开发范例**：既有多语言 wasm 后端，也有 worker 机制的测试面。
3. 未来做多个语言后端版本：当前已有 Go（TinyGo wasip2），后续评估 Python、C++、.NET 等编译到 wasm。
4. 核心设计的 worker 机制目前没有应用实施，将来在 ai-chatbox 上实现并验证。

核对到的事实：

- ai-chatbox 是目前唯一同时实现两套后端的应用：Rust（`wasm32-wasip3`，cdylib 直出 Component）与 Go（TinyGo `wasip2`，组件化）。两套后端命令 id、JSON 载荷、应答形状与存储布局逐字对齐（`desktop/go/README.md`）。
- 平台构建已将它移出默认随包范围：`release-manifest.json` 的 `unbundledApps` 显式登记；桌面 `plugin-build.js` 标记 `bundled: false`；移动 `plugin-build.js` 的 `EXCLUDED_PLUGINS` 默认跳过。显式 `--plugin com.wasmnest.ai-chatbox` 仍可构建。
- worker 机制在能力仓 `wasmnest-wasm-core/wit/core.wit` 已定义：
  - `host-worker.submit` / `cancel`（主插件经宿主中介调度内嵌 worker）；
  - `events-worker.on-worker-event`（可选导出，每 job 一条终态事件：`succeeded` / `failed` / `canceled`）；
  - 插件包 `worker/` 目录 + manifest `workers[]` 声明；`worker:run` 权限单独声明；
  - 并发上限 per-plugin 4 / 全局 8；输入 / 输出各 1 MiB；`cancel` 是标记取消而非强杀；
  - worker 是声明插件的私属子资源，每次运行全新 Store，零共享状态。
- worker 调度尚未在任何应用中实施；`lifecycle: ephemeral` 目前只预留类型，**调度机制未启用**。应用仓当前没有声明 `workers[]` 或产出 `worker/` 产物的应用（2026-11-27 核对）。

需要记录一个事实校正：`core.wit` 的 worker 段头注引用「ADR 0059」，但平台仓 `docs/adr/0059` 是主题预设，worker 机制没有对应的已成文 ADR。本文不以编号作为机制依据；实施时以 `core.wit` / `worker.wit` 与能力仓 `.scratch/2026-10-28-worker-mechanism/` 为准，编号与正文需要另行补正，不得猜。

## 决定

1. **定位**：ai-chatbox 是 apps 开发范例与跨语言 / worker 机制的验证载体，不是产品默认 AI 助手。它不默认构建、不随宿主安装包分发；发布仍走应用仓独立版本线，用户可显式安装。
2. **语言后端模型**：同一 plugin id、同一命令契约、同一存储布局下，允许多个语言后端变体。宿主仍按 `plugin.json.rustLibrary` 只安装**一份** wasm；语言后端是构建 / 分发变体，不改变宿主插件模型。Rust 保持默认安装，其他语言作为变体或对照后端。
3. **新语言准入**：新增语言后端（Python / C++ / .NET 等）必须通过：
   - 与 Rust 版完全相同的八条命令契约测试；
   - 存储布局与 JSONL 形状逐字一致（含首次建库 / 损坏行跳过 / 缺失即空的行为）；
   - `{ "error": ... }` 信封形状与错误码语义一致；错误前缀是诊断信息，不要求逐字相同（Go 版已按此口径）；
   - 产出 Component Model 可加载的 wasm，权限声明不扩张；
   - 不以「语言不同」为理由放宽契约或增加宿主特判。
4. **worker 实施载体**：ai-chatbox 作为第一个 worker 实施与验证应用：
   - 主插件 manifest 声明 `workers[]`，包内提供 `worker/` 产物，并单独声明 `worker:run`；
   - 验证 `submit` 受理语义、队列 / 并发上限（per-plugin 4 / 全局 8）、`cancel` 标记语义、`events-worker` 终态事件；
   - 验证失败面：worker 名不存在、输入 / 输出超 1 MiB、队列满、实例化失败、trap、燃料耗尽；全部 fail-visible；
   - worker 仍是插件私属子资源，宿主只提供机制与限额，不解释 ai-chatbox 的业务事件（宿主薄壳）。
5. **构建与分发**：默认 `plugins:build`（桌面 / 移动）不构建 ai-chatbox；显式 `--plugin` 构建产物仅用于本地验证，保留到下一次全量构建 / dev precheck 清理；`vendor` 不下载它（`apps` 段无条目）。任何「让它重新随包」的改动必须先改本 ADR 与 `unbundledApps`，不能只改脚本。
6. **成功判据**（按顺序）：
   - 至少一个非 Rust / Go 后端（Python 或 C++）完成 wasm 产物并通过全部命令契约测试；
   - worker 在真实宿主中完成 submit → 终态事件闭环，并覆盖失败 / 取消 / 超限路径；
   - 构建与清单校验证明 ai-chatbox 不进入默认随包计划（`check:manifest` 的 `apps` / `unbundledApps` 与 `vendor` 计划）；
   - 应用仓 README / 本 ADR / 平台仓应用清单保持同一事实。

## 后果

**正面**

- 多语言 wasm 与 worker 机制在真实应用上验证，而不是只停留在 SDK fixture；命令 / 存储 / 权限 / UI 都能被覆盖。
- 不扩大宿主安装包与默认构建面；产品默认 AI 助手已由 Nest 助手承担。
- 跨语言契约成为可执行基线：新增语言不能靠「看起来能跑」进入。

**负面 / 已知风险**

1. 多语言工具链（TinyGo / Python wasm / C++ wasm / .NET wasm）版本、CI 时间与平台矩阵成本上升；每个后端都要有可复现构建说明。
2. 多份实现天然漂移：必须用同一组契约测试与同一组 fixture 钉住，否则同一用户切换后端可能读坏同一份 JSONL。
3. worker 调度机制尚未启用；在本 ADR 的实施前，能验证的只有 manifest / 文件 / 权限校验面。调度启用后需要补真实宿主 E2E，不能把「声明校验通过」当作 worker 可用。
4. `core.wit` 引用的 worker ADR 编号与实际 ADR 目录冲突；在补正前，机制依据只能回到 `core.wit` / `worker.wit` 与能力仓 spec。
5. ai-chatbox 不随包，默认构建不会替它保鲜；手动构建产物可能陈旧，需要在验证前显式重建。

## 替代方案

- **新建专用示例应用承载多语言 / worker 验证**：与 ai-chatbox 的真实命令面、存储、权限、UI 重复，维护两套；否决。
- **只在 SDK fixture / 模板里验证多语言与 worker**：无法覆盖真实应用的数据布局与权限路径，机制一上产品就暴露差异；否决。
- **把 worker 调度做进宿主业务层**：违反宿主薄壳，worker 是插件私属子资源；否决。
- **继续让 ai-chatbox 随宿主打包**：扩大安装包与多语言工具链风险，且产品默认 AI 助手已由 Nest 承担；否决。
- **只保留 Rust 单后端**：放弃多语言 wasm 验证目标，与用户裁决冲突；否决。

## 参考

- 平台仓 `release-manifest.json`（`unbundledApps`）、`wasmnest-desktop/scripts/plugin-build.js`、`wasmnest-mobile/scripts/plugin-build.js`、`docs/commands.md` §5
- 能力仓 `wasmnest-wasm-core/wit/core.wit`（`host-worker` / `events-worker`）、`wit/worker.wit`、`.scratch/2026-10-28-worker-mechanism/`
- 应用仓 `apps/ai-chatbox/README.md`、`CHANGELOG.md`、`desktop/go/README.md`、`desktop/scripts/build.js`
- 平台仓应用清单：`AGENTS.md` §1、`docs/codemap.md`