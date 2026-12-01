//! 本地加密：进程内会话密钥 + XChaCha20-Poly1305 AEAD
//!
//! - **密钥**：由前端 `crypto.getRandomValues` 生成 256-bit 随机值（hex）后经
//!   `assistant.crypto-init` 传入，首次写入插件私有库，之后随应用激活自动载入内存。
//!   用户不感知密钥，也不存在口令 / 解锁 / 锁定流程。
//! - **加解密**：XChaCha20-Poly1305（AEAD）。密文落库形态 =
//!   `hex(nonce[24] ‖ 密文+tag)`；AAD 绑定上下文（防密文串用）。
//! - **随机数**：salt / nonce 一律由前端生成后传入，wasm guest 不为随机源新增宿主能力。
//! - **会话密钥**：只存进程内存（全局 `Mutex<Option<[u8; 32]>>`），不进日志；
//!   密钥本体以 hex 存插件私有库，重启后由激活流程自动重新载入。
//!
//! 本模块为纯密码学 + 密钥生命周期，不碰 SQLite（密钥落库归 [`crate::store`]），
//! 可被 native 单测完整覆盖。

use std::sync::Mutex;

use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};

/// 会话密钥长度（XChaCha20-Poly1305 的 256-bit 密钥）
const KEY_LEN: usize = 32;
/// nonce 长度（XChaCha20 的 192-bit nonce）
pub const NONCE_LEN: usize = 24;

/// 会话密钥（进程内存）
static SESSION: Mutex<Option<[u8; KEY_LEN]>> = Mutex::new(None);

/// 取当前会话密钥；尚未载入时显性报错（fail-visible，不静默返回空）
pub fn session_key() -> Result<[u8; KEY_LEN], String> {
    SESSION
        .lock()
        .map_err(|_| "本地加密密钥会话锁中毒".to_string())?
        .ok_or_else(|| "本地加密密钥未就绪：请重新打开 Nest".to_string())
}

/// 写入会话密钥（激活自动载入 / 首次生成密钥后调用）
pub fn set_session_key(key: [u8; KEY_LEN]) {
    if let Ok(mut guard) = SESSION.lock() {
        *guard = Some(key);
    }
}

/// 解析 hex 密钥并校验长度；非法输入显性报错
pub fn parse_key(hex_key: &str) -> Result<[u8; KEY_LEN], String> {
    let bytes = hex::decode(hex_key).map_err(|e| format!("加密密钥非合法 hex: {e}"))?;
    let len = bytes.len();
    bytes
        .try_into()
        .map_err(|_| format!("加密密钥长度须为 {KEY_LEN} 字节，实际 {len}"))
}

/// AEAD 加密：返回 `hex(nonce ‖ 密文+tag)`
pub fn encrypt(
    key: &[u8; KEY_LEN],
    nonce_hex: &str,
    plaintext: &[u8],
    aad: &[u8],
) -> Result<String, String> {
    let nonce_bytes = hex::decode(nonce_hex).map_err(|e| format!("nonce 非合法 hex: {e}"))?;
    if nonce_bytes.len() != NONCE_LEN {
        return Err(format!(
            "nonce 长度须为 {NONCE_LEN} 字节，实际 {}",
            nonce_bytes.len()
        ));
    }
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|e| format!("密钥非法: {e}"))?;
    let nonce = XNonce::from_slice(&nonce_bytes);
    let ct = cipher
        .encrypt(
            nonce,
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|e| format!("AEAD 加密失败: {e}"))?;
    let mut blob = Vec::with_capacity(NONCE_LEN + ct.len());
    blob.extend_from_slice(&nonce_bytes);
    blob.extend_from_slice(&ct);
    Ok(hex::encode(blob))
}

/// AEAD 解密：输入 `hex(nonce ‖ 密文+tag)`，AAD 须与加密时一致
pub fn decrypt(key: &[u8; KEY_LEN], blob_hex: &str, aad: &[u8]) -> Result<Vec<u8>, String> {
    let blob = hex::decode(blob_hex).map_err(|e| format!("密文非合法 hex: {e}"))?;
    // nonce(24) + tag(16) 至少
    if blob.len() < NONCE_LEN + 16 {
        return Err("密文长度不足（缺 nonce 或 tag）".to_string());
    }
    let nonce = &blob[..NONCE_LEN];
    let ct = &blob[NONCE_LEN..];
    let cipher = XChaCha20Poly1305::new_from_slice(key).map_err(|e| format!("密钥非法: {e}"))?;
    cipher
        .decrypt(XNonce::from_slice(nonce), Payload { msg: ct, aad })
        .map_err(|e| format!("AEAD 解密失败（密钥错误或密文损坏）: {e}"))
}

/// 内容密文 AAD：绑定表与行标识，防跨行串用
pub fn content_aad(scope: &str, id: &str) -> Vec<u8> {
    format!("assistant:{scope}:{id}").into_bytes()
}

/// 解密后的明文转 UTF-8 字符串。
///
/// 密钥槽 / 消息 / 记忆都以 UTF-8 文本存储，读取路径必须还原原文；
/// 若把明文再 hex 编码，前端拿到的就是一串十六进制，内容不可直接使用。
pub fn plaintext_string(bytes: Vec<u8>) -> Result<String, String> {
    String::from_utf8(bytes).map_err(|e| format!("明文不是合法 UTF-8: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Mutex, MutexGuard};

    /// 会话密钥是进程全局状态，涉及它的测试必须串行（并行会互相写）
    static TEST_SERIAL: Mutex<()> = Mutex::new(());
    fn serial() -> MutexGuard<'static, ()> {
        TEST_SERIAL.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// 固定密钥 / nonce（单测用，非生产随机源）
    const TEST_KEY_HEX: &str = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
    const TEST_NONCE: &str = "000102030405060708090a0b0c0d0e0f1011121314151617";

    #[test]
    fn parse_key_validates_hex_and_length() {
        let key = parse_key(TEST_KEY_HEX).expect("合法 32 字节 hex 应通过");
        assert_eq!(key.len(), KEY_LEN);
        assert!(parse_key("not-hex").is_err(), "非 hex 须显性报错");
        assert!(parse_key("0001").is_err(), "长度不足须显性报错");
        assert!(
            parse_key(&format!("{TEST_KEY_HEX}00")).is_err(),
            "超长须显性报错"
        );
    }

    #[test]
    fn session_key_loaded_and_available() {
        let _g = serial();
        let key = parse_key(TEST_KEY_HEX).unwrap();
        set_session_key(key);
        assert_eq!(session_key().unwrap(), key, "载入后应能取到同一密钥");
    }

    #[test]
    fn encrypt_decrypt_roundtrip_with_aad() {
        let key = parse_key(TEST_KEY_HEX).unwrap();
        let blob = encrypt(&key, TEST_NONCE, b"hello nest", b"assistant:message:c1:1").unwrap();
        let pt = decrypt(&key, &blob, b"assistant:message:c1:1").unwrap();
        assert_eq!(pt, b"hello nest");

        // AAD 不一致 → 解密失败（防串用）
        assert!(decrypt(&key, &blob, b"assistant:message:c1:2").is_err());
        // 错误密钥 → 解密失败
        let mut other = key;
        other[0] ^= 0xff;
        assert!(decrypt(&other, &blob, b"assistant:message:c1:1").is_err());
    }

    #[test]
    fn nonce_length_enforced() {
        let key = parse_key(TEST_KEY_HEX).unwrap();
        assert!(encrypt(&key, "short", b"x", b"aad").is_err());
    }

    #[test]
    fn plaintext_string_preserves_text_instead_of_hex() {
        let text = "sk-test-密钥";
        let restored = plaintext_string(text.as_bytes().to_vec()).expect("合法 UTF-8 须还原原文");
        assert_eq!(restored, text, "读取路径不得把明文再 hex 编码");
        assert!(
            plaintext_string(vec![0xff, 0xfe]).is_err(),
            "非法 UTF-8 须显性报错"
        );
    }
}
