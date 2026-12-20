//! 命令业务编排：设置、凭据、探测、记录与远端识别
//!
//! 移动端只有远端通道；请求本地通道显性拒绝（`local-unavailable-on-mobile`），
//! 不静默改道。识别是同步调用，返回时任务已终态，`job-result` 仍保留两段式形状。

use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};

use serde_json::{json, Value};

use wasmnest_vision_core::{
    build_http_request, ensure_mobile_channel, map_http_status, parse_request, parse_response,
    redact_secrets_in_text, CallTarget, Provider, RecordEntry, SettingsPatch, VisionError,
    VisionSettings, MAX_IMAGE_BYTES, MAX_PROMPT_CHARS, MIN_MAX_TOKENS, MAX_MAX_TOKENS,
};

use crate::port::{PickHost, ServiceHost};
use crate::store;

/// 记录默认返回条数
const DEFAULT_RECORDS_LIMIT: usize = 50;
/// 记录最多返回条数
const MAX_RECORDS_LIMIT: usize = 200;
/// 任务表上限
const MAX_JOBS: usize = 200;

/// 同步识别的任务快照
#[derive(Debug, Clone)]
struct JobRecord {
    id: String,
    state: &'static str,
    model_id: String,
    text: String,
    error_kind: Option<String>,
    error_message: Option<String>,
    elapsed_ms: u64,
    image_bytes: u64,
    created_at: u64,
}

static JOBS: LazyLock<Mutex<HashMap<String, JobRecord>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
static NEXT_JOB: LazyLock<Mutex<u64>> = LazyLock::new(|| Mutex::new(1));

fn next_job_id() -> String {
    let mut guard = NEXT_JOB.lock().unwrap_or_else(|error| error.into_inner());
    let id = format!("vj-{guard}");
    *guard = guard.saturating_add(1);
    id
}

fn remember(job: JobRecord) -> String {
    let id = job.id.clone();
    let mut map = JOBS.lock().unwrap_or_else(|error| error.into_inner());
    map.insert(id.clone(), job);
    while map.len() > MAX_JOBS {
        let oldest = map
            .values()
            .min_by_key(|entry| (entry.created_at, entry.id.clone()))
            .map(|entry| entry.id.clone());
        match oldest {
            Some(id) => {
                map.remove(&id);
            }
            None => break,
        }
    }
    id
}

fn failure(kind: &str, message: &str) -> Value {
    json!({
        "ok": false,
        "error": { "kind": kind, "message": redact_secrets_in_text(message) },
    })
}

fn settings_view(host: &dyn ServiceHost) -> Value {
    let settings = match store::load_settings(host) {
        Ok(settings) => settings,
        Err(error) => return failure("storage-unreadable", &error),
    };
    let credential = store::credential_state(host, settings.remote.provider);
    let readiness = readiness(&settings, credential);
    json!({
        "ok": true,
        "settings": settings,
        "readiness": readiness,
        "credentialState": credential.as_str(),
        "providers": providers(),
        "limits": {
            "maxImageBytes": MAX_IMAGE_BYTES,
            "maxPromptChars": MAX_PROMPT_CHARS,
            "minMaxTokens": MIN_MAX_TOKENS,
            "maxMaxTokens": MAX_MAX_TOKENS,
        },
    })
}

fn providers() -> Value {
    Value::Array(
        Provider::all()
            .into_iter()
            .map(|provider| {
                json!({
                    "id": provider.as_str(),
                    "name": provider.display_name(),
                    "endpoint": provider.default_endpoint(),
                    "model": provider.default_model(),
                })
            })
            .collect(),
    )
}

/// 远端就绪判定（本地通道在移动端恒不可用）
fn readiness(settings: &VisionSettings, credential: store::CredentialState) -> &'static str {
    if !settings.remote.enabled {
        return "not-enabled";
    }
    let endpoint = settings.remote.effective_endpoint().trim();
    if !(endpoint.starts_with("http://") || endpoint.starts_with("https://"))
        || settings.remote.effective_model().trim().is_empty()
    {
        return "not-configured";
    }
    match credential {
        store::CredentialState::Set => "ready",
        store::CredentialState::Unset => "missing-credentials",
        store::CredentialState::Unreadable => "credential-unreadable",
    }
}

/// `vision.settings-get`
pub fn settings_get(host: &dyn ServiceHost) -> Value {
    settings_view(host)
}

/// `vision.crypto-init`
pub fn crypto_init(host: &dyn ServiceHost, args: &Value) -> Value {
    let Some(key_hex) = args.get("keyHex").and_then(Value::as_str) else {
        return failure("invalid-request", "keyHex is required");
    };
    match store::init_key(key_hex) {
        Ok(true) => {
            host.log_info("vision mobile: credential key initialized");
            json!({ "ok": true })
        }
        Ok(false) => failure("internal", "credential key was not initialized"),
        Err(error) => failure("invalid-request", &error),
    }
}

/// `vision.settings-set`
pub fn settings_set(host: &dyn ServiceHost, args: &Value) -> Value {
    let patch: SettingsPatch = match serde_json::from_value(args.clone()) {
        Ok(patch) => patch,
        Err(error) => {
            return failure(
                "invalid-settings",
                &format!("invalid settings payload: {error}"),
            )
        }
    };
    let base = match store::load_settings(host) {
        Ok(base) => base,
        Err(error) => return failure("storage-unreadable", &error),
    };
    let next = match patch.apply(&base) {
        Ok(next) => next,
        Err(error) => return failure(error.kind(), &error.to_string()),
    };
    // 移动端不提供本地通道：把 local 设置固定为禁用，避免界面出现「已启用但不可用」
    let mut next = next;
    next.local.enabled = false;

    let provider = next.remote.provider;
    let previous = match host.storage_get(&store::credential_key(provider)) {
        Ok(value) => value,
        Err(error) => return failure("storage-unreadable", &error.to_string()),
    };
    if let Err(error) = store::save_settings(host, &next) {
        return failure("internal", &error);
    }
    let credential_result = match patch.api_key() {
        None => Ok(()),
        Some("") => store::delete_credential(host, provider),
        Some(value) => match args
            .get("nonceHex")
            .and_then(Value::as_str)
            .map(str::to_string)
        {
            Some(nonce) => store::write_credential(host, provider, value, &nonce),
            None => Err("nonceHex is required when apiKey is provided".to_string()),
        },
    };
    if let Err(error) = credential_result {
        let rollback = store::save_settings(host, &base);
        let restore = match previous {
            Some(value) => host.storage_set(&store::credential_key(provider), &value),
            None => store::delete_credential(host, provider),
        };
        if rollback.is_err() || restore.is_err() {
            return failure("internal", &error);
        }
        return failure("auth-failed", &error);
    }
    settings_view(host)
}

/// `vision.channels-probe`
pub fn channels_probe(host: &dyn ServiceHost) -> Value {
    let settings = match store::load_settings(host) {
        Ok(settings) => settings,
        Err(error) => return failure("storage-unreadable", &error),
    };
    let credential = store::credential_state(host, settings.remote.provider);
    let readiness = readiness(&settings, credential);
    json!({
        "ok": true,
        "channels": [
            {
                "channel": "local",
                "available": false,
                "readiness": "unsupported-on-mobile",
                "reason": "mobile has no local vision service",
            },
            {
                "channel": "remote",
                "available": readiness == "ready",
                "readiness": readiness,
                "provider": settings.remote.provider.as_str(),
                "endpoint": settings.remote.effective_endpoint(),
                "model": settings.remote.effective_model(),
                "credentials": credential.as_str(),
            },
        ],
        "readiness": readiness,
        "provider": settings.remote.provider.as_str(),
        "credentialState": credential.as_str(),
    })
}

/// `vision.records-list`
pub fn records_list(host: &dyn ServiceHost, args: &Value) -> Value {
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .unwrap_or(DEFAULT_RECORDS_LIMIT as u64) as usize;
    match store::load_records(host) {
        Ok(records) => json!({
            "ok": true,
            "records": records
                .iter()
                .rev()
                .take(limit.min(MAX_RECORDS_LIMIT))
                .filter_map(|record| serde_json::to_value(record).ok())
                .collect::<Vec<_>>(),
        }),
        Err(error) => failure("storage-unreadable", &error),
    }
}

/// 执行一次远端识别
fn call_remote(
    host: &dyn ServiceHost,
    settings: &VisionSettings,
    image: &wasmnest_vision_core::ImageInput,
    prompt: &str,
    max_tokens: u32,
) -> Result<(String, String, u64), VisionError> {
    let provider = settings.remote.provider;
    let api_key = store::read_credential(host, provider).map_err(|error| match error {
        store::CredentialError::Unset => {
            VisionError::ProviderNotConfigured(format!("{} key is not set", provider.as_str()))
        }
        store::CredentialError::Unreadable(message) => VisionError::AuthFailed(message),
        store::CredentialError::Store(message) => VisionError::Internal(message),
    })?;
    let target = CallTarget {
        provider: Some(provider),
        endpoint: settings.remote.effective_endpoint(),
        model: settings.remote.effective_model(),
        api_key: Some(&api_key),
        max_tokens,
    };
    let request = build_http_request(&target, image, prompt);
    let started = std::time::Instant::now();
    let envelope = host.http_fetch(&request).map_err(|error| {
        if error.to_ascii_lowercase().contains("denied") {
            VisionError::EgressDenied(redact_secrets_in_text(&error))
        } else {
            VisionError::Network(redact_secrets_in_text(&error))
        }
    })?;
    let envelope = envelope.ok_or_else(|| {
        VisionError::Network("request returned an empty result".to_string())
    })?;
    let status = envelope
        .get("status")
        .and_then(Value::as_u64)
        .unwrap_or(0) as u16;
    let body = envelope
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if !(200..300).contains(&status) {
        return Err(map_http_status(status, body.len()));
    }
    let outcome = parse_response(Some(provider), body)?;
    let elapsed = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    Ok((
        outcome.text,
        outcome.model.unwrap_or_else(|| settings.remote.effective_model().to_string()),
        elapsed,
    ))
}

/// `vision.recognize-remote`
pub fn recognize(host: &dyn ServiceHost, args: &Value) -> Value {
    let input = match parse_request(args) {
        Ok(input) => input,
        Err(error) => return failure(error.kind(), &error.to_string()),
    };
    if let Err(error) = ensure_mobile_channel(input.mode_override) {
        return failure(error.kind(), &error.to_string());
    }
    let settings = match store::load_settings(host) {
        Ok(settings) => settings,
        Err(error) => return failure("storage-unreadable", &error),
    };
    if !settings.remote.enabled {
        return failure("provider-not-configured", "remote channel is disabled");
    }
    let image_bytes = input.image.decoded_len() as u64;
    let max_tokens = input.max_tokens.unwrap_or(settings.remote.max_tokens);
    let job_id = next_job_id();
    let created_at = host.now_ms();
    let provider = settings.remote.provider;
    match call_remote(host, &settings, &input.image, input.effective_prompt(), max_tokens) {
        Ok((text, model, elapsed_ms)) => {
            let text_chars = text.chars().count() as u64;
            remember(JobRecord {
                id: job_id.clone(),
                state: "completed",
                model_id: model.clone(),
                text: text.clone(),
                error_kind: None,
                error_message: None,
                elapsed_ms,
                image_bytes,
                created_at,
            });
            append_record(
                host,
                RecordEntry {
                    id: job_id.clone(),
                    created_at,
                    channel: "remote".to_string(),
                    provider: Some(provider.as_str().to_string()),
                    model_id: model.clone(),
                    image_bytes,
                    text_chars,
                    elapsed_ms,
                    error_kind: None,
                    caller_tag: input.caller_tag,
                },
            );
            json!({
                "ok": true,
                "jobId": job_id,
                "state": "completed",
                "text": text,
                "model": model,
                "elapsedMs": elapsed_ms,
                "imageBytes": image_bytes,
            })
        }
        Err(error) => {
            remember(JobRecord {
                id: job_id.clone(),
                state: "failed",
                model_id: settings.remote.effective_model().to_string(),
                text: String::new(),
                error_kind: Some(error.kind().to_string()),
                error_message: Some(redact_secrets_in_text(&error.to_string())),
                elapsed_ms: 0,
                image_bytes,
                created_at,
            });
            append_record(
                host,
                RecordEntry {
                    id: job_id.clone(),
                    created_at,
                    channel: "remote".to_string(),
                    provider: Some(provider.as_str().to_string()),
                    model_id: settings.remote.effective_model().to_string(),
                    image_bytes,
                    text_chars: 0,
                    elapsed_ms: 0,
                    error_kind: Some(error.kind().to_string()),
                    caller_tag: input.caller_tag,
                },
            );
            json!({
                "ok": false,
                "jobId": job_id,
                "state": "failed",
                "error": {
                    "kind": error.kind(),
                    "message": redact_secrets_in_text(&error.to_string()),
                },
            })
        }
    }
}

fn append_record(host: &dyn ServiceHost, entry: RecordEntry) {
    let mut records = match store::load_records(host) {
        Ok(records) => records,
        Err(error) => {
            host.log_warn(&format!("vision mobile: {error}"));
            return;
        }
    };
    records.push(entry);
    if let Err(error) = store::save_records(host, &mut records) {
        host.log_warn(&format!("vision mobile: {error}"));
    }
}

/// `vision.pick-image`：系统选择器 → 文件门禁 → 图片字节校验与 base64 回执
///
/// 回执形状与其余移动端页面命令一致：成功为 `{ ok: true, ... }` / 取消为
/// `{ ok: true, cancelled: true }`，失败为 `{ ok: false, error: { kind, message } }`。
pub fn pick_image(host: &dyn PickHost) -> Value {
    let pick = || -> Result<Value, wasmnest_vision_core::VisionError> {
        let paths = host
            .pick_files()
            .map_err(VisionError::PickUnavailable)?;
        let Some(path) = paths.first() else {
            return Ok(json!({ "ok": true, "cancelled": true }));
        };
        let exists = host
            .file_exists(path)
            .map_err(VisionError::ImageReadFailed)?;
        if !exists {
            return Err(VisionError::ImageInvalid(
                "selected file does not exist".to_string(),
            ));
        }
        let Some(mime) = wasmnest_vision_core::mime_for_path(path) else {
            return Err(VisionError::ImageInvalid(
                "unsupported image file extension".to_string(),
            ));
        };
        let bytes = host
            .read_bytes(path)
            .map_err(VisionError::ImageReadFailed)?
            .ok_or_else(|| {
                VisionError::ImageInvalid("selected file does not exist".to_string())
            })?;
        let picked = wasmnest_vision_core::picked_from_bytes(mime, &bytes)?;
        Ok(json!({
            "ok": true,
            "mime": picked.mime,
            "dataBase64": picked.data_base64,
            "bytes": picked.bytes,
        }))
    };
    match pick() {
        Ok(value) => value,
        Err(error) => failure(error.kind(), &error.to_string()),
    }
}

/// `vision.job-result`
pub fn job_result(_host: &dyn ServiceHost, args: &Value) -> Value {
    let Some(job_id) = args.get("jobId").and_then(Value::as_str) else {
        return failure("invalid-request", "jobId is required");
    };
    let map = JOBS.lock().unwrap_or_else(|error| error.into_inner());
    let Some(job) = map.get(job_id) else {
        return failure("job-not-found", job_id);
    };
    if job.state == "completed" {
        json!({
            "ok": true,
            "jobId": job.id,
            "state": job.state,
            "text": job.text,
            "model": job.model_id,
            "elapsedMs": job.elapsed_ms,
            "imageBytes": job.image_bytes,
        })
    } else {
        failure(
            job.error_kind.as_deref().unwrap_or("provider-error"),
            job.error_message.as_deref().unwrap_or("recognition failed"),
        )
    }
}

/// `vision.service-status`（助手工具 read 面）
pub fn service_status(host: &dyn ServiceHost) -> Value {
    let settings = match store::load_settings(host) {
        Ok(settings) => settings,
        Err(error) => return failure("storage-unreadable", &error),
    };
    let credential = store::credential_state(host, settings.remote.provider);
    json!({
        "ok": true,
        "provider": settings.remote.provider.as_str(),
        "providerName": settings.remote.provider.display_name(),
        "endpoint": settings.remote.effective_endpoint(),
        "model": settings.remote.effective_model(),
        "enabled": settings.remote.enabled,
        "readiness": readiness(&settings, credential),
        "credentialState": credential.as_str(),
        "localSupported": false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;
    use std::collections::HashMap;

    struct MockHost {
        storage: RefCell<HashMap<String, Value>>,
        response: Value,
    }

    impl MockHost {
        fn new(response: Value) -> Self {
            Self {
                storage: RefCell::new(HashMap::new()),
                response,
            }
        }
    }

    impl ServiceHost for MockHost {
        fn storage_get(&self, key: &str) -> Result<Option<Value>, String> {
            Ok(self.storage.borrow().get(key).cloned())
        }
        fn storage_set(&self, key: &str, value: &Value) -> Result<(), String> {
            self.storage.borrow_mut().insert(key.to_string(), value.clone());
            Ok(())
        }
        fn storage_delete(&self, key: &str) -> Result<(), String> {
            self.storage.borrow_mut().remove(key);
            Ok(())
        }
        fn http_fetch(&self, _request: &Value) -> Result<Option<Value>, String> {
            Ok(Some(self.response.clone()))
        }
        fn log_info(&self, _message: &str) {}
        fn log_warn(&self, _message: &str) {}
        fn now_ms(&self) -> u64 {
            1_700_000_000_000
        }
    }

    const NONCE: &str = "000102030405060708090a0b0c0d0e0f1011121314151617";

    fn configured_host(response: Value) -> MockHost {
        let host = MockHost::new(response);
        store::init_key(&"33".repeat(32)).unwrap();
        let mut settings = VisionSettings::default();
        settings.remote.enabled = true;
        settings.remote.provider = Provider::Qwen;
        store::save_settings(&host, &settings).unwrap();
        store::write_credential(&host, Provider::Qwen, "test-key", NONCE).unwrap();
        host
    }

    fn image_request() -> Value {
        json!({
            "image": { "mime": "image/png", "dataBase64": "aGVsbG8=" },
            "prompt": "描述"
        })
    }

    #[test]
    fn settings_view_reports_ready_after_credentials() {
        let _guard = crate::test_lock::serial();
        let host = configured_host(json!({}));
        let view = settings_get(&host);
        assert_eq!(view["ok"], true);
        assert_eq!(view["readiness"], "ready");
        assert_eq!(view["settings"]["local"]["enabled"], true);
    }

    #[test]
    fn probe_marks_local_unsupported() {
        let _guard = crate::test_lock::serial();
        let host = configured_host(json!({}));
        let probe = channels_probe(&host);
        assert_eq!(probe["channels"][0]["readiness"], "unsupported-on-mobile");
        assert_eq!(probe["channels"][0]["available"], false);
        assert_eq!(probe["channels"][1]["readiness"], "ready");
    }

    #[test]
    fn local_only_request_is_rejected_without_network() {
        let _guard = crate::test_lock::serial();
        let host = configured_host(json!({}));
        let mut request = image_request();
        request["preference"] = json!({ "mode": "local-only" });
        let result = recognize(&host, &request);
        assert_eq!(result["ok"], false);
        assert_eq!(result["error"]["kind"], "local-unavailable-on-mobile");
    }

    #[test]
    fn successful_recognition_returns_text_and_records_metadata() {
        let _guard = crate::test_lock::serial();
        let host = configured_host(json!({
            "status": 200,
            "body": "{\"output\":{\"choices\":[{\"message\":{\"content\":[{\"text\":\"一只猫\"}]}}]},\"model\":\"qwen-vl-max-latest\"}"
        }));
        let result = recognize(&host, &image_request());
        assert_eq!(result["ok"], true);
        assert_eq!(result["text"], "一只猫");
        assert_eq!(result["state"], "completed");
        let records = records_list(&host, &json!({}));
        assert_eq!(records["records"].as_array().unwrap().len(), 1);
        assert_eq!(records["records"][0]["textChars"], 3);
        assert!(records["records"][0].get("text").is_none());
    }

    #[test]
    fn provider_http_error_is_classified_and_job_keeps_kind() {
        let _guard = crate::test_lock::serial();
        let host = configured_host(json!({ "status": 401, "body": "{}" }));
        let result = recognize(&host, &image_request());
        assert_eq!(result["ok"], false);
        assert_eq!(result["state"], "failed");
        assert_eq!(result["error"]["kind"], "auth-failed");
        let job = job_result(&host, &json!({ "jobId": result["jobId"] }));
        assert_eq!(job["ok"], false);
        assert_eq!(job["error"]["kind"], "auth-failed");
    }

    #[test]
    fn settings_set_encrypts_key_and_requires_nonce() {
        let _guard = crate::test_lock::serial();
        store::init_key(&"44".repeat(32)).unwrap();
        let host = MockHost::new(json!({}));
        let missing_nonce = settings_set(
            &host,
            &json!({ "remote": { "enabled": true }, "apiKey": "new-key" }),
        );
        assert_eq!(missing_nonce["ok"], false);
        let ok = settings_set(
            &host,
            &json!({
                "remote": { "enabled": true, "provider": "zhipu" },
                "apiKey": "new-key",
                "nonceHex": NONCE,
            }),
        );
        assert_eq!(ok["ok"], true);
        assert_eq!(
            store::read_credential(&host, Provider::Zhipu).unwrap(),
            "new-key"
        );
    }

    struct FakePickHost {
        pick: Result<Vec<String>, String>,
        exists: bool,
        read: Result<Option<Vec<u8>>, String>,
    }

    impl PickHost for FakePickHost {
        fn pick_files(&self) -> Result<Vec<String>, String> {
            self.pick.clone()
        }
        fn file_exists(&self, _path: &str) -> Result<bool, String> {
            Ok(self.exists)
        }
        fn read_bytes(&self, _path: &str) -> Result<Option<Vec<u8>>, String> {
            self.read.clone()
        }
    }

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x01];

    #[test]
    fn pick_image_reports_picker_unavailable_and_cancel() {
        let unavailable = pick_image(&FakePickHost {
            pick: Err("system picker unavailable".to_string()),
            exists: false,
            read: Ok(None),
        });
        assert_eq!(unavailable["ok"], false);
        assert_eq!(unavailable["error"]["kind"], "pick-unavailable");

        let cancelled = pick_image(&FakePickHost {
            pick: Ok(Vec::new()),
            exists: false,
            read: Ok(None),
        });
        assert_eq!(cancelled["ok"], true);
        assert_eq!(cancelled["cancelled"], true);
    }

    #[test]
    fn pick_image_validates_extension_presence_and_read_errors() {
        let missing = pick_image(&FakePickHost {
            pick: Ok(vec!["/picked/a.png".to_string()]),
            exists: false,
            read: Ok(None),
        });
        assert_eq!(missing["error"]["kind"], "image-invalid");

        let unknown_ext = pick_image(&FakePickHost {
            pick: Ok(vec!["/picked/a.txt".to_string()]),
            exists: true,
            read: Ok(Some(PNG.to_vec())),
        });
        assert_eq!(unknown_ext["error"]["kind"], "image-invalid");

        let read_failed = pick_image(&FakePickHost {
            pick: Ok(vec!["/picked/a.png".to_string()]),
            exists: true,
            read: Err("stream did not contain valid UTF-8".to_string()),
        });
        assert_eq!(read_failed["error"]["kind"], "image-read-failed");
    }

    #[test]
    fn pick_image_returns_base64_for_valid_png() {
        let value = pick_image(&FakePickHost {
            pick: Ok(vec!["/picked/a.png".to_string()]),
            exists: true,
            read: Ok(Some(PNG.to_vec())),
        });
        assert_eq!(value["ok"], true);
        assert_eq!(value["mime"], "image/png");
        assert_eq!(value["bytes"], PNG.len());
        assert!(value["dataBase64"].as_str().unwrap().starts_with("iVBOR"));
    }

    #[test]
    fn mobile_forces_local_disabled() {
        let _guard = crate::test_lock::serial();
        store::init_key(&"55".repeat(32)).unwrap();
        let host = MockHost::new(json!({}));
        let result = settings_set(&host, &json!({ "local": { "enabled": true } }));
        assert_eq!(result["ok"], true);
        assert_eq!(result["settings"]["local"]["enabled"], false);
    }
}
