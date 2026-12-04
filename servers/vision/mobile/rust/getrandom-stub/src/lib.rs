//! Minimal `getrandom` 0.2 API stub（Vision 移动端 wasm 构建专用）。
//!
//! `chacha20poly1305` 经 `crypto-common → rand_core → getrandom` 传递依赖拉入
//! getrandom。真实 getrandom 0.2 在 `wasm32-unknown-unknown` 需要 `js` 特性，
//! 该特性经 wasm-bindgen 注入导入，会破坏移动端 componentize 的 world 解码。
//!
//! 本插件从不真正调用随机源：加密密钥与 nonce 一律由前端
//! `crypto.getRandomValues` 生成后传入。stub 仅提供 rand_core 引用到的最小
//! API 面；若意外被调用则显性报错（fail-visible，不静默返回伪随机数）。

use core::fmt;
use core::mem::MaybeUninit;
use core::num::NonZeroU32;

/// getrandom 错误（与真实 getrandom 0.2 的 `Error` 形状对齐）。
pub struct Error(NonZeroU32);

impl Error {
    /// 内部错误码起始值。
    pub const INTERNAL_START: u32 = 1 << 31;
    /// 自定义错误码起始值。
    pub const CUSTOM_START: u32 = (1 << 31) + (1 << 30);

    /// 错误码。
    pub const fn code(self) -> NonZeroU32 {
        self.0
    }

    fn from_code(code: u32) -> Self {
        let nz = NonZeroU32::new(code).unwrap_or_else(|| NonZeroU32::new(1).unwrap());
        Error(nz)
    }
}

impl From<u32> for Error {
    fn from(code: u32) -> Self {
        Error::from_code(code)
    }
}

impl From<NonZeroU32> for Error {
    fn from(code: NonZeroU32) -> Self {
        Error(code)
    }
}

impl fmt::Debug for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "getrandom stub error (code {})", self.0.get())
    }
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "getrandom stub error (code {})", self.0.get())
    }
}

impl std::error::Error for Error {}

/// 填充随机字节：本插件不调用随机源，stub 显性失败。
pub fn getrandom(_dest: &mut [u8]) -> Result<(), Error> {
    Err(Error::from_code(1))
}

/// `getrandom_uninit` 变体：同样不调用并显性失败。
pub fn getrandom_uninit(_dest: &mut [MaybeUninit<u8>]) -> Result<&mut [u8], Error> {
    Err(Error::from_code(1))
}