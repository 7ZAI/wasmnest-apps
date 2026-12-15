//! Nest AI 文本服务（互调 API）
//!
//! 对外提供两条 API：
//! - `com.wasmnest.assistant.ai-service-status`：只读查询默认供应商与密钥是否可用，
//!   不发网络请求、不写业务数据。
//! - `com.wasmnest.assistant.generate`：用 Nest 当前默认供应商与保险库密钥发起
//!   OpenAI 兼容 `/chat/completions` 流式请求，经宿主 raw SSE 通道把分片推给调用方。
//!
//! **无状态**：不创建 / 不读取 Nest 会话、消息、记忆；不触发 Agent 工具；每次请求只
//! 依赖调用方 messages 与默认供应商配置。与 `assistant.chat-stream` 并存且互不影响。
//!
//! **调用方身份**：取宿主 `host-api-call` 落章的 `BusMessage.sender`（guest 不可伪造），
//! 在进入分派器前按白名单 fail-closed 拒绝未列入的插件。移动端总线回调不携带 sender
//! （平台缺口），因此移动端不注册分派器——API 声明保留契约一致，但调用不会得到回复；
//! 不提供匿名或自报身份放行。
//!
//! **流内错误**：宿主 raw SSE 事件只经前端事件通道投递，被调方 wasm 看不到流内容。
//! 服务能掌控的错误（白名单 / 参数 / 供应商配置 / 密钥 / 受理失败）返回
//! `assistant.ai.<kind>`；供应商 401 / 429、非 SSE、空内容、流中断由宿主透传错误事件，
//! 分类归调用方前端。服务不伪造进度、不自动重试、不切换供应商。
//!
//! **并发**：同一调用方同时只允许一条生成。服务无法观察流结束事件，活动槽按宿主
//! HTTP 总超时（120 s）加余量后释放；释放由 tick 定时回调与下一次请求共同推进。

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use wasmnest_plugin_api::plugin_api;

#[cfg(target_arch = "wasm32")]
use std::cell::RefCell;
#[cfg(target_arch = "wasm32")]
use std::collections::HashMap;

#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::api_call::{
    publish_reply, rpc_reply, RpcRequest, API_TOPIC_PREFIX, REPLY_TOPIC_PREFIX,
};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{ConfigKey, HostConfig, HostHttp, HostLog};
// 宏生成的 `register()` 在 native 构建期同样需要该 trait 参与方法解析
use wasmnest_plugin_api::host::HostBus;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::BusMessage;

use crate::audit::digest;
use crate::crypto;
use crate::store::Provider;
#[cfg(target_arch = "wasm32")]
use crate::store::{AuditEntry, Store};

/// 调用白名单（fail-closed）：P0 只有烂笔头。新增消费方须评审并同批更新测试。
pub const ALLOWED_CALLERS: &[&str] = &["com.wasmnest.lanbitou"];

/// 生成事件名前缀；完整事件名 = 前缀 + streamId
pub const GENERATE_EVENT_PREFIX: &str = "assistant:generate:";

/// 仅支持 OpenAI 兼容方言
pub const SUPPORTED_API_STYLE: &str = "openai-compatible";

pub const DEFAULT_MAX_TOKENS: i64 = 1024;
pub const MIN_MAX_TOKENS: i64 = 1;
pub const MAX_MAX_TOKENS: i64 = 8192;
pub const DEFAULT_TEMPERATURE: f64 = 0.3;
pub const MIN_TEMPERATURE: f64 = 0.0;
pub const MAX_TEMPERATURE: f64 = 2.0;

pub const MAX_MESSAGES: usize = 64;
pub const MAX_MESSAGE_CHARS: usize = 32_000;
pub const MAX_TOTAL_CHARS: usize = 64_000;
pub const MAX_CALLER_TAG_CHARS: usize = 64;
pub const MIN_STREAM_ID_CHARS: usize = 8;
pub const MAX_STREAM_ID_CHARS: usize = 64;

/// 活动生成槽存活时间：宿主 HTTP 总超时为 120 s，留 5 s 余量。
pub const ACTIVE_TTL_MS: u64 = 125_000;

// ==================== 错误分类（单一真源） ====================

pub const ERR_NOT_CONFIGURED: &str = "assistant.ai.not-configured";
pub const ERR_CREDENTIAL_MISSING: &str = "assistant.ai.credential-missing";
pub const ERR_CREDENTIAL_UNREADABLE: &str = "assistant.ai.credential-unreadable";
pub const ERR_PROVIDER_UNSUPPORTED: &str = "assistant.ai.provider-unsupported";
pub const ERR_CALLER_DENIED: &str = "assistant.ai.caller-denied";
pub const ERR_INVALID_REQUEST: &str = "assistant.ai.invalid-request";
pub const ERR_TOO_LARGE: &str = "assistant.ai.too-large";
pub const ERR_BUSY: &str = "assistant.ai.busy";
pub const ERR_NOT_READY: &str = "assistant.ai.not-ready";
pub const ERR_EGRESS_DENIED: &str = "assistant.ai.egress-denied";
pub const ERR_NETWORK: &str = "assistant.ai.network";
pub const ERR_INTERNAL: &str = "assistant.ai.internal";

/// 错误串格式：`assistant.ai.<kind>: <message>`（调用方按前缀映射文案）
pub fn ai_err(kind: &str, message: &str) -> String {
    format!("{kind}: {message}")
}

// ==================== 请求模型与校验 ====================

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, PartialEq)]
pub struct GenerateRequest {
    pub stream_id: String,
    pub messages: Vec<ChatMessage>,
    pub max_tokens: i64,
    pub temperature: f64,
    pub caller_tag: Option<String>,
}

/// 由 streamId 派生事件名（精确前缀拼接，禁止后缀匹配）
pub fn stream_event_for(stream_id: &str) -> String {
    format!("{GENERATE_EVENT_PREFIX}{stream_id}")
}

/// 事件名与 streamId 必须精确对应；不一致直接拒绝（不触网）
pub fn validate_event_name(stream_id: &str, event: &str) -> Result<(), String> {
    let expected = stream_event_for(stream_id);
    if event != expected {
        return Err(ai_err(
            ERR_INVALID_REQUEST,
            &format!("streamEvent 与 streamId 不匹配: {event} vs {expected}"),
        ));
    }
    Ok(())
}

fn validate_stream_id(stream_id: &str) -> Result<(), String> {
    let len = stream_id.chars().count();
    if !(MIN_STREAM_ID_CHARS..=MAX_STREAM_ID_CHARS).contains(&len) {
        return Err(ai_err(
            ERR_INVALID_REQUEST,
            &format!("streamId 长度须在 {MIN_STREAM_ID_CHARS}–{MAX_STREAM_ID_CHARS}，实际 {len}"),
        ));
    }
    if !stream_id
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '-')
    {
        return Err(ai_err(
            ERR_INVALID_REQUEST,
            "streamId 只允许字母、数字与连字符",
        ));
    }
    Ok(())
}

fn validate_messages(value: &Value) -> Result<Vec<ChatMessage>, String> {
    let array = value.as_array().ok_or_else(|| {
        ai_err(
            ERR_INVALID_REQUEST,
            "messages 必须是数组（role/content 对象）",
        )
    })?;
    if array.is_empty() {
        return Err(ai_err(ERR_INVALID_REQUEST, "messages 不能为空"));
    }
    if array.len() > MAX_MESSAGES {
        return Err(ai_err(
            ERR_TOO_LARGE,
            &format!("messages 最多 {MAX_MESSAGES} 条，实际 {}", array.len()),
        ));
    }

    let mut has_user = false;
    let mut total_chars = 0usize;
    let mut out = Vec::with_capacity(array.len());
    for (index, item) in array.iter().enumerate() {
        let role = item
            .get("role")
            .and_then(Value::as_str)
            .ok_or_else(|| ai_err(ERR_INVALID_REQUEST, &format!("messages[{index}] 缺 role")))?;
        if !matches!(role, "system" | "user" | "assistant") {
            return Err(ai_err(
                ERR_INVALID_REQUEST,
                &format!("messages[{index}] role 非法: {role}（只允许 system / user / assistant）"),
            ));
        }
        if role == "user" {
            has_user = true;
        }
        let content = item.get("content").and_then(Value::as_str).ok_or_else(|| {
            ai_err(
                ERR_INVALID_REQUEST,
                &format!("messages[{index}] 缺 content 字符串"),
            )
        })?;
        let chars = content.chars().count();
        if chars == 0 {
            return Err(ai_err(
                ERR_INVALID_REQUEST,
                &format!("messages[{index}] content 不能为空"),
            ));
        }
        if chars > MAX_MESSAGE_CHARS {
            return Err(ai_err(
                ERR_TOO_LARGE,
                &format!("messages[{index}] 单条最多 {MAX_MESSAGE_CHARS} 字符，实际 {chars}"),
            ));
        }
        total_chars += chars;
        if total_chars > MAX_TOTAL_CHARS {
            return Err(ai_err(
                ERR_TOO_LARGE,
                &format!("messages 合计最多 {MAX_TOTAL_CHARS} 字符"),
            ));
        }
        // 只保留契约字段：工具调用、图片块等一律不进上游请求
        out.push(ChatMessage {
            role: role.to_string(),
            content: content.to_string(),
        });
    }
    if !has_user {
        return Err(ai_err(ERR_INVALID_REQUEST, "messages 至少需要一条 user"));
    }
    Ok(out)
}

/// 校验 `assistant.generate` 入参；全部校验在读取供应商 / 触网前完成
pub fn validate_generate_request(request: &Value) -> Result<GenerateRequest, String> {
    let object = request
        .as_object()
        .ok_or_else(|| ai_err(ERR_INVALID_REQUEST, "generate 入参必须是对象"))?;
    let stream_id = object
        .get("streamId")
        .and_then(Value::as_str)
        .ok_or_else(|| ai_err(ERR_INVALID_REQUEST, "缺 streamId"))?;
    validate_stream_id(stream_id)?;

    let messages_value = object
        .get("messages")
        .ok_or_else(|| ai_err(ERR_INVALID_REQUEST, "缺 messages"))?;
    let messages = validate_messages(messages_value)?;

    let max_tokens = match object.get("maxTokens") {
        None | Some(Value::Null) => DEFAULT_MAX_TOKENS,
        Some(value) => value
            .as_i64()
            .ok_or_else(|| ai_err(ERR_INVALID_REQUEST, "maxTokens 必须是整数"))?,
    };
    if !(MIN_MAX_TOKENS..=MAX_MAX_TOKENS).contains(&max_tokens) {
        return Err(ai_err(
            ERR_INVALID_REQUEST,
            &format!("maxTokens 须在 {MIN_MAX_TOKENS}–{MAX_MAX_TOKENS}，实际 {max_tokens}"),
        ));
    }

    let temperature = match object.get("temperature") {
        None | Some(Value::Null) => DEFAULT_TEMPERATURE,
        Some(value) => value
            .as_f64()
            .ok_or_else(|| ai_err(ERR_INVALID_REQUEST, "temperature 必须是数字"))?,
    };
    if !(MIN_TEMPERATURE..=MAX_TEMPERATURE).contains(&temperature) {
        return Err(ai_err(
            ERR_INVALID_REQUEST,
            &format!("temperature 须在 {MIN_TEMPERATURE}–{MAX_TEMPERATURE}，实际 {temperature}"),
        ));
    }

    let caller_tag = match object.get("callerTag") {
        None | Some(Value::Null) => None,
        Some(value) => {
            let tag = value
                .as_str()
                .ok_or_else(|| ai_err(ERR_INVALID_REQUEST, "callerTag 必须是字符串"))?;
            let chars = tag.chars().count();
            if chars > MAX_CALLER_TAG_CHARS {
                return Err(ai_err(
                    ERR_INVALID_REQUEST,
                    &format!("callerTag 最多 {MAX_CALLER_TAG_CHARS} 字符，实际 {chars}"),
                ));
            }
            Some(tag.to_string())
        }
    };

    Ok(GenerateRequest {
        stream_id: stream_id.to_string(),
        messages,
        max_tokens,
        temperature,
        caller_tag,
    })
}

// ==================== 供应商与请求构造 ====================

/// 密钥槽命名：`provider:<provider-id>`
pub fn secret_slot(provider_id: &str) -> String {
    format!("provider:{provider_id}")
}

pub fn is_allowed_caller(caller: &str) -> bool {
    ALLOWED_CALLERS.contains(&caller)
}

/// 选择唯一默认供应商并校验可服务性
///
/// - 无默认 / 多条默认 → `not-configured`（不猜测）
/// - Base URL 或模型为空 → `not-configured`
/// - 方言不是 OpenAI 兼容 → `provider-unsupported`
pub fn select_default_provider(providers: &[Provider]) -> Result<&Provider, String> {
    let defaults: Vec<&Provider> = providers.iter().filter(|p| p.is_default).collect();
    if defaults.len() != 1 {
        return Err(ai_err(
            ERR_NOT_CONFIGURED,
            &format!("默认供应商须唯一，当前 {} 条", defaults.len()),
        ));
    }
    let provider = defaults[0];
    if provider.base_url.trim().is_empty() {
        return Err(ai_err(ERR_NOT_CONFIGURED, "默认供应商缺 Base URL"));
    }
    if provider.model.trim().is_empty() {
        return Err(ai_err(ERR_NOT_CONFIGURED, "默认供应商缺模型"));
    }
    if provider.api_style != SUPPORTED_API_STYLE {
        return Err(ai_err(
            ERR_PROVIDER_UNSUPPORTED,
            &format!(
                "默认供应商方言为 {}，仅支持 {SUPPORTED_API_STYLE}",
                provider.api_style
            ),
        ));
    }
    Ok(provider)
}

/// 供应商视图（只暴露调用方展示所需字段，不含 Base URL 与密钥）
pub fn provider_view(provider: &Provider) -> Value {
    json!({
        "id": provider.id,
        "name": provider.name,
        "apiStyle": provider.api_style,
        "model": provider.model,
    })
}

/// 配置类错误 → 状态查询的 reason；非配置错误返回 None
pub fn status_reason(error: &str) -> Option<&'static str> {
    if error.starts_with(ERR_NOT_CONFIGURED) {
        Some("not-configured")
    } else if error.starts_with(ERR_PROVIDER_UNSUPPORTED) {
        Some("provider-unsupported")
    } else if error.starts_with(ERR_CREDENTIAL_MISSING) {
        Some("credential-missing")
    } else if error.starts_with(ERR_CREDENTIAL_UNREADABLE) {
        Some("credential-unreadable")
    } else {
        None
    }
}

/// 拼接 OpenAI 兼容 chat/completions URL
///
/// 已含 `/chat/completions` 的完整端点原样使用；其余去掉尾斜杠后追加。
pub fn join_chat_completions_url(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.to_ascii_lowercase().ends_with("/chat/completions") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/chat/completions")
    }
}

/// 构造 OpenAI 兼容流式请求体
pub fn build_request_body(model: &str, request: &GenerateRequest) -> Result<String, String> {
    let body = json!({
        "model": model,
        "messages": &request.messages,
        "stream": true,
        "max_tokens": request.max_tokens,
        "temperature": request.temperature,
    });
    serde_json::to_string(&body)
        .map_err(|e| ai_err(ERR_INTERNAL, &format!("构造供应商请求体失败: {e}")))
}

/// 构造宿主 `http_fetch` 载荷（raw SSE，事件名已校验）
pub fn build_http_request(
    url: &str,
    api_key: &str,
    model: &str,
    request: &GenerateRequest,
    stream_event: &str,
) -> Result<Value, String> {
    validate_event_name(&request.stream_id, stream_event)?;
    let body = build_request_body(model, request)?;
    Ok(json!({
        "method": "POST",
        "url": url,
        "headers": {
            "Authorization": format!("Bearer {api_key}"),
            "Content-Type": "application/json",
        },
        "body": body,
        "stream": true,
        "sseFormat": "",
        "streamEvent": stream_event,
    }))
}

/// 宿主同步受理失败 → 错误分类
pub fn classify_host_error(message: &str) -> String {
    if message.contains("network authorization denied") {
        ai_err(ERR_EGRESS_DENIED, "宿主拒绝访问供应商地址")
    } else if message.contains("permission denied") {
        ai_err(ERR_INTERNAL, "宿主拒绝 Nest 的出站权限")
    } else {
        ai_err(ERR_NETWORK, &format!("宿主 HTTP 调用失败: {message}"))
    }
}

// ==================== 活动生成（wasm 运行时状态） ====================

#[cfg(target_arch = "wasm32")]
struct ActiveStream {
    stream_id: String,
    started_ms: u64,
}

#[cfg(target_arch = "wasm32")]
thread_local! {
    /// 活动生成槽：key = 调用方 plugin id（宿主落章身份）
    static ACTIVE: RefCell<HashMap<String, ActiveStream>> = RefCell::new(HashMap::new());
    /// 当前互调请求的调用方；由 `handle_message` 在分派前写入
    static CURRENT_CALLER: RefCell<Option<String>> = const { RefCell::new(None) };
}

#[cfg(target_arch = "wasm32")]
fn set_current_caller(caller: &str) {
    CURRENT_CALLER.with(|cell| {
        *cell.borrow_mut() = Some(caller.to_string());
    });
}

#[cfg(target_arch = "wasm32")]
fn clear_current_caller() {
    CURRENT_CALLER.with(|cell| {
        *cell.borrow_mut() = None;
    });
}

#[cfg(target_arch = "wasm32")]
fn current_caller() -> Option<String> {
    CURRENT_CALLER.with(|cell| cell.borrow().clone())
}

#[cfg(target_arch = "wasm32")]
pub(crate) fn acquire_generation(caller: &str, stream_id: &str, now_ms: u64) -> Result<(), String> {
    ACTIVE.with(|cell| {
        let mut active = cell.borrow_mut();
        active.retain(|_, slot| now_ms.saturating_sub(slot.started_ms) < ACTIVE_TTL_MS);
        if let Some(existing) = active.get(caller) {
            return Err(ai_err(
                ERR_BUSY,
                &format!("调用方已有活动生成（streamId={}）", existing.stream_id),
            ));
        }
        if let Some((owner, _)) = active
            .iter()
            .find(|(owner, slot)| owner.as_str() != caller && slot.stream_id == stream_id)
        {
            return Err(ai_err(
                ERR_BUSY,
                &format!("streamId 已被其他调用方占用（{owner}）"),
            ));
        }
        active.insert(
            caller.to_string(),
            ActiveStream {
                stream_id: stream_id.to_string(),
                started_ms: now_ms,
            },
        );
        Ok(())
    })
}

#[cfg(target_arch = "wasm32")]
fn release_generation(caller: &str) {
    ACTIVE.with(|cell| {
        cell.borrow_mut().remove(caller);
    });
}

/// 清理超时活动槽（tick 每秒推进；超时阈值大于宿主 HTTP 总超时）
#[cfg(target_arch = "wasm32")]
pub(crate) fn cleanup_generations(now_ms: u64) {
    ACTIVE.with(|cell| {
        cell.borrow_mut()
            .retain(|_, slot| now_ms.saturating_sub(slot.started_ms) < ACTIVE_TTL_MS);
    });
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn cleanup_generations(_now_ms: u64) {}

#[cfg(target_arch = "wasm32")]
fn now_ms() -> Option<u64> {
    WasmHost
        .config_get(ConfigKey::CurrentTimeMs)
        .ok()
        .flatten()
        .and_then(|value| value.trim().parse::<u64>().ok())
}

/// 移动宿主的总线回调不携带调用方身份：不注册分派器，避免匿名放行
#[cfg(target_arch = "wasm32")]
fn is_mobile_host() -> bool {
    matches!(
        WasmHost
            .config_get(ConfigKey::OsPlatform)
            .ok()
            .flatten()
            .as_deref(),
        Some("android") | Some("ios")
    )
}

// ==================== 互调 trait（声明方） ====================

/// Nest AI 文本服务互调契约（声明方）
///
/// 方法名 ↔ manifest `api` 条目（`com.wasmnest.assistant.<method>`）；宏在编译期
/// 比对 trait 与 manifest，防止契约漂移。
#[plugin_api(manifest = "../../desktop/plugin.json")]
pub trait AssistantAiApi {
    /// 只读服务状态：`{ready, provider, reason}`
    #[api("ai-service-status")]
    fn ai_service_status() -> Result<Value, String>;

    /// 无状态流式生成：`{streamId, messages, maxTokens?, temperature?, callerTag?}`
    fn generate(request: Value) -> Result<Value, String>;
}

#[cfg(target_arch = "wasm32")]
impl AssistantAiApi for crate::AssistantPlugin {
    fn ai_service_status() -> Result<Value, String> {
        status_view()
    }

    fn generate(request: Value) -> Result<Value, String> {
        generate_view(&request)
    }
}

// ==================== WASM 命令实现 ====================

/// 解析默认供应商密钥（只在 Nest 进程内解密，明文不回传、不落日志）
#[cfg(target_arch = "wasm32")]
fn resolve_provider_secret(store: &dyn Store, provider_id: &str) -> Result<String, String> {
    let slot = secret_slot(provider_id);
    let secret = store
        .get_secret(&slot)
        .map_err(|e| ai_err(ERR_NOT_READY, &format!("读取密钥槽失败: {e}")))?
        .ok_or_else(|| ai_err(ERR_CREDENTIAL_MISSING, &format!("缺少密钥槽 {slot}")))?;
    let key = crypto::session_key()
        .map_err(|_| ai_err(ERR_CREDENTIAL_UNREADABLE, "本地加密密钥未就绪"))?;
    let plain = crypto::decrypt(
        &key,
        &secret.value_enc,
        &crypto::content_aad("secret", &slot),
    )
    .map_err(|_| ai_err(ERR_CREDENTIAL_UNREADABLE, "密钥槽解密失败"))?;
    crypto::plaintext_string(plain)
        .map_err(|_| ai_err(ERR_CREDENTIAL_UNREADABLE, "密钥槽明文不是合法 UTF-8"))
}

#[cfg(target_arch = "wasm32")]
fn status_view() -> Result<Value, String> {
    let store = &WasmHost as &dyn Store;
    let providers = store
        .list_providers()
        .map_err(|e| ai_err(ERR_NOT_READY, &format!("读取供应商失败: {e}")))?;
    let provider = match select_default_provider(&providers) {
        Ok(provider) => provider,
        Err(error) => {
            let reason = status_reason(&error).ok_or(error)?;
            return Ok(json!({ "ready": false, "provider": null, "reason": reason }));
        }
    };
    match resolve_provider_secret(store, &provider.id) {
        Ok(_) => Ok(json!({
            "ready": true,
            "provider": provider_view(provider),
            "reason": null,
        })),
        Err(error) => {
            let reason = status_reason(&error).ok_or(error)?;
            Ok(json!({ "ready": false, "provider": null, "reason": reason }))
        }
    }
}

#[cfg(target_arch = "wasm32")]
fn record_generate_audit(
    store: &dyn Store,
    caller: &str,
    request: &Value,
    provider: &Provider,
    now: u64,
) {
    let args_digest = digest(&serde_json::to_string(request).unwrap_or_default());
    let id = match crate::next_id(store, "aud") {
        Ok(id) => id,
        Err(error) => {
            WasmHost.log_warn(&format!(
                "assistant.generate audit skipped (id alloc failed): \
                 caller={caller} error={error}"
            ));
            return;
        }
    };
    let entry = AuditEntry {
        id,
        ts: now.to_string(),
        tool_id: "assistant.generate".to_string(),
        app_id: Some(caller.to_string()),
        command: "generate".to_string(),
        risk: "read".to_string(),
        decision: "allowed".to_string(),
        args_digest: Some(args_digest),
        // 流式分片不经过 Nest，输出摘要不可得；不伪造
        result_digest: None,
        user_visible: false,
    };
    if let Err(error) = store.record_audit(&entry) {
        WasmHost.log_warn(&format!(
            "assistant.generate audit write failed (generation unaffected): \
             caller={caller} provider={} error={error}",
            provider.id
        ));
    }
}

#[cfg(target_arch = "wasm32")]
fn generate_view(raw_request: &Value) -> Result<Value, String> {
    let caller =
        current_caller().ok_or_else(|| ai_err(ERR_CALLER_DENIED, "缺少宿主落章的调用方身份"))?;
    if !is_allowed_caller(&caller) {
        return Err(ai_err(
            ERR_CALLER_DENIED,
            &format!("调用方 {caller} 未获准调用 Nest AI 文本服务"),
        ));
    }

    let request = validate_generate_request(raw_request)?;
    let store = &WasmHost as &dyn Store;
    let providers = store
        .list_providers()
        .map_err(|e| ai_err(ERR_NOT_READY, &format!("读取供应商失败: {e}")))?;
    let provider = select_default_provider(&providers)?;
    let api_key = resolve_provider_secret(store, &provider.id)?;

    let now =
        now_ms().ok_or_else(|| ai_err(ERR_NOT_READY, "宿主时钟不可用，无法判定生成并发与超时"))?;
    acquire_generation(&caller, &request.stream_id, now)?;

    let event = stream_event_for(&request.stream_id);
    let url = join_chat_completions_url(&provider.base_url);
    let http_request = match build_http_request(&url, &api_key, &provider.model, &request, &event) {
        Ok(value) => value,
        Err(error) => {
            release_generation(&caller);
            return Err(error);
        }
    };

    let host = WasmHost;
    match host.http_fetch(&http_request) {
        Ok(Some(_)) => {}
        Ok(None) => {
            release_generation(&caller);
            return Err(ai_err(ERR_INTERNAL, "宿主 http_fetch 返回空结果"));
        }
        Err(error) => {
            release_generation(&caller);
            return Err(classify_host_error(&error.message));
        }
    }

    let input_chars: usize = request
        .messages
        .iter()
        .map(|m| m.content.chars().count())
        .sum();
    WasmHost.log_info(&format!(
        "assistant.generate accepted: caller={caller} provider={} model={} \
         inputChars={input_chars} maxTokens={} temperature={} callerTag={}",
        provider.id,
        provider.model,
        request.max_tokens,
        request.temperature,
        request.caller_tag.as_deref().unwrap_or("-")
    ));
    record_generate_audit(store, &caller, raw_request, provider, now);

    Ok(json!({
        "streamId": request.stream_id,
        "streamEvent": event,
        "provider": provider_view(provider),
    }))
}

// ==================== 分派器注册与调用方准入门 ====================

/// 本插件互调请求 topic 前缀（`wasmnest.api.com.wasmnest.assistant.`）
#[cfg(target_arch = "wasm32")]
fn is_our_api_topic(topic: &str) -> bool {
    topic.starts_with(&format!("{API_TOPIC_PREFIX}{}.", crate::PLUGIN_ID))
}

/// 清理调用方上下文（分派返回 / 提前退出时都复位，避免身份串到后续请求）
#[cfg(target_arch = "wasm32")]
struct CallerGuard;

#[cfg(target_arch = "wasm32")]
impl Drop for CallerGuard {
    fn drop(&mut self) {
        clear_current_caller();
    }
}

/// 白名单外调用方：回 `caller-denied` JSON-RPC 错误，不读供应商、不触网
#[cfg(target_arch = "wasm32")]
fn deny_caller(msg: &BusMessage) {
    WasmHost.log_warn(&format!(
        "assistant ai-service: caller denied: sender={} topic={}",
        if msg.sender.is_empty() {
            "<none>"
        } else {
            msg.sender.as_str()
        },
        msg.topic
    ));
    // 移动端回调没有 sender，无法构造有效回复道；只留日志，不伪造接收方
    if msg.sender.is_empty() {
        return;
    }
    let request: RpcRequest = match serde_json::from_value(msg.payload.clone()) {
        Ok(request) => request,
        Err(error) => {
            WasmHost.log_warn(&format!(
                "assistant ai-service: invalid JSON-RPC request on denied topic: {error}"
            ));
            return;
        }
    };
    let message = ai_err(
        ERR_CALLER_DENIED,
        &format!("调用方 {} 未获准调用 Nest AI 文本服务", msg.sender),
    );
    let reply = rpc_reply(&request.id, Err((-32000, message)));
    let reply_topic = format!("{REPLY_TOPIC_PREFIX}{}.{}", msg.sender, request.id);
    if let Err(error) = publish_reply(&reply_topic, &reply) {
        WasmHost.log_error(&format!(
            "assistant ai-service: caller-denied reply publish failed: {error}"
        ));
    }
}

/// 注册互调分派器（激活期调用）
///
/// 移动宿主不传调用方身份，注册后也无法 fail-closed 校验；直接不注册，
/// 调用方得到超时而不是被匿名放行。
#[cfg(target_arch = "wasm32")]
pub(crate) fn register() -> anyhow::Result<()> {
    if is_mobile_host() {
        WasmHost.log_warn(
            "assistant ai-service: mobile bus callbacks carry no caller identity; \
             dispatcher not registered (fail-closed)",
        );
        return Ok(());
    }
    AssistantAiApiDispatcher::register().map_err(|error| {
        anyhow::anyhow!(
            "assistant ai-service: dispatcher register failed: {}",
            error.message
        )
    })
}

/// 互调消息入口：先按宿主落章的 sender 做白名单，再交给宏生成的分派器
#[cfg(target_arch = "wasm32")]
pub(crate) fn handle_message(msg: &BusMessage) -> anyhow::Result<()> {
    if !is_our_api_topic(&msg.topic) {
        return Ok(());
    }
    if msg.sender.is_empty() || !is_allowed_caller(&msg.sender) {
        deny_caller(msg);
        return Ok(());
    }
    set_current_caller(&msg.sender);
    let _guard = CallerGuard;
    AssistantAiApiDispatcher::dispatch::<crate::AssistantPlugin>(msg).map(|_| ())
}

// ==================== native 单测（纯逻辑） ====================

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn provider(
        id: &str,
        api_style: &str,
        base_url: &str,
        model: &str,
        is_default: bool,
    ) -> Provider {
        Provider {
            id: id.to_string(),
            name: id.to_string(),
            api_style: api_style.to_string(),
            base_url: base_url.to_string(),
            model: model.to_string(),
            extra_json: "{}".to_string(),
            is_default,
        }
    }

    fn valid_request() -> Value {
        json!({
            "streamId": "stream-0001",
            "messages": [
                { "role": "system", "content": "你是笔记助手" },
                { "role": "user", "content": "请总结这段内容" }
            ],
        })
    }

    #[test]
    fn valid_request_applies_defaults() {
        let parsed = validate_generate_request(&valid_request()).expect("合法请求须通过");
        assert_eq!(parsed.stream_id, "stream-0001");
        assert_eq!(parsed.messages.len(), 2);
        assert_eq!(parsed.max_tokens, DEFAULT_MAX_TOKENS);
        assert!((parsed.temperature - DEFAULT_TEMPERATURE).abs() < f64::EPSILON);
        assert_eq!(parsed.caller_tag, None);
    }

    #[test]
    fn stream_id_rules_are_enforced() {
        let mut request = valid_request();
        request["streamId"] = json!("short");
        assert!(validate_generate_request(&request)
            .unwrap_err()
            .contains(ERR_INVALID_REQUEST));

        request["streamId"] = json!("a".repeat(MAX_STREAM_ID_CHARS + 1));
        assert!(validate_generate_request(&request).is_err());

        request["streamId"] = json!("bad_stream_id");
        let err = validate_generate_request(&request).unwrap_err();
        assert!(err.contains("连字符"), "got: {err}");

        request["streamId"] = json!("Abc-123_456");
        assert!(validate_generate_request(&request).is_err());
    }

    #[test]
    fn messages_shape_and_role_are_validated() {
        let mut request = valid_request();
        request["messages"] = json!([]);
        assert!(validate_generate_request(&request)
            .unwrap_err()
            .contains("不能为空"));

        request["messages"] = json!([{ "role": "system", "content": "只有系统" }]);
        assert!(validate_generate_request(&request)
            .unwrap_err()
            .contains("至少需要一条 user"));

        request["messages"] = json!([{ "role": "tool", "content": "x" }]);
        assert!(validate_generate_request(&request)
            .unwrap_err()
            .contains("role 非法"));

        request["messages"] = json!([{ "role": "user", "content": "" }]);
        assert!(validate_generate_request(&request)
            .unwrap_err()
            .contains("不能为空"));

        request["messages"] = json!([{ "role": "user", "content": 42 }]);
        assert!(validate_generate_request(&request).is_err());

        request["messages"] = json!([{ "role": "user" }]);
        assert!(validate_generate_request(&request).is_err());
    }

    #[test]
    fn message_limits_are_enforced() {
        let mut request = valid_request();
        request["messages"] = json!([
            { "role": "user", "content": "a".repeat(MAX_MESSAGE_CHARS + 1) }
        ]);
        assert!(validate_generate_request(&request)
            .unwrap_err()
            .contains(ERR_TOO_LARGE));

        request["messages"] = json!([
            { "role": "user", "content": "a".repeat(22_000) },
            { "role": "assistant", "content": "a".repeat(22_000) },
            { "role": "user", "content": "a".repeat(22_000) }
        ]);
        assert!(validate_generate_request(&request)
            .unwrap_err()
            .contains(ERR_TOO_LARGE));

        let mut many = Vec::new();
        for _ in 0..=MAX_MESSAGES {
            many.push(json!({ "role": "user", "content": "x" }));
        }
        request["messages"] = Value::Array(many);
        assert!(validate_generate_request(&request)
            .unwrap_err()
            .contains(ERR_TOO_LARGE));
    }

    #[test]
    fn max_tokens_and_temperature_bounds() {
        let mut request = valid_request();
        request["maxTokens"] = json!(0);
        assert!(validate_generate_request(&request).is_err());
        request["maxTokens"] = json!(MAX_MAX_TOKENS + 1);
        assert!(validate_generate_request(&request).is_err());
        request["maxTokens"] = json!(1.5);
        assert!(validate_generate_request(&request)
            .unwrap_err()
            .contains("整数"));
        request["maxTokens"] = json!(512);
        assert_eq!(validate_generate_request(&request).unwrap().max_tokens, 512);

        request["temperature"] = json!(-0.1);
        assert!(validate_generate_request(&request).is_err());
        request["temperature"] = json!(2.1);
        assert!(validate_generate_request(&request).is_err());
        request["temperature"] = json!("0.5");
        assert!(validate_generate_request(&request).is_err());
        request["temperature"] = json!(1.25);
        assert!(
            (validate_generate_request(&request).unwrap().temperature - 1.25).abs() < f64::EPSILON
        );
    }

    #[test]
    fn caller_tag_limit_is_enforced() {
        let mut request = valid_request();
        request["callerTag"] = json!("a".repeat(MAX_CALLER_TAG_CHARS + 1));
        assert!(validate_generate_request(&request).is_err());
        request["callerTag"] = json!("lanbitou");
        assert_eq!(
            validate_generate_request(&request).unwrap().caller_tag,
            Some("lanbitou".to_string())
        );
    }

    #[test]
    fn unknown_message_fields_are_dropped() {
        let mut request = valid_request();
        request["messages"] = json!([
            {
                "role": "user",
                "content": "hello",
                "tool_calls": [{ "id": "x" }],
                "image": "data:image/png;base64,xxx"
            }
        ]);
        let parsed = validate_generate_request(&request).unwrap();
        assert_eq!(
            parsed.messages,
            vec![ChatMessage {
                role: "user".to_string(),
                content: "hello".to_string(),
            }]
        );
    }

    #[test]
    fn joins_chat_completions_url() {
        assert_eq!(
            join_chat_completions_url("https://api.openai.com/v1"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            join_chat_completions_url("https://api.openai.com/v1/"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            join_chat_completions_url("https://api.openai.com/v1/chat/completions"),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            join_chat_completions_url("  http://127.0.0.1:8000/v1/  "),
            "http://127.0.0.1:8000/v1/chat/completions"
        );
    }

    #[test]
    fn selects_unique_default_provider() {
        let ok = provider(
            "deepseek",
            SUPPORTED_API_STYLE,
            "https://api.deepseek.com/v1",
            "deepseek-chat",
            true,
        );
        assert_eq!(
            select_default_provider(std::slice::from_ref(&ok))
                .unwrap()
                .id,
            "deepseek"
        );

        let none = provider(
            "x",
            SUPPORTED_API_STYLE,
            "https://api.example.com/v1",
            "m",
            false,
        );
        assert!(select_default_provider(&[none])
            .unwrap_err()
            .contains(ERR_NOT_CONFIGURED));

        assert!(select_default_provider(&[ok.clone(), ok.clone()])
            .unwrap_err()
            .contains(ERR_NOT_CONFIGURED));

        let mut empty_url = ok.clone();
        empty_url.base_url = "  ".to_string();
        assert!(select_default_provider(&[empty_url])
            .unwrap_err()
            .contains("Base URL"));

        let mut empty_model = ok.clone();
        empty_model.model = String::new();
        assert!(select_default_provider(&[empty_model])
            .unwrap_err()
            .contains("模型"));

        let anthropic = provider(
            "claude",
            "anthropic",
            "https://api.anthropic.com",
            "claude-3",
            true,
        );
        assert!(select_default_provider(&[anthropic])
            .unwrap_err()
            .contains(ERR_PROVIDER_UNSUPPORTED));
    }

    #[test]
    fn status_reason_maps_config_errors_only() {
        assert_eq!(
            status_reason(&ai_err(ERR_NOT_CONFIGURED, "x")),
            Some("not-configured")
        );
        assert_eq!(
            status_reason(&ai_err(ERR_PROVIDER_UNSUPPORTED, "x")),
            Some("provider-unsupported")
        );
        assert_eq!(
            status_reason(&ai_err(ERR_CREDENTIAL_MISSING, "x")),
            Some("credential-missing")
        );
        assert_eq!(
            status_reason(&ai_err(ERR_CREDENTIAL_UNREADABLE, "x")),
            Some("credential-unreadable")
        );
        assert_eq!(status_reason(&ai_err(ERR_NOT_READY, "x")), None);
        assert_eq!(status_reason("plain error"), None);
    }

    #[test]
    fn event_name_is_derived_exactly() {
        assert_eq!(
            stream_event_for("stream-0001"),
            "assistant:generate:stream-0001"
        );
        validate_event_name("stream-0001", "assistant:generate:stream-0001")
            .expect("精确事件名须通过");
        assert!(validate_event_name("stream-0001", "assistant:generate:stream-00010").is_err());
        assert!(
            validate_event_name("stream-0001", "assistant:generate:stream-0001:suffix").is_err()
        );
    }

    #[test]
    fn builds_openai_compatible_http_request() {
        let request = validate_generate_request(&valid_request()).unwrap();
        let event = stream_event_for(&request.stream_id);
        let http = build_http_request(
            "https://api.example.com/v1/chat/completions",
            "sk-test",
            "model-x",
            &request,
            &event,
        )
        .unwrap();

        assert_eq!(http["method"], json!("POST"));
        assert_eq!(
            http["url"],
            json!("https://api.example.com/v1/chat/completions")
        );
        assert_eq!(http["stream"], json!(true));
        assert_eq!(http["sseFormat"], json!(""));
        assert_eq!(http["streamEvent"], json!(event));
        assert_eq!(http["headers"]["Authorization"], json!("Bearer sk-test"));

        let body: Value = serde_json::from_str(http["body"].as_str().unwrap()).unwrap();
        assert_eq!(body["model"], json!("model-x"));
        assert_eq!(body["stream"], json!(true));
        assert_eq!(body["max_tokens"], json!(DEFAULT_MAX_TOKENS));
        assert_eq!(body["messages"].as_array().unwrap().len(), 2);
        assert_auth_header_not_in_body(&body);
    }

    fn assert_auth_header_not_in_body(body: &Value) {
        assert!(body.get("Authorization").is_none());
        assert!(body.get("apiKey").is_none());
    }

    #[test]
    fn classifies_host_errors() {
        assert!(
            classify_host_error("http error: network authorization denied (x)")
                .contains(ERR_EGRESS_DENIED)
        );
        assert!(classify_host_error("http error: permission denied: plugin").contains(ERR_INTERNAL));
        assert!(classify_host_error("http error: connect timeout").contains(ERR_NETWORK));
    }

    #[test]
    fn caller_allowlist_is_fail_closed() {
        assert!(is_allowed_caller("com.wasmnest.lanbitou"));
        assert!(!is_allowed_caller("com.wasmnest.bedcode"));
        assert!(!is_allowed_caller(""));
        // 只做精确匹配，不做前缀 / 后缀放行
        assert!(!is_allowed_caller("com.wasmnest.lanbitou.evil"));
        assert!(!is_allowed_caller("evil.com.wasmnest.lanbitou"));
    }

    #[test]
    fn request_shape_boundaries_are_inclusive() {
        // 下限 / 上限本身合法，不误杀
        let mut request = valid_request();
        request["maxTokens"] = json!(MIN_MAX_TOKENS);
        request["temperature"] = json!(MIN_TEMPERATURE);
        assert_eq!(
            validate_generate_request(&request).unwrap().max_tokens,
            MIN_MAX_TOKENS
        );

        request["maxTokens"] = json!(MAX_MAX_TOKENS);
        request["temperature"] = json!(MAX_TEMPERATURE);
        let parsed = validate_generate_request(&request).unwrap();
        assert_eq!(parsed.max_tokens, MAX_MAX_TOKENS);
        assert!((parsed.temperature - MAX_TEMPERATURE).abs() < f64::EPSILON);

        // 单条与合计的精确上限
        request["messages"] = json!([
            { "role": "user", "content": "a".repeat(MAX_MESSAGE_CHARS) },
            { "role": "assistant", "content": "b".repeat(MAX_MESSAGE_CHARS) }
        ]);
        let parsed = validate_generate_request(&request).unwrap();
        let total: usize = parsed
            .messages
            .iter()
            .map(|m| m.content.chars().count())
            .sum();
        assert_eq!(total, MAX_TOTAL_CHARS);
    }

    #[test]
    fn null_optionals_fall_back_to_defaults() {
        let mut request = valid_request();
        request["maxTokens"] = Value::Null;
        request["temperature"] = Value::Null;
        request["callerTag"] = Value::Null;
        let parsed = validate_generate_request(&request).unwrap();
        assert_eq!(parsed.max_tokens, DEFAULT_MAX_TOKENS);
        assert!((parsed.temperature - DEFAULT_TEMPERATURE).abs() < f64::EPSILON);
        assert_eq!(parsed.caller_tag, None);
    }

    #[test]
    fn non_object_and_non_array_payloads_are_rejected() {
        assert!(validate_generate_request(&json!([]))
            .unwrap_err()
            .contains(ERR_INVALID_REQUEST));
        assert!(validate_generate_request(&json!("x")).is_err());

        let mut request = valid_request();
        request["messages"] = json!("not-array");
        assert!(validate_generate_request(&request)
            .unwrap_err()
            .contains("数组"));

        request = valid_request();
        request["streamId"] = Value::Null;
        assert!(validate_generate_request(&request).is_err());
        request["streamId"] = json!(12345678);
        assert!(validate_generate_request(&request).is_err());
    }

    #[test]
    fn extra_top_level_fields_are_ignored() {
        let mut request = valid_request();
        request["provider"] = json!("other");
        request["model"] = json!("other-model");
        request["apiStyle"] = json!("anthropic");
        let parsed = validate_generate_request(&request).unwrap();
        assert_eq!(parsed.stream_id, "stream-0001");
    }

    #[test]
    fn secret_slot_is_provider_scoped() {
        assert_eq!(secret_slot("deepseek"), "provider:deepseek");
    }
}
