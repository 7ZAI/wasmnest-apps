//! 插件生命周期类型的落位点。
//!
//! `impl WasmPlugin` 必须整块在同一个文件（同一 trait 对同一类型只允许一个 impl 块），
//! 因此结构体与实现分开：本文件只放类型，实现在 [`runtime`]。

/// 终端会话中心插件 — 生命周期 + 状态命令 + pairing 互调 api
pub struct SessionPlugin;

mod activation;
pub(crate) mod aux;
mod runtime;

pub use aux::{
    BUSINESS_HTTP_ENDPOINTS, FILE_BROWSE_HTTP_ENDPOINTS, GIT_HTTP_ENDPOINTS, NO_AUTH_HTTP_ENDPOINTS,
};
