//! ACP 结构化运行域：Codex / Claude Code 的 adapter 探测、sidecar 启动、
//! 取消/关闭、进程回收与诊断。
//!
//! 结构关系：
//! - **adapter** 由各家 ACP 适配器提供（`codex-acp` / `claude-agent-acp`），
//!   按精确版本安装到插件自有目录，不随应用安装包分发；
//! - **sidecar** 是本仓 Node 脚本（随插件产物分发），一 run 一进程，持有
//!   adapter 的 stdio，并把 ACP 事件翻译成既有桥接回环路由的载荷；
//! - **本模块**只做宿主侧编排：校验依赖、创建运行事实、启动/终止 sidecar、
//!   记录失败与诊断。协议与权限裁决在 sidecar 内完成，插件不直接与 adapter
//!   对话（宿主进程原语没有双向 stdio）。
//!
//! 安全边界：sidecar 是宿主权限门之外的同机进程，其工作区约束由 sidecar
//! 自身的路径规范化与白名单策略执行（不是内核强制）；本模块只负责把项目
//! 目录、run 身份与 adapter 入口交给它，不传任何账号凭据。

use serde_json::{json, Value};

/// 随包 sidecar 源文件名（构建链按此名复制到插件资源根）
pub const SIDECAR_SOURCE: &str = "wasmnest_acp_sidecar.mjs";
/// sidecar 源内容（内容哈希决定落地目录；升级即换目录）
const SIDECAR_CONTENT: &str = include_str!("../../../../../scripts/wasmnest_acp_sidecar.mjs");
/// 桥接协议版本（`cancel` kind 引入后递增；sidecar 不兼容时显性拒绝）
pub const BRIDGE_PROTOCOL_VERSION: u32 = 2;
/// 一条 structured run 的 sidecar 最长存活时间（宿主进程超时上限；run 结束由
/// 取消/关闭/进程退出回收，不依赖该超时）
const SIDECAR_TIMEOUT_MS: u64 = 24 * 60 * 60 * 1000;
const INSTALL_TIMEOUT_MS: u64 = 300_000;
const SHORT_TIMEOUT_MS: u64 = 10_000;
const PROBE_TTL_SECS: u64 = 15;
/// 取消后等待 adapter 收敛当前轮的时间窗口（超时由 sidecar 强制关闭）
pub const CANCEL_GRACE_MS: i64 = 5_000;

/// 一条 adapter 的钉版声明（唯一真源：agent ↔ adapter ↔ npm 包 ↔ 精确版本）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct AdapterPin {
    /// agent id（与 Agent Hub 注册表一致）
    pub cli: &'static str,
    /// 展示名（诊断与 i18n 兜底）
    pub display_name: &'static str,
    /// ACP adapter 名（写进运行事实）
    pub adapter_name: &'static str,
    /// npm 包名（安装与探测来源）
    pub npm_package: &'static str,
    /// 精确版本（发布前复检 registry）
    pub pinned_version: &'static str,
    /// package.json `bin` 里的键（入口解析优先用）
    pub bin_name: &'static str,
}

const ADAPTERS: [AdapterPin; 2] = [
    AdapterPin {
        cli: "codex",
        display_name: "Codex",
        adapter_name: "codex-acp",
        npm_package: "@agentclientprotocol/codex-acp",
        pinned_version: "2.13.0",
        bin_name: "codex-acp",
    },
    AdapterPin {
        cli: "claude",
        display_name: "Claude Code",
        adapter_name: "claude-agent-acp",
        npm_package: "@agentclientprotocol/claude-agent-acp",
        pinned_version: "0.117.0",
        bin_name: "claude-agent-acp",
    },
];

/// agent id → adapter 钉版声明；非 ACP agent 返回 None。
pub fn pin_for(cli: &str) -> Option<&'static AdapterPin> {
    ADAPTERS.iter().find(|pin| pin.cli == cli)
}

/// 该 agent 是否走 structured 运行形态（Codex / Claude 固定走 ACP）。
pub fn is_structured_agent(cli: &str) -> bool {
    pin_for(cli).is_some()
}

/// 是否具备 structured 运行能力（不判断依赖是否已安装）。
pub fn supports_structured(cli: &str) -> bool {
    pin_for(cli).is_some()
}

/// 适配器修复提示：计划被拒 / 运行失败时点名缺什么、去哪里补。
pub fn repair_hint(cli: &str) -> String {
    match pin_for(cli) {
        Some(pin) => format!(
            "install adapter `{}` {} in Agent 编排 → Agent 智能体",
            pin.adapter_name, pin.pinned_version
        ),
        None => format!("agent `{cli}` has no ACP adapter mapping"),
    }
}

/// 外部 CLI（npm / node）脚本的 PATH 包装：unix 登录 shell 不读 `~/.bashrc`，
/// nvm 等交互态 PATH 注入会丢，`npm` / `node` 直接 127；先做与 CLI 探测同源的
/// PATH 引导，再前置 hub 自持的 node 目录与 npm prefix（Windows 只需后者）。
fn with_path_env(script: String, windows: bool) -> String {
    if windows {
        crate::hub::prepend_env(script, true)
    } else {
        format!(
            "{}{}",
            crate::hub::path_bootstrap_unix(),
            crate::hub::prepend_env(script, false)
        )
    }
}

#[cfg(target_arch = "wasm32")]
mod host_impl {
    use super::*;
    use std::collections::BTreeMap;
    use std::sync::{Mutex, OnceLock};
    use wasmnest_plugin_api::host::{
        ConfigKey, HostApp, HostConfig, HostLog, HostProcess, HostStorage,
    };
    use wasmnest_plugin_api::wasm_host::WasmHost;

    /// 探测缓存（安装/设置变更会清空；短 TTL 保证删文件后能转未安装）
    static PROBE_CACHE: OnceLock<Mutex<Option<(u64, Value)>>> = OnceLock::new();
    /// sidecar run-id → bedcode run-id（进程完成回调按此归属）
    static SIDECARS: OnceLock<Mutex<BTreeMap<String, String>>> = OnceLock::new();

    fn cache() -> &'static Mutex<Option<(u64, Value)>> {
        PROBE_CACHE.get_or_init(|| Mutex::new(None))
    }

    fn sidecars() -> &'static Mutex<BTreeMap<String, String>> {
        SIDECARS.get_or_init(|| Mutex::new(BTreeMap::new()))
    }

    fn clear_cache() {
        if let Ok(mut guard) = cache().lock() {
            *guard = None;
        }
    }

    fn now_epoch() -> u64 {
        crate::config::model::unix_from_rfc3339(&crate::config::model::now_rfc3339()).unwrap_or(0)
    }

    fn acp_root() -> Result<String, String> {
        crate::hub::data_dir()
            .map(|dir| format!("{}/acp", dir.trim_end_matches('/')))
            .ok_or_else(|| "acp: plugin data directory unavailable".to_string())
    }

    fn npm_root() -> Result<String, String> {
        Ok(format!("{}/npm", acp_root()?))
    }

    fn sidecar_root() -> Result<(String, String), String> {
        let digest = sha256_hex(SIDECAR_CONTENT.as_bytes());
        let short = &digest[..16];
        let dir = format!("{}/sidecar/{}", acp_root()?, short);
        Ok((dir, short.to_string()))
    }

    fn package_dir(pin: &AdapterPin) -> Result<String, String> {
        Ok(format!("{}/node_modules/{}", npm_root()?, pin.npm_package))
    }

    fn package_json_path(pin: &AdapterPin) -> Result<String, String> {
        Ok(format!("{}/package.json", package_dir(pin)?))
    }

    fn sha256_hex(bytes: &[u8]) -> String {
        use sha2::{Digest, Sha256};
        let mut hasher = Sha256::new();
        hasher.update(bytes);
        hex::encode(hasher.finalize())
    }

    fn run_sync(
        script: String,
        timeout_ms: u64,
    ) -> Result<wasmnest_plugin_api::host::ProcessSyncResult, String> {
        let windows = crate::hub::is_windows();

        let (command, args) = crate::hub::shell_invocation(script, windows);
        let request = json!({
            "command": command,
            "args": args,
            "timeout_ms": timeout_ms,
        });
        HostProcess::process_run_sync(&WasmHost, &request.to_string())
            .map_err(|e| format!("acp process: {}", e.message))
    }

    fn read_text(path: &str) -> Result<Option<String>, String> {
        let script = if crate::hub::is_windows() {
            format!("type \"{}\"", path.replace('"', "\"\""))
        } else {
            format!("cat {}", crate::hub::sh_quote(path))
        };
        let result = run_sync(script, SHORT_TIMEOUT_MS)?;
        if result.timed_out || result.exit_code != Some(0) {
            return Ok(None);
        }
        Ok(Some(result.stdout))
    }

    fn exists(path: &str) -> bool {
        let script = if crate::hub::is_windows() {
            format!(
                "if exist \"{}\" (exit 0) else (exit 1)",
                path.replace('"', "\"\"")
            )
        } else {
            format!("test -e {}", crate::hub::sh_quote(path))
        };
        run_sync(script, SHORT_TIMEOUT_MS)
            .map(|result| !result.timed_out && result.exit_code == Some(0))
            .unwrap_or(false)
    }

    fn cli_installed(cli: &str) -> Result<bool, String> {
        let state = crate::hub::invoke_command("agent.get-state", Value::Null)
            .map_err(|e| e.to_string())?;
        Ok(state["state"]["clis"][cli]["installed"] == Value::Bool(true))
    }

    /// 登录态探针：只看 CLI 自己的凭据文件是否存在，不读取内容，不转发。
    /// 判定不出来时返回 `unknown`（不把「不知道」说成「未登录」）。
    fn login_state(cli: &str) -> String {
        let home = match WasmHost.config_get(ConfigKey::HomeDir) {
            Ok(Some(home)) => home,
            _ => return "unknown".to_string(),
        };
        let paths: Vec<String> = match cli {
            "codex" => vec![format!("{home}/.codex/auth.json")],
            "claude" => vec![
                format!("{home}/.claude/.credentials.json"),
                format!("{home}/.claude.json"),
            ],
            _ => Vec::new(),
        };
        if paths.is_empty() {
            return "unknown".to_string();
        }
        if paths.iter().any(|path| exists(path)) {
            "logged-in".to_string()
        } else {
            "logged-out".to_string()
        }
    }

    fn parse_bin(package: &Value, pin: &AdapterPin) -> Option<String> {
        let bin = package.get("bin")?;
        if let Some(single) = bin.as_str() {
            return Some(single.to_string());
        }
        let object = bin.as_object()?;
        object
            .get(pin.bin_name)
            .and_then(Value::as_str)
            .or_else(|| object.values().find_map(Value::as_str))
            .map(str::to_string)
    }

    fn probe_cli(pin: &AdapterPin) -> Value {
        let installed = cli_installed(pin.cli).unwrap_or(false);
        let adapter_json = package_json_path(pin)
            .ok()
            .and_then(|path| read_text(&path).ok().flatten())
            .and_then(|text| serde_json::from_str::<Value>(&text).ok());
        let adapter_version = adapter_json
            .as_ref()
            .and_then(|package| package.get("version"))
            .and_then(Value::as_str)
            .map(str::to_string);
        let version_matched = adapter_version.as_deref() == Some(pin.pinned_version);
        let adapter_entry = adapter_json.as_ref().and_then(|package| {
            parse_bin(package, pin).and_then(|bin| {
                let dir = package_dir(pin).ok()?;
                Some(format!(
                    "{}/{}",
                    dir.trim_end_matches('/'),
                    bin.trim_start_matches("./")
                ))
            })
        });
        let login = login_state(pin.cli);
        let enabled = is_enabled();
        let adapter_state = if !enabled {
            "disabled"
        } else if !installed {
            "cli-missing"
        } else if adapter_json.is_none() {
            "adapter-missing"
        } else if !version_matched {
            "version-mismatch"
        } else {
            "ready"
        };
        json!({
            "cli": pin.cli,
            "displayName": pin.display_name,
            "installed": installed,
            "adapterName": pin.adapter_name,
            "npmPackage": pin.npm_package,
            "pinnedVersion": pin.pinned_version,
            "adapterInstalled": adapter_json.is_some(),
            "adapterVersion": adapter_version,
            "versionMatched": version_matched,
            "adapterEntry": adapter_entry,
            "login": login,
            "state": adapter_state,
            "lastProbeAt": crate::config::model::now_rfc3339(),
            "lastError": if adapter_state == "ready" {
                Value::Null
            } else {
                json!(adapter_state)
            },
            "source": "npm",
        })
    }

    fn is_enabled() -> bool {
        WasmHost
            .storage_get("acp.enabled")
            .ok()
            .flatten()
            .map(|value| value != Value::Bool(false))
            .unwrap_or(true)
    }

    /// 全量探针（带 15s 缓存；卸载 / 修复后由命令面清缓存）。
    pub fn probe_via_host() -> Result<Value, String> {
        let now = now_epoch();
        if let Ok(guard) = cache().lock() {
            if let Some((at, value)) = guard.as_ref() {
                if now.saturating_sub(*at) <= PROBE_TTL_SECS {
                    return Ok(value.clone());
                }
            }
        }
        let mut clis = serde_json::Map::new();
        for pin in ADAPTERS {
            clis.insert(pin.cli.to_string(), probe_cli(&pin));
        }
        let (_, sidecar_version) = sidecar_root()?;
        let value = json!({
            "enabled": is_enabled(),
            "protocolVersion": BRIDGE_PROTOCOL_VERSION,
            "sidecar": {
                "source": SIDECAR_SOURCE,
                "version": sidecar_version,
            },
            "clis": Value::Object(clis),
        });
        if let Ok(mut guard) = cache().lock() {
            *guard = Some((now, value.clone()));
        }
        Ok(value)
    }

    /// structured 可编排性（fail-closed）：开关开启、CLI 已安装、adapter 已安装且
    /// 版本匹配。登录态不阻断可编排性（未登录在派发时显性失败）。
    pub fn orchestratable(cli: &str) -> bool {
        let Ok(state) = probe_via_host() else {
            return false;
        };
        state["clis"][cli]["state"] == Value::String("ready".to_string())
    }

    pub fn enabled() -> bool {
        is_enabled()
    }

    pub fn set_enabled(args: &Value) -> Result<Value, String> {
        let enabled = args
            .get("enabled")
            .and_then(Value::as_bool)
            .ok_or_else(|| "acp.set-enabled: enabled must be a boolean".to_string())?;
        WasmHost
            .storage_set("acp.enabled", &json!(enabled))
            .map_err(|e| format!("acp set-enabled: {}", e.message))?;
        clear_cache();
        if !enabled {
            // 总开关关闭：收敛已有 structured run 并回收 sidecar，
            // 不留下仍在轮询的进程。
            shutdown();
        }
        Ok(json!({ "enabled": enabled }))
    }

    fn release_sidecar(resource_dir: &str) -> Result<String, String> {
        let (dir, _version) = sidecar_root()?;
        let target = format!("{dir}/{SIDECAR_SOURCE}");
        if exists(&target) {
            return Ok(target);
        }
        let source = format!("{}/{}", resource_dir.trim_end_matches('/'), SIDECAR_SOURCE);
        if !exists(&source) {
            return Err(format!(
                "acp sidecar missing from plugin resources: {source}"
            ));
        }
        let script = if crate::hub::is_windows() {
            format!(
                "if not exist \"{}\" mkdir \"{}\" & copy /Y \"{}\" \"{}\" >nul",
                dir, dir, source, target
            )
        } else {
            format!(
                "mkdir -p {} && cp {} {}",
                crate::hub::sh_quote(&dir),
                crate::hub::sh_quote(&source),
                crate::hub::sh_quote(&target)
            )
        };
        let result = run_sync(script, SHORT_TIMEOUT_MS)?;
        if result.timed_out || result.exit_code != Some(0) {
            return Err(format!(
                "acp sidecar release failed: exit={:?} {}",
                result.exit_code,
                result.stderr.trim()
            ));
        }
        Ok(target)
    }

    /// 安装 / 修复 adapter：用户显式触发，npm 精确版本安装到插件自有目录。
    pub fn install_via_host(args: &Value) -> Result<Value, String> {
        let cli = args
            .get("cli")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| "acp.install: cli required".to_string())?;
        let pin = pin_for(cli).ok_or_else(|| format!("acp.install: unknown ACP agent `{cli}`"))?;
        if !cli_installed(cli).unwrap_or(false) {
            return Err(format!(
                "acp.install: CLI `{cli}` is not installed; install the CLI in Agent Hub first"
            ));
        }
        let root = npm_root()?;
        let windows = crate::hub::is_windows();
        let script = if windows {
            format!(
                "if not exist \"{}\" mkdir \"{}\" & npm install --prefix \"{}\" --no-save --no-package-lock --no-audit --no-fund {}@{}",
                root, root, root, pin.npm_package, pin.pinned_version
            )
        } else {
            format!(
                "mkdir -p {} && npm install --prefix {} --no-save --no-package-lock --no-audit --no-fund {}@{}",
                crate::hub::sh_quote(&root),
                crate::hub::sh_quote(&root),
                pin.npm_package,
                pin.pinned_version
            )
        };
        let result = run_sync(with_path_env(script, windows), INSTALL_TIMEOUT_MS)?;
        if result.timed_out || result.exit_code != Some(0) {
            return Err(format!(
                "acp.install: npm exited {:?}: {}",
                result.exit_code,
                result.stderr.trim()
            ));
        }
        clear_cache();
        let state = probe_via_host()?;
        let entry = state["clis"][cli]["adapterEntry"].clone();
        if entry.is_null() {
            return Err(format!(
                "acp.install: adapter `{}` installed but entry point not resolved",
                pin.adapter_name
            ));
        }
        WasmHost.log_info(&format!(
            "acp adapter installed (cli={cli}, adapter={}, version={})",
            pin.adapter_name, pin.pinned_version
        ));
        Ok(state)
    }

    /// 启动 structured run：校验依赖 → 建运行事实 → 释放 sidecar → 启动进程。
    pub fn start_via_host(
        project: &crate::project::model::Project,
        cli: &str,
    ) -> Result<Value, String> {
        let pin = pin_for(cli).ok_or_else(|| format!("acp.start: unknown ACP agent `{cli}`"))?;
        if !is_enabled() {
            return Err("acp.start: ACP structured runs are disabled".to_string());
        }
        // Node 是 sidecar 与 adapter 的运行时前提：缺 Node 时必须在建运行行之前
        // 显性失败，而不是先报「已启动」再等进程退出。
        let hub_state = crate::hub::invoke_command("agent.get-state", Value::Null)
            .map_err(|e| e.to_string())?;
        let node = hub_state["state"]["env"]["node"].as_str().unwrap_or("");
        if node.trim().is_empty() {
            return Err(
                "acp.start: node-missing: install Node.js in Agent Hub before using ACP"
                    .to_string(),
            );
        }
        let state = probe_via_host()?;
        let cli_state = &state["clis"][cli];
        if cli_state["state"] != Value::String("ready".to_string()) {
            let code = cli_state["state"].as_str().unwrap_or("adapter-missing");
            return Err(format!("acp.start: {code}: {}", repair_hint(cli)));
        }
        let adapter_entry = cli_state["adapterEntry"]
            .as_str()
            .ok_or_else(|| "acp.start: adapter entry missing".to_string())?;
        let adapter_version = cli_state["adapterVersion"]
            .as_str()
            .unwrap_or(pin.pinned_version);
        let resource_dir = WasmHost
            .plugin_resource_dir()
            .map_err(|e| format!("acp.start: plugin resource dir unavailable: {}", e.message))?;
        let sidecar = release_sidecar(&resource_dir)?;
        let run_id = crate::session::ops::new_session_id()?;
        let now = crate::config::model::now_rfc3339();
        let name = unique_name(project, pin);
        let record = crate::session::model::SessionRecord {
            id: run_id.clone(),
            pty_id: None,
            config_id: String::new(),
            project_id: Some(project.id.clone()),
            agent_id: Some(cli.to_string()),
            agent_session_id: None,
            title: None,
            model: None,
            launch_mode: crate::session::model::LaunchMode::Structured,
            adapter_name: Some(pin.adapter_name.to_string()),
            adapter_version: Some(adapter_version.to_string()),
            sidecar_run_id: None,
            failure_code: None,
            failure_summary: None,
            truncated: false,
            bridge_seen_at: None,
            name,
            status: crate::session::model::SessionStatus::Running,
            created_at: now.clone(),
            started_at: Some(now.clone()),
            stopped_at: None,
            canonical_renderer: Some(crate::actions::RendererSource::Desktop),
            owner: Some("com.wasmnest.bedcode".to_string()),
            updated_at: now.clone(),
        };
        crate::session::note_structured_started(&record)?;
        // 与 PTY 创建同语义地广播 SessionCreated（项目工作台与移动端同步面
        // 依赖它即时刷新；失败只留痕，不阻断启动）。
        if let Ok(summary) = crate::session::summary_for(&run_id) {
            match serde_json::to_value(summary) {
                Ok(value) => crate::session::events::publish_created(&value, ""),
                Err(e) => WasmHost.log_warn(&format!(
                    "acp.start: session.created payload serialize failed: {e}"
                )),
            }
        }

        let port = WasmHost
            .config_get(ConfigKey::NetworkPort)
            .ok()
            .flatten()
            .and_then(|value| value.parse::<u16>().ok())
            .unwrap_or(8765);
        let config = json!({
            "runId": run_id,
            "pluginId": "com.wasmnest.bedcode",
            "port": port,
            "cwd": project.working_dir,
            "workspaceRoot": project.working_dir,
            "agent": cli,
            "adapterName": pin.adapter_name,
            "adapterVersion": adapter_version,
            "adapterEntry": adapter_entry,
            "protocolVersion": BRIDGE_PROTOCOL_VERSION,
            "cancelGraceMs": CANCEL_GRACE_MS,
        });
        let output_path = format!(
            "{}/runs/acp-{}.log",
            crate::hub::data_dir().unwrap_or_else(|| ".".to_string()),
            run_id
        );
        let windows = crate::hub::is_windows();
        let script = if windows {
            format!("node \"{sidecar}\"")
        } else {
            format!("exec node {}", crate::hub::sh_quote(&sidecar))
        };
        let script = with_path_env(script, windows);
        let (command, args) = crate::hub::shell_invocation(script, windows);
        let request = json!({
            "command": command,
            "args": args,
            "cwd": project.working_dir,
            "env": { "WASMNEST_ACP_CONFIG": config.to_string() },
            "timeout_ms": SIDECAR_TIMEOUT_MS,
            "output_path": output_path,
        });
        let sidecar_run_id = match HostProcess::process_run(&WasmHost, &request.to_string()) {
            Ok(run_id) => run_id,
            Err(e) => {
                let _ = crate::session::note_removed(&record.id);
                return Err(format!("acp.start: sidecar spawn failed: {}", e.message));
            }
        };
        if let Ok(mut guard) = sidecars().lock() {
            guard.insert(sidecar_run_id.clone(), run_id.clone());
        }
        crate::session::update_record_via_host(&run_id, |record| {
            record.sidecar_run_id = Some(sidecar_run_id.clone());
            record.updated_at = crate::config::model::now_rfc3339();
            Ok(())
        })?;
        WasmHost.log_info(&format!(
            "acp structured run started (run={run_id}, cli={cli}, adapter={}, sidecar={sidecar_run_id})",
            pin.adapter_name
        ));
        Ok(json!({
            "runId": run_id,
            "name": record.name,
            "configId": record.config_id,
            "launchMode": "structured",
        }))
    }

    fn unique_name(project: &crate::project::model::Project, pin: &AdapterPin) -> String {
        let base = format!("{} · {}", project.name.trim(), pin.display_name);
        let records = crate::session::records_snapshot_via_host().unwrap_or_default();
        let refs: Vec<crate::launch::SessionRef> = records
            .iter()
            .filter(|record| record.launch_mode == crate::session::model::LaunchMode::Structured)
            .map(|record| crate::launch::SessionRef {
                config_id: record.config_id.clone(),
                name: record.name.clone(),
                status: record.status.wire_name().to_string(),
            })
            .collect();
        crate::launch::generate_unique_name("", &base, &refs)
    }

    /// 取消当前轮：有桥接时走 `cancel` 命令（宽限窗口由 sidecar 执行）；
    /// 桥接不在线则直接强制回收，避免状态机被拖住。
    pub fn cancel_via_host(run_id: &str) -> Result<(), String> {
        let record = crate::session::record_via_host(run_id)?
            .ok_or_else(|| format!("acp.cancel: run not found: {run_id}"))?;
        if record.status.is_terminal() {
            return Ok(());
        }
        let now = crate::config::model::now_rfc3339();
        if record.bridge_connected(&now) {
            crate::run::bridge::commands::enqueue(
                &WasmHost,
                run_id,
                crate::run::bridge::commands::COMMAND_CANCEL,
                &json!({ "reason": "user-cancel" }),
                &now,
            )?;
            WasmHost.log_info(&format!("acp cancel queued (run={run_id})"));
            return Ok(());
        }
        force_close(run_id, "bridge-offline")
    }

    /// 关闭 structured run：按进程组强杀并收口（取消当前轮请走 `cancel_via_host`，
    /// 它会给 adapter 一个宽限窗口；关闭不等待，直接回收）。
    pub fn close_via_host(run_id: &str) -> Result<(), String> {
        let record = crate::session::record_via_host(run_id)?
            .ok_or_else(|| format!("acp.close: run not found: {run_id}"))?;
        if record.launch_mode != crate::session::model::LaunchMode::Structured {
            return Err(format!("acp.close: run is not structured: {run_id}"));
        }
        if record.status.is_terminal() {
            return Ok(());
        }
        force_close(run_id, "closed")
    }

    fn force_close(run_id: &str, reason: &str) -> Result<(), String> {
        let record = crate::session::record_via_host(run_id)?
            .ok_or_else(|| format!("acp.close: run not found: {run_id}"))?;
        if let Some(sidecar_run_id) = record.sidecar_run_id.as_deref() {
            if let Err(e) = HostProcess::process_kill(&WasmHost, sidecar_run_id) {
                WasmHost.log_warn(&format!(
                    "acp close: process kill failed (run={run_id}, sidecar={sidecar_run_id}): {}",
                    e.message
                ));
            }
            if let Ok(mut guard) = sidecars().lock() {
                guard.remove(sidecar_run_id);
            }
        }
        crate::session::on_structured_exit(run_id, reason, None);
        crate::session::update_record_via_host(run_id, |record| {
            record.sidecar_run_id = None;
            Ok(())
        })?;
        WasmHost.log_info(&format!(
            "acp structured run closed (run={run_id}, reason={reason})"
        ));
        Ok(())
    }

    /// 进程完成回调：按 sidecar run-id 找回运行，收口并清空句柄。
    /// 返回 false = 非 ACP 域进程，调用方继续走 hub 分派。
    pub fn on_process_done(event: &wasmnest_plugin_api::events::ProcessDoneEvent) -> bool {
        let run_id = sidecars()
            .lock()
            .ok()
            .and_then(|mut guard| guard.remove(&event.run_id));
        let run_id = run_id.or_else(|| {
            crate::session::records_snapshot_via_host()
                .ok()?
                .into_iter()
                .find(|record| record.sidecar_run_id.as_deref() == Some(event.run_id.as_str()))
                .map(|record| record.id)
        });
        let Some(run_id) = run_id else {
            return false;
        };
        let reason = if event.timed_out || event.exit_code != Some(0) {
            "error"
        } else {
            "stopped"
        };
        crate::session::on_structured_exit(&run_id, reason, event.exit_code);
        let _ = crate::session::update_record_via_host(&run_id, |record| {
            record.sidecar_run_id = None;
            if reason == "error" && record.failure_code.is_none() {
                record.failure_code = Some("sidecar-exit".to_string());
                record.failure_summary = Some(format!(
                    "sidecar exited with code {:?}{}",
                    event.exit_code,
                    if event.timed_out { " (timeout)" } else { "" }
                ));
            }
            Ok(())
        });
        WasmHost.log_info(&format!(
            "acp sidecar exited (run={run_id}, exit_code={:?}, timed_out={})",
            event.exit_code, event.timed_out
        ));
        true
    }

    /// 插件停用：终止全部 structured run 的 sidecar（不残留占配额的进程）。
    pub fn shutdown() {
        let records = crate::session::records_snapshot_via_host().unwrap_or_default();
        for record in records {
            if record.launch_mode != crate::session::model::LaunchMode::Structured
                || record.status.is_terminal()
            {
                continue;
            }
            if let Some(sidecar_run_id) = record.sidecar_run_id.as_deref() {
                let _ = HostProcess::process_kill(&WasmHost, sidecar_run_id);
            }
            let _ = crate::session::note_structured_failure(
                &record.id,
                "sidecar-interrupted",
                "ACP sidecar was stopped by the plugin",
            );
            crate::session::on_structured_exit(&record.id, "error", None);
            let _ = crate::session::update_record_via_host(&record.id, |record| {
                record.sidecar_run_id = None;
                Ok(())
            });
        }
        if let Ok(mut guard) = sidecars().lock() {
            guard.clear();
        }
    }

    /// 插件激活对账：sidecar 心跳新鲜则继续（热重载），否则显性中断（可重试）。
    pub fn reconcile_via_host() {
        let now = crate::config::model::now_rfc3339();
        let records = crate::session::records_snapshot_via_host().unwrap_or_default();
        for record in records {
            if record.launch_mode != crate::session::model::LaunchMode::Structured
                || record.status.is_terminal()
            {
                continue;
            }
            if record.bridge_connected(&now) {
                continue;
            }
            let _ = crate::session::note_structured_failure(
                &record.id,
                "sidecar-interrupted",
                "plugin restarted and the ACP sidecar heartbeat is stale",
            );
            crate::session::on_structured_exit(&record.id, "error", None);
        }
    }

    /// 单条 structured run 的诊断摘要（版本 / 会话 / 失败码 / sidecar 日志尾部）。
    pub fn diagnostics_via_host(args: &Value) -> Result<Value, String> {
        let run_id = args
            .get("runId")
            .and_then(Value::as_str)
            .filter(|value| !value.is_empty())
            .ok_or_else(|| "run.diagnostics: runId required".to_string())?;
        let record = crate::session::record_via_host(run_id)?
            .ok_or_else(|| format!("run.diagnostics: run not found: {run_id}"))?;
        let log_path = crate::hub::data_dir().map(|dir| format!("{dir}/runs/acp-{run_id}.log"));
        let tail = log_path.as_deref().map(tail_file).unwrap_or_default();
        Ok(json!({
            "runId": record.id,
            "launchMode": record.launch_mode.as_str(),
            "agentId": record.agent_id,
            "adapterName": record.adapter_name,
            "adapterVersion": record.adapter_version,
            "agentSessionId": record.agent_session_id,
            "sidecarRunId": record.sidecar_run_id,
            "failureCode": record.failure_code,
            "failureSummary": record.failure_summary,
            "logPath": log_path,
            "logTail": tail,
        }))
    }

    fn tail_file(path: &str) -> String {
        let script = if crate::hub::is_windows() {
            format!(
                "powershell -NoProfile -Command \"Get-Content -LiteralPath '{}' -Tail 200\"",
                path.replace('\'', "''")
            )
        } else {
            format!(
                "tail -n 200 {} 2>/dev/null || true",
                crate::hub::sh_quote(path)
            )
        };
        run_sync(script, SHORT_TIMEOUT_MS)
            .map(|result| result.stdout)
            .unwrap_or_default()
    }
}

#[cfg(target_arch = "wasm32")]
pub use host_impl::{
    cancel_via_host, close_via_host, diagnostics_via_host, enabled, install_via_host,
    on_process_done, orchestratable, probe_via_host, reconcile_via_host, set_enabled, shutdown,
    start_via_host,
};

/// native（cargo test）不碰宿主；structured 能力一律 fail-closed。
#[cfg(not(target_arch = "wasm32"))]
pub fn orchestratable(_cli: &str) -> bool {
    false
}

#[cfg(not(target_arch = "wasm32"))]
pub fn enabled() -> bool {
    false
}

#[cfg(not(target_arch = "wasm32"))]
pub fn probe_via_host() -> Result<Value, String> {
    Err("acp probe unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn install_via_host(_args: &Value) -> Result<Value, String> {
    Err("acp install unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn set_enabled(_args: &Value) -> Result<Value, String> {
    Err("acp settings unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn start_via_host(
    _project: &crate::project::model::Project,
    _cli: &str,
) -> Result<Value, String> {
    Err("acp structured runs unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn cancel_via_host(_run_id: &str) -> Result<(), String> {
    Err("acp cancel unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn close_via_host(_run_id: &str) -> Result<(), String> {
    Err("acp close unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn diagnostics_via_host(_args: &Value) -> Result<Value, String> {
    Err("acp diagnostics unavailable outside wasm runtime".to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn on_process_done(_event: &wasmnest_plugin_api::events::ProcessDoneEvent) -> bool {
    false
}

#[cfg(not(target_arch = "wasm32"))]
pub fn shutdown() {}

#[cfg(not(target_arch = "wasm32"))]
pub fn reconcile_via_host() {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn adapter_pins_are_exact_and_unique() {
        assert_eq!(ADAPTERS.len(), 2);
        for pin in ADAPTERS {
            assert!(!pin.pinned_version.is_empty());
            assert!(!pin.pinned_version.contains('^'));
            assert!(!pin.pinned_version.contains('~'));
            assert!(!pin.pinned_version.eq_ignore_ascii_case("latest"));
            assert!(pin.npm_package.starts_with('@'));
        }
        assert!(pin_for("codex").is_some());
        assert!(pin_for("claude").is_some());
        assert!(pin_for("pi").is_none());
        assert!(pin_for("opencode").is_none());
    }

    #[test]
    fn repair_hint_names_the_adapter_and_install_path() {
        let hint = repair_hint("codex");
        assert!(hint.contains("codex-acp"), "{hint}");
        assert!(hint.contains("2.13.0"), "{hint}");
        assert!(repair_hint("unknown").contains("no ACP adapter"));
    }

    #[test]
    fn structured_agents_are_codex_and_claude_only() {
        assert!(is_structured_agent("codex"));
        assert!(is_structured_agent("claude"));
        assert!(!is_structured_agent("pi"));
        assert!(!is_structured_agent("opencode"));
    }

    /// unix 外部 CLI 脚本必须先做 PATH 引导（登录 shell 不读 `~/.bashrc`，
    /// nvm 等交互态 PATH 注入会丢）；Windows 走 cmd 的注册表 PATH，不拼 POSIX 片段
    #[test]
    fn cli_scripts_carry_path_bootstrap() {
        let script = "npm install --prefix /tmp/x pkg@1.0.0";
        let unix = with_path_env(script.to_string(), false);
        assert!(
            unix.starts_with(crate::hub::path_bootstrap_unix()),
            "{unix}"
        );
        assert!(unix.ends_with(script), "{unix}");

        let win = with_path_env(script.to_string(), true);
        assert!(!win.contains("export PATH"), "{win}");
        assert!(win.contains(script), "{win}");
    }
}
