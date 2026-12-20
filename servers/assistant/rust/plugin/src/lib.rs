//! Nest 助手插件（WASM，双端同构共享 crate · 票 08 对话主链路）
//!
//! 命令面：
//! - 本地加密：`assistant.crypto-init`（首次生成随机密钥并落库，之后激活自动载入）
//! - 供应商密钥槽：`assistant.vault-set-secret / get-secret / delete-secret`
//!   （密钥明文只经会话密钥解密后返回，落库为 AEAD 密文）
//! - 对话流：`assistant.chat-stream`
//!   匹配后 raw 流式透传宿主，方言知识在前端共享核）
//! - 记忆：`assistant.memory-list / upsert / delete`
//! - 审计：`assistant.audit-list`
//! - 供应商：`assistant.providers-list / upsert / set-default`
//! - 设置：`assistant.settings-get / set`
//! - 会话 / 消息：`assistant.conversations-*` / `assistant.messages-*`（票 09：
//!   默认陪伴会话激活时幂等建立且不可归档；`conversations-archive` 带守卫）
//! - 导出 / 清空：`assistant.export` / `assistant.clear-data`
//! - 附件：`assistant.attach-pick`（系统选择框 → 逐文件文本门禁 → 内容内联回复）
//! - 语音输入：`assistant.voice.probe / start / stop / cancel / status / preview /
//!   retry`（互调语音服务 `capture-stream-*` 流式听写；识别结果只回填输入框，
//!   不自动发送）
//! - 内部：`assistant.tick`（宿主定时回调，语音域周期推进；不进对外命令面）
//!
//! 失败语义：未知命令、密钥未就绪读密文、缺参数 / 时间戳等一律
//! **点名缺什么**，不静默返回空对象冒充成功。
//!
//! 清单真源 = 桌面端 `desktop/plugin.json`（spec 附录 A 草案）；共享 crate
//! 不属于任何一端，`manifest()` 读桌面端清单（移动端同形状，仅 `platform` 字段不同）。
//!
//! 存储命令（走 `WasmHost` 的 `Store` 实现）仅在 wasm32 编译；native 单测只覆盖
//! 纯逻辑（加密原语 / store 映射 / 参数提取 / ping），不链接 wasm 宿主。
//! native 构建下 wasm 专用代码为死代码，按 wasm crate 惯例条件放行（wasm 构建仍全量告警）。

#![cfg_attr(
    not(target_arch = "wasm32"),
    allow(dead_code, unused_imports, unused_variables)
)]

use serde_json::{json, Value};

use wasmnest_plugin_api::host::HostLog;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::HostTimer;
use wasmnest_plugin_api::types::PluginManifest;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::BusMessage;
use wasmnest_plugin_api::{WasmHost, WasmPlugin};

mod ai_service;
mod attach;
mod audit;
mod chat;
mod crypto;
mod export;
mod store;
#[cfg_attr(not(target_arch = "wasm32"), allow(unused_imports))]
mod tick;
mod voice;

#[cfg_attr(not(target_arch = "wasm32"), allow(unused_imports))]
use crate::store::{AuditEntry, Conversation, MemoryFact, Message, Provider, Store};

const PLUGIN_ID: &str = "com.wasmnest.assistant";

/// 默认长期陪伴会话 id（票 09，与共享核 `DEFAULT_COMPANION_ID` 同值）。
/// 该会话随激活幂等建立，是「记忆跨会话共享」的默认落点（spec D15），不可归档。
pub const DEFAULT_COMPANION_ID: &str = "nest-companion";

/// 默认陪伴会话的初始标题（落库数据；用户可在界面改名）
const DEFAULT_COMPANION_TITLE: &str = "长期陪伴";

/// 归档守卫（票 09）：默认陪伴会话**不可归档**（点名拒绝，不静默）；
/// 恢复（archived=false）不在守卫范围——守卫外的脏数据需要自愈出口。
///
/// 纯函数：native 单测直接覆盖（wasm 命令经此放行）。
fn archive_guard(id: &str, archived: bool) -> Result<(), String> {
    if archived && id == DEFAULT_COMPANION_ID {
        Err("默认陪伴会话不可归档或删除".to_string())
    } else {
        Ok(())
    }
}

struct AssistantPlugin;

impl WasmPlugin for AssistantPlugin {
    const ID: &'static str = PLUGIN_ID;

    fn manifest() -> PluginManifest {
        serde_json::from_str(include_str!("../../../desktop/plugin.json"))
            .expect("plugin.json must be valid PluginManifest")
    }

    fn activate() -> anyhow::Result<()> {
        #[cfg(target_arch = "wasm32")]
        {
            // 激活即建表 + 迁移（幂等）；失败显性报错（fail-visible，不半迁移）
            WasmHost.ensure_schema().map_err(anyhow::Error::msg)?;
            // 已持久化的随机密钥随激活自动载入进程内存，用户无需任何解锁动作
            if let Some(key_hex) = WasmHost.encryption_key().map_err(anyhow::Error::msg)? {
                let key = crypto::parse_key(&key_hex).map_err(anyhow::Error::msg)?;
                crypto::set_session_key(key);
            }
            // 默认长期陪伴会话幂等建立（固定 id；已存在但被归档的脏数据自愈）
            ensure_default_companion().map_err(anyhow::Error::msg)?;
            // 统一 tick 定时器（语音域周期推进）；注册失败语音开麦会显性拒绝
            match WasmHost.timer_register(tick::TICK_INTERVAL_SECS, tick::TICK_COMMAND) {
                Ok(()) => {
                    tick::set_timer_ready(true);
                    WasmHost.log_info(&format!(
                        "assistant tick timer registered: interval={}s",
                        tick::TICK_INTERVAL_SECS
                    ));
                }
                Err(error) => {
                    tick::set_timer_ready(false);
                    WasmHost.log_warn(&format!(
                        "assistant tick timer registration failed (voice degraded): {error}"
                    ));
                }
            }
            // 互调文本服务：注册失败只降级该服务（Nest 对话 / 语音不受影响），
            // 日志显性记录，不把核心助手一起拖成不可用。
            if let Err(error) = ai_service::register() {
                WasmHost.log_error(&format!(
                    "assistant ai-service activation failed (text service degraded): {error}"
                ));
            }
        }
        WasmHost.log_info("Nest assistant activated (data foundation ready)");
        Ok(())
    }

    fn deactivate() -> anyhow::Result<()> {
        WasmHost.log_info("Nest assistant deactivated");
        Ok(())
    }

    /// 互调文本服务请求入口（白名单在分派前按宿主落章的 sender 判定）
    #[cfg(target_arch = "wasm32")]
    fn on_message(msg: &BusMessage) -> anyhow::Result<()> {
        ai_service::handle_message(msg)
    }

    /// 移动词汇总线回调：与桌面入口汇流；移动端无 sender，白名单 fail-closed
    #[cfg(target_arch = "wasm32")]
    fn on_bus_message(msg: &BusMessage) -> anyhow::Result<()> {
        ai_service::handle_message(msg)
    }

    #[cfg_attr(not(target_arch = "wasm32"), allow(unused_variables))]
    fn invoke_command(name: &str, args: Value) -> anyhow::Result<Value> {
        // 内部定时回调：不进对外命令面，宿主按注册名直接回调
        if name == tick::TICK_COMMAND {
            return tick::handle_tick(args);
        }
        let result: Result<Value, String> = match name {
            "assistant.ping" => Ok(json!({ "ok": true, "appId": PLUGIN_ID })),

            // ==================== 本地加密（wasm 存储命令） ====================
            #[cfg(target_arch = "wasm32")]
            "assistant.crypto-init" => cmd_crypto_init(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.vault-set-secret" => cmd_vault_set_secret(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.vault-get-secret" => cmd_vault_get_secret(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.vault-delete-secret" => cmd_vault_delete_secret(&args),

            // ==================== 对话流（票 08） ====================
            #[cfg(target_arch = "wasm32")]
            "assistant.chat-stream" => chat::chat_stream(&args),

            // ==================== 记忆 ====================
            #[cfg(target_arch = "wasm32")]
            "assistant.memory-list" => cmd_memory_list(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.memory-upsert" => cmd_memory_upsert(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.memory-delete" => cmd_memory_delete(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.memory-set-status" => cmd_memory_set_status(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.memory-clear" => cmd_memory_clear(&args),

            // ==================== 审计 ====================
            #[cfg(target_arch = "wasm32")]
            "assistant.audit-list" => cmd_audit_list(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.audit-record" => cmd_audit_record(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.audit-clear" => cmd_audit_clear(),

            // ==================== 供应商 ====================
            #[cfg(target_arch = "wasm32")]
            "assistant.providers-list" => cmd_providers_list(),
            #[cfg(target_arch = "wasm32")]
            "assistant.providers-upsert" => cmd_providers_upsert(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.providers-set-default" => cmd_providers_set_default(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.providers-delete" => cmd_providers_delete(&args),

            // ==================== 设置 ====================
            #[cfg(target_arch = "wasm32")]
            "assistant.settings-get" => cmd_settings_get(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.settings-set" => cmd_settings_set(&args),

            // ==================== 会话 / 消息 ====================
            #[cfg(target_arch = "wasm32")]
            "assistant.conversations-list" => cmd_conversations_list(),
            #[cfg(target_arch = "wasm32")]
            "assistant.conversations-create" => cmd_conversations_create(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.conversations-rename" => cmd_conversations_rename(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.conversations-archive" => cmd_conversations_archive(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.messages-append" => cmd_messages_append(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.messages-list" => cmd_messages_list(&args),
            #[cfg(target_arch = "wasm32")]
            "assistant.messages-count" => cmd_messages_count(&args),

            // ==================== 导出 / 清空 ====================
            #[cfg(target_arch = "wasm32")]
            "assistant.export" => cmd_export(),
            #[cfg(target_arch = "wasm32")]
            "assistant.clear-data" => cmd_clear_data(),

            // ==================== 附件 ====================
            #[cfg(target_arch = "wasm32")]
            "assistant.attach-pick" => Ok(attach::pick_attachments(&args)),

            // ==================== 语音输入（互调语音服务流式听写） ====================
            #[cfg(target_arch = "wasm32")]
            "assistant.voice.probe" => Ok(voice::probe()),
            #[cfg(target_arch = "wasm32")]
            "assistant.voice.start" => Ok(voice::capture_start(&args)),
            #[cfg(target_arch = "wasm32")]
            "assistant.voice.stop" => Ok(voice::capture_stop()),
            #[cfg(target_arch = "wasm32")]
            "assistant.voice.cancel" => Ok(voice::capture_cancel()),
            #[cfg(target_arch = "wasm32")]
            "assistant.voice.status" => Ok(voice::status()),
            #[cfg(target_arch = "wasm32")]
            "assistant.voice.preview" => Ok(voice::preview()),
            #[cfg(target_arch = "wasm32")]
            "assistant.voice.retry" => Ok(voice::retry()),

            other => Err(format!("Unknown assistant command: {other}")),
        };
        result.map_err(anyhow::Error::msg)
    }
}

wasmnest_plugin_api::wasm_entry!(AssistantPlugin);

// ==================== 默认陪伴会话（票 09 · wasm） ====================

/// 激活时幂等建立默认陪伴会话：不存在则建；存在但被归档（守卫外的脏数据）则恢复。
/// 时间戳用 "0"：该会话是稳定锚点，不参与活跃排序（消息落库时 touch 刷新）。
#[cfg(target_arch = "wasm32")]
fn ensure_default_companion() -> Result<(), String> {
    let store = &WasmHost as &dyn Store;
    match store.get_conversation(DEFAULT_COMPANION_ID)? {
        Some(c) if c.archived => store.archive_conversation(DEFAULT_COMPANION_ID, false)?,
        Some(_) => {}
        None => {
            store.create_conversation(&Conversation {
                id: DEFAULT_COMPANION_ID.to_string(),
                title: DEFAULT_COMPANION_TITLE.to_string(),
                kind: "companion".to_string(),
                created_at: "0".to_string(),
                updated_at: "0".to_string(),
                archived: false,
            })?;
        }
    }
    Ok(())
}

// ==================== 参数提取 ====================

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
fn arg_str(args: &Value, key: &str) -> Result<String, String> {
    args.get(key)
        .and_then(|v| v.as_str())
        .map(str::to_string)
        .ok_or_else(|| format!("缺参数: {key}"))
}

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
fn arg_opt_str(args: &Value, key: &str) -> Option<String> {
    args.get(key).and_then(|v| v.as_str()).map(str::to_string)
}

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
fn arg_i64(args: &Value, key: &str, default: i64) -> i64 {
    args.get(key).and_then(|v| v.as_i64()).unwrap_or(default)
}

#[cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]
fn arg_bool(args: &Value, key: &str, default: bool) -> bool {
    args.get(key).and_then(|v| v.as_bool()).unwrap_or(default)
}

/// 自增 id（settings 计数器，无随机源依赖）
#[cfg(target_arch = "wasm32")]
pub(crate) fn next_id(store: &dyn Store, prefix: &str) -> Result<String, String> {
    let key = format!("idseq:{prefix}");
    let cur = store
        .get_setting(&key)?
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let next = cur + 1;
    store.set_setting(&key, &next.to_string())?;
    Ok(format!("{prefix}-{next}"))
}

// ==================== 本地加密命令（wasm） ====================

/// 首次启动时由前端生成 256-bit 随机密钥并传入；已有密钥则忽略传入值。
/// 无论新建还是已存在，都把当前密钥载入进程内存，用户全程无感。
#[cfg(target_arch = "wasm32")]
fn cmd_crypto_init(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    store.ensure_schema()?;
    let key_hex = arg_str(args, "key")?;
    let provided = crypto::parse_key(&key_hex)?;
    let key = match store.encryption_key()? {
        Some(existing_hex) => crypto::parse_key(&existing_hex)?,
        None => {
            // wasm guest 没有系统时钟；首次落库时间由前端传入，缺省用稳定锚点 "0"
            let ts = arg_opt_str(args, "ts").unwrap_or_else(|| "0".to_string());
            store.put_encryption_key(&key_hex, &ts)?;
            provided
        }
    };
    crypto::set_session_key(key);
    Ok(json!({ "ok": true }))
}

// ==================== 供应商密钥槽命令（wasm） ====================

/// 密钥槽 AAD 域（与消息 / 记忆区分，密文不跨域互通）
#[cfg(target_arch = "wasm32")]
fn secret_aad(key: &str) -> Vec<u8> {
    crypto::content_aad("secret", key)
}

#[cfg(target_arch = "wasm32")]
fn cmd_vault_set_secret(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let key = crypto::session_key()?; // 密钥未就绪显性报错
    let name = arg_str(args, "key")?;
    let value = arg_str(args, "value")?;
    let nonce = arg_str(args, "nonce")?;
    let ts = arg_opt_str(args, "ts").unwrap_or_else(|| "0".to_string());
    let value_enc = crypto::encrypt(&key, &nonce, value.as_bytes(), &secret_aad(&name))?;
    store.put_secret(&crate::store::Secret {
        key: name.clone(),
        value_enc,
        nonce,
        updated_at: ts,
    })?;
    Ok(json!({ "ok": true, "key": name }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_vault_get_secret(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let key = crypto::session_key()?; // 密钥未就绪显性报错
    let name = arg_str(args, "key")?;
    // 缺失槽返回 value=null（而非命令错误）：宿主错误信封不携带插件错误文案，
    // 调用方需能区分「未设置」与「读取失败」；解密失败仍显性报错。
    let value = match store.get_secret(&name)? {
        Some(sec) => {
            let aad = secret_aad(&name);
            Value::String(crypto::plaintext_string(crypto::decrypt(
                &key,
                &sec.value_enc,
                &aad,
            )?)?)
        }
        None => Value::Null,
    };
    Ok(json!({ "key": name, "value": value }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_vault_delete_secret(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let name = arg_str(args, "key")?;
    let deleted = store.delete_secret(&name)?;
    Ok(json!({ "ok": true, "key": name, "deleted": deleted }))
}

// ==================== 记忆命令（wasm） ====================

#[cfg(target_arch = "wasm32")]
fn cmd_memory_list(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let key = crypto::session_key()?; // 密钥未就绪显性报错
    let scope = arg_opt_str(args, "scope").unwrap_or_default();
    let status = arg_opt_str(args, "status").unwrap_or_default();
    let facts = store.list_memory(&scope, &status)?;
    let out: Vec<Value> = facts
        .iter()
        .map(|f| {
            let aad = crypto::content_aad("memory", &f.id);
            let value = crypto::plaintext_string(crypto::decrypt(&key, &f.value_enc, &aad)?)?;
            Ok(json!({
                "id": f.id,
                "scope": f.scope,
                "scopeRef": f.scope_ref,
                "key": f.key,
                "value": value,
                "sourceConversationId": f.source_conversation_id,
                "sourceMessageId": f.source_message_id,
                "status": f.status,
                "createdAt": f.created_at,
                "updatedAt": f.updated_at,
            }))
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(json!({ "facts": out }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_memory_upsert(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let key = crypto::session_key()?;
    let scope = arg_str(args, "scope")?;
    let key_name = arg_str(args, "key")?;
    let value = arg_str(args, "value")?;
    let nonce = arg_str(args, "nonce")?;
    let status = arg_opt_str(args, "status").unwrap_or_else(|| "pending".to_string());
    let ts = arg_opt_str(args, "ts").unwrap_or_else(|| "0".to_string());
    let id = match arg_opt_str(args, "id") {
        Some(id) => id,
        None => next_id(store, "mem")?,
    };
    let aad = crypto::content_aad("memory", &id);
    let value_enc = crypto::encrypt(&key, &nonce, value.as_bytes(), &aad)?;
    let fact = MemoryFact {
        id,
        scope,
        scope_ref: arg_opt_str(args, "scopeRef"),
        key: key_name,
        value_enc,
        source_conversation_id: arg_opt_str(args, "sourceConversationId"),
        source_message_id: arg_opt_str(args, "sourceMessageId"),
        status,
        created_at: ts.clone(),
        updated_at: ts,
    };
    store.upsert_memory(&fact)?;
    Ok(json!({ "ok": true, "id": fact.id }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_memory_delete(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let id = arg_str(args, "id")?;
    let deleted = store.delete_memory(&id)?;
    Ok(json!({ "ok": true, "deleted": deleted }))
}

/// 收件箱状态流转（票 12）：确认 / 拒绝只改 status 列，其余字段原样保留
///（拒绝过的条目不会被后续提取复活——复活 = 重新 upsert 新行，本命令不动旧行）。
#[cfg(target_arch = "wasm32")]
fn cmd_memory_set_status(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let id = arg_str(args, "id")?;
    let status = arg_str(args, "status")?;
    if !matches!(status.as_str(), "pending" | "confirmed" | "rejected") {
        return Err(format!(
            "非法记忆状态: {status}（只允许 pending / confirmed / rejected）"
        ));
    }
    let n = store.set_memory_status(
        &id,
        &status,
        &arg_opt_str(args, "ts").unwrap_or_else(|| "0".to_string()),
    )?;
    Ok(json!({ "ok": true, "id": id, "status": status, "updated": n > 0 }))
}

/// 清空记忆（票 12）：scope 缺省 / '*' = 全部；否则清指定 scope。
/// 前端负责"清空全部记忆"的二次确认，命令层只做执行与计数。
#[cfg(target_arch = "wasm32")]
fn cmd_memory_clear(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let scope = arg_opt_str(args, "scope").unwrap_or_default();
    let deleted = if scope.is_empty() || scope == "*" {
        store.clear_memory_all()?
    } else {
        store.clear_memory_scope(&scope)?
    };
    Ok(json!({ "ok": true, "deleted": deleted, "scope": scope }))
}

/// 写一行审计（票 13）：只收摘要字段，不落参数 / 结果原文（spec §5.6、§6 日志红线）。
/// ts 由前端传入（与消息落库同口径，wasm 侧不引入时间源）。
#[cfg(target_arch = "wasm32")]
fn cmd_audit_record(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let entry = AuditEntry {
        id: next_id(store, "aud")?,
        ts: arg_str(args, "ts")?,
        tool_id: arg_str(args, "toolId")?,
        app_id: arg_opt_str(args, "appId"),
        command: arg_str(args, "command")?,
        risk: arg_str(args, "risk")?,
        decision: arg_str(args, "decision")?,
        args_digest: arg_opt_str(args, "argsDigest"),
        result_digest: arg_opt_str(args, "resultDigest"),
        user_visible: arg_bool(args, "userVisible", true),
    };
    store.record_audit(&entry)?;
    Ok(json!({ "ok": true, "id": entry.id }))
}

/// 清空审计（票 13：用户可在设置里清空；只清审计表，不碰会话 / 记忆 / 密钥）
#[cfg(target_arch = "wasm32")]
fn cmd_audit_clear() -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    store.clear_audit()?;
    Ok(json!({ "ok": true }))
}

// ==================== 审计命令（wasm） ====================

#[cfg(target_arch = "wasm32")]
fn cmd_audit_list(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let limit = arg_i64(args, "limit", 100);
    let entries = store.list_audit(limit)?;
    Ok(json!({ "entries": entries }))
}

// ==================== 供应商命令（wasm） ====================

#[cfg(target_arch = "wasm32")]
fn cmd_providers_list() -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    Ok(json!({ "providers": store.list_providers()? }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_providers_upsert(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let id = arg_str(args, "id")?;
    let p = Provider {
        id: id.clone(),
        name: arg_str(args, "name")?,
        api_style: arg_str(args, "apiStyle")?,
        base_url: arg_str(args, "baseUrl")?,
        model: arg_str(args, "model")?,
        extra_json: arg_opt_str(args, "extra").unwrap_or_else(|| "{}".to_string()),
        is_default: arg_bool(args, "isDefault", false),
    };
    store.upsert_provider(&p)?;
    if p.is_default {
        store.set_default_provider(&id)?;
    }
    Ok(json!({ "ok": true, "id": id }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_providers_set_default(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let id = arg_str(args, "id")?;
    store.set_default_provider(&id)?;
    Ok(json!({ "ok": true, "id": id }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_providers_delete(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let id = arg_str(args, "id")?;
    let deleted = store.delete_provider(&id)?;
    Ok(json!({ "ok": true, "id": id, "deleted": deleted }))
}

// ==================== 设置命令（wasm） ====================

#[cfg(target_arch = "wasm32")]
fn cmd_settings_get(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let key = arg_str(args, "key")?;
    let val = store.get_setting(&key)?;
    Ok(json!({ "key": key, "value": val }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_settings_set(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let key = arg_str(args, "key")?;
    let value = arg_str(args, "value")?;
    store.set_setting(&key, &value)?;
    Ok(json!({ "ok": true, "key": key }))
}

// ==================== 会话 / 消息命令（wasm） ====================

#[cfg(target_arch = "wasm32")]
fn cmd_conversations_list() -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    Ok(json!({ "conversations": store.list_conversations()? }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_conversations_create(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let id = match arg_opt_str(args, "id") {
        Some(id) => id,
        None => next_id(store, "conv")?,
    };
    let kind = arg_opt_str(args, "kind").unwrap_or_else(|| "companion".to_string());
    let title = arg_opt_str(args, "title").unwrap_or_else(|| "新会话".to_string());
    let ts = arg_opt_str(args, "ts").unwrap_or_else(|| "0".to_string());
    let c = Conversation {
        id: id.clone(),
        title,
        kind,
        created_at: ts.clone(),
        updated_at: ts,
        archived: false,
    };
    store.create_conversation(&c)?;
    Ok(json!({ "ok": true, "id": id }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_conversations_rename(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let id = arg_str(args, "id")?;
    let title = arg_str(args, "title")?;
    store.rename_conversation(&id, &title)?;
    Ok(json!({ "ok": true, "id": id }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_conversations_archive(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let id = arg_str(args, "id")?;
    let archived = arg_bool(args, "archived", true);
    archive_guard(&id, archived)?;
    store.archive_conversation(&id, archived)?;
    Ok(json!({ "ok": true, "id": id, "archived": archived }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_messages_append(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let key = crypto::session_key()?;
    let conversation_id = arg_str(args, "conversationId")?;
    let seq = arg_i64(args, "seq", 0);
    let role = arg_str(args, "role")?;
    let content = arg_str(args, "content")?;
    let nonce = arg_str(args, "nonce")?;
    let ts = arg_opt_str(args, "ts").unwrap_or_else(|| "0".to_string());
    let id = match arg_opt_str(args, "id") {
        Some(id) => id,
        None => next_id(store, "msg")?,
    };
    let aad = crypto::content_aad("message", &format!("{conversation_id}:{seq}"));
    let content_enc = crypto::encrypt(&key, &nonce, content.as_bytes(), &aad)?;
    let m = Message {
        id: id.clone(),
        conversation_id: conversation_id.clone(),
        seq,
        role,
        content_enc,
        meta_json: arg_opt_str(args, "meta").unwrap_or_else(|| "{}".to_string()),
        created_at: ts.clone(),
    };
    store.append_message(&m)?;
    store.touch_conversation(&conversation_id, &ts)?;
    Ok(json!({ "ok": true, "id": id, "seq": seq }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_messages_list(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let key = crypto::session_key()?;
    let conversation_id = arg_str(args, "conversationId")?;
    let limit = arg_i64(args, "limit", 50);
    let msgs = store.list_messages(&conversation_id, limit)?;
    let out: Vec<Value> = msgs
        .iter()
        .map(|m| {
            let aad = crypto::content_aad("message", &format!("{}:{}", m.conversation_id, m.seq));
            let content = crypto::plaintext_string(crypto::decrypt(&key, &m.content_enc, &aad)?)?;
            Ok(json!({
                "id": m.id,
                "conversationId": m.conversation_id,
                "seq": m.seq,
                "role": m.role,
                "content": content,
                "meta": m.meta_json,
                "createdAt": m.created_at,
            }))
        })
        .collect::<Result<Vec<_>, String>>()?;
    Ok(json!({ "messages": out }))
}

#[cfg(target_arch = "wasm32")]
fn cmd_messages_count(args: &Value) -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let conversation_id = arg_str(args, "conversationId")?;
    Ok(json!({ "count": store.count_messages(&conversation_id)? }))
}

// ==================== 导出 / 清空（wasm） ====================

#[cfg(target_arch = "wasm32")]
fn cmd_export() -> Result<Value, String> {
    export::export_json(&WasmHost)
}

#[cfg(target_arch = "wasm32")]
fn cmd_clear_data() -> Result<Value, String> {
    export::clear_all(&WasmHost)?;
    Ok(json!({ "ok": true }))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// ping 回显插件身份（双端同源，可与其它应用区分）
    #[test]
    fn ping_echoes_plugin_identity() {
        let result =
            AssistantPlugin::invoke_command("assistant.ping", json!({})).expect("ping 必须成功");
        assert_eq!(result["ok"], json!(true));
        assert_eq!(result["appId"], json!(PLUGIN_ID));
    }

    /// 未知命令显性报错（不静默返回空）
    #[test]
    fn unknown_command_errors() {
        let err = AssistantPlugin::invoke_command("assistant.nope", json!({}))
            .expect_err("未知命令必须报错");
        assert!(err.to_string().contains("assistant.nope"));
    }

    /// 已退役的口令门命令不再出现在命令面
    #[test]
    fn removed_passphrase_commands_are_unknown() {
        for command in [
            "assistant.vault-status",
            "assistant.vault-init",
            "assistant.vault-unlock",
            "assistant.vault-lock",
            "assistant.vault-change-password",
        ] {
            let err = AssistantPlugin::invoke_command(command, json!({}))
                .expect_err("已退役命令必须报未知命令");
            assert!(err.to_string().contains(command), "须点名命令: {err}");
        }
    }

    /// 参数提取：缺必填点名
    #[test]
    fn arg_helpers_point_out_missing() {
        let args = json!({ "a": 1 });
        assert!(arg_str(&args, "missing").is_err());
        assert_eq!(arg_i64(&args, "a", 9), 1);
        assert_eq!(arg_i64(&args, "missing", 9), 9);
        assert!(arg_opt_str(&args, "missing").is_none());
    }

    /// 票 09：默认陪伴会话归档守卫——归档点名拒绝，恢复放行（自愈出口），其它会话不受限
    #[test]
    fn archive_guard_protects_default_companion() {
        let err = archive_guard(DEFAULT_COMPANION_ID, true).expect_err("默认陪伴会话必须拒绝归档");
        assert!(err.contains("默认陪伴会话"), "拒绝须点名原因: {err}");
        assert!(
            archive_guard(DEFAULT_COMPANION_ID, false).is_ok(),
            "恢复不在守卫范围"
        );
        assert!(archive_guard("conv-1", true).is_ok());
        assert!(
            archive_guard("nest-companion-x", true).is_ok(),
            "只守卫精确 id，不误伤前缀相似 id"
        );
    }
}
