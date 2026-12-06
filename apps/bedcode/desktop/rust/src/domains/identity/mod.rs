//! 身份与连接安全域：配对、信任、同意、策略与认证记录。

pub(crate) mod auth_center_client;
pub mod auth_http;
pub mod auth_records;
pub(crate) mod consent;
pub(crate) mod keys;
pub(crate) mod pairing;
pub(crate) mod policy;
pub(crate) mod trust;
