//! `SessionApi` 的插件实现，以及 api / 命令面共享的入参解析与状态辅助。
//!
//! 这里的函数只做编排：业务实现仍在各自的域模块。

use std::sync::{Mutex, OnceLock};

use wasmnest_plugin_api::host::HostWebsocket;
use wasmnest_plugin_api::wasm_host::WasmHost;

use crate::contract::SessionApi;
use crate::pairing::code::PairingCode;
use crate::pairing::qr::QrTokenManager;
use crate::plugin::SessionPlugin;
use crate::{
    actions, auth_records, config, consent, devices, launch, output, pairing, quick_actions,
    session, trust, ws_control,
};

/// 获取/初始化 QR token 管理器（OnceLock static，跨调用共享）
pub(crate) fn qr_manager() -> &'static QrTokenManager {
    QR_MANAGER.get_or_init(QrTokenManager::new)
}

/// 配对码状态（跨调用持久；wasip3 的 thread_local 是真 TLS，实例状态必须
/// static Mutex）。
pub(crate) static CURRENT_CODE: Mutex<Option<PairingCode>> = Mutex::new(None);

/// QR token 管理器状态（OnceLock：仅运行时首次访问初始化一次，返回 &'static）
pub(crate) static QR_MANAGER: OnceLock<QrTokenManager> = OnceLock::new();

impl SessionApi for SessionPlugin {
    fn pairing_code_generate(ttl: u64) -> Result<serde_json::Value, String> {
        pair_code_generate(ttl)
    }

    fn pairing_code_status() -> Result<Option<serde_json::Value>, String> {
        pair_code_status()
    }

    fn pairing_code_verify(code: String) -> Result<bool, String> {
        pair_code_verify(&code)
    }

    fn pairing_code_clear() -> Result<(), String> {
        *CURRENT_CODE
            .lock()
            .map_err(|e| format!("pairing code lock: {e}"))? = None;
        Ok(())
    }

    fn qr_code_generate(ttl: u64) -> Result<serde_json::Value, String> {
        qr_generate(ttl)
    }

    fn qr_code_status() -> Result<Option<serde_json::Value>, String> {
        qr_status()
    }

    fn qr_code_verify(token: String) -> Result<serde_json::Value, String> {
        qr_verify(&token)
    }

    fn qr_code_clear() -> Result<(), String> {
        qr_manager().clear();
        Ok(())
    }

    // ==================== 票 05：trust / consent 域 ====================

    fn trust_list() -> Result<serde_json::Value, String> {
        trust::list_via_host()
    }

    fn trust_revoke(id: String) -> Result<serde_json::Value, String> {
        trust::revoke_via_host(&id)
    }

    fn consent_decide(
        request: consent::model::ConsentRequest,
    ) -> Result<consent::model::ConsentDecision, String> {
        consent::ops::decide_consent_via_host(request)
    }

    // ==================== v32：组合式认证出口（ADR 0031 K6） ====================
    //
    // method → 既有实现映射表（spec §4.3.2：本票不新增形状定义，只固定映射）：
    // - pairing_code → `pairing/code.rs::PairingCode` + 本文件 pair_code_*（CURRENT_CODE
    //   状态机，与 /api/auth/pairing|verify 同源；一次性消耗语义一致）
    // - qr           → `pairing/qr.rs::QrTokenManager` + 本文件 qr_*（qr_manager() 状态机）
    // - biometric    → `auth_http/biometric.rs`（issue_challenge / verify_signature）
    // - jwt          → `auth_http/jwt.rs`（issue_device_token / verify_device_token，
    //   签发验签执行点留宿主 host-auth 原语，本端只做编排与文案映射）
    //
    // action 键接受 `action` / `phase` 两个拼写（spec 示例 A 用 action、示例 B 用
    // phase），取其一即可；未知 method / action 显性报错（不猜、不回退）。
    fn auth_grant(method: String, params: serde_json::Value) -> Result<serde_json::Value, String> {
        let action = params
            .get("action")
            .or_else(|| params.get("phase"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let str_field = |key: &str| {
            params
                .get(key)
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string()
        };
        match method.as_str() {
            "pairing_code" => match action.as_str() {
                "generate" => {
                    let ttl = params.get("ttl").and_then(|v| v.as_u64()).unwrap_or(60);
                    pair_code_generate(ttl)
                }
                "status" => Ok(pair_code_status()?.unwrap_or(serde_json::Value::Null)),
                "verify" => {
                    let code = str_field("code");
                    Ok(serde_json::json!({"valid": pair_code_verify(&code)?}))
                }
                "clear" => {
                    *CURRENT_CODE
                        .lock()
                        .map_err(|e| format!("pairing code lock: {e}"))? = None;
                    Ok(serde_json::json!({}))
                }
                other => Err(format!("auth-grant: unknown pairing_code action '{other}'")),
            },
            "qr" => match action.as_str() {
                "generate" => {
                    let ttl = params.get("ttl").and_then(|v| v.as_u64()).unwrap_or(60);
                    qr_generate(ttl)
                }
                "status" => Ok(qr_status()?.unwrap_or(serde_json::Value::Null)),
                "verify" => {
                    let token = str_field("token");
                    qr_verify(&token)
                }
                "clear" => {
                    qr_manager().clear();
                    Ok(serde_json::json!({}))
                }
                other => Err(format!("auth-grant: unknown qr action '{other}'")),
            },
            "biometric" => match action.as_str() {
                "challenge" => {
                    let fingerprint = str_field("fingerprint");
                    let nonce =
                        crate::auth_http::biometric::issue_challenge(&WasmHost, &fingerprint)?;
                    Ok(serde_json::json!(nonce))
                }
                "verify" => {
                    let fingerprint = str_field("fingerprint");
                    let nonce = str_field("challenge");
                    let signature = str_field("signature");
                    crate::auth_http::biometric::verify_signature(
                        &WasmHost,
                        &fingerprint,
                        &nonce,
                        &signature,
                    )
                }
                other => Err(format!("auth-grant: unknown biometric action '{other}'")),
            },
            "jwt" => match action.as_str() {
                "issue" => {
                    let sub = str_field("sub");
                    if sub.is_empty() {
                        return Err("auth-grant: jwt issue requires non-empty sub".to_string());
                    }
                    let device_name = str_field("deviceName");
                    let fingerprint = str_field("fingerprint");
                    let (token, expires_in) = crate::auth_http::jwt::issue_device_token(
                        &sub,
                        (!device_name.is_empty()).then_some(device_name.as_str()),
                        (!fingerprint.is_empty()).then_some(fingerprint.as_str()),
                    )?;
                    Ok(serde_json::json!({"token": token, "expires_in": expires_in}))
                }
                "verify" => {
                    let token = str_field("token");
                    crate::auth_http::jwt::verify_device_token(&token)
                }
                // v33（ADR 0033 D4）：轮换入场签发密钥——保留上一代用于宽限期验签，
                // 不撤销既有 token（撤销归撤销域）。宿主命令面经 `auth-method-invoke`
                // 零解析转发进来，不新增 method 登记。
                "rotate-key" => crate::auth_http::jwt::rotate_signing_key(),
                other => Err(format!("auth-grant: unknown jwt action '{other}'")),
            },
            other => Err(format!(
                "auth-grant: unknown method '{other}' (registered: pairing_code, qr, biometric, jwt)"
            )),
        }
    }

    // ==================== 票 08：会话配置域 ====================

    fn config_list() -> Result<serde_json::Value, String> {
        config::list_via_host()
    }

    fn config_upsert(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        config::upsert_via_host(draft)
    }

    fn config_delete(id: String) -> Result<bool, String> {
        config::delete_via_host(&id)
    }

    // ==================== 票 02：快捷指令域（第 4 域） ====================

    fn quick_actions_import(rows: serde_json::Value) -> Result<serde_json::Value, String> {
        quick_actions::import_via_host(rows)
    }

    // ==================== 2026-09-22 认证记录下沉：互调查询面 + 迁移导入 ====================

    fn auth_records_import(rows: serde_json::Value) -> Result<serde_json::Value, String> {
        auth_records::import_via_host(rows)
    }

    fn devices_list() -> Result<serde_json::Value, String> {
        auth_records::paired_list()
    }

    fn history_list(device_id: String) -> Result<serde_json::Value, String> {
        auth_records::history_list(&device_id)
    }

    fn connection_touch(fingerprint: String) -> Result<(), String> {
        auth_records::touch(&fingerprint)
    }

    fn connection_close(fingerprint: String) -> Result<(), String> {
        auth_records::close_open_connection(&fingerprint)
    }

    // ==================== 票 09：会话创建编排 ====================

    fn session_create(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        launch::create_via_host(&draft)
    }

    // ==================== 票 10：会话动作 ====================

    fn session_restart(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        actions::restart_via_host(&draft)
    }

    fn session_remove(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        actions::remove_via_host(&draft)
    }

    fn session_rename(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        actions::rename_via_host(&draft)
    }

    fn session_resize(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        actions::resize_via_host(&draft)
    }

    // ==================== 票 11：注解槽写面 + 设备派生视图 ====================

    fn annotate(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        let session_id = draft
            .get("sessionId")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "sessionId required".to_string())?;
        let key = draft
            .get("key")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "key required".to_string())?;
        let value = draft.get("value").and_then(|v| v.as_str()).unwrap_or("");
        devices::annotate_via_host(session_id, key, value)?;
        Ok(serde_json::json!({ "ok": true }))
    }

    fn devices_connect_list() -> Result<serde_json::Value, String> {
        devices::connect_list_via_host()
    }

    // ==================== 会话引擎下沉 P1：会话登记域读取面 ====================

    fn session_list(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        session::list_views_via_host(&draft)
    }

    fn session_get(draft: serde_json::Value) -> Result<Option<serde_json::Value>, String> {
        session_get_view(&draft)
    }

    // ==================== 会话引擎下沉 P1-b：停止 / 输入写入 ====================

    fn session_close(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        actions::close_via_host(&draft)
    }

    fn session_input(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        session_input_write(&draft)
    }

    fn session_history(draft: serde_json::Value) -> Result<serde_json::Value, String> {
        output::history_via_host(&draft)
    }

    // ==================== 票 09b/09c：WS 会话控制词表分派 ====================

    fn session_ws_control(params: serde_json::Value) -> Result<serde_json::Value, String> {
        let action = params
            .get("action")
            .cloned()
            .ok_or_else(|| "session-ws-control: missing action".to_string())?;
        let source_device = params
            .get("sourceDevice")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        ws_control::handle_action(&action, source_device.as_deref())
    }
}

// ==================== 命令面与互调 api 共享的入参解析（票 08） ====================

/// `{sessionId}` → 单会话对外视图（不在册 → `Ok(None)`）。
///
/// 互调 api（`session-get`）与插件命令面（`session.get`）**共用同一实现**：
/// 票 08 起插件前端不再经宿主 context API 取会话数据，改走自家命令通道，
/// 两条入口必须逐字同判据（缺 `sessionId` 显性报错，不静默返回空值）。
pub(crate) fn session_get_view(
    draft: &serde_json::Value,
) -> Result<Option<serde_json::Value>, String> {
    let session_id = draft
        .get("sessionId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "session-get: sessionId required".to_string())?;
    session::view_via_host(session_id)
}

/// `{sessionId, data?, specialKey?}` → 写输入回执（`{sessionId}`）。
///
/// 互调 api（`session-input`）与插件命令面（`session.input`）共用同一实现：
/// 缺 `sessionId` 显性报错；`data` 缺省为空串；票 06 起特殊键以组合串
/// （`specialKey`）下发、由本插件 `keys.rs` 自译自写并**绕过提交行重建**
/// （Enter 例外：仍喂回车字节给重建器以建任务行，见 `session::is_submit_key`），
/// 缺省则按普通输入处理（走提交行重建 + 任务域观察）。
pub(crate) fn session_input_write(draft: &serde_json::Value) -> Result<serde_json::Value, String> {
    let session_id = draft
        .get("sessionId")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "session-input: sessionId required".to_string())?;
    let data = draft.get("data").and_then(|v| v.as_str()).unwrap_or("");
    let special_key = draft
        .get("specialKey")
        .and_then(|v| v.as_str())
        .filter(|s| !s.is_empty());
    session::input_via_pty(session_id, data, special_key)?;
    Ok(serde_json::json!({ "sessionId": session_id }))
}

// ==================== pairing 域核心（api 面与后续命令面共享同一状态源） ====================

/// 生成配对码（宿主 `PairingCode` serde 形状：code / created_at / expires_in 剩余秒）
pub(crate) fn pair_code_generate(ttl: u64) -> Result<serde_json::Value, String> {
    let now = pairing::jwt::now_secs();
    let code = PairingCode::generate_with_ttl_at(ttl, now);
    *CURRENT_CODE
        .lock()
        .map_err(|e| format!("pairing code lock: {e}"))? = Some(code.clone());
    serde_json::to_value(code).map_err(|e| format!("pairing code serialize: {e}"))
}

/// 当前配对码状态（过滤过期）→ null | 宿主 `PairingCode` 形状
pub(crate) fn pair_code_status() -> Result<Option<serde_json::Value>, String> {
    let now = pairing::jwt::now_secs();
    let guard = CURRENT_CODE
        .lock()
        .map_err(|e| format!("pairing code lock: {e}"))?;
    match guard.as_ref().filter(|c| !c.is_expired_at(now)) {
        Some(code) => serde_json::to_value(code)
            .map(Some)
            .map_err(|e| format!("pairing code serialize: {e}")),
        None => Ok(None),
    }
}

/// 验证配对码（一次性：成功即消耗；过期顺带清除）→ valid 布尔
pub(crate) fn pair_code_verify(input: &str) -> Result<bool, String> {
    let mut guard = CURRENT_CODE
        .lock()
        .map_err(|e| format!("pairing code lock: {e}"))?;
    let now = pairing::jwt::now_secs();
    let valid = match guard.as_ref() {
        Some(code) => {
            let ok = code.verify_at(input, now);
            if ok {
                *guard = None; // 成功即消耗（宿主 verify_and_consume 语义）
            } else if code.is_expired_at(now) {
                *guard = None; // 过期顺带清除（宿主语义）
            }
            ok
        }
        None => false,
    };
    Ok(valid)
}

/// 生成 QR token → `{token, ttl, remaining}`
pub(crate) fn qr_generate(ttl: u64) -> Result<serde_json::Value, String> {
    let manager = qr_manager();
    let token = manager.generate(ttl)?;
    // 刚生成的 token 必须活跃：若管理器实现异常（生成即不可见），显性报错而不
    // abort 整个插件（非测试路径 expect 会把 WASM 插件 trap）
    let (_, ttl, remaining) = manager
        .get_active()
        .ok_or_else(|| format!("qr token generate produced no active token (ttl={ttl})"))?;
    Ok(serde_json::json!({ "token": token, "ttl": ttl, "remaining": remaining }))
}

/// 当前 QR token 状态（过滤过期/已用）→ null | `{token, ttl, remaining}`
pub(crate) fn qr_status() -> Result<Option<serde_json::Value>, String> {
    let active = qr_manager().get_active();
    Ok(active.map(|(token, ttl, remaining)| serde_json::json!({ "token": token, "ttl": ttl, "remaining": remaining })))
}

/// 验证 QR token（一次性：成功即清除）→ `{valid, reason?}`
pub(crate) fn qr_verify(input: &str) -> Result<serde_json::Value, String> {
    match qr_manager().verify(input) {
        Ok(()) => Ok(serde_json::json!({ "valid": true })),
        Err(e) => Ok(serde_json::json!({ "valid": false, "reason": e.message() })),
    }
}

/// 端点句柄 → 路径（list-endpoints 缓存；句柄为宿主登记值，插件侧不可预测）
///
/// 缓存命中零宿主调用（每帧仅 HashMap 查询）；miss 时刷新一次缓存再查
/// （端点注册/注销后首次帧自动收敛）。解析失败 → `None`（调用方回退
/// session-control 分派，不丢帧）。
pub(crate) fn resolve_endpoint_path(endpoint_id: &str) -> Option<String> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, String>>> =
        std::sync::OnceLock::new();
    let cache = CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()));
    if let Some(path) = cache
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .get(endpoint_id)
    {
        return Some(path.clone());
    }
    let listed = WasmHost.ws_list_endpoints().ok()?;
    let entries: serde_json::Value = serde_json::from_str(&listed).ok()?;
    let mut guard = cache.lock().unwrap_or_else(|e| e.into_inner());
    for entry in entries.as_array()?.iter() {
        let id = entry.get("endpointId")?.as_str()?.to_string();
        let path = entry.get("path")?.as_str()?.to_string();
        guard.insert(id, path);
    }
    guard.get(endpoint_id).cloned()
}
