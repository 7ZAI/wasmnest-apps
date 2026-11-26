//! 命令业务编排：设置、凭据、探测、记录与远端识别

use serde_json::{json, Value};
use wasmnest_speech_core::mobile::request::encode_base64;
use wasmnest_speech_core::{
    build_multipart, check_unavailable, map_http_status, parse_transcribe_request,
    parse_transcript, probe_readiness, MobileSettings, MobileSettingsPatch, MultipartAudio,
    SpeechError, Transcript,
};

use crate::port::ServiceHost;
use crate::store;

/// 记录默认返回条数
const DEFAULT_RECORDS_LIMIT: usize = 50;
/// 记录最多返回条数
const MAX_RECORDS_LIMIT: usize = 200;
/// 凭据最短长度（字符）
const MIN_API_KEY_CHARS: usize = 8;
/// 凭据最长长度（字符）
const MAX_API_KEY_CHARS: usize = 512;

/// 设置与就绪视图
pub fn settings_view(host: &dyn ServiceHost) -> Value {
    let settings = match store::load_settings(host) {
        Ok(settings) => settings,
        Err(error) => return failure("storage-unreadable", &error),
    };
    let credential = store::credential_state(host);
    let readiness = probe_readiness(&settings, credential);
    json!({
        "settings": settings,
        "readiness": readiness,
        "credentialState": credential.as_str(),
    })
}

/// `speech.settings-get`
pub fn settings_get(host: &dyn ServiceHost) -> Value {
    settings_view(host)
}

/// `speech.settings-set`
pub fn settings_set(host: &dyn ServiceHost, args: &Value) -> Value {
    let patch: MobileSettingsPatch = match serde_json::from_value(args.clone()) {
        Ok(patch) => patch,
        Err(error) => {
            return failure(
                "invalid-settings",
                &format!("invalid settings payload: {error}"),
            )
        }
    };

    if let Some(provider) = patch
        .remote
        .as_ref()
        .and_then(|remote| remote.provider.as_deref())
    {
        let provider = provider.trim().to_ascii_lowercase();
        if provider.starts_with("xfyun") {
            return failure(
                "provider-unsupported-on-mobile",
                "mobile websocket transport supports ws:// only; wss:// providers are unsupported",
            );
        }
    }

    let credential_plan = match plan_credential(host, &patch) {
        Ok(plan) => plan,
        Err((kind, message)) => return failure(kind, &message),
    };

    let base = match store::load_settings(host) {
        Ok(base) => base,
        Err(error) => return failure("storage-unreadable", &error),
    };
    let next = match patch.apply(&base) {
        Ok(next) => next,
        Err(error) => return failure(error.kind(), &error.to_string()),
    };
    if let Err(error) = store::save_settings(host, &next) {
        return failure("internal", &error);
    }
    let credential_result = match credential_plan {
        CredentialPlan::None => Ok(()),
        CredentialPlan::Delete => store::delete_credential(host),
        CredentialPlan::Set { api_key, nonce } => store::write_credential(host, &api_key, &nonce),
    };
    if let Err(error) = credential_result {
        if let Err(rollback_error) = store::save_settings(host, &base) {
            return failure(
                "internal",
                &format!("{error}; settings rollback failed: {rollback_error}"),
            );
        }
        return failure("internal", &error);
    }

    let credential = store::credential_state(host);
    let readiness = probe_readiness(&next, credential);
    json!({
        "ok": true,
        "settings": next,
        "readiness": readiness,
        "credentialState": credential.as_str(),
    })
}

enum CredentialPlan {
    None,
    Delete,
    Set { api_key: String, nonce: String },
}

fn plan_credential(
    host: &dyn ServiceHost,
    patch: &MobileSettingsPatch,
) -> Result<CredentialPlan, (&'static str, String)> {
    match patch.api_key() {
        None => Ok(CredentialPlan::None),
        Some("") => Ok(CredentialPlan::Delete),
        Some(value) => {
            let trimmed = value.trim();
            let chars = trimmed.chars().count();
            if !(MIN_API_KEY_CHARS..=MAX_API_KEY_CHARS).contains(&chars)
                || trimmed.chars().any(char::is_control)
            {
                return Err((
                    "invalid-settings",
                    format!(
                        "api key must be {MIN_API_KEY_CHARS}-{MAX_API_KEY_CHARS} characters without control characters, got {chars}"
                    ),
                ));
            }
            let Some(nonce) = patch.api_key_nonce() else {
                return Err((
                    "invalid-settings",
                    "apiKeyNonce is required when writing an api key".to_string(),
                ));
            };
            if let Err(error) = crate::crypto::parse_nonce(nonce) {
                return Err(("invalid-settings", error));
            }
            if store::ensure_key(host).is_none() {
                return Err((
                    "internal",
                    "credential key is not initialized; call speech.crypto-init first".to_string(),
                ));
            }
            Ok(CredentialPlan::Set {
                api_key: trimmed.to_string(),
                nonce: nonce.trim().to_string(),
            })
        }
    }
}

/// `speech.crypto-init`
pub fn crypto_init(host: &dyn ServiceHost, args: &Value) -> Value {
    let Some(key_hex) = args.get("keyHex").and_then(Value::as_str) else {
        return failure("invalid-settings", "keyHex is required");
    };
    match store::init_key(host, key_hex) {
        Ok(initialized) => json!({ "ok": true, "initialized": initialized }),
        Err(error) => failure("internal", &error),
    }
}

/// `speech.channels-probe`：只读设置与凭据状态，绝不发 HTTP
pub fn channels_probe(host: &dyn ServiceHost) -> Value {
    let settings = match store::load_settings(host) {
        Ok(settings) => settings,
        Err(error) => return failure("storage-unreadable", &error),
    };
    let credential = store::credential_state(host);
    let readiness = probe_readiness(&settings, credential);
    json!({
        "readiness": readiness,
        "credentialState": credential.as_str(),
    })
}

/// `speech.records-list`
pub fn records_list(host: &dyn ServiceHost, args: &Value) -> Value {
    let limit = args
        .get("limit")
        .and_then(Value::as_u64)
        .map(|value| value as usize)
        .unwrap_or(DEFAULT_RECORDS_LIMIT)
        .clamp(1, MAX_RECORDS_LIMIT);
    let records = match store::load_records(host) {
        Ok(records) => records,
        Err(error) => return failure("storage-unreadable", &error),
    };
    let latest: Vec<_> = records.into_iter().rev().take(limit).collect();
    serde_json::to_value(latest).unwrap_or_else(|_| Value::Array(Vec::new()))
}

/// `speech.transcribe-remote`
pub fn transcribe(host: &dyn ServiceHost, args: &Value) -> Value {
    let started = host.now_ms();
    let settings = match store::load_settings(host) {
        Ok(settings) => settings,
        Err(error) => {
            let error = SpeechError::Internal(error);
            return failed_job(
                host,
                &MobileSettings::default(),
                started,
                0,
                None,
                None,
                &error,
            );
        }
    };
    let input = match parse_transcribe_request(args) {
        Ok(input) => input,
        Err(error) => return failed_job(host, &settings, started, 0, None, None, &error),
    };
    let audio_bytes = input.audio.raw_bytes;
    let language = input.language.clone().or_else(|| {
        let language = settings.remote.language.trim();
        (!language.is_empty() && language != "auto").then(|| language.to_string())
    });
    let prompt = input
        .prompt
        .as_deref()
        .filter(|prompt| !prompt.trim().is_empty())
        .or_else(|| {
            let prompt = settings.remote.context_prompt.trim();
            (!prompt.is_empty()).then_some(prompt)
        });
    let caller = input.caller_tag.clone();

    if let Some(error) = check_unavailable(input.channel, input.mode, &settings.remote.provider) {
        return failed_job(
            host,
            &settings,
            started,
            audio_bytes,
            language,
            caller,
            &error,
        );
    }

    let credential = store::credential_state(host);
    let readiness = probe_readiness(&settings, credential);
    if !readiness.ready {
        let error = SpeechError::ProviderNotConfigured(format!(
            "remote provider is not ready: {}",
            readiness.reasons.join(", ")
        ));
        return failed_job(
            host,
            &settings,
            started,
            audio_bytes,
            language,
            caller,
            &error,
        );
    }

    let api_key = match store::read_credential(host) {
        Ok(key) => key,
        Err(error) => {
            let error = SpeechError::ProviderNotConfigured(error.message());
            return failed_job(
                host,
                &settings,
                started,
                audio_bytes,
                language,
                caller,
                &error,
            );
        }
    };

    let boundary = match crate::crypto::multipart_boundary() {
        Ok(boundary) => boundary,
        Err(message) => {
            let error = SpeechError::Internal(message);
            return failed_job(
                host,
                &settings,
                started,
                audio_bytes,
                language,
                caller,
                &error,
            );
        }
    };

    let multipart = match build_multipart(
        &boundary,
        &settings.remote.model,
        language.as_deref(),
        prompt,
        &MultipartAudio {
            filename: &input.audio.filename,
            mime: input.audio.mime,
            bytes: &input.audio.bytes,
        },
    ) {
        Ok(multipart) => multipart,
        Err(error) => {
            return failed_job(
                host,
                &settings,
                started,
                audio_bytes,
                language,
                caller,
                &error,
            )
        }
    };
    let request = json!({
        "method": "POST",
        "url": settings.remote.endpoint.trim(),
        "headers": {
            "Authorization": format!("Bearer {api_key}"),
            "Content-Type": multipart.content_type,
        },
        "bodyBase64": encode_base64(&multipart.body),
    });

    let envelope = match host.http_fetch(&request) {
        Ok(Some(envelope)) => envelope,
        Ok(None) => {
            let error =
                SpeechError::Network("remote request returned an empty response".to_string());
            return failed_job(
                host,
                &settings,
                started,
                audio_bytes,
                language,
                caller,
                &error,
            );
        }
        Err(message) => {
            let error = classify_host_error(&message);
            return failed_job(
                host,
                &settings,
                started,
                audio_bytes,
                language,
                caller,
                &error,
            );
        }
    };

    let status = envelope.get("status").and_then(Value::as_u64).unwrap_or(0) as u16;
    let body = envelope
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if status == 0 {
        let error = SpeechError::Network("remote response has no HTTP status".to_string());
        return failed_job(
            host,
            &settings,
            started,
            audio_bytes,
            language,
            caller,
            &error,
        );
    }
    if !(200..300).contains(&status) {
        let error = map_http_status(status, body.len());
        return failed_job(
            host,
            &settings,
            started,
            audio_bytes,
            language,
            caller,
            &error,
        );
    }
    let parsed: Value = match serde_json::from_str(body) {
        Ok(parsed) => parsed,
        Err(error) => {
            let error = SpeechError::ProtocolMismatch(format!("invalid JSON body: {error}"));
            return failed_job(
                host,
                &settings,
                started,
                audio_bytes,
                language,
                caller,
                &error,
            );
        }
    };
    let transcript = match parse_transcript(&parsed, language.as_deref()) {
        Ok(transcript) => transcript,
        Err(error) => {
            return failed_job(
                host,
                &settings,
                started,
                audio_bytes,
                language,
                caller,
                &error,
            )
        }
    };
    completed_job(host, &settings, started, audio_bytes, caller, &transcript)
}

/// 宿主 HTTP 错误分类，不回传可能含 URL 或凭据的宿主原文
fn classify_host_error(message: &str) -> SpeechError {
    let lower = message.to_ascii_lowercase();
    let egress_denied = lower.contains("external_url_denied")
        || lower.contains("external_url_not_declared")
        || (lower.contains("egress")
            && (lower.contains("deny")
                || lower.contains("denied")
                || lower.contains("reject")
                || lower.contains("consent")));
    if egress_denied {
        SpeechError::EgressDenied("host denied outbound request".to_string())
    } else {
        SpeechError::Network("host HTTP request failed".to_string())
    }
}

fn completed_job(
    host: &dyn ServiceHost,
    settings: &MobileSettings,
    started: u64,
    audio_bytes: usize,
    caller: Option<String>,
    transcript: &Transcript,
) -> Value {
    let elapsed = host.now_ms().saturating_sub(started);
    let text_chars = transcript.text.chars().count() as u64;
    let language = transcript.language.clone();
    write_record(
        host,
        settings,
        started,
        audio_bytes,
        language.clone(),
        text_chars,
        elapsed,
        None,
        caller.clone(),
    );
    log_outcome(
        host,
        "completed",
        settings,
        language.as_deref(),
        audio_bytes,
        text_chars,
        elapsed,
        None,
        caller.as_deref(),
    );
    json!({
        "state": "completed",
        "channel": "remote",
        "provider": settings.remote.provider,
        "modelId": settings.remote.model,
        "language": language,
        "text": transcript.text,
        "segments": transcript.segments,
        "error": null,
        "elapsedMs": elapsed,
        "audioBytes": audio_bytes,
    })
}

fn failed_job(
    host: &dyn ServiceHost,
    settings: &MobileSettings,
    started: u64,
    audio_bytes: usize,
    language: Option<String>,
    caller: Option<String>,
    error: &SpeechError,
) -> Value {
    let elapsed = host.now_ms().saturating_sub(started);
    let kind = error.kind();
    let message = error.to_string();
    write_record(
        host,
        settings,
        started,
        audio_bytes,
        language.clone(),
        0,
        elapsed,
        Some(kind.to_string()),
        caller.clone(),
    );
    log_outcome(
        host,
        "failed",
        settings,
        language.as_deref(),
        audio_bytes,
        0,
        elapsed,
        Some(kind),
        caller.as_deref(),
    );
    json!({
        "state": "failed",
        "channel": "remote",
        "provider": settings.remote.provider,
        "modelId": settings.remote.model,
        "language": language,
        "text": "",
        "segments": [],
        "error": { "kind": kind, "message": message },
        "elapsedMs": elapsed,
        "audioBytes": audio_bytes,
    })
}

#[allow(clippy::too_many_arguments)]
fn write_record(
    host: &dyn ServiceHost,
    settings: &MobileSettings,
    started: u64,
    audio_bytes: usize,
    language: Option<String>,
    text_chars: u64,
    elapsed_ms: u64,
    error_kind: Option<String>,
    caller: Option<String>,
) {
    let mut records = match store::load_records(host) {
        Ok(records) => records,
        Err(error) => {
            host.log_warn(&format!("speech mobile: record append skipped: {error}"));
            return;
        }
    };
    let entry = wasmnest_speech_core::RecordEntry {
        id: store::next_record_id(&records),
        created_at: started,
        channel: "remote".to_string(),
        provider: settings.remote.provider.clone(),
        model_id: settings.remote.model.clone(),
        language,
        audio_bytes: audio_bytes as u64,
        text_chars,
        elapsed_ms,
        error_kind,
        caller,
    };
    wasmnest_speech_core::append_record(&mut records, entry);
    if let Err(error) = store::save_records(host, &mut records) {
        host.log_warn(&format!("speech mobile: record save failed: {error}"));
    }
}

#[allow(clippy::too_many_arguments)]
fn log_outcome(
    host: &dyn ServiceHost,
    state: &str,
    settings: &MobileSettings,
    language: Option<&str>,
    audio_bytes: usize,
    text_chars: u64,
    elapsed_ms: u64,
    error_kind: Option<&str>,
    caller: Option<&str>,
) {
    host.log_info(&format!(
        "speech mobile transcript: state={state} provider={} model={} language={} audio_bytes={audio_bytes} text_chars={text_chars} elapsed_ms={elapsed_ms} error_kind={} caller={}",
        settings.remote.provider,
        settings.remote.model,
        language.unwrap_or("-"),
        error_kind.unwrap_or("-"),
        caller.unwrap_or("-"),
    ));
}

fn failure(kind: &str, message: &str) -> Value {
    json!({
        "ok": false,
        "error": { "kind": kind, "message": message },
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto;
    use crate::test_lock::serial;
    use base64::Engine as _;
    use std::cell::{Cell, RefCell};
    use std::collections::{HashMap, VecDeque};
    use wasmnest_speech_core::CredentialState;

    struct MockHost {
        storage: RefCell<HashMap<String, Value>>,
        requests: RefCell<Vec<Value>>,
        responses: RefCell<VecDeque<Result<Option<Value>, String>>>,
        logs: RefCell<Vec<String>>,
        clock: Cell<u64>,
        fail_next_set: RefCell<Option<String>>,
    }

    impl MockHost {
        fn new() -> Self {
            Self {
                storage: RefCell::new(HashMap::new()),
                requests: RefCell::new(Vec::new()),
                responses: RefCell::new(VecDeque::new()),
                logs: RefCell::new(Vec::new()),
                clock: Cell::new(10_000),
                fail_next_set: RefCell::new(None),
            }
        }

        fn push_response(&self, response: Result<Option<Value>, String>) {
            self.responses.borrow_mut().push_back(response);
        }

        fn request_count(&self) -> usize {
            self.requests.borrow().len()
        }

        fn last_request(&self) -> Value {
            self.requests
                .borrow()
                .last()
                .cloned()
                .unwrap_or(Value::Null)
        }
    }

    impl ServiceHost for MockHost {
        fn storage_get(&self, key: &str) -> Result<Option<Value>, String> {
            Ok(self.storage.borrow().get(key).cloned())
        }

        fn storage_set(&self, key: &str, value: &Value) -> Result<(), String> {
            if let Some(error) = self.fail_next_set.borrow_mut().take() {
                return Err(error);
            }
            self.storage
                .borrow_mut()
                .insert(key.to_string(), value.clone());
            Ok(())
        }

        fn storage_delete(&self, key: &str) -> Result<(), String> {
            self.storage.borrow_mut().remove(key);
            Ok(())
        }

        fn http_fetch(&self, request: &Value) -> Result<Option<Value>, String> {
            self.requests.borrow_mut().push(request.clone());
            self.responses
                .borrow_mut()
                .pop_front()
                .unwrap_or_else(|| panic!("unexpected HTTP request: {request}"))
        }

        fn log_info(&self, message: &str) {
            self.logs.borrow_mut().push(format!("info: {message}"));
        }

        fn log_warn(&self, message: &str) {
            self.logs.borrow_mut().push(format!("warn: {message}"));
        }

        fn now_ms(&self) -> u64 {
            let now = self.clock.get();
            self.clock.set(now + 100);
            now
        }
    }

    const TEST_KEY_HEX: &str = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
    const TEST_NONCE: &str = "000102030405060708090a0b0c0d0e0f1011121314151617";
    const TEST_API_KEY: &str = "sk-test-12345678";
    const ENDPOINT: &str = "https://api.example.com/v1/audio/transcriptions";

    fn ready_host() -> MockHost {
        let host = MockHost::new();
        store::init_key(&host, TEST_KEY_HEX).unwrap();
        store::write_credential(&host, TEST_API_KEY, TEST_NONCE).unwrap();
        let settings = MobileSettings {
            remote: wasmnest_speech_core::mobile::MobileRemoteSettings {
                enabled: true,
                endpoint: ENDPOINT.to_string(),
                model: "whisper-1".to_string(),
                ..Default::default()
            },
        };
        store::save_settings(&host, &settings).unwrap();
        host
    }

    fn audio_args() -> Value {
        json!({
            "audio": {
                "container": "wav",
                "dataBase64": base64::engine::general_purpose::STANDARD.encode(b"RIFFDATA")
            }
        })
    }

    fn success_response() -> Result<Option<Value>, String> {
        Ok(Some(json!({
            "status": 200,
            "body": "{\"text\":\"你好世界\",\"language\":\"zh\"}"
        })))
    }

    #[test]
    fn settings_get_reports_ready_after_configuration() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        let view = settings_get(&host);
        assert_eq!(view["readiness"]["ready"], true);
        assert_eq!(view["credentialState"], "set");
        assert_eq!(view["settings"]["remote"]["provider"], "openai-compatible");
        assert!(view["settings"].get("mode").is_none());
    }

    #[test]
    fn settings_set_rejects_invalid_patch_without_writing() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        let before = host.storage.borrow().get(store::SETTINGS_KEY).cloned();

        let result = settings_set(
            &host,
            &json!({ "remote": { "enabled": true, "endpoint": "" } }),
        );
        assert_eq!(result["ok"], false);
        assert_eq!(result["error"]["kind"], "invalid-settings");
        assert_eq!(
            host.storage.borrow().get(store::SETTINGS_KEY).cloned(),
            before
        );
    }

    #[test]
    fn settings_set_rejects_wss_provider_with_dedicated_kind() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        let result = settings_set(&host, &json!({ "remote": { "provider": "xfyun-rtasr" } }));
        assert_eq!(result["ok"], false);
        assert_eq!(result["error"]["kind"], "provider-unsupported-on-mobile");
    }

    #[test]
    fn settings_set_write_and_delete_credential() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();

        let cleared = settings_set(&host, &json!({ "apiKey": "" }));
        assert_eq!(cleared["ok"], true);
        assert_eq!(cleared["credentialState"], "unset");
        assert_eq!(store::credential_state(&host), CredentialState::Unset);

        let written = settings_set(
            &host,
            &json!({ "apiKey": "sk-test-abcdefgh", "apiKeyNonce": TEST_NONCE }),
        );
        assert_eq!(written["ok"], true);
        assert_eq!(written["credentialState"], "set");
    }

    #[test]
    fn settings_set_rolls_back_settings_when_credential_write_fails() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        let before = host.storage.borrow().get(store::SETTINGS_KEY).cloned();
        let credential_before = host.storage.borrow().get(store::CREDENTIAL_KEY).cloned();
        *host.fail_next_set.borrow_mut() = Some("credential store unavailable".to_string());

        let result = settings_set(
            &host,
            &json!({
                "remote": { "model": "new-model" },
                "apiKey": "sk-test-new-key",
                "apiKeyNonce": TEST_NONCE
            }),
        );

        assert_eq!(result["ok"], false);
        assert_eq!(result["error"]["kind"], "internal");
        assert_eq!(
            host.storage.borrow().get(store::SETTINGS_KEY).cloned(),
            before
        );
        assert_eq!(
            host.storage.borrow().get(store::CREDENTIAL_KEY).cloned(),
            credential_before
        );
    }

    #[test]
    fn corrupted_settings_block_save_instead_of_using_defaults() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.storage
            .borrow_mut()
            .insert(store::SETTINGS_KEY.to_string(), json!("broken"));
        let result = settings_set(&host, &json!({ "remote": { "model": "new-model" } }));
        assert_eq!(result["error"]["kind"], "storage-unreadable");
        assert_eq!(
            host.storage.borrow().get(store::SETTINGS_KEY),
            Some(&json!("broken"))
        );
    }

    #[test]
    fn credential_write_rejects_bad_length_and_missing_nonce() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();

        let short = settings_set(
            &host,
            &json!({ "apiKey": "short", "apiKeyNonce": TEST_NONCE }),
        );
        assert_eq!(short["error"]["kind"], "invalid-settings");

        let no_nonce = settings_set(&host, &json!({ "apiKey": "sk-test-abcdefgh" }));
        assert_eq!(no_nonce["error"]["kind"], "invalid-settings");

        let bad_nonce = settings_set(
            &host,
            &json!({ "apiKey": "sk-test-abcdefgh", "apiKeyNonce": "00" }),
        );
        assert_eq!(bad_nonce["error"]["kind"], "invalid-settings");
    }

    #[test]
    fn crypto_init_is_session_only_and_requires_hex_key() {
        let _guard = serial();
        crypto::clear_session();
        let host = MockHost::new();
        assert_eq!(
            crypto_init(&host, &json!({ "keyHex": TEST_KEY_HEX }))["initialized"],
            true
        );
        assert_eq!(
            crypto_init(&host, &json!({ "keyHex": TEST_KEY_HEX }))["initialized"],
            true
        );
        assert!(host.storage.borrow().is_empty());
        assert_eq!(crypto_init(&host, &json!({}))["ok"], false);
    }

    #[test]
    fn transcribe_success_sends_multipart_and_records_metadata() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.push_response(success_response());

        let job = transcribe(&host, &audio_args());
        assert_eq!(job["state"], "completed");
        assert_eq!(job["text"], "你好世界");
        assert_eq!(job["channel"], "remote");
        assert_eq!(job["provider"], "openai-compatible");
        assert_eq!(job["modelId"], "whisper-1");
        assert_eq!(job["language"], "zh");
        assert_eq!(job["audioBytes"], 8);
        assert_eq!(job["error"], Value::Null);

        let request = host.last_request();
        assert_eq!(request["method"], "POST");
        assert_eq!(request["url"], ENDPOINT);
        assert_eq!(
            request["headers"]["Authorization"],
            format!("Bearer {TEST_API_KEY}")
        );
        let body = base64::engine::general_purpose::STANDARD
            .decode(request["bodyBase64"].as_str().unwrap())
            .unwrap();
        let body = String::from_utf8_lossy(&body);
        assert!(body.contains("name=\"model\""));
        assert!(body.contains("filename=\"audio.wav\""));
        assert!(body.contains("Content-Type: audio/wav"));

        let records = records_list(&host, &json!({}));
        let records = records.as_array().unwrap();
        assert_eq!(records.len(), 1);
        assert_eq!(records[0]["channel"], "remote");
        assert_eq!(records[0]["textChars"], 4);
        assert_eq!(records[0]["audioBytes"], 8);
        assert!(records[0].get("text").is_none());
        assert!(records[0].get("audio").is_none());
    }

    #[test]
    fn transcribe_uses_saved_language_and_prompt_when_request_omits_them() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        settings_set(
            &host,
            &json!({
                "remote": {
                    "language": "en",
                    "contextPrompt": "technical vocabulary"
                }
            }),
        );
        host.push_response(success_response());

        let job = transcribe(&host, &audio_args());

        assert_eq!(job["language"], "zh");
        let body = base64::engine::general_purpose::STANDARD
            .decode(host.last_request()["bodyBase64"].as_str().unwrap())
            .unwrap();
        let body = String::from_utf8_lossy(&body);
        assert!(body.contains("name=\"language\"\r\n\r\nen\r\n"));
        assert!(body.contains("name=\"prompt\"\r\n\r\ntechnical vocabulary\r\n"));
    }

    #[test]
    fn transcribe_auth_failure_maps_and_records_error() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.push_response(Ok(Some(json!({
            "status": 401,
            "body": "{\"error\":\"bad key\"}"
        }))));

        let job = transcribe(&host, &audio_args());
        assert_eq!(job["state"], "failed");
        assert_eq!(job["error"]["kind"], "auth-failed");
        assert_eq!(job["text"], "");
        assert_eq!(job["segments"], json!([]));
        assert_eq!(host.request_count(), 1);
        let records = records_list(&host, &json!({}));
        assert_eq!(records[0]["errorKind"], "auth-failed");
    }

    #[test]
    fn transcribe_rate_limit_and_bad_request_are_distinct() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.push_response(Ok(Some(json!({ "status": 429, "body": "slow down" }))));
        assert_eq!(
            transcribe(&host, &audio_args())["error"]["kind"],
            "rate-limited"
        );

        host.push_response(Ok(Some(json!({ "status": 400, "body": "bad audio" }))));
        assert_eq!(
            transcribe(&host, &audio_args())["error"]["kind"],
            "provider-error"
        );
    }

    #[test]
    fn transcribe_network_and_egress_errors_are_classified() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.push_response(Err("connection timed out".to_string()));
        assert_eq!(transcribe(&host, &audio_args())["error"]["kind"], "network");

        host.push_response(Err(format!(
            "EXTERNAL_URL_DENIED: https://api.example.com/?token={TEST_API_KEY}"
        )));
        let job = transcribe(&host, &audio_args());
        assert_eq!(job["error"]["kind"], "egress-denied");
        assert!(!job["error"]["message"].to_string().contains(TEST_API_KEY));
        assert!(!job["error"]["message"]
            .to_string()
            .contains("api.example.com"));
    }

    #[test]
    fn transcribe_protocol_mismatch_is_visible() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.push_response(Ok(Some(json!({ "status": 200, "body": "{}" }))));
        assert_eq!(
            transcribe(&host, &audio_args())["error"]["kind"],
            "protocol-mismatch"
        );

        host.push_response(Ok(Some(json!({ "status": 200, "body": "not json" }))));
        assert_eq!(
            transcribe(&host, &audio_args())["error"]["kind"],
            "protocol-mismatch"
        );
    }

    #[test]
    fn transcribe_local_and_auto_are_rejected_without_outbound() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        let mut args = audio_args();
        args["channel"] = json!("local");
        let job = transcribe(&host, &args);
        assert_eq!(job["state"], "failed");
        assert_eq!(job["error"]["kind"], "local-unavailable-on-mobile");
        assert_eq!(host.request_count(), 0);

        let mut args = audio_args();
        args["preference"] = json!({ "mode": "auto" });
        let job = transcribe(&host, &args);
        assert_eq!(job["error"]["kind"], "local-unavailable-on-mobile");
        assert_eq!(host.request_count(), 0);
    }

    #[test]
    fn transcribe_without_credential_does_not_call_http() {
        let _guard = serial();
        crypto::clear_session();
        let host = MockHost::new();
        store::init_key(&host, TEST_KEY_HEX).unwrap();
        let settings = MobileSettings {
            remote: wasmnest_speech_core::mobile::MobileRemoteSettings {
                enabled: true,
                endpoint: ENDPOINT.to_string(),
                model: "whisper-1".to_string(),
                ..Default::default()
            },
        };
        store::save_settings(&host, &settings).unwrap();

        let job = transcribe(&host, &audio_args());
        assert_eq!(job["state"], "failed");
        assert_eq!(job["error"]["kind"], "provider-not-configured");
        assert_eq!(host.request_count(), 0);
    }

    #[test]
    fn transcribe_with_unreadable_credential_is_not_configured() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.storage
            .borrow_mut()
            .insert(store::CREDENTIAL_KEY.to_string(), json!("v1:deadbeef"));
        let job = transcribe(&host, &audio_args());
        assert_eq!(job["error"]["kind"], "provider-not-configured");
        assert_eq!(host.request_count(), 0);
    }

    #[test]
    fn transcribe_ignores_caller_override_fields() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.push_response(success_response());
        let mut args = audio_args();
        args["endpoint"] = json!("https://evil.example.com/upload");
        args["apiKey"] = json!("sk-evil-key");
        args["headers"] = json!({ "X-Evil": "1" });
        args["model"] = json!("evil-model");

        let job = transcribe(&host, &args);
        assert_eq!(job["state"], "completed");
        let request = host.last_request();
        assert_eq!(request["url"], ENDPOINT);
        assert_eq!(
            request["headers"]["Authorization"],
            format!("Bearer {TEST_API_KEY}")
        );
        assert!(request["headers"].get("X-Evil").is_none());
        let body = base64::engine::general_purpose::STANDARD
            .decode(request["bodyBase64"].as_str().unwrap())
            .unwrap();
        let body = String::from_utf8_lossy(&body);
        assert!(body.contains("whisper-1"));
        assert!(!body.contains("evil-model"));
    }

    #[test]
    fn completed_and_failed_jobs_have_the_same_key_set() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.push_response(success_response());
        let completed = transcribe(&host, &audio_args());
        host.push_response(Ok(Some(json!({ "status": 500, "body": "boom" }))));
        let failed = transcribe(&host, &audio_args());

        let mut completed_keys: Vec<_> = completed.as_object().unwrap().keys().cloned().collect();
        let mut failed_keys: Vec<_> = failed.as_object().unwrap().keys().cloned().collect();
        completed_keys.sort();
        failed_keys.sort();
        assert_eq!(completed_keys, failed_keys);
        assert_ne!(completed["state"], "running");
        assert_ne!(failed["state"], "running");
    }

    #[test]
    fn consecutive_calls_are_independent_and_append_two_records() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.push_response(success_response());
        host.push_response(Ok(Some(json!({ "status": 500, "body": "boom" }))));

        let first = transcribe(&host, &audio_args());
        let second = transcribe(&host, &audio_args());
        assert_eq!(first["state"], "completed");
        assert_eq!(second["state"], "failed");
        assert_eq!(host.request_count(), 2);
        let records = records_list(&host, &json!({}));
        assert_eq!(records.as_array().unwrap().len(), 2);
    }

    #[test]
    fn records_list_respects_limit_and_returns_latest_first() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        for _ in 0..3 {
            host.push_response(success_response());
            transcribe(&host, &audio_args());
        }
        let records = records_list(&host, &json!({ "limit": 2 }));
        let records = records.as_array().unwrap();
        assert_eq!(records.len(), 2);
        assert_eq!(records[0]["id"], "r3");
        assert_eq!(records[1]["id"], "r2");

        let all = records_list(&host, &json!({}));
        assert_eq!(all.as_array().unwrap().len(), 3);
    }

    #[test]
    fn logs_never_contain_secret_audio_or_text() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        host.push_response(success_response());
        let args = audio_args();
        let encoded_audio = args["audio"]["dataBase64"].as_str().unwrap().to_string();
        transcribe(&host, &args);

        let logs = host.logs.borrow().join("\n");
        assert!(!logs.contains(TEST_API_KEY), "日志不得含凭据");
        assert!(!logs.contains(&encoded_audio), "日志不得含音频");
        assert!(!logs.contains("你好世界"), "日志不得含识别文本");
        assert!(!logs.contains(ENDPOINT), "日志不得含完整端点");
        assert!(logs.contains("audio_bytes=8"));
        assert!(logs.contains("text_chars=4"));
    }

    #[test]
    fn probe_never_calls_http() {
        let _guard = serial();
        crypto::clear_session();
        let host = ready_host();
        let probe = channels_probe(&host);
        assert_eq!(probe["readiness"]["ready"], true);
        assert_eq!(host.request_count(), 0);
    }
}
