//! Agent 域命令分派：`agent.profile.*` 落 Agent 池，其余 `agent.*` 落 Hub。
//!
//! 用第二段相等判定，避免 `agent.` 前缀兜底按 match 顺序截获池命令。

use crate::agent_pool;
use crate::hub;

pub(crate) fn dispatch(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    let action = name.strip_prefix("agent.").unwrap_or(name);
    let (second, rest) = action.split_once('.').unwrap_or((action, ""));
    if second == "profile" && !rest.is_empty() {
        agent_pool::invoke_command(name, args).map_err(anyhow::Error::msg)
    } else {
        hub::invoke_command(name, args)
    }
}
