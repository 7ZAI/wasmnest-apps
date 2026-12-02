//! 插件私有存储：设置、凭据密文、识别记录与加密密钥
//!
//! 所有键都在插件私有 KV 中；设置与记录为明文 JSON（不含敏感字段），
//! API Key 只以密文保存。

use serde_json::Value;
use wasmnest_speech_core::{trim_records, CredentialState, MobileSettings, RecordEntry};

use crate::crypto;
use crate::port::ServiceHost;

/// 设置键
pub const SETTINGS_KEY: &str = "speech.settings";
/// 记录键
pub const RECORDS_KEY: &str = "speech.records";
/// OpenAI 凭据密文键
pub const CREDENTIAL_KEY: &str = "speech.credential";
/// 讯飞 APPID 密文键
pub const XFYUN_APP_ID_KEY: &str = "speech.xfyun.app-id";
/// 讯飞 APIKey 密文键
pub const XFYUN_API_KEY_KEY: &str = "speech.xfyun.api-key";

/// 读取设置；损坏或宿主失败必须显性报错，避免后续保存覆盖真实数据
pub fn load_settings(host: &dyn ServiceHost) -> Result<MobileSettings, String> {
    match host.storage_get(SETTINGS_KEY) {
        Ok(Some(value)) => serde_json::from_value::<MobileSettings>(value)
            .map(MobileSettings::normalize)
            .map_err(|error| format!("settings-unreadable: {error}")),
        Ok(None) => Ok(MobileSettings::default()),
        Err(error) => Err(format!("settings-read-failed: {error}")),
    }
}

/// 保存设置
pub fn save_settings(host: &dyn ServiceHost, settings: &MobileSettings) -> Result<(), String> {
    let value =
        serde_json::to_value(settings).map_err(|error| format!("serialize settings: {error}"))?;
    host.storage_set(SETTINGS_KEY, &value)
        .map_err(|error| format!("save settings: {error}"))
}

/// 读取记录；损坏或宿主失败必须显性报错
pub fn load_records(host: &dyn ServiceHost) -> Result<Vec<RecordEntry>, String> {
    match host.storage_get(RECORDS_KEY) {
        Ok(Some(value)) => {
            serde_json::from_value(value).map_err(|error| format!("records-unreadable: {error}"))
        }
        Ok(None) => Ok(Vec::new()),
        Err(error) => Err(format!("records-read-failed: {error}")),
    }
}

/// 保存记录并按 FIFO 裁剪
pub fn save_records(host: &dyn ServiceHost, records: &mut Vec<RecordEntry>) -> Result<(), String> {
    trim_records(records);
    let value =
        serde_json::to_value(&*records).map_err(|error| format!("serialize records: {error}"))?;
    host.storage_set(RECORDS_KEY, &value)
        .map_err(|error| format!("save records: {error}"))
}

/// 生成下一条记录 id（进程内唯一，不与历史 id 冲突）
pub fn next_record_id(records: &[RecordEntry]) -> String {
    let max = records
        .iter()
        .filter_map(|record| record.id.strip_prefix('r'))
        .filter_map(|suffix| suffix.parse::<u64>().ok())
        .max()
        .unwrap_or(0);
    let mut next = max.saturating_add(1);
    loop {
        let id = format!("r{next}");
        if !records.iter().any(|record| record.id == id) {
            return id;
        }
        next = next.saturating_add(1);
    }
}

/// 清理旧版与密文同库保存的密钥，旧密文随后会显性变为不可读
pub fn remove_legacy_key(host: &dyn ServiceHost) {
    if let Err(error) = host.storage_delete("speech.crypto.key") {
        host.log_warn(&format!(
            "speech mobile: remove legacy credential key failed: {error}"
        ));
    }
}

/// 确保会话里有密钥
pub fn ensure_key(_host: &dyn ServiceHost) -> Option<[u8; crypto::KEY_LEN]> {
    crypto::session_key().ok()
}

/// 初始化会话密钥；每次激活都由前端传入新的随机密钥
pub fn init_key(_host: &dyn ServiceHost, hex_key: &str) -> Result<bool, String> {
    let key = crypto::parse_key(hex_key)?;
    crypto::set_session_key(key);
    Ok(true)
}

/// 凭据状态（只表达存在性与可解性）
pub fn credential_state(host: &dyn ServiceHost) -> CredentialState {
    credential_state_at(host, CREDENTIAL_KEY)
}

fn credential_state_at(host: &dyn ServiceHost, storage_key: &str) -> CredentialState {
    let stored = host.storage_get(storage_key);
    match stored {
        Ok(None) => CredentialState::Unset,
        Ok(Some(value)) => {
            let Some(key) = ensure_key(host) else {
                return CredentialState::Unreadable;
            };
            let Some(blob) = value.as_str() else {
                return CredentialState::Unreadable;
            };
            match crypto::decrypt_credential(&key, blob) {
                Ok(_) => CredentialState::Set,
                Err(_) => CredentialState::Unreadable,
            }
        }
        Err(_) => CredentialState::Unreadable,
    }
}

/// 按供应商取凭据状态：讯飞要求 APPID 与 APIKey 都可用
pub fn credential_state_for(host: &dyn ServiceHost, provider: &str) -> CredentialState {
    if provider == wasmnest_speech_core::MOBILE_PROVIDER_XFYUN {
        let app_id = credential_state_at(host, XFYUN_APP_ID_KEY);
        let api_key = credential_state_at(host, XFYUN_API_KEY_KEY);
        match (app_id, api_key) {
            (CredentialState::Unreadable, _) | (_, CredentialState::Unreadable) => {
                CredentialState::Unreadable
            }
            (CredentialState::Unset, _) | (_, CredentialState::Unset) => CredentialState::Unset,
            (CredentialState::Set, CredentialState::Set) => CredentialState::Set,
        }
    } else {
        credential_state(host)
    }
}

/// 凭据读取错误
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CredentialError {
    /// 未写入
    Unset,
    /// 无法解密
    Unreadable(String),
    /// 存储读取失败
    Store(String),
}

impl CredentialError {
    /// 可行动消息
    pub fn message(&self) -> String {
        match self {
            Self::Unset => {
                "remote api key is not set; enter it on the speech service page".to_string()
            }
            Self::Unreadable(error) => format!(
                "remote api key cannot be decrypted; re-enter it on the speech service page: {error}"
            ),
            Self::Store(error) => format!("read remote api key failed: {error}"),
        }
    }
}

/// 读取并解密 API Key（不落日志）
pub fn read_credential(host: &dyn ServiceHost) -> Result<String, CredentialError> {
    let Some(key) = ensure_key(host) else {
        return Err(CredentialError::Unreadable(
            "credential key is not initialized".to_string(),
        ));
    };
    let value = host
        .storage_get(CREDENTIAL_KEY)
        .map_err(CredentialError::Store)?;
    let Some(value) = value else {
        return Err(CredentialError::Unset);
    };
    let Some(blob) = value.as_str() else {
        return Err(CredentialError::Unreadable(
            "credential entry is not a string".to_string(),
        ));
    };
    let plaintext = crypto::decrypt_credential(&key, blob).map_err(CredentialError::Unreadable)?;
    String::from_utf8(plaintext).map_err(|error| {
        CredentialError::Unreadable(format!("credential is not valid utf-8: {error}"))
    })
}

/// 加密并写入 API Key
pub fn write_credential(
    host: &dyn ServiceHost,
    api_key: &str,
    nonce_hex: &str,
) -> Result<(), String> {
    write_secret(host, CREDENTIAL_KEY, api_key, nonce_hex)
}

/// 删除 API Key
pub fn delete_credential(host: &dyn ServiceHost) -> Result<(), String> {
    delete_secret(host, CREDENTIAL_KEY)
}

/// 读取并解密讯飞两项凭据（不落日志）
pub fn read_xfyun_credentials(host: &dyn ServiceHost) -> Result<(String, String), CredentialError> {
    let app_id = read_secret(host, XFYUN_APP_ID_KEY)?;
    let api_key = read_secret(host, XFYUN_API_KEY_KEY)?;
    Ok((app_id, api_key))
}

/// 加密并写入任意凭据密文
pub fn write_secret(
    host: &dyn ServiceHost,
    storage_key: &str,
    value: &str,
    nonce_hex: &str,
) -> Result<(), String> {
    let key = ensure_key(host).ok_or_else(|| {
        "credential key is not initialized; call speech.crypto-init first".to_string()
    })?;
    let blob = crypto::encrypt_credential(&key, nonce_hex, value.as_bytes())?;
    host.storage_set(storage_key, &Value::String(blob))
        .map_err(|error| format!("save credential: {error}"))
}

/// 删除任意凭据密文
pub fn delete_secret(host: &dyn ServiceHost, storage_key: &str) -> Result<(), String> {
    host.storage_delete(storage_key)
        .map_err(|error| format!("delete credential: {error}"))
}

fn read_secret(host: &dyn ServiceHost, storage_key: &str) -> Result<String, CredentialError> {
    let Some(key) = ensure_key(host) else {
        return Err(CredentialError::Unreadable(
            "credential key is not initialized".to_string(),
        ));
    };
    let value = host
        .storage_get(storage_key)
        .map_err(CredentialError::Store)?;
    let Some(value) = value else {
        return Err(CredentialError::Unset);
    };
    let Some(blob) = value.as_str() else {
        return Err(CredentialError::Unreadable(
            "credential entry is not a string".to_string(),
        ));
    };
    let plaintext = crypto::decrypt_credential(&key, blob).map_err(CredentialError::Unreadable)?;
    String::from_utf8(plaintext).map_err(|error| {
        CredentialError::Unreadable(format!("credential is not valid utf-8: {error}"))
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_lock::serial;
    use serde_json::json;
    use std::cell::{Cell, RefCell};
    use std::collections::HashMap;

    struct MockHost {
        storage: RefCell<HashMap<String, Value>>,
        logs: RefCell<Vec<String>>,
        clock: Cell<u64>,
    }

    impl MockHost {
        fn new() -> Self {
            Self {
                storage: RefCell::new(HashMap::new()),
                logs: RefCell::new(Vec::new()),
                clock: Cell::new(1_000),
            }
        }
    }

    impl ServiceHost for MockHost {
        fn storage_get(&self, key: &str) -> Result<Option<Value>, String> {
            Ok(self.storage.borrow().get(key).cloned())
        }

        fn storage_set(&self, key: &str, value: &Value) -> Result<(), String> {
            self.storage
                .borrow_mut()
                .insert(key.to_string(), value.clone());
            Ok(())
        }

        fn storage_delete(&self, key: &str) -> Result<(), String> {
            self.storage.borrow_mut().remove(key);
            Ok(())
        }

        fn http_fetch(&self, _request: &Value) -> Result<Option<Value>, String> {
            panic!("store 层不应发起 HTTP");
        }

        fn ws_connect(&self, _config_json: &str) -> Result<String, String> {
            panic!("store 层不应发起 WebSocket");
        }

        fn ws_send_binary(&self, _handle: &str, _payload: &[u8]) -> Result<(), String> {
            panic!("store 层不应发送 WebSocket 帧");
        }

        fn ws_close(&self, _handle: &str) -> Result<(), String> {
            panic!("store 层不应关闭 WebSocket");
        }

        fn log_info(&self, message: &str) {
            self.logs.borrow_mut().push(format!("info: {message}"));
        }

        fn log_warn(&self, message: &str) {
            self.logs.borrow_mut().push(format!("warn: {message}"));
        }

        fn now_ms(&self) -> u64 {
            self.clock.get()
        }
    }

    #[test]
    fn settings_roundtrip_and_desktop_blob_normalization() {
        let host = MockHost::new();
        assert_eq!(load_settings(&host).unwrap(), MobileSettings::default());

        host.storage
            .borrow_mut()
            .insert(SETTINGS_KEY.to_string(), json!({
                "mode": "local-only",
                "local": { "enabled": true },
                "remote": { "enabled": true, "provider": "openai", "endpoint": "https://api.example.com/v1" }
            }));
        let settings = load_settings(&host).unwrap();
        assert_eq!(settings.remote.provider, "openai-compatible");
        assert!(settings.remote.enabled);
        save_settings(&host, &settings).unwrap();
        let stored = host.storage.borrow().get(SETTINGS_KEY).cloned().unwrap();
        assert!(stored.get("mode").is_none());
        assert!(stored.get("local").is_none());
    }

    #[test]
    fn corrupted_settings_fail_visibly_without_overwriting_storage() {
        let host = MockHost::new();
        host.storage
            .borrow_mut()
            .insert(SETTINGS_KEY.to_string(), json!("not-an-object"));
        let error = load_settings(&host).unwrap_err();
        assert!(error.contains("settings-unreadable"));
        assert_eq!(
            host.storage.borrow().get(SETTINGS_KEY),
            Some(&json!("not-an-object"))
        );
    }

    #[test]
    fn record_ids_are_unique_and_start_after_history() {
        let records = vec![RecordEntry {
            id: "r7".to_string(),
            created_at: 0,
            channel: "remote".to_string(),
            provider: "openai-compatible".to_string(),
            model_id: "whisper-1".to_string(),
            language: None,
            audio_bytes: 0,
            text_chars: 0,
            elapsed_ms: 0,
            error_kind: None,
            caller: None,
        }];
        assert_eq!(next_record_id(&records), "r8");
        assert_eq!(next_record_id(&[]), "r1");
    }

    #[test]
    fn credential_lifecycle_and_state() {
        let _guard = serial();
        crypto::clear_session();
        let host = MockHost::new();
        assert_eq!(credential_state(&host), CredentialState::Unset);
        assert!(matches!(
            read_credential(&host),
            Err(CredentialError::Unreadable(_))
        ));

        let key_hex = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
        assert!(init_key(&host, key_hex).unwrap());
        assert!(init_key(&host, key_hex).unwrap());
        assert!(!host.storage.borrow().contains_key("speech.crypto.key"));

        let nonce = "000102030405060708090a0b0c0d0e0f1011121314151617";
        write_credential(&host, "sk-test-12345678", nonce).unwrap();
        assert_eq!(credential_state(&host), CredentialState::Set);
        assert_eq!(read_credential(&host).unwrap(), "sk-test-12345678");

        let raw = host.storage.borrow().get(CREDENTIAL_KEY).cloned().unwrap();
        assert!(!raw.as_str().unwrap().contains("sk-test-12345678"));

        delete_credential(&host).unwrap();
        assert_eq!(credential_state(&host), CredentialState::Unset);
    }

    #[test]
    fn corrupted_credential_reports_unreadable() {
        let _guard = serial();
        crypto::clear_session();
        let host = MockHost::new();
        let key_hex = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
        init_key(&host, key_hex).unwrap();
        host.storage
            .borrow_mut()
            .insert(CREDENTIAL_KEY.to_string(), json!("v1:deadbeef"));
        assert_eq!(credential_state(&host), CredentialState::Unreadable);
        assert!(matches!(
            read_credential(&host),
            Err(CredentialError::Unreadable(_))
        ));
        assert!(!host
            .logs
            .borrow()
            .iter()
            .any(|line| line.contains("deadbeef")));
    }

    #[test]
    fn key_init_rejects_invalid_input_without_touching_storage() {
        let _guard = serial();
        crypto::clear_session();
        let host = MockHost::new();
        assert!(init_key(&host, "00").is_err());
        assert!(host.storage.borrow().is_empty());
    }

    #[test]
    fn restart_requires_reentering_credential_and_removes_legacy_key() {
        let _guard = serial();
        crypto::clear_session();
        let host = MockHost::new();
        let key_hex = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
        init_key(&host, key_hex).unwrap();
        write_credential(
            &host,
            "sk-test-12345678",
            "000102030405060708090a0b0c0d0e0f1011121314151617",
        )
        .unwrap();
        host.storage
            .borrow_mut()
            .insert("speech.crypto.key".to_string(), json!(key_hex));

        crypto::clear_session();
        remove_legacy_key(&host);

        assert!(!host.storage.borrow().contains_key("speech.crypto.key"));
        assert_eq!(credential_state(&host), CredentialState::Unreadable);
        assert!(matches!(
            read_credential(&host),
            Err(CredentialError::Unreadable(_))
        ));
    }
}
