//! 凭据加密：进程内会话密钥 + XChaCha20-Poly1305 AEAD
//!
//! 移动宿主没有 secret-store，API Key 必须以应用自持密钥加密后存插件私有 KV。
//! 密钥与 nonce 都由前端 `crypto.getRandomValues` 生成后传入，wasm guest
//! 不引入随机源。密文落库形态为 `v1:hex(nonce ‖ 密文+tag)`。

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use hmac::{Hmac, Mac};
use sha1::Sha1;

/// 密钥长度
pub const KEY_LEN: usize = 32;
/// nonce 长度
pub const NONCE_LEN: usize = 24;

/// 凭据密文前缀
pub const CIPHER_PREFIX: &str = "v1:";

/// 凭据 AAD：绑定用途，防止密文被挪作他用
const CREDENTIAL_AAD: &[u8] = b"wasmnest:speech:credential";

/// 进程内会话密钥
static SESSION: Mutex<Option<[u8; KEY_LEN]>> = Mutex::new(None);
static BOUNDARY_COUNTER: AtomicU64 = AtomicU64::new(0);

/// 用会话密钥与单调计数派生不可预测的 multipart 边界，避免 guest 导入 JS 随机源。
pub fn multipart_boundary() -> Result<String, String> {
    let key = session_key()?;
    let counter = BOUNDARY_COUNTER.fetch_add(1, Ordering::Relaxed);
    let mut mac = <Hmac<Sha1> as Mac>::new_from_slice(&key)
        .map_err(|error| format!("multipart boundary key rejected: {error}"))?;
    mac.update(b"wasmnest:speech:multipart-boundary");
    mac.update(&counter.to_le_bytes());
    let digest = mac.finalize().into_bytes();
    Ok(digest[..16]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

/// 取当前会话密钥；尚未载入时显性报错
pub fn session_key() -> Result<[u8; KEY_LEN], String> {
    SESSION
        .lock()
        .map_err(|_| "credential key session lock poisoned".to_string())?
        .ok_or_else(|| "credential key is not initialized".to_string())
}

/// 写入会话密钥
pub fn set_session_key(key: [u8; KEY_LEN]) {
    if let Ok(mut guard) = SESSION.lock() {
        *guard = Some(key);
    }
}

/// 清空会话密钥（插件停用）
pub fn clear_session() {
    if let Ok(mut guard) = SESSION.lock() {
        *guard = None;
    }
}

/// 解析 hex 密钥并校验长度
pub fn parse_key(hex_key: &str) -> Result<[u8; KEY_LEN], String> {
    let bytes =
        hex::decode(hex_key.trim()).map_err(|error| format!("key is not valid hex: {error}"))?;
    let len = bytes.len();
    bytes
        .try_into()
        .map_err(|_| format!("key must be {KEY_LEN} bytes, got {len}"))
}

/// 解析 hex nonce 并校验长度
pub fn parse_nonce(hex_nonce: &str) -> Result<Vec<u8>, String> {
    let bytes = hex::decode(hex_nonce.trim())
        .map_err(|error| format!("nonce is not valid hex: {error}"))?;
    if bytes.len() != NONCE_LEN {
        return Err(format!(
            "nonce must be {NONCE_LEN} bytes, got {}",
            bytes.len()
        ));
    }
    Ok(bytes)
}

/// 加密凭据，返回 `v1:hex(nonce ‖ 密文+tag)`
pub fn encrypt_credential(
    key: &[u8; KEY_LEN],
    nonce_hex: &str,
    plaintext: &[u8],
) -> Result<String, String> {
    let nonce_bytes = parse_nonce(nonce_hex)?;
    let cipher =
        XChaCha20Poly1305::new_from_slice(key).map_err(|error| format!("invalid key: {error}"))?;
    let nonce = XNonce::from_slice(&nonce_bytes);
    let ciphertext = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad: CREDENTIAL_AAD,
            },
        )
        .map_err(|error| format!("credential encryption failed: {error}"))?;
    let mut blob = Vec::with_capacity(NONCE_LEN + ciphertext.len());
    blob.extend_from_slice(&nonce_bytes);
    blob.extend_from_slice(&ciphertext);
    Ok(format!("{CIPHER_PREFIX}{}", hex::encode(blob)))
}

/// 解密凭据
pub fn decrypt_credential(key: &[u8; KEY_LEN], stored: &str) -> Result<Vec<u8>, String> {
    let stored = stored.trim();
    let blob_hex = stored
        .strip_prefix(CIPHER_PREFIX)
        .ok_or_else(|| "credential ciphertext has unknown version".to_string())?;
    let blob =
        hex::decode(blob_hex).map_err(|error| format!("ciphertext is not valid hex: {error}"))?;
    if blob.len() < NONCE_LEN + 16 {
        return Err("ciphertext is too short (missing nonce or tag)".to_string());
    }
    let (nonce, ciphertext) = blob.split_at(NONCE_LEN);
    let cipher =
        XChaCha20Poly1305::new_from_slice(key).map_err(|error| format!("invalid key: {error}"))?;
    cipher
        .decrypt(
            XNonce::from_slice(nonce),
            Payload {
                msg: ciphertext,
                aad: CREDENTIAL_AAD,
            },
        )
        .map_err(|_| "credential decryption failed (wrong key or corrupted ciphertext)".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_lock::serial;

    const TEST_KEY_HEX: &str = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
    const TEST_NONCE: &str = "000102030405060708090a0b0c0d0e0f1011121314151617";

    #[test]
    fn key_and_nonce_lengths_are_enforced() {
        let key = parse_key(TEST_KEY_HEX).unwrap();
        assert_eq!(key.len(), KEY_LEN);
        assert!(parse_key("not-hex").is_err());
        assert!(parse_key("0001").is_err());
        assert!(parse_key(&format!("{TEST_KEY_HEX}00")).is_err());
        assert!(parse_nonce(TEST_NONCE).is_ok());
        assert!(parse_nonce("short").is_err());
    }

    #[test]
    fn session_key_roundtrip_and_clear() {
        let _guard = serial();
        let key = parse_key(TEST_KEY_HEX).unwrap();
        set_session_key(key);
        assert_eq!(session_key().unwrap(), key);
        clear_session();
        assert!(session_key().is_err());
    }

    #[test]
    fn multipart_boundaries_require_session_key_and_do_not_repeat() {
        let _guard = serial();
        clear_session();
        assert!(multipart_boundary().is_err());

        let key = parse_key(TEST_KEY_HEX).unwrap();
        set_session_key(key);
        let first = multipart_boundary().unwrap();
        let second = multipart_boundary().unwrap();
        assert_eq!(first.len(), 32);
        assert!(first.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(first, second);
        clear_session();
    }

    #[test]
    fn credential_roundtrip_is_prefixed_and_bound_to_aad() {
        let key = parse_key(TEST_KEY_HEX).unwrap();
        let stored = encrypt_credential(&key, TEST_NONCE, b"sk-secret").unwrap();
        assert!(stored.starts_with(CIPHER_PREFIX));
        assert!(!stored.contains("sk-secret"));
        assert_eq!(decrypt_credential(&key, &stored).unwrap(), b"sk-secret");

        let mut other = key;
        other[0] ^= 0xff;
        assert!(decrypt_credential(&other, &stored).is_err());

        assert!(decrypt_credential(&key, "plain-hex").is_err());
    }

    #[test]
    fn tampered_ciphertext_is_rejected() {
        let key = parse_key(TEST_KEY_HEX).unwrap();
        let stored = encrypt_credential(&key, TEST_NONCE, b"sk-secret").unwrap();
        let mut chars: Vec<char> = stored.chars().collect();
        let last = chars.len() - 1;
        chars[last] = if chars[last] == '0' { '1' } else { '0' };
        let tampered: String = chars.into_iter().collect();
        assert!(decrypt_credential(&key, &tampered).is_err());
    }
}
