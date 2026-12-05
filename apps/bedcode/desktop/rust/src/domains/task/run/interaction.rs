//! 交互询问分类与自动放行判定
//!
//! 只自动放行符合排除清单的权限请求；内容提问、计划审批与载体评审恒等待人工。
//! 放行前必须先写审计，审计失败即降级为等待。

pub use super::model::InteractionKind;

/// 请求摘要的最大字节数。只允许结构化短描述，不含参数值与命令全文。
pub const MAX_REQUEST_DIGEST_BYTES: usize = 256;
