//! Skills 管理域（票据 04）
//!
//! 真源模型：`~/.agents/skills` 为规范库；编辑 / GitHub 安装 / 本地导入都落
//! 规范库；**分发** = 逐文件复制到各 CLI 私有目录（claude `~/.claude/skills`、
//! pi `~/.pi/agent/skills`），以逐文件内容 hash 比对检测**副本落后**并一键
//! 重新分发（opencode/codex 无 skills 目录约定，不在 v1 分发面）。
//!
//! 目录枚举经 host-process 平台分派（WIT host-fs 无列举原语）：unix
//! `find -type f` / Windows `dir /s /b /a:-d`，沿用 detect.rs 的
//! `== 分段 ==` 标记输出。根目录不存在属常态，扫描按输出解析推进、
//! **不以 exit code 判失败**，仅超时视为失败。
//!
//! # 模块结构
//! - [`listing`]：列举解析 / 内容 hash / frontmatter / 分发判定（纯函数）
//! - [`scan`]：规范库扫描（枚举 → 逐 skill 采集 → 分发比对）
//! - [`editor`]：读 / 保存 / 分发命令
//! - [`delete`]：删除 / 卸载（规范库 + 全部分发副本一并删净）
//! - [`github`]：GitHub 安装（URL 解析 → trees API → raw 下载）
//! - [`search`]：skills.sh 联网搜索（精确查询 + 逐词近似合并）
//! - [`import`]：本地目录导入（pick-folders + 授权 → 枚举 → fs_copy）
//! - 本模块：域状态（host-storage `skills` 键，读-改-写 + 全量推送）+ 命令入口
//!
//! 编辑冲突检测用「保存前重读 + 内容比对」：WIT 无 stat 原语（mtime 不可得），
//! 内容比对严格更强（spec 的 mtime/hash 二选一取 hash 语义）。GitHub 安装走
//! JSON API + raw 文本下载（非流式 host-http 响应体强制 UTF-8，二进制
//! tarball 不可行；非 UTF-8 文件跳过记录，不可达报错提示代理/镜像）。

/// host-storage 键：Skills 域复合状态
pub(crate) const SKILLS_KEY: &str = "skills";
/// 分发目标（注册表派生）：声明了 skills 目录的 agent（claude / pi），
/// 值为家目录相对段；未声明的 agent（codex / opencode）自然不在分发面
pub(super) fn targets() -> Vec<(&'static str, &'static str)> {
    crate::hub::agents::all()
        .iter()
        .filter_map(|a| a.skills_seg().map(|seg| (a.id(), seg)))
        .collect()
}
/// 规范库家目录相对段
pub(super) const LIBRARY_SEG: &str = ".agents/skills";
/// 扫描/导入枚举超时：目录列举为纯文件系统遍历，30s 上限
pub(super) const SCAN_TIMEOUT_MS: u64 = 30_000;
/// 扫描在途无进展的判定窗口：枚举超时的 4 倍
///
/// 进程完成回调由宿主尽力投递：插件重载、应用退出或回调丢失时，`scanning`
/// 会随 host-storage 持久化下来，重入闸门（`scan`）又拒绝再次发起，重启也
/// 解不开。回灌阶段按 skill 刷新心跳，正常扫描不会触碰这条线；超过窗口即
/// 判失活，落 `error` 让用户能重试。
pub(super) const SCAN_STALE_MS: u64 = SCAN_TIMEOUT_MS * 4;
/// GitHub raw 跳过名单回显上限（全部计数在 skippedFiles）
pub(super) const SKIPPED_SAMPLE_CAP: usize = 20;

pub(super) static RUN_SEQ: AtomicU32 = AtomicU32::new(0);
// ==================== 状态（读-改-写） ====================

/// 分发目标根目录表：[(目标名, 绝对根)]
pub(super) fn target_roots(home: &str) -> Vec<(&'static str, String)> {
    targets()
        .into_iter()
        .map(|(name, seg)| (name, format!("{home}/{seg}")))
        .collect()
}

fn default_state(home: &str) -> Value {
    let mut targets = serde_json::Map::new();
    for (name, root) in target_roots(home) {
        targets.insert(name.to_string(), json!({ "root": root, "exists": false }));
    }
    json!({
        "status": "idle",
        "error": null,
        "scannedAt": null,
        "scanStartedAt": null,
        "libraryRoot": format!("{home}/{LIBRARY_SEG}"),
        "importing": false,
        "deleting": null,
        "skills": [],
        "targets": Value::Object(targets),
        "github": { "last": null },
        "import": { "last": null },
        "delete": { "last": null },
    })
}

pub(super) fn read_state(h: &WasmHost) -> Value {
    let home = HOME.get().map(|s| s.as_str()).unwrap_or("");
    h.storage_get(SKILLS_KEY)
        .ok()
        .flatten()
        .filter(|s| s.get("libraryRoot").is_some())
        .unwrap_or_else(|| default_state(home))
}

pub(super) fn write_state(h: &WasmHost, state: &Value) {
    if let Err(e) = h.storage_set(SKILLS_KEY, state) {
        h.log_warn(&format!("skills: persist state failed: {e}"));
    }
}

/// 全量状态推送前端（命令返回值与事件载荷同形）
pub(super) fn emit_and_return(h: &WasmHost, state: &Value) -> anyhow::Result<Value> {
    h.emit_event("plugin:bedcode:skills", state);
    Ok(json!({ "state": state }))
}

pub(super) fn library_root() -> anyhow::Result<String> {
    HOME.get()
        .map(|home| format!("{home}/{LIBRARY_SEG}"))
        .ok_or_else(|| anyhow::anyhow!("skills: home unavailable"))
}

// ==================== 扫描失活守卫 ====================

/// 扫描是否已失活（纯函数，可测）：`status == scanning` 且距上次心跳超窗。
///
/// 无心跳时间戳的 scanning 一律判失活：新代码每次进入 scanning 都会写
/// `scanStartedAt`，因此「已 scanning 却无心跳」只可能来自旧版本落库或写盘前
/// 崩溃，正是永久卡死现场的形态，放它继续卡着没有意义。
pub(super) fn scan_is_stale(state: &Value, now_ms: u64) -> bool {
    if state["status"] != json!("scanning") {
        return false;
    }
    match state.get("scanStartedAt").and_then(|v| v.as_u64()) {
        None => true,
        Some(started) => now_ms.saturating_sub(started) > SCAN_STALE_MS,
    }
}

/// 失活扫描落 `error` 并推前端（返回是否发生了治愈）。
///
/// fail-visible：状态不允许无限期停在 `scanning`——那会让「扫描中…」成为
/// 不可撤销的假状态（用户既看不到失败也点不动重试）。
pub(super) fn heal_stale_scan(h: &WasmHost, state: &mut Value) -> bool {
    if !scan_is_stale(state, now_ms(h).unwrap_or(0)) {
        return false;
    }
    state["status"] = json!("error");
    state["error"] = json!("scan-interrupted");
    state["scanStartedAt"] = json!(null);
    write_state(h, state);
    h.log_warn("skills: scan abandoned (no progress), state reset to error");
    let _ = emit_and_return(h, state);
    true
}
mod delete;
mod editor;
mod github;
mod import;
mod listing;
mod scan;
mod search;

/// 命令入口面（lib.rs 路由）
pub(crate) use delete::delete_skill;
pub(crate) use editor::{distribute, read_skill, save_skill};
pub(crate) use github::install_github;
pub(crate) use import::import_local;
pub(crate) use listing::parse_listing;
pub(crate) use scan::scan;
pub(crate) use search::search;

use super::{host, pending, HOME};
use crate::hub::install::now_ms;
use serde_json::{json, Value};
use std::sync::atomic::AtomicU32;
use wasmnest_plugin_api::events::ProcessDoneEvent;
use wasmnest_plugin_api::host::{HostEvents, HostLog, HostStorage};
use wasmnest_plugin_api::wasm_host::WasmHost;

use self::delete::handle_delete_done;
use self::import::handle_import_done;
use self::scan::handle_scan_done;

// ==================== 命令入口 ====================

/// 读取 Skills 域状态（前端挂载时拉取）
///
/// 失活扫描在**读侧**治愈：这是「重新打开面板即可重试」的那条路，也是
/// 升级后把旧版本落库的 `scanning` 卡死现场拉回可用状态的第一入口。
pub(crate) fn get_state(h: &WasmHost) -> anyhow::Result<Value> {
    let mut state = read_state(h);
    heal_stale_scan(h, &mut state);
    emit_and_return(h, &state)
}

/// 进程完成统一分派（lib.rs 按前缀路由）：先按 run_id 移除 pending 归属，
/// 再按 kind 分发（迟到/外部回调直接放行）
pub(crate) fn handle_process_done(event: &ProcessDoneEvent, kind: &str) -> anyhow::Result<()> {
    let removed = pending()
        .lock()
        .map_err(|e| anyhow::anyhow!("process-done: poisoned pending map: {e}"))?
        .remove(&event.run_id);
    let Some(entry) = removed else {
        return Ok(());
    };
    match kind {
        "skills-scan" => handle_scan_done(event, &entry.output_path),
        "skills-import" => {
            let src = entry.source.unwrap_or_default();
            handle_import_done(event, &entry.output_path, &src)
        }
        "skills-delete" => {
            let dir = entry.source.unwrap_or_default();
            handle_delete_done(event, &entry.output_path, &dir)
        }
        other => {
            host().log_warn(&format!("skills: unknown process kind {other}"));
            Ok(())
        }
    }
}
// ==================== Tests（纯函数单测） ====================

#[cfg(test)]
mod tests {
    use super::*;

    /// 扫描失活判定：只有「scanning + 心跳超窗 / 无心跳」才判失活；
    /// 心跳在窗内是慢回灌而非卡死，非在途状态永不误伤。
    #[test]
    fn scan_is_stale_only_for_abandoned_runs() {
        let now = 1_000_000_000u64;

        let stuck = json!({ "status": "scanning", "scanStartedAt": now - SCAN_STALE_MS - 1 });
        assert!(scan_is_stale(&stuck, now));

        let live = json!({ "status": "scanning", "scanStartedAt": now - 5_000 });
        assert!(!scan_is_stale(&live, now));

        // 边界：恰好等于窗口不算失活（严格大于才判定）
        let edge = json!({ "status": "scanning", "scanStartedAt": now - SCAN_STALE_MS });
        assert!(!scan_is_stale(&edge, now));

        // 旧版本落库 / 写盘前崩溃的现场：scanning 却没有心跳
        assert!(scan_is_stale(&json!({ "status": "scanning" }), now));
        assert!(scan_is_stale(
            &json!({ "status": "scanning", "scanStartedAt": null }),
            now
        ));

        for status in ["idle", "ready", "error"] {
            let s = json!({ "status": status, "scanStartedAt": 0 });
            assert!(!scan_is_stale(&s, now), "{status} 不该被判失活");
        }

        // 时钟回拨不得下溢成「超窗」
        let future = json!({ "status": "scanning", "scanStartedAt": now + 10_000 });
        assert!(!scan_is_stale(&future, now));
    }

    /// 默认状态带心跳槽位：进入 scanning 时写入，终态清空
    #[test]
    fn default_state_has_scan_heartbeat_slot() {
        let state = default_state("/home/u");
        assert_eq!(state["status"], json!("idle"));
        assert!(state.get("scanStartedAt").is_some());
        assert!(state["scanStartedAt"].is_null());
    }
}
