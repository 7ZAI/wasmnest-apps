//! 宿主入口与适配层：命令面、互调契约、分派、生命周期与 HTTP 路由。

pub(crate) mod command_surface;
pub(crate) mod contract;
pub(crate) mod dispatch;
pub mod http;
pub(crate) mod plugin;
