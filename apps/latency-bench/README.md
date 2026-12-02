# Latency Bench（`com.wasmnest.latency-bench`）

前端全环时延测量仪：测「点击 → wasm(rust) 命令执行 → 返回前端 → 前端渲染完成」的完整耗时。参数体积 7 档、回显模式 2 种，原始样本由页面挂到 `window.__benchRuns` 供 E2E 聚合。**开发范例 / 测量仪器，不随宿主安装包分发**（平台发布清单将其列在 `unbundledApps`）。

| 项       | 值                                                      |
| -------- | ------------------------------------------------------- |
| 端       | 仅桌面                                                  |
| 入口     | `src/entry.ts` → `mountApp(root, env)`                  |
| 插件形态 | `full`，无预览面（多任务卡片走宿主品牌卡回退）          |
| 宿主位置 | 宿主主屏应用卡「Latency Bench」                         |
| 后端产物 | `wasmnest_plugin_latency_bench.wasm`（`wasm32-wasip3`） |
| 权限     | 无（`permissions: []`）                                 |
| 前端形态 | 单文件 `index.js`，CSS 内联，无 i18n                    |

## 功能特性

- **两条命令**：`bench.noop` 空进空出，测命令分发地板；`bench.echo` 携带任意大小载荷回显。
- **七档体积**：0 B（固定走 noop）/ 1 KB / 16 KB / 128 KB / 1 MB / 4 MB / 8 MB，按 UTF-8 字节计。
- **两种回显模式**：`ack` 只回元数据（测上行 + 命令执行）；`full` 原样回显（测双向，含下行同体积）。
- **三段计时**：`tClick`（点击 handler 进入）→ `tResp`（应答落手）→ `tDone`（状态提交后双 `requestAnimationFrame` 等渲染管线 flush）。界面分别显示命令耗时、渲染耗时与全环耗时。
- **原始序列单一事实源**：每次运行追加一条记录到模块级数组并同步到 `window.__benchRuns`；组件只展示，不做统计，重复取中位由 E2E 聚合层负责。
- **完整性锚点**：echo 应答返回 `len`（载荷字节数）与 guest 计算的 FNV-1a 64 `hash`；E2E 硬判据是 `len` 与载荷字节数相等，确认回环没有丢字节。
- **测量语义从简**：载荷在计时区间外生成并缓存，构造成本不进测量；每档每次点击一条记录，顺序驱动、不并发，回答「一次点击多久完成」而非吞吐。

## 使用方式

1. 宿主主屏点「Latency Bench」应用卡。
2. 选回显模式：`ack（小应答）` 或 `full（同体积回显）`；模式只影响非 0 B 档。
3. 点任意体积档开始测量；运行期间其余档位按钮禁用。
4. 结果行显示「命令 X ms · 渲染 Y ms · 全环 Z ms」；失败行显示错误原因，不伪装成功。
5. 需要统计值 / 可复现报告时跑 E2E 矩阵，而不是在界面里手算。

## 测量语义

| 字段     | 含义                                                      |
| -------- | --------------------------------------------------------- |
| `tClick` | 点击 handler 进入的 `performance.now()`；载荷此时已就绪   |
| `tResp`  | `appInvoke` 应答回到前端的时刻                            |
| `tDone`  | 状态更新后连续两个 `requestAnimationFrame` 回调完成的时刻 |
| `call`   | `tResp - tClick`：命令往返 + 执行                         |
| `render` | `tDone - tResp`：状态提交到渲染 flush                     |
| `total`  | `tDone - tClick`：前端全环                                |

- `0 B` 档固定调 `bench.noop`，与 ack / full 选择无关。
- `ack` 档回 `{ mode, len, hash }`；`full` 档回 `{ mode, len, hash, payload }`。
- `hash` 是 FNV-1a 64 的 JSON number；前端转 hex 仅作记录，E2E 不用它做硬门禁。
- 插件不做任何「优化」：处理路径恒定（序列化进 → 校验 → 序列化出），收到什么算什么。

## 实现结构

| 路径                           | 职责                                                                                                          |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------- |
| `src/entry.ts`                 | 挂载契约：`mountApp` / `unmount`；无预览面、无 i18n                                                           |
| `src/appContext.ts`            | `AppMountEnv → BenchAppContext` 适配；只透出命令面，少一个被误用的面                                          |
| `src/components/BenchView.vue` | 模式与体积档按钮、三段计时、结果列表、`window.__benchRuns`                                                    |
| `src/style.css`                | 挂载根背景 / 字体兜底；组件样式 scoped                                                                        |
| `rust/src/lib.rs`              | 插件实现：`bench.noop` / `bench.echo`、模式校验、FNV-1a 64、单测                                              |
| `plugin.json`                  | 清单：无权限、两条命令、`platform: "desktop"`                                                                 |
| `scripts/build.js`             | vite → cargo（`wasm32-wasip3`）→ 复制产物 → 注入 wasmHash；支持 `--watch` / `--frontend-only` / `--rust-only` |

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

> 包管理器一律 pnpm；本 app 的 `test:run` 是 Rust native 单测，不是 vitest。构建环境约定（sccache、共享 target-dir、禁止 `CARGO_INCREMENTAL=1`）见 `AGENTS.md`。

| 命令                                     | 说明                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------- |
| `pnpm install`                           | 安装依赖                                                               |
| `pnpm run dev`                           | `build.js --watch`：改前端 / Rust 自动重建产物                         |
| `pnpm run build`                         | 全量构建，产物落 `.build/plugins/com.wasmnest.latency-bench/`          |
| `pnpm run build:frontend` / `build:rust` | 分段构建（`build:rust` 直接编 wasip3 WASM）                            |
| `pnpm run test:run`                      | `cd rust && cargo test`（5 个用例：noop、ack、full、坏形状、未知命令） |

产物目录包含 `index.js` / `plugin.json` / `icon.svg` / `wasmnest_plugin_latency_bench.wasm`，清单里的 `wasmHash` 由构建期注入。

## 测试与 E2E

- **Rust 单测**：`bench.noop` 形状恒定；`ack` 不携带载荷本体；`full` 原样回环；缺字段 / 非法模式显性报错；未知命令显式拒绝。
- **桌面 E2E**：`e2e/specs/latency-bench.spec.ts`，在真实宿主内真实点击驱动整张矩阵（noop / ack × 6 档 / full × 6 档），ack / full 各先跑 1 条 1 KB 预热并在聚合时剔除；ack / noop 每档 5 次、full 每档 3 次。聚合中位 / p95 / max，失败样本必须为 0，原始序列与聚合结果写入 `e2e/artifacts/latency/*.json`。
- **门禁口径**：只断结构、状态与完整性；时延数值本身不做门禁，数量级评估在报告层，与 perf harness 的无头矩阵互证。

```bash
node scripts/e2e.mjs --app latency-bench
```

## 排障

| 现象                                      | 原因 / 处理                                                                         |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| 主屏找不到应用卡                          | 本 app 在平台清单的 `unbundledApps` 中，默认不随发行宿主安装；本地需显式构建 / 安装 |
| 8 MB + full 很慢甚至超时                  | 预期：下行同体积回显，成本随体积增长；E2E 单条样本超时上限 90 秒                    |
| 结果行全部失败                            | 插件未装载 / 命令通道不可用；确认宿主日志里插件已激活，且产物目录含 wasm            |
| 提示 `bench.echo expects {mode, payload}` | 入参形状不符或 `mode` 非法；本 app 显性报错，不取默认值                             |
| 结果里 `len` 与档位不符                   | 回环丢字节（E2E 会直接判红）；检查是否混入非 UTF-8 载荷                             |
| 主屏应用卡只显示品牌卡预览                | 本 app 无 `mountPreview`，预览面回退属预期                                          |

## 相关文档

- 应用仓裁决与硬约束：`AGENTS.md`；结构导航：`docs/CODE-MAP.md`
- E2E 判据纪律与运行方式：`docs/E2E.md`；用例：`e2e/specs/latency-bench.spec.ts`
- 平台发布清单中的 `unbundledApps`：平台仓 `release-manifest.json`
