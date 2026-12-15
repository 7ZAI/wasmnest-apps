//! Agent 配置一键备份 / 还原域
//!
//! 备份范围由注册表的 `backup_paths` / `backup_globs` 派生：只收集真正存在的
//! 配置文件、技能目录与插件目录，再叠加中心供应商预设（含明文凭据）与归档清单，
//! 打成一个 `.tar.gz` 交给用户保管；会话记录、日志、缓存与依赖目录不在备份面内。
//! 还原（[`restore`]）读取同一格式的归档，只恢复当前已安装 agent 的配置，
//! 未安装 / 安装状态无法确认的 agent 显式跳过。
//!
//! 路径存在性经一次 shell 探测取得（不依赖目录授权），真正读取配置前仍以
//! [`HostFs::fs_request_auth`] 征得用户同意；拒绝即 fail-visible，不静默产出
//! 不完整的归档。归档打包本身由 `host-process` 的 `tar` 完成（Windows 10 起
//! 系统自带 bsdtar），不引入第三方压缩依赖。

mod restore;

/// 还原命令入口（路由面与备份对称）
pub(crate) use restore::{
    get_plan as get_restore_plan, pick_file as pick_restore_file, run as run_restore,
};

use crate::hub::agents::{self, BackupGlob};
use crate::hub::providers;
use crate::hub::util::{is_windows, path_rejected_for_script, sh_quote, shell_invocation};
use crate::hub::{DATA_DIR, HOME};
use serde_json::{json, Value};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::HostPlatform;
use wasmnest_plugin_api::host::{HostFs, HostLog, HostProcess, HostStorage};
use wasmnest_plugin_api::wasm_host::WasmHost;

/// host-storage 键：上次备份结果（供再次打开面板时回显）
const BACKUP_KEY: &str = "backup";
/// 归档内清单文件名
const MANIFEST_FILE: &str = "manifest.json";
/// 归档内供应商预设文件名
const PRESETS_FILE: &str = "provider-presets.json";
/// 暂存目录名（相对插件数据根；宿主第一方免审，无需用户授权）
const STAGING_DIR: &str = "backup-staging";
/// 备份进程上限：配置目录通常只有几 MB，两分钟含慢盘与杀软扫描余量
const BACKUP_TIMEOUT_MS: u64 = 120_000;
/// 路径存在性探测上限（纯文件系统遍历）
const PROBE_TIMEOUT_MS: u64 = 15_000;
/// 归档内分类的展示顺序
const KIND_ORDER: [&str; 5] = ["settings", "providers", "mcp", "skills", "plugins"];

/// 计划中的一个备份路径（同一文件可同时承载多类语义，如 opencode.json
/// 既是设置又是供应商配置）
struct PlanItem {
    kinds: Vec<&'static str>,
    rel: String,
}

/// 一个 agent 的备份计划
struct AgentPlan {
    id: &'static str,
    display_name: &'static str,
    items: Vec<PlanItem>,
}

impl AgentPlan {
    fn kinds(&self) -> Vec<&'static str> {
        let mut kinds: Vec<&'static str> = Vec::new();
        for kind in KIND_ORDER {
            if self.items.iter().any(|item| item.kinds.contains(&kind)) {
                kinds.push(kind);
            }
        }
        kinds
    }

    fn paths(&self) -> Vec<&str> {
        self.items.iter().map(|item| item.rel.as_str()).collect()
    }
}

/// `agent.get-backup-plan`：已安装 agent 的备份范围 + 默认保存目录 + 上次结果
pub(crate) fn get_plan(h: &WasmHost) -> anyhow::Result<Value> {
    let home = HOME
        .get()
        .ok_or_else(|| anyhow::anyhow!("backup plan: home unavailable"))?;
    let plans = build_agent_plans(h, home);
    let shared = shared_items(h, home);
    let preset_count = match providers::count_presets(h) {
        Ok(count) => count,
        Err(e) => {
            h.log_warn(&format!("backup plan: provider preset count failed: {e}"));
            0
        }
    };
    let last = h
        .storage_get(BACKUP_KEY)
        .ok()
        .flatten()
        .and_then(|stored| stored.get("last").cloned())
        .unwrap_or(Value::Null);

    let agents: Vec<Value> = plans
        .iter()
        .map(|plan| {
            json!({
                "id": plan.id,
                "displayName": plan.display_name,
                "available": !plan.items.is_empty(),
                "kinds": plan.kinds(),
                "paths": plan.paths(),
            })
        })
        .collect();
    Ok(json!({
        "plan": {
            "defaultDir": default_dir(h, home),
            "agents": agents,
            "shared": {
                "available": !shared.is_empty(),
                "kinds": ["skills"],
                "paths": shared,
            },
            "presetCount": preset_count,
            "last": last,
        }
    }))
}

/// `agent.pick-backup-dir`：宿主目录选择器（用户取消返回 `picked=false`）
#[cfg(target_arch = "wasm32")]
pub(crate) fn pick_dir() -> anyhow::Result<Value> {
    let path = HostPlatform::platform_pick_folders(&WasmHost)
        .map_err(|e| anyhow::anyhow!("pick-backup-dir: {}", e.message))?
        .into_iter()
        .next()
        .unwrap_or_default();
    Ok(json!({ "picked": !path.is_empty(), "path": path }))
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn pick_dir() -> anyhow::Result<Value> {
    Err(anyhow::anyhow!(
        "pick-backup-dir unavailable outside wasm runtime"
    ))
}

/// `agent.run-backup`：按计划收集配置并打包为 tar.gz
///
/// 入参 `outputDir` 必须是用户目录选择器返回的已存在目录；空值走默认目录。
pub(crate) fn run(h: &WasmHost, args: &Value) -> anyhow::Result<Value> {
    match run_inner(h, args) {
        Ok(result) => Ok(result),
        Err(e) => {
            // 暂存文件含明文凭据：任何失败路径都先清掉，不把密钥留在插件数据目录
            cleanup_staging(h);
            save_last(
                h,
                json!({
                    "ok": false,
                    "path": Value::Null,
                    "bytes": Value::Null,
                    "finishedAt": now(h),
                    "agents": [],
                    "itemCount": 0,
                    "error": e.to_string(),
                }),
            );
            Err(e)
        }
    }
}

/// 清理暂存目录中的明文导出文件（幂等；失败只留日志）
fn cleanup_staging(h: &WasmHost) {
    let Some(dir) = DATA_DIR.get() else {
        return;
    };
    let _ = h.fs_delete(&format!("{dir}/{STAGING_DIR}/{MANIFEST_FILE}"));
    let _ = h.fs_delete(&format!("{dir}/{STAGING_DIR}/{PRESETS_FILE}"));
}

fn run_inner(h: &WasmHost, args: &Value) -> anyhow::Result<Value> {
    let home = HOME
        .get()
        .ok_or_else(|| anyhow::anyhow!("run-backup: home unavailable"))?;
    let output_dir = args
        .get("outputDir")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| default_dir(h, home));
    if !is_absolute_path(&output_dir) || path_rejected_for_script(&output_dir) {
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.backup.error.invalidDir");
    }

    let plans = build_agent_plans(h, home);
    let shared = shared_items(h, home);
    let item_count: usize = plans.iter().map(|p| p.items.len()).sum::<usize>() + shared.len();
    if item_count == 0 {
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.backup.error.empty");
    }

    // 读取配置与写入目标目录都先征得一次批量授权；拒绝即失败，不产出半截归档。
    // 授权粒度取每个条目的父目录（同目录多文件合并），避免几十条逐文件记录。
    let mut auth_roots: Vec<String> = Vec::new();
    for rel in plans
        .iter()
        .flat_map(|plan| plan.items.iter().map(|item| item.rel.as_str()))
        .chain(shared.iter().map(String::as_str))
    {
        let root = rel
            .rsplit_once('/')
            .map(|(parent, _)| parent)
            .unwrap_or(rel);
        if !auth_roots.iter().any(|existing| existing == root) {
            auth_roots.push(root.to_string());
        }
    }
    let mut auth_paths = vec![output_dir.clone()];
    for root in auth_roots {
        auth_paths.push(format!("{home}/{root}"));
    }
    let granted = h.fs_request_auth(&auth_paths).unwrap_or(false);
    if !granted {
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.backup.error.authDenied");
    }
    let dir_exists = h
        .fs_stat(&output_dir)
        .ok()
        .flatten()
        .map(|s| s.is_dir)
        .unwrap_or(false);
    if !dir_exists {
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.backup.error.invalidDir");
    }

    let presets = providers::export_presets(h)?;
    let created_at = now(h);
    let stamp = stamp_utc(created_at);
    let staging = DATA_DIR
        .get()
        .map(|dir| format!("{dir}/{STAGING_DIR}"))
        .ok_or_else(|| anyhow::anyhow!("run-backup: data dir unavailable"))?;
    h.fs_write(
        &format!("{staging}/{PRESETS_FILE}"),
        &serde_json::to_string_pretty(&presets)?,
    )
    .map_err(|e| anyhow::anyhow!("write provider-presets.json failed: {e}"))?;
    let manifest = build_manifest(home, created_at, &plans, &shared, presets.len());
    h.fs_write(
        &format!("{staging}/{MANIFEST_FILE}"),
        &serde_json::to_string_pretty(&manifest)?,
    )
    .map_err(|e| anyhow::anyhow!("write manifest.json failed: {e}"))?;

    let out_path = format!("{output_dir}/bedcode-agent-backup-{stamp}.tar.gz");
    let rels: Vec<String> = plans
        .iter()
        .flat_map(|plan| plan.items.iter().map(|item| item.rel.clone()))
        .chain(shared.iter().cloned())
        .collect();
    let script = tar_script(&out_path, &staging, home, &rels, is_windows());
    let res = run_sync(h, &script, BACKUP_TIMEOUT_MS)?;
    if res.timed_out {
        // 半成品同样含明文配置与凭据，失败路径先删掉再上抛
        let _ = h.fs_delete(&out_path);
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.backup.error.timeout");
    }
    if res.exit_code != Some(0) {
        let stderr = res.stderr.trim();
        h.log_warn(&format!("backup: tar failed: {stderr}"));
        let _ = h.fs_delete(&out_path);
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.backup.error.failed");
    }
    let bytes = h
        .fs_stat(&out_path)
        .ok()
        .flatten()
        .map(|s| s.size)
        .unwrap_or(0);
    let agent_ids: Vec<&str> = plans
        .iter()
        .filter(|plan| !plan.items.is_empty())
        .map(|plan| plan.id)
        .collect();
    let last = json!({
        "ok": true,
        "path": out_path,
        "bytes": bytes,
        "finishedAt": created_at,
        "agents": agent_ids,
        "itemCount": item_count,
        "error": Value::Null,
    });
    save_last(h, last.clone());
    cleanup_staging(h);
    h.log_info(&format!(
        "backup: archive written ({item_count} paths, {bytes} bytes)"
    ));
    Ok(json!({
        "ok": true,
        "path": last["path"],
        "bytes": bytes,
        "agents": last["agents"],
        "itemCount": item_count,
    }))
}

/// 构造各 agent 的备份计划（路径存在性经 shell 探测，不依赖目录授权）
fn build_agent_plans(h: &WasmHost, home: &str) -> Vec<AgentPlan> {
    let mut plans: Vec<AgentPlan> = Vec::new();
    for agent in agents::all() {
        let mut candidates: Vec<(String, &'static str)> = Vec::new();
        for path in agent.backup_paths() {
            candidates.push((path.rel.to_string(), path.kind));
        }
        for glob in agent.backup_globs() {
            candidates.extend(glob_candidates(h, home, glob));
        }
        if candidates.is_empty() {
            plans.push(AgentPlan {
                id: agent.id(),
                display_name: agent.display_name(),
                items: Vec::new(),
            });
            continue;
        }
        let abs: Vec<String> = candidates
            .iter()
            .map(|(rel, _)| format!("{home}/{rel}"))
            .collect();
        let existing = existing_paths(h, &abs);
        let mut items: Vec<PlanItem> = Vec::new();
        for (rel, kind) in candidates {
            let abs_rel = format!("{home}/{rel}").replace('\\', "/");
            if !existing.contains(&abs_rel) {
                continue;
            }
            if let Some(item) = items.iter_mut().find(|item| item.rel == rel) {
                if !item.kinds.contains(&kind) {
                    item.kinds.push(kind);
                }
                continue;
            }
            items.push(PlanItem {
                kinds: vec![kind],
                rel,
            });
        }
        plans.push(AgentPlan {
            id: agent.id(),
            display_name: agent.display_name(),
            items,
        });
    }
    plans
}

/// 共享技能库（Agent 之间共用的规范库）
fn shared_items(h: &WasmHost, home: &str) -> Vec<String> {
    let rel = ".agents/skills".to_string();
    let abs = vec![format!("{home}/{rel}")];
    let normalized = abs.iter().map(|p| p.replace('\\', "/")).collect::<Vec<_>>();
    if existing_paths(h, &normalized).is_empty() {
        Vec::new()
    } else {
        vec![rel]
    }
}

/// 目录下按后缀匹配的命名配置（`fs_read_dir` 失败时返回空，不阻断其余计划）
fn glob_candidates(h: &WasmHost, home: &str, glob: &BackupGlob) -> Vec<(String, &'static str)> {
    let dir = format!("{home}/{}", glob.dir);
    let Ok(entries) = h.fs_read_dir(&dir) else {
        return Vec::new();
    };
    entries
        .into_iter()
        .filter(|entry| matches!(entry.node_type, wasmnest_plugin_api::host::FsNodeType::File))
        .filter(|entry| entry.name.ends_with(glob.suffix))
        .map(|entry| (format!("{}/{}", glob.dir, entry.name), glob.kind))
        .collect()
}

/// 默认保存目录：用户下载目录优先，其次文档目录，最后家目录
fn default_dir(h: &WasmHost, home: &str) -> String {
    for name in ["Downloads", "Documents"] {
        let path = format!("{home}/{name}");
        if h.fs_stat(&path)
            .ok()
            .flatten()
            .map(|s| s.is_dir)
            .unwrap_or(false)
        {
            return path;
        }
    }
    home.to_string()
}

/// 批量判断绝对路径是否存在（unix `[ -e ]` / Windows `if exist`）
///
/// 路径来自注册表固定相对段与家目录，入口拒绝脚本元字符；探测输出按行匹配回
/// 输入集合，非路径回显不会误算。
fn existing_paths(h: &WasmHost, paths: &[String]) -> Vec<String> {
    let paths: Vec<&String> = paths
        .iter()
        .filter(|p| !path_rejected_for_script(p))
        .collect();
    if paths.is_empty() {
        return Vec::new();
    }
    let script = probe_script(&paths, is_windows());
    let Ok(result) = run_sync(h, &script, PROBE_TIMEOUT_MS) else {
        return Vec::new();
    };
    if result.timed_out {
        return Vec::new();
    }
    let mut wanted: Vec<String> = paths.iter().map(|p| (*p).replace('\\', "/")).collect();
    let mut found: Vec<String> = Vec::new();
    for line in result.stdout.lines() {
        let line = line.trim().trim_matches('"').replace('\\', "/");
        if let Some(pos) = wanted.iter().position(|p| *p == line) {
            found.push(wanted.swap_remove(pos));
        }
    }
    found
}

/// 存在性探测脚本（纯函数，双平台可测）
fn probe_script(paths: &[&String], windows: bool) -> String {
    if windows {
        paths
            .iter()
            .map(|p| format!("if exist \"{p}\" echo \"{p}\""))
            .collect::<Vec<_>>()
            .join(" & ")
    } else {
        let quoted = paths
            .iter()
            .map(|p| sh_quote(p))
            .collect::<Vec<_>>()
            .join(" ");
        format!("for p in {quoted}; do [ -e \"$p\" ] && printf '%s\\n' \"$p\"; done")
    }
}

fn build_manifest(
    home: &str,
    created_at: i64,
    plans: &[AgentPlan],
    shared: &[String],
    preset_count: usize,
) -> Value {
    let agents: Vec<Value> = plans
        .iter()
        .filter(|plan| !plan.items.is_empty())
        .map(|plan| {
            json!({
                "id": plan.id,
                "displayName": plan.display_name,
                "files": plan.items.iter().map(|item| json!({
                    "kinds": item.kinds,
                    // `relativePath` 是换机还原的权威字段；`path` 只保留给旧版
                    // 还原器做同 home 兼容，不能作为跨机定位依据。
                    "relativePath": item.rel,
                    "path": format!("{home}/{}", item.rel),
                })).collect::<Vec<_>>(),
            })
        })
        .collect();
    json!({
        "format": "bedcode-agent-backup",
        "version": 1,
        "createdAt": created_at,
        "createdAtUtc": iso_utc(created_at),
        "platform": crate::hub::util::os_platform(),
        "agents": agents,
        "sharedSkills": shared,
        "providerPresets": preset_count,
        "note": "Provider preset entries contain plaintext API keys.",
    })
}

/// tar 命令（纯函数，双平台可测）
///
/// 归档根放清单与预设导出，其余成员保留家目录相对路径；`node_modules` / `.git`
/// 是依赖与版本库缓存，进包只会让归档膨胀且可重建。
fn tar_script(out: &str, staging: &str, home: &str, rels: &[String], windows: bool) -> String {
    let mut parts: Vec<String> = vec!["tar --exclude=node_modules --exclude=.git -czf".to_string()];
    parts.push(quote(out, windows));
    parts.push("-C".to_string());
    parts.push(quote(staging, windows));
    parts.push(MANIFEST_FILE.to_string());
    parts.push(PRESETS_FILE.to_string());
    parts.push("-C".to_string());
    parts.push(quote(home, windows));
    for rel in rels {
        parts.push(quote(rel, windows));
    }
    parts.join(" ")
}

fn quote(path: &str, windows: bool) -> String {
    if windows {
        format!("\"{path}\"")
    } else {
        sh_quote(path)
    }
}

/// 同步跑一条 shell 命令（短命令用 `/bin/sh -c`，避免登录 shell 的 rc 开销；
/// Windows 仍走 `cmd /C` 的词切与 UTF-8 码页处理）
fn run_sync(
    h: &WasmHost,
    script: &str,
    timeout_ms: u64,
) -> anyhow::Result<wasmnest_plugin_api::host::ProcessSyncResult> {
    let (program, args) = if is_windows() {
        shell_invocation(script.to_string(), true)
    } else {
        (
            "/bin/sh".to_string(),
            vec!["-c".to_string(), script.to_string()],
        )
    };
    let request = json!({
        "command": program,
        "args": args,
        "timeout_ms": timeout_ms,
    });
    h.process_run_sync(&request.to_string())
        .map_err(|e| anyhow::anyhow!("backup process failed: {}", e.message))
}

fn save_last(h: &WasmHost, last: Value) {
    if let Err(e) = h.storage_set(BACKUP_KEY, &json!({ "last": last })) {
        h.log_warn(&format!("backup: persist state failed: {e}"));
    }
}

fn now(h: &WasmHost) -> i64 {
    wasmnest_plugin_api::host::HostConfig::config_get(
        h,
        wasmnest_plugin_api::host::ConfigKey::CurrentTimeMs,
    )
    .ok()
    .flatten()
    .and_then(|s| s.parse::<i64>().ok())
    .unwrap_or(0)
}

/// 绝对路径粗判：POSIX 根 / Windows 盘符 / UNC
fn is_absolute_path(path: &str) -> bool {
    path.starts_with('/')
        || path.starts_with("\\\\")
        || (path.len() >= 3
            && path.as_bytes()[0].is_ascii_alphabetic()
            && path.as_bytes()[1] == b':'
            && (path.as_bytes()[2] == b'/' || path.as_bytes()[2] == b'\\'))
}

/// 归档文件名时间戳（UTC，`YYYYMMDD-HHMMSS`）
fn stamp_utc(ms: i64) -> String {
    let (y, mo, d, h, mi, s) = utc_parts(ms);
    format!("{y:04}{mo:02}{d:02}-{h:02}{mi:02}{s:02}")
}

/// 归档清单里的可读时间（UTC ISO8601）
fn iso_utc(ms: i64) -> String {
    let (y, mo, d, h, mi, s) = utc_parts(ms);
    format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}:{s:02}Z")
}

fn utc_parts(ms: i64) -> (i64, i64, i64, i64, i64, i64) {
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let rem = secs.rem_euclid(86_400);
    let (y, mo, d) = civil_from_days(days);
    (
        y,
        mo as i64,
        d as i64,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60,
    )
}

/// Howard Hinnant 的 civil_from_days：Unix 天数 → 公历日期
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    (y + i64::from(m <= 2), m as u32, d as u32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kind_order_is_stable_and_deduplicated() {
        let plan = AgentPlan {
            id: "pi",
            display_name: "Pi",
            items: vec![
                PlanItem {
                    kinds: vec!["skills"],
                    rel: "a".into(),
                },
                PlanItem {
                    kinds: vec!["settings"],
                    rel: "b".into(),
                },
                PlanItem {
                    kinds: vec!["skills"],
                    rel: "c".into(),
                },
            ],
        };
        assert_eq!(plan.kinds(), vec!["settings", "skills"]);
    }

    #[test]
    fn manifest_keeps_relative_path_for_cross_machine_restore() {
        let plan = AgentPlan {
            id: "pi",
            display_name: "Pi",
            items: vec![PlanItem {
                kinds: vec!["settings"],
                rel: ".pi/agent/settings.json".into(),
            }],
        };
        let manifest = build_manifest("/home/u", 1_000, &[plan], &[], 0);
        let files = manifest["agents"][0]["files"].as_array().expect("files");
        assert_eq!(files[0]["relativePath"], ".pi/agent/settings.json");
        assert_eq!(files[0]["path"], "/home/u/.pi/agent/settings.json");
    }

    #[test]
    fn tar_script_quotes_paths_and_puts_manifest_first() {
        let rels = vec![".pi/agent/settings.json".to_string()];
        let unix = tar_script(
            "/home/u/My Backups/out.tar.gz",
            "/home/u/.wasmnest/bedcode/hub/backup-staging",
            "/home/u",
            &rels,
            false,
        );
        assert!(unix.starts_with("tar --exclude=node_modules --exclude=.git -czf "));
        assert!(unix.contains("'/home/u/My Backups/out.tar.gz'"));
        assert!(unix.contains("manifest.json provider-presets.json"));
        assert!(unix.contains("'.pi/agent/settings.json'"));

        let windows = tar_script(
            "C:/Users/u/Downloads/out.tar.gz",
            "C:/Users/u/.wasmnest/bedcode/hub/backup-staging",
            "C:/Users/u",
            &rels,
            true,
        );
        assert!(windows.contains("\"C:/Users/u/Downloads/out.tar.gz\""));
        assert!(windows.contains("\".pi/agent/settings.json\""));
    }

    #[test]
    fn probe_script_quotes_both_platforms() {
        let paths = [
            "/home/u/.pi/agent/settings.json".to_string(),
            "/home/u/.claude/skills".to_string(),
        ];
        let refs: Vec<&String> = paths.iter().collect();
        let unix = probe_script(&refs, false);
        assert!(unix.contains("[ -e \"$p\" ]"));
        assert!(unix.contains("'/home/u/.pi/agent/settings.json'"));
        let windows = probe_script(&refs, true);
        assert!(windows.contains("if exist \"/home/u/.pi/agent/settings.json\""));
        assert!(windows.contains("echo \"/home/u/.pi/agent/settings.json\""));
    }

    #[test]
    fn utc_stamp_and_iso_are_consistent() {
        // 2026-12-07T15:30:00Z = 1_796_657_400_000
        let ms = 1_796_657_400_000;
        assert_eq!(stamp_utc(ms), "20261207-153000");
        assert_eq!(iso_utc(ms), "2026-12-07T15:30:00Z");
    }

    #[test]
    fn absolute_path_accepts_posix_drive_and_unc() {
        assert!(is_absolute_path("/home/u/Downloads"));
        assert!(is_absolute_path("C:/Users/u"));
        assert!(is_absolute_path("C:\\Users\\u"));
        assert!(is_absolute_path("\\\\server\\share"));
        assert!(!is_absolute_path("relative/path"));
        assert!(!is_absolute_path(""));
    }

    #[test]
    fn backup_surface_covers_all_agents_and_expected_kinds() {
        for agent in agents::all() {
            let paths = agent.backup_paths();
            assert!(!paths.is_empty(), "{} backup paths", agent.id());
            for kind in ["settings", "providers", "skills"] {
                assert!(
                    paths.iter().any(|p| p.kind == kind),
                    "{} missing {kind}",
                    agent.id()
                );
            }
        }
    }
}
