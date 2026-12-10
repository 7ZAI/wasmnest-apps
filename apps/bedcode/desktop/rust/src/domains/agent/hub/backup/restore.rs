//! Agent 配置一键还原域
//!
//! 归档格式与备份域对称：根目录是 `manifest.json` 与
//! `provider-presets.json`，其余成员为家目录相对路径。还原先校验归档成员路径，
//! 再解包到插件数据根下的暂存目录，只按清单中**位于对应 agent 备份面内**的
//! 安全相对路径复制回原位；清单里的绝对路径不直接作为写入目标。
//!
//! 还原范围只覆盖当前**已安装**的 agent（PATH 现场探测；探测无结论时回落
//! 探测状态，仍无结论则记 `unknown-install` 跳过），未安装 agent 的配置不落盘。
//! 共享技能库与中心供应商预设随已安装 agent 一并恢复；中心预设按 name 覆盖
//! 同名条目（含明文 key，只写插件库，不进日志与状态载荷）。

use super::{is_absolute_path, now, run_sync, KIND_ORDER, MANIFEST_FILE, PRESETS_FILE};
use crate::hub::agents::{self, BackupGlob, BackupPath};
use crate::hub::providers;
use crate::hub::util::{is_windows, path_rejected_for_script, sh_quote, shell_invocation};
use crate::hub::{DATA_DIR, HOME, STATE_KEY};
use serde_json::{json, Value};
use std::collections::{BTreeSet, HashMap};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::HostPlatform;
use wasmnest_plugin_api::host::{
    FsNodeType, HostFs, HostLog, HostProcess, HostStorage, ProcessSyncResult,
};
use wasmnest_plugin_api::wasm_host::WasmHost;

/// host-storage 键：上次还原结果（供再次打开面板时回显）
const RESTORE_KEY: &str = "restore";
/// 暂存目录名（相对插件数据根；宿主第一方免审，无需用户授权）
const STAGING_DIR: &str = "restore-staging";
/// 归档格式与版本（与备份清单一致）
const FORMAT: &str = "bedcode-agent-backup";
const VERSION: i64 = 1;
/// 共享技能库的家目录相对路径（备份清单只导出这一项）
const SHARED_SKILLS_REL: &str = ".agents/skills";
/// 解包上限：配置归档通常几 MB
const UNPACK_TIMEOUT_MS: u64 = 60_000;
/// 复制上限：慢盘与杀软扫描留余量
const RESTORE_TIMEOUT_MS: u64 = 120_000;
/// PATH 探测上限（登录 shell + 四个 `command -v`）
const PROBE_TIMEOUT_MS: u64 = 20_000;

/// 当前机器的安装判定
#[derive(Clone, Copy, PartialEq, Eq)]
enum InstallState {
    Installed,
    NotInstalled,
    Unknown,
}

impl InstallState {
    fn wire(self) -> &'static str {
        match self {
            Self::Installed => "installed",
            Self::NotInstalled => "not-installed",
            Self::Unknown => "unknown",
        }
    }
}

/// 清单中的一个文件（家目录相对路径；`kinds` 已过滤为已知分类）
struct ManifestFile {
    rel: String,
    kinds: Vec<&'static str>,
}

/// 清单中的一个 agent
struct ManifestAgent {
    id: String,

    files: Vec<ManifestFile>,
}

/// 解析后的归档清单
struct Manifest {
    created_at: i64,
    source_platform: String,
    agents: Vec<ManifestAgent>,
    shared_skills: Vec<String>,
}

/// 暂存目录中的实际条目（`present=false` 表示清单有、归档内缺失）
struct RestoreFile {
    rel: String,
    kinds: Vec<&'static str>,
    is_dir: bool,
    present: bool,
}

/// agent + 暂存条目 + 当前安装判定
struct PlannedAgent {
    id: &'static str,
    display_name: &'static str,
    install: InstallState,
    files: Vec<RestoreFile>,
}

impl PlannedAgent {
    fn restorable(&self) -> bool {
        self.install == InstallState::Installed && self.files.iter().any(|f| f.present)
    }

    fn skip_reason(&self) -> Option<&'static str> {
        if self.restorable() {
            return None;
        }
        Some(match self.install {
            InstallState::NotInstalled => "not-installed",
            InstallState::Unknown => "unknown-install",
            InstallState::Installed => "missing-files",
        })
    }

    fn kinds(&self) -> Vec<&'static str> {
        let mut kinds: Vec<&'static str> = Vec::new();
        for kind in KIND_ORDER {
            if self.files.iter().any(|f| f.kinds.contains(&kind)) {
                kinds.push(kind);
            }
        }
        kinds
    }
}

/// `agent.pick-restore-file`：宿主文件选择器（用户取消返回 `picked=false`）
#[cfg(target_arch = "wasm32")]
pub(crate) fn pick_file() -> anyhow::Result<Value> {
    let path = HostPlatform::platform_pick_files(&WasmHost)
        .map_err(|e| anyhow::anyhow!("pick-restore-file: {}", e.message))?
        .into_iter()
        .next()
        .unwrap_or_default();
    Ok(json!({ "picked": !path.is_empty(), "path": path }))
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn pick_file() -> anyhow::Result<Value> {
    Err(anyhow::anyhow!(
        "pick-restore-file unavailable outside wasm runtime"
    ))
}

/// `agent.get-restore-plan`：归档内范围 + 当前安装判定 + 上次还原结果
///
/// `archive` 为空时只返回上次结果（弹窗首次打开、尚未选文件）。
pub(crate) fn get_plan(h: &WasmHost, args: &Value) -> anyhow::Result<Value> {
    let result = get_plan_inner(h, args);
    cleanup_staging(h);
    result
}

fn get_plan_inner(h: &WasmHost, args: &Value) -> anyhow::Result<Value> {
    let last = stored_last(h);
    let Some(archive) = archive_arg(args)? else {
        return Ok(json!({ "plan": Value::Null, "last": last }));
    };
    let home = HOME
        .get()
        .ok_or_else(|| anyhow::anyhow!("get-restore-plan: home unavailable"))?;
    let staging = prepare_staging(h)?;
    let manifest = unpack_and_parse(h, &archive, &staging, home)?;

    let installs = detect_install_states(h);
    let planned = build_planned(h, &staging, &manifest, &installs);
    let shared_present = manifest
        .shared_skills
        .iter()
        .find(|rel| rel.as_str() == SHARED_SKILLS_REL)
        .and_then(|rel| staging_entry(h, &staging, rel));
    let has_restorable = planned.iter().any(PlannedAgent::restorable);
    let restorable_count = planned.iter().filter(|p| p.restorable()).count();
    let preset_count = match read_presets(h, &staging) {
        Ok(presets) => presets.len(),
        Err(e) => {
            h.log_warn(&format!("restore plan: provider presets rejected: {e}"));
            wasmnest_plugin_api::bail_with_code!(
                "com.wasmnest.bedcode.hub.restore.error.invalidArchive"
            );
        }
    };
    let bytes = h
        .fs_stat(&archive)
        .ok()
        .flatten()
        .map(|s| s.size)
        .unwrap_or(0);

    let agents: Vec<Value> = planned
        .iter()
        .map(|agent| {
            let missing = agent.files.iter().filter(|f| !f.present).count();
            json!({
                "id": agent.id,
                "displayName": agent.display_name,
                "installed": agent.install == InstallState::Installed,
                "installState": agent.install.wire(),
                "restorable": agent.restorable(),
                "kinds": agent.kinds(),
                "fileCount": agent.files.len(),
                "missingCount": missing,
                "skipReason": agent.skip_reason(),
            })
        })
        .collect();
    let unknown_agents: Vec<String> = manifest
        .agents
        .iter()
        .filter(|a| agents::get(&a.id).is_none())
        .map(|a| a.id.clone())
        .collect();

    h.log_info(&format!(
        "restore plan: archive inspected (agents = {}, restorable = {})",
        planned.len(),
        restorable_count
    ));
    Ok(json!({
        "plan": {
            "archive": archive,
            "bytes": bytes,
            "createdAt": manifest.created_at,
            "createdAtUtc": super::iso_utc(manifest.created_at),
            "sourcePlatform": manifest.source_platform,
            "crossPlatform": !manifest.source_platform.is_empty()
                && manifest.source_platform != crate::hub::util::os_platform(),
            "agents": agents,
            "unknownAgents": unknown_agents,
            "shared": {
                "available": shared_present.is_some(),
                "restorable": shared_present.is_some() && has_restorable,
                "kinds": ["skills"],
                "pathCount": if shared_present.is_some() { 1 } else { 0 },
            },
            "presetCount": preset_count,
            "restorableCount": restorable_count,
        },
        "last": last,
    }))
}

/// `agent.run-restore`：解包 → 校验清单 → 授权 → 覆盖已安装 agent 配置
pub(crate) fn run(h: &WasmHost, args: &Value) -> anyhow::Result<Value> {
    match run_inner(h, args) {
        Ok(result) => {
            cleanup_staging(h);
            Ok(result)
        }
        Err(e) => {
            cleanup_staging(h);
            let archive = args
                .get("archive")
                .and_then(Value::as_str)
                .map(str::trim)
                .unwrap_or("");
            save_last(
                h,
                json!({
                    "ok": false,
                    "archive": archive,
                    "restoredAgents": [],
                    "skippedAgents": [],
                    "itemCount": 0,
                    "presetCount": 0,
                    "finishedAt": now(h),
                    "error": e.to_string(),
                }),
            );
            Err(e)
        }
    }
}

fn run_inner(h: &WasmHost, args: &Value) -> anyhow::Result<Value> {
    let Some(archive) = archive_arg(args)? else {
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.restore.error.invalidFile");
    };
    let home = HOME
        .get()
        .ok_or_else(|| anyhow::anyhow!("run-restore: home unavailable"))?;
    let staging = prepare_staging(h)?;
    let manifest = unpack_and_parse(h, &archive, &staging, home)?;

    let installs = detect_install_states(h);
    let planned = build_planned(h, &staging, &manifest, &installs);
    // 预设必须在写任何配置之前校验：否则复制完成后才发现归档损坏，
    // 用户会得到「失败但配置已被覆盖」的半成品状态。
    let presets = match read_presets(h, &staging) {
        Ok(presets) => presets,
        Err(e) => {
            h.log_warn(&format!("restore: provider presets rejected: {e}"));
            wasmnest_plugin_api::bail_with_code!(
                "com.wasmnest.bedcode.hub.restore.error.invalidArchive"
            );
        }
    };
    let restorable: Vec<&PlannedAgent> = planned.iter().filter(|p| p.restorable()).collect();
    if restorable.is_empty() {
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.restore.error.empty");
    }

    let mut items: Vec<(String, bool)> = Vec::new();
    for agent in &restorable {
        for file in agent.files.iter().filter(|f| f.present) {
            if !items.iter().any(|(rel, _)| rel == &file.rel) {
                items.push((file.rel.clone(), file.is_dir));
            }
        }
    }
    let shared_present = manifest
        .shared_skills
        .iter()
        .find(|rel| rel.as_str() == SHARED_SKILLS_REL)
        .and_then(|rel| staging_entry(h, &staging, rel));
    if let Some(is_dir) = shared_present {
        if !items.iter().any(|(rel, _)| rel == SHARED_SKILLS_REL) {
            items.push((SHARED_SKILLS_REL.to_string(), is_dir));
        }
    }

    let auth_paths = auth_parent_dirs(home, &archive, &items);
    let granted = h.fs_request_auth(&auth_paths).unwrap_or(false);
    if !granted {
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.restore.error.authDenied");
    }

    let script = copy_script(home, &staging, &items, is_windows());
    let res = run_sync(h, &script, RESTORE_TIMEOUT_MS)?;
    if res.timed_out {
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.restore.error.timeout");
    }
    // 每条复制成功都会回写 `restored:<rel>`；只靠目标路径存在无法区分
    // 「复制成功」与「旧文件仍在但复制失败」（Windows 文件/目录类型冲突尤甚）。
    let restored = parse_restored_markers(&res.stdout);
    let missing: Vec<&str> = items
        .iter()
        .filter(|(rel, _)| {
            !restored.contains(rel.as_str())
                || !h.fs_exists(&format!("{home}/{rel}")).ok().unwrap_or(false)
        })
        .map(|(rel, _)| rel.as_str())
        .collect();
    if !missing.is_empty() || res.exit_code != Some(0) {
        h.log_warn(&format!(
            "restore: {} entries missing after copy (restored = {}, exit = {:?}, stderr = {})",
            missing.len(),
            restored.len(),
            res.exit_code,
            res.stderr.trim()
        ));
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.restore.error.partial");
    }

    let preset_result = providers::restore_presets(h, &presets)?;

    let restored_agents: Vec<&str> = restorable.iter().map(|agent| agent.id).collect();
    let restored_count = restored_agents.len();
    let skipped_agents: Vec<Value> = planned
        .iter()
        .filter_map(|agent| {
            agent
                .skip_reason()
                .map(|reason| json!({ "id": agent.id, "reason": reason }))
        })
        .chain(
            manifest
                .agents
                .iter()
                .filter(|a| agents::get(&a.id).is_none())
                .map(|a| json!({ "id": a.id, "reason": "unknown-agent" })),
        )
        .collect();
    let mut item_count = 0usize;
    for agent in &restorable {
        item_count += agent.files.iter().filter(|f| f.present).count();
    }
    if shared_present.is_some() {
        item_count += 1;
    }
    let last = json!({
        "ok": true,
        "archive": archive,
        "restoredAgents": restored_agents,
        "skippedAgents": skipped_agents,
        "itemCount": item_count,
        "presetCount": preset_result,
        "finishedAt": now(h),
        "error": Value::Null,
    });
    save_last(h, last.clone());
    h.log_info(&format!(
        "restore: applied (agents = {}, items = {}, presets = {})",
        restored_count, item_count, preset_result
    ));
    Ok(json!({
        "ok": true,
        "archive": last["archive"],
        "restoredAgents": last["restoredAgents"],
        "skippedAgents": last["skippedAgents"],
        "itemCount": item_count,
        "presetCount": preset_result,
        "last": last,
    }))
}

/// 归档入参：省略 / 空返回 `None`；非绝对路径或含脚本元字符显性拒绝
fn archive_arg(args: &Value) -> anyhow::Result<Option<String>> {
    let archive = args
        .get("archive")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    let Some(archive) = archive else {
        return Ok(None);
    };
    if !is_absolute_path(archive) || path_rejected_for_script(archive) {
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.restore.error.invalidFile");
    }
    Ok(Some(archive.to_string()))
}

/// 暂存目录绝对路径（插件数据根下；清理旧内容后返回）
fn prepare_staging(h: &WasmHost) -> anyhow::Result<String> {
    let staging = DATA_DIR
        .get()
        .map(|dir| format!("{dir}/{STAGING_DIR}"))
        .ok_or_else(|| anyhow::anyhow!("restore: data dir unavailable"))?;
    if path_rejected_for_script(&staging) {
        wasmnest_plugin_api::bail_with_code!("com.wasmnest.bedcode.hub.restore.error.failed");
    }
    cleanup_staging(h);
    let script = ensure_dir_script(&staging, is_windows());
    let _ = run_sync(h, &script, UNPACK_TIMEOUT_MS)?;
    Ok(staging)
}

/// 解包并解析清单；格式 / 路径异常一律 `invalidArchive`（不进入复制阶段）
fn unpack_and_parse(
    h: &WasmHost,
    archive: &str,
    staging: &str,
    home: &str,
) -> anyhow::Result<Manifest> {
    // 先列成员再解包：拒绝绝对路径 / 回退段 / 盘符，避免被篡改的归档在
    // 解包阶段写到家目录之外（复制阶段的路径校验只保护清单引用的条目）。
    let list = run_sync(h, &list_script(archive, is_windows()), UNPACK_TIMEOUT_MS)?;
    if list.timed_out || list.exit_code != Some(0) {
        h.log_warn(&format!(
            "restore: archive listing failed (timed_out = {}, stderr = {})",
            list.timed_out,
            list.stderr.trim()
        ));
        wasmnest_plugin_api::bail_with_code!(
            "com.wasmnest.bedcode.hub.restore.error.invalidArchive"
        );
    }
    if let Err(error) = validate_archive_members(&list.stdout) {
        h.log_warn(&format!("restore: archive member rejected: {error}"));
        wasmnest_plugin_api::bail_with_code!(
            "com.wasmnest.bedcode.hub.restore.error.invalidArchive"
        );
    }
    let types = run_sync(h, &type_script(archive, is_windows()), UNPACK_TIMEOUT_MS)?;
    if types.timed_out || types.exit_code != Some(0) {
        h.log_warn(&format!(
            "restore: archive type listing failed (timed_out = {}, stderr = {})",
            types.timed_out,
            types.stderr.trim()
        ));
        wasmnest_plugin_api::bail_with_code!(
            "com.wasmnest.bedcode.hub.restore.error.invalidArchive"
        );
    }
    if let Err(error) = validate_archive_member_types(&types.stdout) {
        h.log_warn(&format!("restore: archive member type rejected: {error}"));
        wasmnest_plugin_api::bail_with_code!(
            "com.wasmnest.bedcode.hub.restore.error.invalidArchive"
        );
    }
    let script = unpack_script(archive, staging, is_windows());
    let res = run_sync(h, &script, UNPACK_TIMEOUT_MS)?;
    if res.timed_out || res.exit_code != Some(0) {
        h.log_warn(&format!(
            "restore: unpack failed (timed_out = {}, stderr = {})",
            res.timed_out,
            res.stderr.trim()
        ));
        wasmnest_plugin_api::bail_with_code!(
            "com.wasmnest.bedcode.hub.restore.error.invalidArchive"
        );
    }
    let raw = match h.fs_read(&format!("{staging}/{MANIFEST_FILE}")) {
        Ok(Some(raw)) => raw,
        _ => {
            wasmnest_plugin_api::bail_with_code!(
                "com.wasmnest.bedcode.hub.restore.error.invalidArchive"
            );
        }
    };
    match parse_manifest(&raw, home) {
        Ok(manifest) => Ok(manifest),
        Err(e) => {
            h.log_warn(&format!("restore: manifest rejected: {e}"));
            wasmnest_plugin_api::bail_with_code!(
                "com.wasmnest.bedcode.hub.restore.error.invalidArchive"
            );
        }
    }
}

/// 解析备份清单（纯函数，双平台可测）
///
/// 文件条目优先读 `relativePath`（换机还原的权威字段），旧归档回落
/// `files[].path`（绝对路径，去掉**当前**家目录前缀后校验）；共享技能只接受
/// `.agents/skills`。
fn parse_manifest(raw: &str, home: &str) -> Result<Manifest, String> {
    let root: Value =
        serde_json::from_str(raw).map_err(|e| format!("manifest json invalid: {e}"))?;
    if root.get("format").and_then(Value::as_str) != Some(FORMAT) {
        return Err("manifest format mismatch".to_string());
    }
    if root.get("version").and_then(Value::as_i64) != Some(VERSION) {
        return Err("manifest version mismatch".to_string());
    }
    let home = home.replace('\\', "/");
    let home = home.trim_end_matches('/');
    let mut agents: Vec<ManifestAgent> = Vec::new();
    if let Some(list) = root.get("agents").and_then(Value::as_array) {
        for entry in list {
            let id = entry
                .get("id")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|id| !id.is_empty())
                .ok_or_else(|| "manifest agent id missing".to_string())?;

            let mut files: Vec<ManifestFile> = Vec::new();
            if let Some(file_list) = entry.get("files").and_then(Value::as_array) {
                for file in file_list {
                    let rel = match file.get("relativePath").and_then(Value::as_str) {
                        Some(relative) => {
                            let relative = relative.replace('\\', "/");
                            if !is_safe_rel(&relative) {
                                return Err(format!("manifest relative path unsafe: {relative}"));
                            }
                            relative
                        }
                        None => {
                            let path = file
                                .get("path")
                                .and_then(Value::as_str)
                                .ok_or_else(|| "manifest file path missing".to_string())?;
                            rel_in_home(home, path)
                                .ok_or_else(|| format!("manifest path outside home: {path}"))?
                        }
                    };
                    let kinds = file
                        .get("kinds")
                        .and_then(Value::as_array)
                        .map(|arr| {
                            KIND_ORDER
                                .iter()
                                .copied()
                                .filter(|kind| arr.iter().any(|v| v.as_str() == Some(*kind)))
                                .collect::<Vec<_>>()
                        })
                        .unwrap_or_default();
                    if let Some(existing) = files.iter_mut().find(|f| f.rel == rel) {
                        for kind in kinds {
                            if !existing.kinds.contains(&kind) {
                                existing.kinds.push(kind);
                            }
                        }
                    } else {
                        files.push(ManifestFile { rel, kinds });
                    }
                }
            }
            agents.push(ManifestAgent {
                id: id.to_string(),

                files,
            });
        }
    }
    let shared_skills: Vec<String> = root
        .get("sharedSkills")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(|rel| rel.replace('\\', "/"))
                .filter(|rel| rel == SHARED_SKILLS_REL)
                .collect()
        })
        .unwrap_or_default();
    let created_at = root.get("createdAt").and_then(Value::as_i64).unwrap_or(0);
    let source_platform = root
        .get("platform")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    Ok(Manifest {
        created_at,
        source_platform,
        agents,
        shared_skills,
    })
}

/// 绝对路径 → 家目录内安全相对路径（纯函数，双平台可测）
fn rel_in_home(home: &str, path: &str) -> Option<String> {
    let path = path.replace('\\', "/");
    let home = home.trim_end_matches('/');
    let rel = path.strip_prefix(&format!("{home}/"))?;
    if !is_safe_rel(rel) {
        return None;
    }
    Some(rel.to_string())
}

/// 家目录相对路径的安全判据：非空、非绝对、无回退段、无脚本元字符
fn is_safe_rel(rel: &str) -> bool {
    !rel.is_empty()
        && !rel.starts_with('/')
        && !rel.contains('\\')
        && !rel.contains(':')
        && !path_rejected_for_script(rel)
        && rel
            .split('/')
            .all(|seg| !seg.is_empty() && seg != "." && seg != "..")
}

/// 构造还原计划（只保留注册表已知 agent；未知 id 由调用方汇总展示）
fn build_planned(
    h: &WasmHost,
    staging: &str,
    manifest: &Manifest,
    installs: &HashMap<&'static str, InstallState>,
) -> Vec<PlannedAgent> {
    let mut planned: Vec<PlannedAgent> = Vec::new();
    for entry in &manifest.agents {
        let Some(agent) = agents::get(&entry.id) else {
            continue;
        };
        if planned.iter().any(|p| p.id == agent.id()) {
            continue;
        }
        let files: Vec<RestoreFile> = entry
            .files
            .iter()
            .filter(|file| {
                // 清单本身可能被手工编辑或篡改：只允许写回该 agent 声明的备份面，
                // 否则任意家目录文件（.bashrc / .ssh 等）都能成为还原目标。
                let allowed =
                    is_restorable_rel(agent.backup_paths(), agent.backup_globs(), &file.rel);
                if !allowed {
                    h.log_warn(&format!(
                        "restore: skipped path outside {} backup surface: {}",
                        agent.id(),
                        file.rel
                    ));
                }
                allowed
            })
            .map(|file| {
                let stat = staging_entry(h, staging, &file.rel);
                RestoreFile {
                    rel: file.rel.clone(),
                    kinds: file.kinds.clone(),
                    is_dir: stat.unwrap_or(false),
                    present: stat.is_some(),
                }
            })
            .collect();
        planned.push(PlannedAgent {
            id: agent.id(),
            display_name: agent.display_name(),
            install: installs
                .get(agent.id())
                .copied()
                .unwrap_or(InstallState::Unknown),
            files,
        });
    }
    planned
}

/// 还原目标必须落在对应 agent 的备份面内（精确路径或声明通配）
fn is_restorable_rel(paths: &[BackupPath], globs: &[BackupGlob], rel: &str) -> bool {
    if paths.iter().any(|path| path.rel == rel) {
        return true;
    }
    globs.iter().any(|glob| {
        rel.strip_prefix(&format!("{}/", glob.dir))
            .map(|name| !name.is_empty() && !name.contains('/') && name.ends_with(glob.suffix))
            .unwrap_or(false)
    })
}

/// 暂存目录中的条目是否存在；`Some(is_dir)`，缺失或为链接/特殊条目返回 `None`
///
/// 用目录枚举而不是 `fs_stat`：后者会跟随符号链接，恶意归档可借链接把
/// 家目录外的目标伪装成配置目录。目录内出现 `Other` 条目也整体拒绝。
fn staging_entry(h: &WasmHost, staging: &str, rel: &str) -> Option<bool> {
    let (parent, name) = match rel.rsplit_once('/') {
        Some((parent, name)) => (format!("{staging}/{parent}"), name),
        None => (staging.to_string(), rel),
    };
    if name.is_empty() {
        return None;
    }
    let entries = h.fs_read_dir(&parent).ok()?;
    let entry = entries.into_iter().find(|entry| entry.name == name)?;
    match entry.node_type {
        FsNodeType::File => Some(false),
        FsNodeType::Folder => {
            if staging_tree_contains_other(h, &format!("{parent}/{name}")) {
                None
            } else {
                Some(true)
            }
        }
        FsNodeType::Other => None,
    }
}

/// 目录树内出现符号链接 / 特殊条目即视为不可还原
fn staging_tree_contains_other(h: &WasmHost, dir: &str) -> bool {
    let Ok(entries) = h.fs_read_dir(dir) else {
        // 读不到就保守拒绝，避免把未知类型复制回家目录
        return true;
    };
    for entry in entries {
        match entry.node_type {
            FsNodeType::File => {}
            FsNodeType::Folder => {
                if staging_tree_contains_other(h, &format!("{dir}/{}", entry.name)) {
                    return true;
                }
            }
            FsNodeType::Other => return true,
        }
    }
    false
}

/// 当前安装判定：PATH 现场探测优先，无结论时回落探测状态
fn detect_install_states(h: &WasmHost) -> HashMap<&'static str, InstallState> {
    let probed = probe_installed(h);
    let detection = h
        .storage_get(STATE_KEY)
        .ok()
        .flatten()
        .unwrap_or(Value::Null);
    agents::all()
        .iter()
        .map(|agent| {
            let state = match &probed {
                Some(hits) => {
                    if hits.contains(agent.binary()) {
                        InstallState::Installed
                    } else {
                        InstallState::NotInstalled
                    }
                }
                None => match detection
                    .pointer(&format!("/clis/{}/installed", agent.id()))
                    .and_then(Value::as_bool)
                {
                    Some(true) => InstallState::Installed,
                    Some(false) => InstallState::NotInstalled,
                    None => InstallState::Unknown,
                },
            };
            (agent.id(), state)
        })
        .collect()
}

/// 现场探测已安装二进制；无结论返回 `None`（超时 / 脚本未跑完）
fn probe_installed(h: &WasmHost) -> Option<BTreeSet<String>> {
    let script = installed_probe_script(is_windows());
    let result = run_login_sync(h, &script, PROBE_TIMEOUT_MS).ok()?;
    if result.timed_out {
        return None;
    }
    parse_probe_output(&result.stdout)
}

/// 安装探测脚本（纯函数，双平台可测）
fn installed_probe_script(windows: bool) -> String {
    let binaries: Vec<&str> = agents::all().iter().map(|agent| agent.binary()).collect();
    if windows {
        let mut parts: Vec<String> = binaries
            .iter()
            .map(|binary| format!("where \"{binary}\" >nul 2>nul && echo installed:{binary}"))
            .collect();
        parts.push("echo probe:done".to_string());
        parts.join(" & ")
    } else {
        let names = binaries
            .iter()
            .map(|binary| sh_quote(binary))
            .collect::<Vec<_>>()
            .join(" ");
        format!(
            "for b in {names}; do command -v \"$b\" >/dev/null 2>&1 && printf 'installed:%s\\n' \"$b\"; done; printf 'probe:done\\n'"
        )
    }
}

/// 探测输出解析：必须看到尾段标记才算有结论
fn parse_probe_output(output: &str) -> Option<BTreeSet<String>> {
    if !output.lines().any(|line| line.trim() == "probe:done") {
        return None;
    }
    Some(
        output
            .lines()
            .filter_map(|line| line.trim().strip_prefix("installed:"))
            .map(str::to_string)
            .collect(),
    )
}

fn run_login_sync(
    h: &WasmHost,
    script: &str,
    timeout_ms: u64,
) -> anyhow::Result<ProcessSyncResult> {
    let (program, args) = shell_invocation(script.to_string(), is_windows());
    let request = json!({
        "command": program,
        "args": args,
        "timeout_ms": timeout_ms,
    });
    h.process_run_sync(&request.to_string())
        .map_err(|e| anyhow::anyhow!("restore probe failed: {}", e.message))
}

/// 读取归档根下的供应商预设数组（文件缺失视为空）
fn read_presets(h: &WasmHost, staging: &str) -> Result<Vec<Value>, String> {
    match h.fs_read(&format!("{staging}/{PRESETS_FILE}")) {
        Ok(Some(raw)) => serde_json::from_str::<Value>(&raw)
            .ok()
            .and_then(|value| value.as_array().cloned())
            .ok_or_else(|| "provider-presets.json invalid".to_string()),
        Ok(None) => Ok(Vec::new()),
        Err(e) => Err(e.message),
    }
}

/// 创建暂存目录（纯函数，双平台可测）
fn ensure_dir_script(dir: &str, windows: bool) -> String {
    if windows {
        format!(
            "if not exist \"{}\" mkdir \"{}\"",
            win_path(dir),
            win_path(dir)
        )
    } else {
        format!("mkdir -p {}", sh_quote(dir))
    }
}

/// 复制回执解析：兼容 Windows `echo "restored:<rel>"` 的双引号包裹
fn parse_restored_markers(output: &str) -> BTreeSet<String> {
    output
        .lines()
        .map(str::trim)
        .map(|line| line.trim_matches('"'))
        .filter_map(|line| line.strip_prefix("restored:"))
        .map(str::to_string)
        .collect()
}

/// 归档成员列表脚本（纯函数，双平台可测）
fn list_script(archive: &str, windows: bool) -> String {
    if windows {
        format!("tar -tzf \"{}\"", win_path(archive))
    } else {
        format!("tar -tzf {}", sh_quote(archive))
    }
}

/// 归档成员类型列表脚本（`tar -tvzf`；类型字符在行首）
fn type_script(archive: &str, windows: bool) -> String {
    if windows {
        format!("tar -tvzf \"{}\"", win_path(archive))
    } else {
        format!("tar -tvzf {}", sh_quote(archive))
    }
}

/// 归档成员类型校验：只接受普通文件与目录
///
/// 符号链接 / 硬链接 / 设备 / FIFO / socket 会把还原目标指向家目录之外，
/// 或让 `cp -R` 把链接本身带进配置目录；备份面不需要这些类型。
fn validate_archive_member_types(output: &str) -> Result<(), String> {
    for line in output.lines() {
        let line = line.trim_start();
        if line.is_empty() {
            continue;
        }
        let kind = line.as_bytes().first().copied().unwrap_or(b'?');
        if kind != b'-' && kind != b'd' {
            return Err(format!(
                "archive contains symlink or special entry: {}",
                line.trim()
            ));
        }
    }
    Ok(())
}

/// 归档成员路径校验：拒绝绝对路径、回退段、盘符与脚本元字符
///
/// `tar -tzf` 的输出按行读取；换行文件名在备份面内不会出现，恶意归档即使
/// 构造换行也无法越过 staging 根目录（解包目标已固定）。
fn validate_archive_members(output: &str) -> Result<(), String> {
    for line in output.lines() {
        let entry = line.trim();
        if entry.is_empty() {
            continue;
        }
        let normalized = entry.replace('\\', "/");
        let normalized = normalized.trim_start_matches("./");
        if normalized.is_empty() {
            continue;
        }
        if normalized.starts_with('/')
            || normalized.split('/').any(|seg| seg == "..")
            || normalized.contains(':')
            || path_rejected_for_script(normalized)
        {
            return Err(format!("unsafe archive member: {entry}"));
        }
    }
    Ok(())
}

/// 解包脚本（纯函数，双平台可测）
fn unpack_script(archive: &str, staging: &str, windows: bool) -> String {
    if windows {
        format!(
            "if not exist \"{dir}\" mkdir \"{dir}\" & tar -xzf \"{archive}\" -C \"{dir}\"",
            dir = win_path(staging),
            archive = win_path(archive)
        )
    } else {
        format!(
            "mkdir -p {} && tar -xzf {} -C {}",
            sh_quote(staging),
            sh_quote(archive),
            sh_quote(staging)
        )
    }
}

/// 授权路径：归档所在目录 + 目录条目的父目录 / 文件条目本身（去重）
///
/// 文件条目传文件路径本身，避免 `.claude.json` 这类家目录根文件把整个家目录
/// 纳入写授权面。Windows 选择器可能返回反斜杠路径，先统一 `/` 再切父目录。
fn auth_parent_dirs(home: &str, archive: &str, items: &[(String, bool)]) -> Vec<String> {
    let mut dirs: Vec<String> = Vec::new();
    let home = home.replace('\\', "/");
    for (rel, is_dir) in items {
        let target = format!("{home}/{rel}").replace('\\', "/");
        let path = if *is_dir {
            target
                .rsplit_once('/')
                .map(|(parent, _)| parent.to_string())
                .unwrap_or_else(|| home.clone())
        } else {
            target
        };
        if !dirs.iter().any(|existing| existing == &path) {
            dirs.push(path);
        }
    }
    let archive = archive.replace('\\', "/");
    let archive_parent = archive
        .rsplit_once('/')
        .map(|(parent, _)| parent.to_string())
        .unwrap_or_else(|| home.clone());
    if !dirs.iter().any(|existing| existing == &archive_parent) {
        dirs.push(archive_parent);
    }
    dirs
}

/// 复制脚本（纯函数，双平台可测）
///
/// 目标先删再复制，目录按内容替换而不是嵌套到旧目录里；每条复制成功回写
/// `restored:<rel>`，调用方据此识别「旧文件仍在但复制失败」的假成功。
/// Windows 同时尝试 `del` 与 `rmdir`，覆盖用户本地条目类型与归档不一致的情况。
fn copy_script(home: &str, staging: &str, items: &[(String, bool)], windows: bool) -> String {
    if windows {
        items
            .iter()
            .map(|(rel, is_dir)| {
                let src = win_path(&format!("{staging}/{rel}"));
                let dst = win_path(&format!("{home}/{rel}"));
                let parent = win_path(
                    &format!("{home}/{rel}")
                        .rsplit_once('/')
                        .map(|(parent, _)| parent.to_string())
                        .unwrap_or_else(|| home.to_string()),
                );
                if *is_dir {
                    format!(
                        "if not exist \"{parent}\" mkdir \"{parent}\" & if exist \"{dst}\" rmdir /S /Q \"{dst}\" & if exist \"{dst}\" del /F /Q \"{dst}\" & xcopy \"{src}\" \"{dst}\" /E /I /Y /Q && echo \"restored:{rel}\""
                    )
                } else {
                    format!(
                        "if not exist \"{parent}\" mkdir \"{parent}\" & if exist \"{dst}\" del /F /Q \"{dst}\" & if exist \"{dst}\" rmdir /S /Q \"{dst}\" & copy /Y \"{src}\" \"{dst}\" >nul && echo \"restored:{rel}\""
                    )
                }
            })
            .collect::<Vec<_>>()
            .join(" & ")
    } else {
        items
            .iter()
            .map(|(rel, _)| {
                let src = format!("{staging}/{rel}");
                let dst = format!("{home}/{rel}");
                let parent = dst
                    .rsplit_once('/')
                    .map(|(parent, _)| parent.to_string())
                    .unwrap_or_else(|| home.to_string());
                format!(
                    "mkdir -p {} && rm -rf -- {} && cp -R -p {} {} && printf 'restored:%s\\n' {}",
                    sh_quote(&parent),
                    sh_quote(&dst),
                    sh_quote(&src),
                    sh_quote(&dst),
                    sh_quote(rel)
                )
            })
            .collect::<Vec<_>>()
            .join("; ")
    }
}

/// Windows 脚本使用反斜杠路径（xcopy / rmdir / copy 的系统语义）
fn win_path(path: &str) -> String {
    path.replace('/', "\\")
}

/// 清理暂存目录（幂等；失败只留日志，不阻断命令结果）
fn cleanup_staging(h: &WasmHost) {
    let Some(dir) = DATA_DIR.get().map(|dir| format!("{dir}/{STAGING_DIR}")) else {
        return;
    };
    let script = if is_windows() {
        format!("rmdir /S /Q \"{}\" 2>nul", win_path(&dir))
    } else {
        format!("rm -rf -- {}", sh_quote(&dir))
    };
    if let Err(e) = run_sync(h, &script, PROBE_TIMEOUT_MS) {
        h.log_warn(&format!("restore: cleanup staging failed: {e}"));
    }
}

fn stored_last(h: &WasmHost) -> Value {
    h.storage_get(RESTORE_KEY)
        .ok()
        .flatten()
        .and_then(|stored| stored.get("last").cloned())
        .unwrap_or(Value::Null)
}

fn save_last(h: &WasmHost, last: Value) {
    if let Err(e) = h.storage_set(RESTORE_KEY, &json!({ "last": last })) {
        h.log_warn(&format!("restore: persist state failed: {e}"));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn manifest(agents: &str, shared: &str) -> String {
        format!(
            r#"{{"format":"bedcode-agent-backup","version":1,"createdAt":1796657400000,
            "platform":"linux","agents":{agents},"sharedSkills":{shared}}}"#
        )
    }

    #[test]
    fn manifest_parses_relative_path_across_home() {
        let raw = manifest(
            r#"[{"id":"pi","files":[{"kinds":["settings"],
                "relativePath":".pi/agent/settings.json",
                "path":"/home/old/.pi/agent/settings.json"}]}]"#,
            "[]",
        );
        let parsed = parse_manifest(&raw, "/home/new").expect("manifest should parse");
        assert_eq!(parsed.agents[0].files[0].rel, ".pi/agent/settings.json");
    }

    #[test]
    fn manifest_rejects_unsafe_relative_path() {
        for relative in ["../x", "/abs", ".pi/../.ssh", "a:b"] {
            let raw = manifest(
                &format!(
                    r#"[{{"id":"pi","files":[{{"kinds":["settings"],"relativePath":"{relative}"}}]}}]"#
                ),
                "[]",
            );
            assert!(
                parse_manifest(&raw, "/home/u").is_err(),
                "relative path should be rejected: {relative}"
            );
        }
    }

    #[test]
    fn manifest_parses_home_paths_and_kinds() {
        let raw = manifest(
            r#"[{"id":"pi","displayName":"Pi","files":[
                {"kinds":["settings","providers"],"path":"/home/u/.pi/agent/settings.json"},
                {"kinds":["skills"],"path":"/home/u/.pi/agent/skills"}
            ]}]"#,
            r#"["\u002eagents/skills"]"#,
        );
        let parsed = parse_manifest(&raw, "/home/u").expect("manifest should parse");
        assert_eq!(parsed.created_at, 1_796_657_400_000);
        assert_eq!(parsed.source_platform, "linux");
        assert_eq!(parsed.agents.len(), 1);
        assert_eq!(parsed.agents[0].id, "pi");
        assert_eq!(parsed.agents[0].files.len(), 2);
        assert_eq!(
            parsed.agents[0].files[0].kinds,
            vec!["settings", "providers"]
        );
        assert_eq!(parsed.agents[0].files[0].rel, ".pi/agent/settings.json");
        assert_eq!(parsed.shared_skills, vec![".agents/skills"]);
    }

    #[test]
    fn manifest_rejects_path_outside_home_and_traversal() {
        for path in [
            "/home/other/.pi/config.json",
            "/home/u/../etc/passwd",
            "/home/u/.pi/../../root/key",
            "/home/u/.pi/%TEMP%/x",
        ] {
            let raw = manifest(
                &format!(r#"[{{"id":"pi","files":[{{"kinds":["settings"],"path":"{path}"}}]}}]"#),
                "[]",
            );
            assert!(
                parse_manifest(&raw, "/home/u").is_err(),
                "path should be rejected: {path}"
            );
        }
    }

    #[test]
    fn manifest_rejects_wrong_format_and_version() {
        let wrong_format = r#"{"format":"other","version":1,"agents":[],"sharedSkills":[]}"#;
        assert!(parse_manifest(wrong_format, "/home/u").is_err());
        let wrong_version =
            r#"{"format":"bedcode-agent-backup","version":2,"agents":[],"sharedSkills":[]}"#;
        assert!(parse_manifest(wrong_version, "/home/u").is_err());
    }

    #[test]
    fn manifest_ignores_unknown_kinds_and_shared_entries() {
        let raw = manifest(
            r#"[{"id":"pi","files":[{"kinds":["settings","mystery"],"path":"/home/u/.pi/a.json"}]}]"#,
            r#"[".agents/skills",".ssh"]"#,
        );
        let parsed = parse_manifest(&raw, "/home/u").expect("manifest should parse");
        assert_eq!(parsed.agents[0].files[0].kinds, vec!["settings"]);
        assert_eq!(parsed.shared_skills, vec![".agents/skills"]);
    }

    #[test]
    fn manifest_windows_paths_normalize() {
        let raw = manifest(
            r#"[{"id":"codex","files":[{"kinds":["settings"],"path":"C:\\Users\\u\\.codex\\config.toml"}]}]"#,
            "[]",
        );
        let parsed = parse_manifest(&raw, "C:/Users/u").expect("manifest should parse");
        assert_eq!(parsed.agents[0].files[0].rel, ".codex/config.toml");
    }

    #[test]
    fn safe_rel_rejects_unsafe_shapes() {
        for rel in ["", "/abs", "../x", "a/../b", "a//b", "a\\b", "a:b", "a\nb"] {
            assert!(!is_safe_rel(rel), "rel should be rejected: {rel:?}");
        }
        assert!(is_safe_rel(".pi/agent/settings.json"));
        assert!(is_safe_rel(".agents/skills/demo"));
    }

    #[test]
    fn copy_script_replaces_instead_of_nesting() {
        let items = vec![
            (".pi/agent/settings.json".to_string(), false),
            (".claude/skills".to_string(), true),
        ];
        let unix = copy_script(
            "/home/u",
            "/home/u/.wasmnest/bedcode/hub/restore-staging",
            &items,
            false,
        );
        assert!(unix.contains("rm -rf -- '/home/u/.pi/agent/settings.json'"));
        assert!(unix.contains(
            "cp -R -p '/home/u/.wasmnest/bedcode/hub/restore-staging/.pi/agent/settings.json'"
        ));
        assert!(unix.contains("rm -rf -- '/home/u/.claude/skills'"));
        assert!(unix.contains("printf 'restored:%s\\n' '.pi/agent/settings.json'"));
        assert!(unix.contains("; "));

        let windows = copy_script(
            "C:/Users/u",
            "C:/Users/u/.wasmnest/bedcode/hub/restore-staging",
            &items,
            true,
        );
        assert!(windows.contains("\\Users\\u\\.pi\\agent\\settings.json"));
        assert!(windows.contains("xcopy"));
        assert!(windows.contains("rmdir /S /Q"));
        assert!(windows.contains("del /F /Q"));
        assert!(windows.contains("echo \"restored:.claude/skills\""));
        assert!(windows.contains(" & "));
    }

    #[test]
    fn unpack_and_dir_scripts_quote_paths() {
        assert_eq!(
            list_script("/home/u/a.tar.gz", false),
            "tar -tzf '/home/u/a.tar.gz'"
        );
        assert!(list_script("C:\\Users\\u\\a.tar.gz", true)
            .contains("tar -tzf \"C:\\Users\\u\\a.tar.gz\""));
        let unix = unpack_script("/home/u/My Backups/a.tar.gz", "/home/u/staging", false);
        assert!(unix.starts_with("mkdir -p '/home/u/staging' && tar -xzf "));
        assert!(unix.contains("'/home/u/My Backups/a.tar.gz'"));
        let windows = unpack_script(
            "C:\\Users\\u\\My Backups\\a.tar.gz",
            "C:/Users/u/staging",
            true,
        );
        assert!(windows.contains("mkdir \"C:\\Users\\u\\staging\""));
        assert!(windows.contains("tar -xzf \"C:\\Users\\u\\My Backups\\a.tar.gz\""));
    }

    #[test]
    fn probe_script_and_output_shape() {
        let unix = installed_probe_script(false);
        assert!(unix.contains("command -v"));
        assert!(unix.ends_with("printf 'probe:done\\n'"));
        let windows = installed_probe_script(true);
        assert!(windows.contains("where \"pi\""));
        assert!(windows.contains("echo probe:done"));

        let completed = parse_probe_output("installed:pi\ninstalled:claude\nprobe:done\n");
        assert_eq!(
            completed.expect("completed probe"),
            BTreeSet::from(["pi".to_string(), "claude".to_string()])
        );
        assert!(parse_probe_output("installed:pi\n").is_none());
    }

    #[test]
    fn skip_reason_covers_all_states() {
        let files = vec![RestoreFile {
            rel: ".pi/a".to_string(),
            kinds: vec!["settings"],
            is_dir: false,
            present: true,
        }];
        let installed = PlannedAgent {
            id: "pi",
            display_name: "Pi",
            install: InstallState::Installed,
            files,
        };
        assert!(installed.restorable());
        assert_eq!(installed.skip_reason(), None);
        let not_installed = PlannedAgent {
            id: "pi",
            display_name: "Pi",
            install: InstallState::NotInstalled,
            files: vec![],
        };
        assert_eq!(not_installed.skip_reason(), Some("not-installed"));
        let unknown = PlannedAgent {
            id: "pi",
            display_name: "Pi",
            install: InstallState::Unknown,
            files: vec![],
        };
        assert_eq!(unknown.skip_reason(), Some("unknown-install"));
        let missing = PlannedAgent {
            id: "pi",
            display_name: "Pi",
            install: InstallState::Installed,
            files: vec![RestoreFile {
                rel: ".pi/a".to_string(),
                kinds: vec![],
                is_dir: false,
                present: false,
            }],
        };
        assert_eq!(missing.skip_reason(), Some("missing-files"));
    }

    #[test]
    fn auth_parents_normalize_windows_backslashes() {
        let items = vec![
            (".pi/agent/settings.json".to_string(), false),
            (".claude/skills".to_string(), true),
        ];
        let dirs = auth_parent_dirs("C:\\Users\\u", "C:\\Users\\u\\Downloads\\a.tar.gz", &items);
        assert!(dirs.contains(&"C:/Users/u/.pi/agent/settings.json".to_string()));
        assert!(dirs.contains(&"C:/Users/u/.claude".to_string()));
        assert!(dirs.contains(&"C:/Users/u/Downloads".to_string()));
        assert!(
            !dirs.contains(&"C:/Users/u".to_string()),
            "文件条目与目录条目都不应把整个家目录纳入授权面"
        );
    }

    #[test]
    fn restore_targets_must_be_in_agent_backup_surface() {
        let paths = [
            BackupPath {
                kind: "settings",
                rel: ".pi/agent/settings.json",
            },
            BackupPath {
                kind: "skills",
                rel: ".pi/agent/skills",
            },
        ];
        let globs = [BackupGlob {
            kind: "providers",
            dir: ".codex",
            suffix: ".config.toml",
        }];
        assert!(is_restorable_rel(&paths, &globs, ".pi/agent/settings.json"));
        assert!(is_restorable_rel(&paths, &globs, ".pi/agent/skills"));
        assert!(is_restorable_rel(&paths, &globs, ".codex/a.config.toml"));
        assert!(!is_restorable_rel(&paths, &globs, ".bashrc"));
        assert!(!is_restorable_rel(
            &paths,
            &globs,
            ".codex/nested/a.config.toml"
        ));
        assert!(!is_restorable_rel(&paths, &globs, ".codex/a.toml"));
    }

    #[test]
    fn restored_markers_accept_shell_quoting() {
        let markers = parse_restored_markers(
            "restored:.pi/agent/settings.json\n\"restored:.claude/skills\"\n",
        );
        assert_eq!(
            markers,
            BTreeSet::from([
                ".pi/agent/settings.json".to_string(),
                ".claude/skills".to_string()
            ])
        );
        assert!(parse_restored_markers("noise\n").is_empty());
    }

    #[test]
    fn archive_member_types_reject_links_and_specials() {
        assert!(validate_archive_member_types(
            "-rw-r--r-- 0 u g 12 Dec 7 15:30 manifest.json\ndrwxr-xr-x 0 u g 0 Dec 7 15:30 .pi\n"
        )
        .is_ok());
        for line in [
            "lrwxrwxrwx 0 u g 4 Dec 7 15:30 link",
            "hrw-r--r-- 0 u g 12 Dec 7 15:30 hard",
            "crw-rw-rw- 0 u g 1 Dec 7 15:30 device",
            "prw-r--r-- 0 u g 0 Dec 7 15:30 fifo",
        ] {
            assert!(
                validate_archive_member_types(&format!("{line}\n")).is_err(),
                "member type should be rejected: {line}"
            );
        }
    }

    #[test]
    fn archive_members_reject_unsafe_paths() {
        assert!(validate_archive_members(
            "manifest.json\nprovider-presets.json\n.pi/agent/settings.json\n./x\n"
        )
        .is_ok());
        for entry in [
            "../x",
            "/etc/passwd",
            "a/../../b",
            "C:/Windows/x",
            "a\\..\\b",
        ] {
            assert!(
                validate_archive_members(&format!("{entry}\n")).is_err(),
                "archive member should be rejected: {entry}"
            );
        }
    }
}
