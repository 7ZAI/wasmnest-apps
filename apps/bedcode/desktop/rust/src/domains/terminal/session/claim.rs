//! 运行认领的纯逻辑：从会话记录快照里选出桥接实例应认领的运行。
//!
//! 放在会话域是因为输入是会话记录，运行桥接只消费结果；这样会话不需要反向
//! 依赖 `run` 模块。

use super::model::SessionRecord;

/// 认领裁决（`run-attach` 的纯逻辑；native 单测直测，wasm 侧喂 REGISTRY 快照）
///
/// 输入是某项目的全部运行记录快照（`Registry::all` = `created_at, id` 升序）：
/// - `ownable_bridge_runs`：桥接可服务的运行（心跳 + 命令轮询的对象）——同项目、
///   opencode 驱动（共享服务架构下插件实例按 agent 扩展部署，pi 走进程内 env 不经
///   此路径）、非终态、PTY 句柄在（宿主重启后启动对账清空——僵尸运行天然不在列）。
///   **不限会话绑定状态**：桥接实例是项目内唯一写者，对未绑定运行也必须心跳
///   （opencode 会话是懒创建的，首条消息前没有任何会话事件，输入解锁靠心跳）。
/// - `claim_bridge_run`（带 agentSessionId）：幂等重绑（已绑定且非终态 → 原运行）；
///   否则认领最旧未绑定可服务运行（`agent_session_id` 未绑定即排他——绑定即认领；
///   心跳新鲜度不再是条件，桥接是项目内唯一写者）。
pub fn claim_bridge_run<'a>(
    records: &'a [SessionRecord],
    project_ids: &[String],
    agent_session_id: Option<&str>,
    claim: bool,
) -> Option<&'a SessionRecord> {
    let in_project = |record: &SessionRecord| {
        record
            .project_id
            .as_deref()
            .is_some_and(|id| project_ids.iter().any(|pid| pid == id))
    };
    if let Some(session_id) = agent_session_id.filter(|value| !value.is_empty()) {
        if let Some(record) = records.iter().find(|record| {
            record.agent_session_id.as_deref() == Some(session_id)
                && in_project(record)
                && !record.status.is_terminal()
        }) {
            return Some(record);
        }
    }
    if !claim {
        return None;
    }
    records.iter().find(|record| {
        in_project(record)
            && record.agent_id.as_deref() == Some("opencode")
            && !record.status.is_terminal()
            && record.pty_id.is_some()
            && record.agent_session_id.is_none()
    })
}
