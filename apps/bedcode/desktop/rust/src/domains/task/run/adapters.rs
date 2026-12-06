//! agent 适配声明注册表
//!
//! 识别、适配档、屏幕规则、载体安装入口与版本标记集中在一张表里；判定核心
//! 不按 agent 名分支。新增同档 agent 只加声明，不改仲裁与收敛逻辑。

pub use super::model::HookAuthority;

/// 缺省适配档：未知 agent 只做身份识别，其完成汇报不被直接采信。
pub const DEFAULT_AUTHORITY: HookAuthority = HookAuthority::IdentityOnly;
