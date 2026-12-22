# Latency Bench（`com.wasmnest.latency-bench`）

前端全环时延测量仪：测「点击 → wasm(rust) 命令执行 → 返回前端 → 前端渲染完成」的完整耗时。参数体积 7 档、回显模式 2 种，原始样本由模块级 `benchRecorder.runs` 记录供测试与后续度量读取。**开发范例 / 测量仪器，不随宿主安装包分发**（平台发布清单将其列在 `unbundledApps`）。

| 项       | 值                                                            |
| -------- | ------------------------------------------------------------- |
| 端       | 仅桌面                                                        |
| 前端入口 | `App.tsx` → `mount(BenchApp)`（NSH TSX，共享界面与纯逻辑在 `shared/`，产物 `bundle.js`） |
| 插件形态 | `full`，无预览面                                              |
| 宿主位置 | 宿主主屏应用卡「Latency Bench」                               |
| 后端产物 | `wasmnest_plugin_latency_bench.wasm`（`wasm32-wasip3`）       |
| 权限     | 无（`permissions: []`）                                       |
| 界面形态 | NSH TSX 单文件 `bundle.js`，无 i18n                           |

## 功能特性

- **两条命令**：`bench.noop` 空进空出，测命令分发地板；`bench.echo` 携带任意大小载荷回显。
- **七档体积**：0 B（固定走 noop）/ 1 KB / 16 KB / 128 KB / 1 MB / 4 MB / 8 MB，按 UTF-8 字节计。
- **两种回显模式**：`ack` 只回元数据（测上行 + 命令执行）；`full` 原样回显（测双向，含下行同体积）。
- **三段计时**：`tClick`（点击 handler 进入）→ `tResp`（应答落手）→ `tDone`（状态提交后双 `requestAnimationFrame` 等渲染管线 flush）。界面分别显示命令耗时、渲染耗时与全环耗时（NSH 0.9 提供 `performance.now` 与 `requestAnimationFrame`，统计口径与旧实现一致）。
- **原始序列单一事实源**：每次运行追加一条记录到模块级 `benchRecorder`（`shared/bench.ts`，对应旧实现的 `window.__benchRuns`；NSH 无 DOM 全局）；`benchRecorder.onRecord` 可注入记录钩子。组件只展示，不做统计。
- **完整性锚点**：echo 应答返回 `len`（载荷字节数）与 guest 计算的 FNV-1a 64 `hash`；结果行显示 `len` 与 hex `hash`，测试断言回环没有丢字节。
- **测量语义从简**：载荷在计时区间外生成并缓存，构造成本不进测量；每档每次点击一条记录，顺序驱动、不并发。

## 使用方式

1. 宿主主屏点「Latency Bench」应用卡。
2. 选回显模式：`ack（小应答）` 或 `full（同体积回显）`；模式只影响非 0 B 档。
3. 点任意体积档开始测量；运行期间其余档位按钮禁用。
4. 结果行显示 `#序号 · 档位 · 模式`、「命令 X ms · 渲染 Y ms · 全环 Z ms」以及 `len N B · hash <hex>`；失败行显示 `失败：<错误码>`，不伪装成功。

## 测量语义

| 字段     | 含义                                                      |
| -------- | --------------------------------------------------------- |
| `tClick` | 点击 handler 进入的 `performance.now()`；载荷此时已就绪   |
| `tResp`  | `app.invoke` 应答回到前端的时刻                           |
| `tDone`  | 状态更新后连续两个 `requestAnimationFrame` 回调完成的时刻 |
| `call`   | `tResp - tClick`：命令往返 + 执行                         |
| `render` | `tDone - tResp`：状态提交到渲染 flush                     |
| `total`  | `tDone - tClick`：前端全环                                |

- `0 B` 档固定调 `bench.noop`，与 ack / full 选择无关。
- `ack` 档回 `{ mode, len, hash }`；`full` 档回 `{ mode, len, hash, payload }`。
- `hash` 是 FNV-1a 64 的 JSON number；前端转 hex 仅作记录，不作硬门禁。
- 插件不做任何「优化」：处理路径恒定（序列化进 → 校验 → 序列化出），收到什么算什么。

## 实现结构

| 路径                           | 职责                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `desktop/App.tsx`              | NSH 入口：`mount(BenchApp)`                                                                                   |
| `desktop/nsh.json`             | NSH 清单：`capabilities.host = ["app.invoke", "route"]`                                                       |
| `desktop/theme.json`           | 语义 token（浅 / 深）                                                                                         |
| `desktop/src/__tests__/`       | `nsh test`：纯逻辑 + 无头界面                                                                                 |
| `shared/BenchApp.tsx`          | 测量面板：模式 / 体积档、三段计时、结果 `List`、错误可见                                                     |
| `shared/bench.ts`              | 纯逻辑：档位 / 模式、载荷缓存、UTF-8 字节长度、耗时格式化、`benchRecorder` 记录器                             |
| `shared/ui/`                | 自有 `ui` 层：Button / Card / CardGrid（G3 自适应卡片参考实现）/ Segmented / SectionHeader / Hint / Tag / ErrorNotice / EmptyState |
| `rust/src/lib.rs`              | 插件实现：`bench.noop` / `bench.echo`、模式校验、FNV-1a 64、单测（行为不变）                                  |
| `plugin.json`                  | 清单：无权限、两条命令、`platform: "desktop"`，`ui: { contract: "nsh-ui/1", entry: "bundle.js", ... }`        |
| `scripts/build.js`             | `nsh build` → cargo（`wasm32-wasip3`）→ 复制产物 → 注入 wasmHash；支持 `--watch` / `--frontend-only` / `--rust-only` |

## 命令契约

### `bench.noop`

无参数，恒返回：

```json
{ "ok": true }
```

### `bench.echo`

入参：

```json
{ "mode": "ack", "payload": "aaa..." }
```

- `mode`：`ack` | `full`，非法值在反序列化层显性报错。
- `payload`：字符串，字节口径 = UTF-8 字节数。

返回：

```json
{ "mode": "ack", "len": 1024, "hash": 12345678901234567890 }
```

`full` 模式额外带 `payload` 原样回显。未知命令、缺 `mode` / `payload`、非法 `mode` 一律 `Err`，不静默取默认值。

## 开发与构建

> 工具链为 `just` + Biome（Rust 原生，零 npm 依赖）；构建环境约定（sccache、共享 target-dir、禁止 `CARGO_INCREMENTAL=1`）见 `AGENTS.md`。

| 命令                                     | 说明                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| `node scripts/build.js --watch`                           | `build.js --watch`：改前端 / Rust 自动重建产物                         |
| `node scripts/build.js`                         | 全量构建，产物落 `.build/plugins/com.wasmnest.latency-bench/`          |
| `node scripts/build.js --frontend-only` / `--rust-only` | 分段构建（`build:rust` 直接编 wasip3 WASM）                            |
| `nsh test`                      | `nsh test`（无头界面 + 纯逻辑；`nsh check` 做类型检查）                |
| `cargo test --offline --manifest-path apps/latency-bench/desktop/rust/Cargo.toml` | Rust native 单测（5 个用例） |

产物目录包含 `bundle.js` / `plugin.json` / `icon.svg` / `wasmnest_plugin_latency_bench.wasm`，清单里的 `wasmHash` 由构建期注入。

## 测试

- **Rust 单测**：`bench.noop` 形状恒定；`ack` 不携带载荷本体；`full` 原样回环；缺字段 / 非法模式显性报错；未知命令显式拒绝。
- **`nsh test`**：纯逻辑 7 项（档位 / 字节口径 / 载荷缓存 / 耗时格式化 / `len`+`hash` 元数据 / 行文案 / 记录器）；无头界面 7 项（初始渲染与根路由自报、`0 B` 走 `bench.noop` 并显示记录行、`ack` / `full` 命令参数与 `len`/`hash` 展示、宿主拒绝错误可见、`cardColumns` 断点、档位栅格 4-2-1 列实测、390 宽结果行换行不裁切）。
- **真实宿主目验**：平台 NSH 桌面宿主下完成首屏 / 点击 `0 B (noop)` 出结果行 / 切 `full` 跑 `1 KB` 的真实命令往返，并截取 1440×900 / 1280×800 / 390×844 明暗两套截图（明细与缺口见 `DESIGN.md` 验证记录）。

## 排障

| 现象                                      | 原因 / 处理                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| 主屏找不到应用卡                          | 本 app 在平台清单的 `unbundledApps` 中，默认不随发行宿主安装；本地需显式构建 / 安装 |
| 8 MB + full 很慢甚至超时                  | 预期：下行同体积回显，成本随体积增长                                                |
| 结果行全部失败                            | 插件未装载 / 命令通道不可用；确认宿主日志里插件已激活，且产物目录含 wasm            |
| 提示 `ERR_PERMISSION_DENIED`              | 宿主拒绝了 `app.invoke` 或 `route`；检查 `nsh.json` 的 `capabilities.host` 与清单   |
| 结果里 `len` 与档位不符                   | 回环丢字节；检查是否混入非 UTF-8 载荷                                               |

## 相关文档

- 应用仓裁决与硬约束：`AGENTS.md`；结构导航：`docs/CODE-MAP.md`
- 设计系统与验证记录：`apps/latency-bench/DESIGN.md`
- 平台发布清单中的 `unbundledApps`：平台仓 `release-manifest.json`
