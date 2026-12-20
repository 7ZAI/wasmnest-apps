# Changelog

本文件记录 **Latency Bench**（`com.wasmnest.latency-bench`）的版本变更。

- 版本真源：`apps/latency-bench/desktop/plugin.json` 的 `version`。
- 发布 tag：`latency-bench-v<X.Y.Z>`；发布流程见 [`docs/CI.md`](../../docs/CI.md)。
- 当前 `0.0.1` 为开发版本，尚未发布；本应用列在平台发布清单的 `unbundledApps` 中，不随宿主安装包分发。
- 结构参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循 [Semantic Versioning](https://semver.org/lang/zh-CN/)。
- 发布时把 `[Unreleased]` 收为 `## [<version>] - <YYYY-MM-DD>`，与版本号、tag 同一批提交。

## [Unreleased]

### 变更

- 前端从 Vue 3 + Vite 挂载包迁到 NSH TSX（`nsh-ui/1`）：新增 `desktop/App.tsx`、`desktop/nsh.json`、`desktop/theme.json`、`shared/BenchApp.tsx`、`shared/bench.ts`、`shared/ui.tsx` 与无头测试；删除 `src/entry.ts` / `appContext.ts` / `BenchView.vue` / `style.css` / `vite.config.ts` 及 Vue / Vite / 旧 SDK / `@tauri-apps/api` 依赖。
- `plugin.json` 移除 `main`、补 `ui: { contract: "nsh-ui/1", entry: "bundle.js", assets: ["icon.svg"] }`；`scripts/build.js` 改为 `nsh build` + cargo wasm32-wasip3 模板；`test:run` 改为 `nsh test`。
- 原始样本记录从 `window.__benchRuns` 改为模块级 `benchRecorder`（`shared/bench.ts`，支持 `onRecord` 注入钩子）；三段计时沿用 NSH 提供的 `performance.now` 与双 `requestAnimationFrame`，统计口径不变。
- Rust 依赖切到 `wasmnest-plugin-api = "=0.0.5"`（由 M0 统一进行）；后端命令与行为不变。
- 新增 `DESIGN.md`（设计系统 / 动效清单 / 验证记录）；README 更新为 NSH 入口与命令口径。

## [0.0.1] - 2026-11-29

### 新增

- 桌面端前端全环时延测量应用：真实点击驱动「点击 → wasm(rust) 命令 → 返回前端 → 渲染完成」。
- 两条命令：`bench.noop`（命令分发地板）与 `bench.echo`（可变体积回显，`ack` 小应答 / `full` 同体积回显）。
- 七档载荷体积：0 B / 1 KB / 16 KB / 128 KB / 1 MB / 4 MB / 8 MB；载荷在计时区间外生成并缓存。
- 三段计时：`tClick` / `tResp` / `tDone`，界面分列命令耗时、渲染耗时与全环耗时；`tDone` 用双 `requestAnimationFrame` 等渲染管线 flush。
- 原始样本序列挂到 `window.__benchRuns`，作为 E2E 聚合的单一事实源；组件不做统计。
- 完整性元数据：echo 返回 `len` 与 FNV-1a 64 `hash`，E2E 断言回环没有丢字节。
- 无宿主权限声明、无 i18n、无预览面；多任务卡片走宿主品牌卡回退。
- 桌面 E2E 矩阵用例：真实宿主内顺序驱动 noop / ack / full × 多档采样，ack / full 各预热一次，聚合中位 / p95 / max，失败样本为 0 才产出有效证据，JSON 落盘 `e2e/artifacts/latency/`。
- Rust native 单测：noop 形状、ack 元数据、full 原样回环、坏形状与未知命令显性报错。
