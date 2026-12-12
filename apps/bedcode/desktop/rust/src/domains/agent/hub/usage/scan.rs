//! 扫描异步流：枚举 → 分批解析 → 终态推进
//!
//! `scan-usage` 以**本次扫描的实际来源根目录**为闸门（先一次批量
//! `fs_request_auth`，拒绝才降级 auth-required）→ host-process 平台分派枚举
//! 各来源根目录（`== 分段 ==` 标记）→ `on_process_done` 只解析 listing、建立
//! 扫描队列并提交首批 job，**不再在一次 guest 调用里跑完整轮回灌**。
//!
//! 每批文件优先提交内嵌 `usage` worker 解析（一 job 一线程一 Store，用完即
//! 弃；worker trap/OOM 只失败该 job）。超过 worker 输入预算的文件回退到主
//! 插件 summary-only 解析。终态经 `events-worker#on-worker-event` 回到
//! [`on_worker_event`]，落库后推进下一批；队列清空时统一 finalize（SQLite 源
//! 同步 + 活跃会话重算 + 状态推送）。
//!
//! 这样主插件在扫描期间仍能服务 `project.list` / `run.list` 等命令，前端
//! 的项目页不会再被整段扫描占住。

use super::active::compute_active_sessions;
use super::contract::UsageSource;
use super::ingest::{
    file_stem, parse_by_adapter_summary, sync_sqlite_sources, upsert_summary, upsert_watermark,
    watermark_unchanged,
};
use super::schema::ensure_schema;
use super::worker::{self, WorkerEvent};
use super::SCAN_TIMEOUT_MS;
use super::{emit_and_return, heal_stale_scan, read_state, write_state};
use crate::hub::agents;
use crate::hub::install::now_ms;
use crate::hub::usage_parse::{SessionSummary, MAX_FILE_BYTES};
use crate::hub::util::{is_windows, sh_quote, shell_invocation};
use crate::hub::{host, pending, PendingRun, DATA_DIR, HOME};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicU32, Ordering as AtomicOrdering};
use std::sync::{Mutex, OnceLock};
use wasmnest_plugin_api::events::ProcessDoneEvent;
use wasmnest_plugin_api::host::{HostFs, HostLog, HostProcess};
use wasmnest_plugin_api::wasm_host::WasmHost;

static RUN_SEQ: AtomicU32 = AtomicU32::new(0);

/// 单文件提交 worker 的原始内容预算
///
/// worker 输入硬顶 1 MiB，JSON 转义还会膨胀；600 KiB 给转义与结构字段留出
/// 余量。超限的文件回退到主插件 summary-only 解析，不丢数据。
const WORKER_INPUT_BUDGET: usize = 600 * 1024;

/// 同时在途的 worker job 数（宿主的 per-plugin 上限是 4，留一半给其它域）
const SCAN_INFLIGHT_LIMIT: usize = 2;

/// 单次 pump 最多处理的文件数
///
/// 水位未变的文件不产生 worker 事件；若没有预算，`pump` 会在一次 guest 调用里
/// 读完整个 listing（实机 1000+ 文件 / 数百 MB），重新把插件占住。周期 tick
/// 每秒推进一批，worker 终态事件也会推进，扫描因此保持后台化。
const SCAN_PUMP_MAX_FILES: usize = 16;

/// 单次 pump 的墙钟预算：到点即让出，把时间片留给其它命令 / tick 域
const SCAN_PUMP_BUDGET_MS: u64 = 300;

/// 连续失败的 job 上限：超过即整体落 `error`，避免 worker 产物坏了还无限重试
const MAX_SCAN_FAILURES: u32 = 10;

// ==================== 扫描（异步流：枚举 → 分批解析） ====================

/// 触发增量扫描：批量授权本次扫描的实际来源根目录 → 枚举各家 JSONL →
/// 回灌逐文件解析。扫描进行中（status == syncing）拒绝重入。
pub(crate) fn scan(h: &WasmHost) -> anyhow::Result<Value> {
    ensure_schema(h)?;
    let mut state = read_state(h);
    // 失活扫描先治愈再谈重入：否则上一轮卡在 syncing（回调丢失 / 中途异常）
    // 会把重入闸门永久关上，用户点多少次「立即扫描」都是原样返回
    heal_stale_scan(h, &mut state);
    if state["status"] == json!("syncing") {
        return emit_and_return(h, &state);
    }

    let home = HOME
        .get()
        .ok_or_else(|| anyhow::anyhow!("usage: home unavailable"))?;
    // 分段 = 注册表声明的内置 JSONL 来源（按当前 home 展开）+ 自定义来源
    // （state 持久化绝对路径）。SQLite 源不进枚举（由 sync_sqlite_sources 取数）
    let sections = scan_sections(home, &state);
    // 批量申请本次扫描的全部来源根目录（一次弹窗；已授权路径宿主静默跳过）。
    // 同一业务（一次扫描）预见 N 个目录的逐文件访问，逐个 fs_read 会弹 N 次框；
    // 先把整组根目录拿到手，回灌时的 task fs.read 单元（无弹窗面，is_granted）
    // 与会话明细直读（fs_read 弹窗面）全部前缀命中、静默放行。
    // 拒绝 → 整体降级 auth-required（与旧闸门同语义，但闸门从「activate 固定清单」
    // 换成「本次扫描实际要读的根目录」——claude projects 与会话源目录只有这里
    // 申请得到，旧闸门下它们静默读失败且无修复入口）
    let granted = h
        .fs_request_auth(&scan_auth_roots(&sections))
        .unwrap_or(false);
    state["authGranted"] = json!(granted);
    if !granted {
        state["status"] = json!("auth-required");
        write_state(h, &state);
        h.log_warn("usage: scan roots authorization declined; scan degraded");
        return emit_and_return(h, &state);
    }
    let windows = is_windows();
    let script = crate::hub::env::prepend_env(scan_script(&sections, windows), windows);
    let (command, args_vec) = shell_invocation(script, windows);

    let data_dir = DATA_DIR
        .get()
        .ok_or_else(|| anyhow::anyhow!("usage: data dir unavailable"))?;
    let seq = RUN_SEQ.fetch_add(1, AtomicOrdering::Relaxed);
    let output_path = format!("{data_dir}/runs/usage-scan-{seq}.log");
    let request = json!({
        "command": command,
        "args": args_vec,
        "output_path": output_path,
        "timeout_ms": SCAN_TIMEOUT_MS,
    });
    let run_id = h
        .process_run(&request.to_string())
        .map_err(|e| anyhow::anyhow!("usage: scan spawn failed: {e}"))?;

    pending()
        .lock()
        .map_err(|e| anyhow::anyhow!("usage: poisoned pending map: {e}"))?
        .insert(
            run_id,
            PendingRun {
                kind: "usage-scan".to_string(),
                output_path,
                cli: None,
                source: None,
            },
        );

    state["status"] = json!("syncing");
    state["error"] = json!(null);
    // 在途心跳起点：每批终态刷新；超窗未刷新即由 stale 守卫治愈
    state["scanStartedAt"] = json!(now_ms(h).unwrap_or(0));
    write_state(h, &state);
    h.log_info("usage scan started");
    emit_and_return(h, &state)
}

/// 枚举分段构造（纯函数，可测）：内置 JSONL 根目录 + 各来源用户目录
///
/// 分段 = (来源名, 根目录)。**内置默认路径**按注册表 Usage 源以当前 home
/// 展开（防家目录变更后 state 旧路径滞留）；state 里的其余目录（内置来源上
/// 追加的用户目录 + 自定义来源目录）逐条加入。同一来源的多个目录用同名分段
/// ——`== 分段 ==` 标记重复出现在枚举脚本里，[`crate::hub::skills::parse_listing`]
/// 会把它们全部归到该来源名下，适配器 / 水位键天然聚合。
///
/// `kind == "sqlite"` 的条目不取——SQLite 源（opencode）的库文件不是
/// `*.jsonl`，走 [`sync_sqlite_sources`] 同步查表而非文件枚举。
fn scan_sections(home: &str, state: &Value) -> Vec<(String, String)> {
    let mut sections: Vec<(String, String)> = Vec::new();
    for agent in agents::all() {
        let Some(spec) = agent.usage() else {
            continue;
        };
        if matches!(spec.source, UsageSource::Jsonl(_)) {
            sections.push((
                agent.id().to_string(),
                format!("{home}/{}", spec.source.seg()),
            ));
        }
    }
    if let Some(arr) = state.get("sources").and_then(|s| s.as_array()) {
        for src in arr {
            if src.get("kind").and_then(|k| k.as_str()) == Some("sqlite") {
                continue;
            }
            let name = src.get("name").and_then(|n| n.as_str()).unwrap_or("");
            if name.is_empty() {
                continue;
            }
            for path in super::sources::entry_paths(src) {
                if path.is_empty() {
                    continue;
                }
                // 内置默认路径已由注册表 Usage 源段覆盖；这里只收用户追加的目录
                if src
                    .get("builtin")
                    .and_then(|b| b.as_bool())
                    .unwrap_or(false)
                    && super::sources::builtin_default_path(home, name).as_deref()
                        == Some(path.as_str())
                {
                    continue;
                }
                sections.push((name.to_string(), path));
            }
        }
    }
    sections
}

/// 枚举脚本：分段输出各来源根目录下的 *.jsonl 文件（平台分派，与
/// skills scan_script 同款 `== 分段 ==` 标记；根目录不存在属常态）
///
/// 安全：unix 根路径经 `sh_quote` 单引号转义（自定义来源路径是用户可控输入，
/// 未经转义直接插双引号即可被 `$()` / 反引号注入命令）；Windows 根路径保留
/// 双引号包裹（cmd 引号内 & | < > 按字面处理），`"` 与 `%` 已在
/// add_source 入口拒绝（见 `path_rejected_for_script`）。
fn scan_script(sections: &[(String, String)], windows: bool) -> String {
    let mut parts: Vec<String> = vec![];
    for (key, root) in sections {
        if windows {
            parts.push(format!(
                "echo == {key} == & dir /s /b /a:-d \"{root}\\*.jsonl\" 2>nul"
            ));
        } else {
            parts.push(format!(
                "echo '== {key} =='\nfind {} -type f -name '*.jsonl' 2>/dev/null\n",
                sh_quote(root)
            ));
        }
    }
    if windows {
        parts.join(" & ")
    } else {
        parts.join("")
    }
}

/// 扫描授权根目录（纯函数，可测）：全部枚举分段根去重、剔除空路径
///
/// `fs_request_auth([])` 宿主直接放行（空批约定），空列表会落一个
/// 「什么都没问就 granted」的假象——本函数保证要么非空、要么调用方拿不到
/// 列表。来源目录全局唯一（add-source 时 path 唯一性校验），去重是防御性
/// 保险；顺序保留首个出现位置（弹窗路径列表按扫描分段序展示）。
pub(super) fn scan_auth_roots(sections: &[(String, String)]) -> Vec<String> {
    let mut seen: std::collections::HashSet<&str> = std::collections::HashSet::new();
    sections
        .iter()
        .filter_map(|(_, root)| {
            if root.is_empty() || !seen.insert(root.as_str()) {
                None
            } else {
                Some(root.clone())
            }
        })
        .collect()
}

/// 扫描进程回灌：解析 listing → 建队列 → 提交首批 job → 终态事件推进
///
/// **失败一律落终态**：内部任何 `?` 提前返回、或 pending 表里查不到该 run
/// （宿主未投递 / 停用清理后迟到），都不允许把 `status` 留在 `syncing`。
/// 异常详情只进插件日志，状态只留机器可读 code。
pub(crate) fn handle_scan_done(event: &ProcessDoneEvent) -> anyhow::Result<()> {
    match scan_done_inner(event) {
        Ok(()) => Ok(()),
        Err(e) => {
            let h = host();
            let mut state = read_state(&h);
            if state["status"] == json!("syncing") {
                state["status"] = json!("error");
                state["error"] = json!("scan-failed");
                state["scanStartedAt"] = json!(null);
                write_state(&h, &state);
                h.log_warn(&format!("usage: scan failed: {e}"));
                let _ = emit_and_return(&h, &state);
            }
            Err(e)
        }
    }
}

fn scan_done_inner(event: &ProcessDoneEvent) -> anyhow::Result<()> {
    let h = host();
    let output_path = {
        let mut map = pending()
            .lock()
            .map_err(|e| anyhow::anyhow!("usage: poisoned pending map: {e}"))?;
        map.remove(&event.run_id).map(|e| e.output_path)
    };
    let Some(output_path) = output_path else {
        // 该 run 已不在 pending 表（宿主未投递 / 停用清理后迟到）：这次回灌永远
        // 不会发生，若状态还在 syncing 就是卡死现场——落终态让用户能重试
        let mut state = read_state(&h);
        if state["status"] == json!("syncing") {
            state["status"] = json!("error");
            state["error"] = json!("scan-interrupted");
            state["scanStartedAt"] = json!(null);
            write_state(&h, &state);
            h.log_warn("usage: scan completion for unknown run; state reset to error");
            let _ = emit_and_return(&h, &state);
        }
        return Ok(());
    };

    let mut state = read_state(&h);
    if state["status"] != json!("syncing") {
        // 迟到回调：扫描已被取消 / 超时 / 治愈，不再启动队列
        return Ok(());
    }
    if event.timed_out {
        state["status"] = json!("error");
        state["error"] = json!("scan-timeout");
        state["scanStartedAt"] = json!(null);
        write_state(&h, &state);
        h.log_warn("usage scan timed out");
        return emit_and_return(&h, &state).map(|_| ());
    }

    // 枚举失败（如 shell 不可用）≠ 无文件：报错态推进
    let Some(output) = crate::hub::runs::take(&h, &output_path).ok().flatten() else {
        state["status"] = json!("error");
        state["error"] = json!("scan-output-unreadable");
        state["scanStartedAt"] = json!(null);
        write_state(&h, &state);
        h.log_warn("usage scan output unreadable");
        return emit_and_return(&h, &state).map(|_| ());
    };

    ensure_schema(&h)?;
    let listing = crate::hub::skills::parse_listing(&output);
    if listing.is_empty() {
        state["error"] = json!(null);
        state["status"] = json!("ok");
        state["syncedAt"] = json!(now_ms(&h).ok());
        state["scanStartedAt"] = json!(null);
        write_state(&h, &state);
        h.log_info("usage scan finished: no session files found");
        return emit_and_return(&h, &state).map(|_| ());
    }

    let now = now_ms(&h).unwrap_or(0);
    let per_adapter = per_adapter_counts(&state);
    // 上一轮可能还有在途 job（超时 / 取消后迟到）：先清空归属，旧终态按未知
    // jobId 放行，避免把旧计数记到新扫描上。
    worker::clear();
    {
        let mut guard = pipeline()
            .lock()
            .map_err(|e| anyhow::anyhow!("usage: scan pipeline poisoned: {e}"))?;
        *guard = Some(ScanPipeline {
            listing,
            cursor: 0,
            in_flight: 0,
            per_adapter,
            failures: 0,
        });
    }
    state["scanStartedAt"] = json!(now);
    write_state(&h, &state);
    pump(&h)
}

/// SQLite 源不参与 JSONL 文件计数；其余来源预置槽位，回灌时按名累加。
fn per_adapter_counts(state: &Value) -> HashMap<String, AdapterCounts> {
    let mut per_adapter = HashMap::new();
    if let Some(arr) = state.get("sources").and_then(|s| s.as_array()) {
        for src in arr {
            if src.get("kind").and_then(|k| k.as_str()) == Some("sqlite") {
                continue;
            }
            if let Some(name) = src.get("name").and_then(|n| n.as_str()) {
                per_adapter.insert(name.to_string(), AdapterCounts::default());
            }
        }
    }
    per_adapter
}

// ==================== 扫描队列（跨 guest 调用持有） ====================

#[derive(Default, Clone, Copy)]
struct AdapterCounts {
    files: u32,
    parsed: u32,
    skipped: u32,
    sessions: u32,
}

struct ScanPipeline {
    listing: Vec<(String, String)>,
    cursor: usize,
    in_flight: usize,
    per_adapter: HashMap<String, AdapterCounts>,
    failures: u32,
}

static PIPELINE: OnceLock<Mutex<Option<ScanPipeline>>> = OnceLock::new();

fn pipeline() -> &'static Mutex<Option<ScanPipeline>> {
    PIPELINE.get_or_init(|| Mutex::new(None))
}

/// 丢弃扫描队列与其在途归属；锁中毒时也要把能拿到的部分清掉，不把错误状态
/// 变成一次 wasm trap。
fn discard() {
    match pipeline().lock() {
        Ok(mut guard) => *guard = None,
        Err(poisoned) => *poisoned.into_inner() = None,
    }
    worker::clear();
}

/// 推进队列：在途未满且还有文件 → 继续读/提交；全部完成 → finalize。
///
/// 单次调用只处理到「在途上限」或队列耗尽为止；每个文件读盘/解析都有界，
/// 命令线程不会在扫描期间被整段长任务占住。
fn pump(h: &WasmHost) -> anyhow::Result<()> {
    // 状态已被取消 / 超时治愈：队列必须丢弃。否则 tick 会把后台队列继续推进，
    // 最终 finalize 把用户看到的 error 覆盖回 ok（不可撤销的假状态）。
    if read_state(h)["status"] != json!("syncing") {
        discard();
        return Ok(());
    }
    let began_in_flight = {
        let guard = pipeline()
            .lock()
            .map_err(|e| anyhow::anyhow!("usage: scan pipeline poisoned: {e}"))?;
        match guard.as_ref() {
            Some(p) => p.in_flight,
            None => return Ok(()),
        }
    };
    let mut processed = 0usize;
    let started = now_ms(h).unwrap_or(0);
    loop {
        if processed >= SCAN_PUMP_MAX_FILES {
            break;
        }
        let next = {
            let mut guard = pipeline()
                .lock()
                .map_err(|e| anyhow::anyhow!("usage: scan pipeline poisoned: {e}"))?;
            let Some(p) = guard.as_mut() else {
                return Ok(());
            };
            if p.failures > MAX_SCAN_FAILURES {
                None
            } else if p.in_flight >= SCAN_INFLIGHT_LIMIT || p.cursor >= p.listing.len() {
                break;
            } else {
                let item = p.listing[p.cursor].clone();
                p.cursor += 1;
                p.in_flight += 1;
                Some(item)
            }
        };
        let Some((adapter, path)) = next else {
            abort(h, "scan-failed");
            return Ok(());
        };
        if let Err(e) = process_one(h, &adapter, &path) {
            h.log_warn(&format!("usage: scan pipeline failed: {e}"));
            abort(h, "scan-failed");
            return Ok(());
        }
        processed += 1;
        if now_ms(h).unwrap_or(started).saturating_sub(started) >= SCAN_PUMP_BUDGET_MS {
            break;
        }
    }

    let (done, in_flight) = {
        let guard = pipeline()
            .lock()
            .map_err(|e| anyhow::anyhow!("usage: scan pipeline poisoned: {e}"))?;
        match guard.as_ref() {
            Some(p) => (p.cursor >= p.listing.len() && p.in_flight == 0, p.in_flight),
            None => return Ok(()),
        }
    };
    if done {
        finalize(h)
    } else if processed > 0 || in_flight < began_in_flight {
        // 只有本轮真的读了文件 / 提交了 job / 收到终态才刷新心跳。tick 每秒都会
        // 调 pump：若无进展也刷新，等待 worker 的扫描永远不会被判失活。
        heartbeat(h)
    } else {
        Ok(())
    }
}

/// 周期驱动：宿主 `bedcode.tick` 每秒调用一次，推进没有 worker 事件的批次
/// （水位未变的文件、空队列等）。没有扫描队列时立即返回。
pub(crate) fn tick_scan(h: &WasmHost) {
    if let Err(e) = pump(h) {
        h.log_warn(&format!("usage: scan tick failed: {e}"));
        abort(h, "scan-failed");
    }
}

/// 单个文件：读盘 → 水位判定 → worker（小文件）/ 主插件 summary-only（大文件）
fn process_one(h: &WasmHost, adapter: &str, path: &str) -> anyhow::Result<()> {
    let Some(content) = read_session_content(h, path) else {
        return finish(
            adapter,
            Finish {
                files: 1,
                skipped: 1,
                ..Default::default()
            },
        );
    };
    let size = content.len();
    if watermark_unchanged(h, adapter, path, size) {
        return finish(
            adapter,
            Finish {
                files: 1,
                skipped: 1,
                ..Default::default()
            },
        );
    }
    if size <= WORKER_INPUT_BUDGET {
        match worker::submit(adapter, path, &content, size) {
            Ok(_) => return Ok(()),
            Err(e) => h.log_warn(&format!("usage: {e}; fallback to in-plugin parse")),
        }
    }
    parse_and_finish(h, adapter, path, &content)
}

fn read_session_content(h: &WasmHost, path: &str) -> Option<String> {
    match h.fs_read(path) {
        Ok(Some(content)) => {
            if content.len() > MAX_FILE_BYTES {
                h.log_warn(&format!(
                    "usage: session file exceeds cap, skipped, size = {}",
                    content.len()
                ));
                None
            } else {
                Some(content)
            }
        }
        // 枚举与读取间隙被删除
        Ok(None) => None,
        Err(e) => {
            h.log_warn(&format!("usage: read session file failed: {}", e.message));
            None
        }
    }
}

fn parse_and_finish(h: &WasmHost, adapter: &str, path: &str, content: &str) -> anyhow::Result<()> {
    let Some(parsed) = parse_by_adapter_summary(adapter, content) else {
        return finish(
            adapter,
            Finish {
                files: 1,
                skipped: 1,
                ..Default::default()
            },
        );
    };
    let summary = SessionSummary::from(&parsed);
    let sessions = ingest_summary(h, adapter, path, &summary, content.len());
    finish(
        adapter,
        Finish {
            files: 1,
            parsed: 1,
            sessions,
            ..Default::default()
        },
    )
}

/// 落库 + 水位推进；文件名兜底会话 id（未知格式自定义来源）
fn ingest_summary(
    h: &WasmHost,
    adapter: &str,
    path: &str,
    summary: &SessionSummary,
    size: usize,
) -> u32 {
    let mut summary = summary.clone();
    if summary.cli_session_id.is_empty() {
        if let Some(stem) = file_stem(path) {
            summary.cli_session_id = format!("file:{stem}");
            if summary.title.is_none() {
                summary.title = Some(stem.to_string());
            }
        }
    }
    if summary.skipped_lines > 0 {
        h.log_warn(&format!(
            "usage: skipped unparseable lines, count = {}, adapter = {adapter}",
            summary.skipped_lines
        ));
    }
    let now = now_ms(h).unwrap_or(0);
    let sessions = upsert_summary(h, adapter, path, &summary, now);
    upsert_watermark(h, adapter, path, size, now);
    sessions
}

#[derive(Default)]
struct Finish {
    files: u32,
    parsed: u32,
    skipped: u32,
    sessions: u32,
    failure: u32,
}

fn finish(adapter: &str, done: Finish) -> anyhow::Result<()> {
    let mut guard = pipeline()
        .lock()
        .map_err(|e| anyhow::anyhow!("usage: scan pipeline poisoned: {e}"))?;
    let Some(p) = guard.as_mut() else {
        return Ok(());
    };
    let counts = p.per_adapter.entry(adapter.to_string()).or_default();
    counts.files += done.files;
    counts.parsed += done.parsed;
    counts.skipped += done.skipped;
    counts.sessions += done.sessions;
    p.in_flight = p.in_flight.saturating_sub(1);
    p.failures += done.failure;
    Ok(())
}

/// worker 终态：成功落库、失败记跳过，然后推进下一批。
///
/// 返回 `Ok(false)` = 不是 usage job（交给 callers 继续路由）；未知 jobId
/// （插件停用 / 重载后的迟到回调）同样返回 `false`。
pub(crate) fn on_worker_event(event_json: &str) -> anyhow::Result<bool> {
    let event: WorkerEvent = serde_json::from_str(event_json)
        .map_err(|e| anyhow::anyhow!("usage worker: malformed terminal event: {e}"))?;
    let Some(job) = worker::take(&event.job_id) else {
        return Ok(false);
    };
    let h = host();
    if read_state(&h)["status"] != json!("syncing") {
        // 扫描已被取消 / 超时 / 治愈：终态结果直接丢弃
        return Ok(true);
    }
    match event.state.as_str() {
        "succeeded" => {
            // 输出缺失 / 形状不对按该 job 失败处理并继续推进。若从这里直接返回
            // Err，在途计数不会回落、队列永久卡住（且 tick 心跳会一直续命）。
            match event
                .output
                .as_deref()
                .and_then(|raw| serde_json::from_str::<SessionSummary>(raw).ok())
            {
                Some(summary) => {
                    let sessions = ingest_summary(&h, &job.adapter, &job.path, &summary, job.size);
                    finish(
                        &job.adapter,
                        Finish {
                            files: 1,
                            parsed: 1,
                            sessions,
                            ..Default::default()
                        },
                    )?;
                }
                None => {
                    h.log_warn(&format!(
                        "usage: worker succeeded without a valid SessionSummary for {}",
                        job.path
                    ));
                    finish(
                        &job.adapter,
                        Finish {
                            files: 1,
                            skipped: 1,
                            failure: 1,
                            ..Default::default()
                        },
                    )?;
                }
            }
        }
        other => {
            h.log_warn(&format!(
                "usage: worker job {other} for {}: {}",
                job.path,
                event.error.as_deref().unwrap_or("")
            ));
            finish(
                &job.adapter,
                Finish {
                    files: 1,
                    skipped: 1,
                    failure: 1,
                    ..Default::default()
                },
            )?;
        }
    }
    pump(&h)?;
    Ok(true)
}

fn heartbeat(h: &WasmHost) -> anyhow::Result<()> {
    let mut state = read_state(h);
    if state["status"] == json!("syncing") {
        state["scanStartedAt"] = json!(now_ms(h).ok());
        write_state(h, &state);
    }
    Ok(())
}

fn finalize(h: &WasmHost) -> anyhow::Result<()> {
    let per_adapter = {
        let mut guard = pipeline()
            .lock()
            .map_err(|e| anyhow::anyhow!("usage: scan pipeline poisoned: {e}"))?;
        match guard.take() {
            Some(p) => p.per_adapter,
            None => return Ok(()),
        }
    };
    worker::clear();
    let mut state = read_state(h);
    if let Some(adapters) = state["adapters"].as_object_mut() {
        for (name, c) in per_adapter {
            adapters.insert(
                name,
                json!({
                    "files": c.files,
                    "parsed": c.parsed,
                    "skipped": c.skipped,
                    "sessions": c.sessions,
                    "error": null,
                }),
            );
        }
    }
    let now = now_ms(h).unwrap_or(0);
    sync_sqlite_sources(h, &mut state, now);
    // 正在使用的项目会话：每次扫描后统一重算（claude 读 ~/.claude.json 配置，
    // 其余适配器取各自最新会话；配置不可读时回退最新会话）
    state["activeSessions"] = json!(compute_active_sessions(h));
    state["error"] = json!(null);
    state["status"] = json!("ok");
    state["syncedAt"] = json!(now_ms(h).ok());
    state["scanStartedAt"] = json!(null);
    write_state(h, &state);
    h.log_info("usage scan finished");
    let _ = emit_and_return(h, &state);
    Ok(())
}

fn abort(h: &WasmHost, code: &str) {
    discard();
    let mut state = read_state(h);
    state["status"] = json!("error");
    state["error"] = json!(code);
    state["scanStartedAt"] = json!(null);
    write_state(h, &state);
    h.log_warn(&format!("usage: scan aborted, code = {code}"));
    let _ = emit_and_return(h, &state);
}

// ==================== Tests（纯函数单测） ====================

#[cfg(test)]
mod tests {
    use super::*;

    /// 枚举脚本：unix find -name 过滤 jsonl + 分段标记；Windows dir /s /b 通配
    #[test]
    fn scan_script_platform_shapes() {
        let sections = vec![
            ("claude".to_string(), "/home/u/.claude/projects".to_string()),
            ("pi".to_string(), "/home/u/.pi/agent/sessions".to_string()),
        ];
        let unix = scan_script(&sections, false);
        assert!(unix.contains("== claude =="));
        assert!(unix.contains("== pi =="));
        assert!(unix.contains("find '/home/u/.claude/projects' -type f -name '*.jsonl'"));
        assert!(unix.contains("2>/dev/null"));

        let win = scan_script(&sections, true);
        assert!(win.contains("dir /s /b /a:-d \"/home/u/.claude/projects\\*.jsonl\" 2>nul"));
        assert!(win.contains(" & "));
    }

    /// 注入防护：恶意路径（$() 命令替换 / 分号链）进单引号后仅作为 find 参数；
    /// 单引号路径经 '\'' 转义后不逃逸包裹
    #[test]
    fn scan_script_quotes_malicious_roots() {
        let sections = vec![(
            "evil".to_string(),
            "/tmp/a;$(touch /tmp/pwned);b".to_string(),
        )];
        let unix = scan_script(&sections, false);
        // $() 序列整体被单引号包裹：脚本输出逐字节比对，证明序列未逃逸
        assert_eq!(
            unix,
            "echo '== evil =='\nfind '/tmp/a;$(touch /tmp/pwned);b' -type f -name '*.jsonl' 2>/dev/null\n"
        );

        // 路径含单引号：'\'' 转义后不逃逸包裹，整体仍为单引号字符串
        let quoted = scan_script(&[("q".to_string(), "/tmp/it's here".to_string())], false);
        assert!(quoted.contains("find '/tmp/it'\\''s here' -type f -name '*.jsonl'"));
    }

    /// 扫描授权根目录：去重（防御）、空路径剔除、顺序保留首个出现位置
    #[test]
    fn scan_auth_roots_dedups_and_drops_empty() {
        let sections = vec![
            ("claude".to_string(), "/home/u/.claude/projects".to_string()),
            ("claude".to_string(), "/home/u/.claude/projects".to_string()),
            ("my-logs".to_string(), String::new()),
            ("my-logs".to_string(), "/data/logs".to_string()),
            ("pi".to_string(), "/home/u/.pi/agent/sessions".to_string()),
            ("dup".to_string(), "/home/u/.claude/projects".to_string()),
        ];
        let roots = scan_auth_roots(&sections);
        assert_eq!(
            roots,
            vec![
                "/home/u/.claude/projects".to_string(),
                "/data/logs".to_string(),
                "/home/u/.pi/agent/sessions".to_string(),
            ],
            "去重 + 空路径剔除 + 首个位置保序"
        );

        // 全空输入：不得产出任何授权路径（空批会被宿主直接判 granted，
        // 落一个「没问就放行」的假象给前端）
        assert!(scan_auth_roots(&[]).is_empty());
    }

    /// 枚举分段只含 JSONL 目录：opencode 的 SQLite 库不进文件枚举
    #[test]
    fn scan_sections_excludes_sqlite_source() {
        let state = json!({
            "sources": [
                { "name": "claude", "paths": ["/home/u/.claude/projects"], "kind": "jsonl", "builtin": true },
                { "name": "codex", "paths": ["/home/u/.codex/sessions"], "kind": "jsonl", "builtin": true },
                { "name": "opencode", "paths": ["/home/u/.local/share/opencode/opencode.db"], "kind": "sqlite", "builtin": true },
                { "name": "my-logs", "paths": ["/data/logs"], "kind": "jsonl", "builtin": false },
            ]
        });
        let sections = scan_sections("/home/u", &state);
        let names: Vec<&str> = sections.iter().map(|(n, _)| n.as_str()).collect();
        // 三内置 JSONL 根（顺序 = 注册表顺序）+ 一个自定义目录；opencode 不在其中
        assert_eq!(names, vec!["pi", "codex", "claude", "my-logs"]);
        assert!(!sections.iter().any(|(_, p)| p.contains("opencode.db")));

        // 自定义来源声明为 sqlite 也不进文件枚举（kind 是权威判据）
        let custom_sqlite = json!({
            "sources": [{ "name": "x-db", "paths": ["/data/x.db"], "kind": "sqlite", "builtin": false }]
        });
        assert!(!scan_sections("/home/u", &custom_sqlite)
            .iter()
            .any(|(n, _)| n == "x-db"));
    }

    /// 每来源多目录：同一来源的两个目录产出**同名分段**（parse_listing 会聚合），
    /// 内置来源上追加的用户目录也进枚举，内置默认路径不重复
    #[test]
    fn scan_sections_multiple_paths_per_source() {
        let state = json!({
            "sources": [
                {
                    "name": "pi",
                    "paths": ["/home/u/.pi/agent/sessions", "/home/u/pi-extra"],
                    "kind": "jsonl",
                    "builtin": true,
                },
                { "name": "my-logs", "paths": ["/data/a", "/data/b"], "kind": "jsonl", "builtin": false },
            ]
        });
        let sections = scan_sections("/home/u", &state);
        // 内置默认（.pi/agent/sessions）来自注册表 Usage 源，不重复收录；
        // 追加目录 pi-extra 与自定义来源的两个目录都要进枚举
        let names: Vec<&str> = sections.iter().map(|(n, _)| n.as_str()).collect();
        assert_eq!(
            names,
            vec!["pi", "codex", "claude", "pi", "my-logs", "my-logs"]
        );
        assert!(sections
            .iter()
            .any(|(n, p)| n == "pi" && p == "/home/u/pi-extra"));
        assert!(sections
            .iter()
            .any(|(n, p)| n == "my-logs" && p == "/data/a"));
        assert!(sections
            .iter()
            .any(|(n, p)| n == "my-logs" && p == "/data/b"));
    }

    /// 队列预置槽位不含 SQLite 源（它的计数由 sync_sqlite_sources 单独写）
    #[test]
    fn per_adapter_counts_skip_sqlite_sources() {
        let state = json!({
            "sources": [
                { "name": "pi", "kind": "jsonl" },
                { "name": "opencode", "kind": "sqlite" },
            ]
        });
        let counts = per_adapter_counts(&state);
        assert!(counts.contains_key("pi"));
        assert!(!counts.contains_key("opencode"));
    }
}
