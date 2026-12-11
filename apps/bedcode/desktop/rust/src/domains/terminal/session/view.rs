//! 会话对外视图（`SessionInfoView` 线形状的唯一产出口，会话引擎下沉 P1-b）
//!
//! 宿主 `session/session_event.rs` 的 `SessionInfoView` 是**前端命令、移动端 HTTP DTO
//! 与控制帧共同消费的对外形状**（`SessionInfo` 展平 + 四个任务字段）。真源切换到本插件
//! 后，这个形状由本模块独家产出——漂移一格，移动端与前端就静默错位一格，故：
//!
//! 1. **字段集合逐字对齐宿主**：`id` / `configId` / `name` / `status` / `createdAt` /
//!    `startedAt` / `stoppedAt` / `sessionType` 恒出现（宿主 `SessionInfo` 的两个 `Option`
//!    **没有** `skip_serializing_if`，缺值是 `null` 而不是「键不存在」），任务四字段
//!    仅在槽有值时出现；
//! 2. **记录里的插件私有字段不外溢**：`ptyId`（本插件的句柄事实）、`canonicalRenderer`
//!    （裁决登记）、`owner`、`updatedAt` 都不在这份视图里——它们是本插件的内部事实，
//!    历史上也不曾出现在线协议里，改视图时不得顺手加；
//! 3. **键名语义归本插件**：`taskStatus` / `taskReason` / `taskUpdatedAt` / `taskQuestions`
//!    是本插件任务域写入注解槽的键，宿主 `task_fields_from_slot` 那份「机械转发」随
//!    真源切换一并退役（同一批键名，两处解释本来就是漂移源）。
//!
//! 时间戳口径差（记账，非缺陷）：宿主用 `chrono`（纳秒精度），本域用秒级 RFC3339
//! （[`super::super::config::model::now_rfc3339`]，插件侧不引 chrono）。两者都能被
//! `DateTime<Utc>` 反序列化，前端展示按秒渲染——同一会话在两真源并存期时间戳尾数不同，
//! 属迁移期正常现象，P1-b 切换后只剩本域一份。

use super::model::SessionRecord;
use std::collections::BTreeMap;

/// 注解槽 → 对外任务字段的键名（顺序即出现顺序）
const TASK_TEXT_KEYS: [(&str, &str); 3] = [
    ("taskStatus", "taskStatus"),
    ("taskReason", "taskReason"),
    ("taskUpdatedAt", "taskUpdatedAt"),
];

/// `taskQuestions` 槽键名（值是 JSON 文本，需解析后以数组形态出现）
const TASK_QUESTIONS_KEY: &str = "taskQuestions";

/// 记录 + 注解槽 → 对外视图 JSON。
///
/// 第二个返回值是**告警文本**（`None` = 无需留痕）：本函数保持纯逻辑（native 可全量断言），
/// 日志由 wasm 门面打——与宿主那处「非法 JSON 按缺失处理并 warn，展示字段不该打挂会话链路」
/// 同口径。
pub fn view_json(
    record: &SessionRecord,
    annotations: &BTreeMap<String, String>,
) -> (serde_json::Value, Option<String>) {
    let mut view = serde_json::Map::new();
    view.insert("id".to_string(), serde_json::json!(record.id));
    view.insert("configId".to_string(), serde_json::json!(record.config_id));
    view.insert("name".to_string(), serde_json::json!(record.name));
    view.insert(
        "status".to_string(),
        serde_json::to_value(&record.status).expect("SessionStatus 可序列化"),
    );
    view.insert(
        "createdAt".to_string(),
        serde_json::json!(record.created_at),
    );
    view.insert(
        "startedAt".to_string(),
        record
            .started_at
            .as_ref()
            .map(|v| serde_json::json!(v))
            .unwrap_or(serde_json::Value::Null),
    );
    view.insert(
        "stoppedAt".to_string(),
        record
            .stopped_at
            .as_ref()
            .map(|v| serde_json::json!(v))
            .unwrap_or(serde_json::Value::Null),
    );
    // 宿主该字段恒为 pty（会话即一条 PTY），本域同样只有这一形态
    view.insert("sessionType".to_string(), serde_json::json!("pty"));

    let mut warning = None;
    for (slot_key, field_key) in TASK_TEXT_KEYS {
        // 空串 = 缺失（宿主 annotate 允许写空值，但空值不该产出「有键无值」的半成品形状）
        if let Some(value) = annotations.get(slot_key).filter(|v| !v.is_empty()) {
            view.insert(field_key.to_string(), serde_json::json!(value));
        }
    }
    if let Some(raw) = annotations
        .get(TASK_QUESTIONS_KEY)
        .filter(|v| !v.is_empty())
    {
        match serde_json::from_str::<serde_json::Value>(raw) {
            Ok(parsed) => {
                view.insert(TASK_QUESTIONS_KEY.to_string(), parsed);
            }
            Err(e) => {
                warning = Some(format!(
                    "session annotation '{TASK_QUESTIONS_KEY}' is not valid JSON, treated as absent: {e}"
                ));
            }
        }
    }
    (serde_json::Value::Object(view), warning)
}

/// 运行视图（项目工作台的运行列表；**不是** `SessionInfoView`）
///
/// 两套形状刻意分开：
/// - `SessionInfoView`（[`view_json`]）是移动端与前端命令面既有的线协议，有逐字
///   锁，容器字段**不得**混进去（会让移动端 DTO 解析多出无关键，也让形状锁失效）；
/// - 本形状带项目 / agent / 标题 / 模型 / 活跃位，只供桌面项目面（`run.list`）。
///
/// 缺值一律 `null`（键恒在）：运行列表要按字段排序与渲染，缺键会让前端到处判
/// `undefined`；这是新形状，没有历史包袱，选稳定键集。
pub fn run_json(record: &SessionRecord, now: &str) -> serde_json::Value {
    let nullable = |value: &Option<String>| match value {
        Some(text) => serde_json::json!(text),
        None => serde_json::Value::Null,
    };
    serde_json::json!({
        "id": record.id,
        "projectId": nullable(&record.project_id),
        "configId": record.config_id,
        "agentId": nullable(&record.agent_id),
        "agentSessionId": nullable(&record.agent_session_id),
        "title": nullable(&record.title),
        "name": record.name,
        // 状态一律出**字符串标签**（`wire_name`）：`RunView` 的桌面类型与移动端
        // 展示层都只认字符串（`isLiveRun` / 终端接入判据）。出 externally-tagged
        // `{"error": "…"}` 会让终态运行（如宿主重启后被标记 interrupted）被当成
        // 存活：项目工作台自动选中它 → 终端每 50ms 拉一个不存在的 PTY，
        // 未处理 rejection 灌成全局「未知错误」风暴（2026-11-04 实测）。
        // 错误描述仍留在记录本体与 `session-get` 视图，不经运行列表透出。
        "status": record.status.wire_name(),
        "model": nullable(&record.model),
        // 运行形态与 ACP 事实：前端据此决定「开终端」还是「看只读诊断」。
        // 旧记录缺省 terminal（字段恒在，值为字符串）。
        "launchMode": record.launch_mode.as_str(),
        "adapterName": nullable(&record.adapter_name),
        "adapterVersion": nullable(&record.adapter_version),
        "failureCode": nullable(&record.failure_code),
        "failureSummary": nullable(&record.failure_summary),
        "createdAt": record.created_at,
        "startedAt": nullable(&record.started_at),
        "stoppedAt": nullable(&record.stopped_at),
        "updatedAt": record.updated_at,
        // 活跃位 = 非终态：项目卡片的「活跃运行数」与运行列表状态点共用同一判据
        "active": !record.status.is_terminal(),
        // 事件账本被截断（历史不完整）：界面据此显示「已截断」，不静默
        "truncated": record.truncated,
        // 桥接状态：lastSeen 原样给出（排障），connected 由心跳窗口算好
        // （前端不引时间解析，镜像模式标记直接读这个布尔）
        "bridgeSeenAt": nullable(&record.bridge_seen_at),
        "bridgeConnected": record.bridge_connected(now),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::model::SessionStatus;
    fn record() -> SessionRecord {
        SessionRecord {
            id: "s-1".to_string(),
            pty_id: Some("pty-9".to_string()),
            config_id: "cfg-1".to_string(),
            project_id: Some("p-1".to_string()),
            agent_id: Some("opencode".to_string()),
            agent_session_id: Some("ses_abc".to_string()),
            title: None,
            model: None,
            launch_mode: crate::session::model::LaunchMode::Terminal,
            adapter_name: None,
            adapter_version: None,
            sidecar_run_id: None,
            failure_code: None,
            failure_summary: None,
            name: "dev".to_string(),
            status: SessionStatus::Running,
            created_at: "2026-09-23T00:00:00Z".to_string(),
            started_at: Some("2026-09-23T00:00:05Z".to_string()),
            stopped_at: None,
            canonical_renderer: Some(crate::actions::RendererSource::Desktop),
            owner: Some("com.wasmnest.bedcode".to_string()),
            truncated: false,
            bridge_seen_at: None,
            updated_at: "2026-09-23T00:00:05Z".to_string(),
        }
    }

    fn slot(pairs: &[(&str, &str)]) -> BTreeMap<String, String> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    /// 基础八字段恒出现，且缺省时间是 `null` 而不是「键不存在」（宿主 `SessionInfo`
    /// 的 Option 无 skip_serializing_if）
    #[test]
    fn base_fields_always_present_with_null_timestamps() {
        let (view, warning) = view_json(&record(), &BTreeMap::new());
        assert!(warning.is_none(), "无注解不应产告警");
        assert_eq!(view["id"], "s-1");
        assert_eq!(view["configId"], "cfg-1");
        assert_eq!(view["name"], "dev");
        assert_eq!(
            view["status"], "running",
            "状态用宿主 wire 形态（小写 camelCase）"
        );
        assert_eq!(view["createdAt"], "2026-09-23T00:00:00Z");
        assert_eq!(view["startedAt"], "2026-09-23T00:00:05Z");
        assert!(
            view.get("stoppedAt").is_some_and(|v| v.is_null()),
            "未停止 = stoppedAt: null（键必须在）: {view}"
        );
        assert_eq!(view["sessionType"], "pty");
    }

    /// 线协议形状红线：字段集合与宿主 `SessionInfoView` 逐字相等（多一格少一格都算漂移），
    /// 且本域私有事实（ptyId / canonicalRenderer / owner / updatedAt）不得外溢。
    /// 键**序**不锁（JSON 对象无序，且 `serde_json::Map` 默认按字典序落键）。
    #[test]
    fn field_set_matches_host_view_exactly() {
        let (view, _) = view_json(&record(), &slot(&[("taskStatus", "asking")]));
        let mut keys: Vec<String> = view.as_object().expect("object").keys().cloned().collect();
        keys.sort();
        assert_eq!(
            keys,
            vec![
                "configId",
                "createdAt",
                "id",
                "name",
                "sessionType",
                "startedAt",
                "status",
                "stoppedAt",
                "taskStatus"
            ]
        );
    }

    /// 反例：注解槽缺失 → 四个任务字段全部不出现（等价于迁移前的 `None`）
    #[test]
    fn absent_slot_produces_no_task_fields() {
        let (view, _) = view_json(&record(), &BTreeMap::new());
        for key in ["taskStatus", "taskReason", "taskUpdatedAt", "taskQuestions"] {
            assert!(view.get(key).is_none(), "{key} 在空槽下不得出现: {view}");
        }
    }

    /// 槽有值 → 原样透传（键值语义本插件自己定，转发不做解释）
    #[test]
    fn slot_values_pass_through_verbatim() {
        let (view, _) = view_json(
            &record(),
            &slot(&[
                ("taskStatus", "asking"),
                ("taskReason", "等待用户答复"),
                ("taskUpdatedAt", "2026-09-20T00:00:00Z"),
            ]),
        );
        assert_eq!(view["taskStatus"], "asking");
        assert_eq!(view["taskReason"], "等待用户答复");
        assert_eq!(view["taskUpdatedAt"], "2026-09-20T00:00:00Z");
    }

    /// 空串视为缺失（与宿主同判据：不该产出「有键无值」）
    #[test]
    fn empty_slot_value_is_treated_as_absent() {
        let (view, _) = view_json(
            &record(),
            &slot(&[("taskStatus", ""), ("taskReason", "有原因")]),
        );
        assert!(view.get("taskStatus").is_none(), "空串不得出现");
        assert_eq!(view["taskReason"], "有原因", "同槽其他键不受影响");
    }

    /// `taskQuestions` 槽是 JSON 文本 → 解析为数组（形状同迁移前的 `Vec<PluginQuestion>`）
    #[test]
    fn task_questions_slot_is_parsed_as_json() {
        let (view, warning) = view_json(
            &record(),
            &slot(&[(
                "taskQuestions",
                r#"[{"question":"继续吗？","options":[{"label":"是","description":""}]}]"#,
            )]),
        );
        assert!(warning.is_none());
        assert_eq!(
            view["taskQuestions"],
            serde_json::json!([{"question": "继续吗？", "options": [{"label": "是", "description": ""}]}])
        );
    }

    /// 反例：非法 JSON → 按缺失处理并回传告警文本（展示字段不该打挂会话链路）
    #[test]
    fn malformed_task_questions_falls_back_to_absent_with_warning() {
        let (view, warning) = view_json(&record(), &slot(&[("taskQuestions", "not-json")]));
        assert!(view.get("taskQuestions").is_none(), "非法槽值不得产出字段");
        let warning = warning.expect("非法 JSON 必须留痕，不静默");
        assert!(
            warning.contains("taskQuestions") && warning.contains("treated as absent"),
            "告警须点名字段与处置口径，got: {warning}"
        );
    }

    /// 终态带因的 `Error` 状态按宿主 externally-tagged 形态产出（不是 `"error"` 字符串）
    #[test]
    fn error_status_keeps_its_payload_shape() {
        let mut record = record();
        record.status = SessionStatus::Error(Some("pty closed".to_string()));
        let (view, _) = view_json(&record, &BTreeMap::new());
        assert_eq!(view["status"], serde_json::json!({ "error": "pty closed" }));
    }

    // ==================== 运行视图（run.list 的形状） ====================

    /// 容器字段齐备：项目 / agent / agent 会话 id / 标题 / 模型 / 活跃位
    #[test]
    fn run_view_carries_container_fields() {
        let view = run_json(&record(), "2026-09-23T00:00:06Z");
        assert_eq!(view["id"], "s-1");
        assert_eq!(view["projectId"], "p-1");
        assert_eq!(view["agentId"], "opencode");
        assert_eq!(view["agentSessionId"], "ses_abc");
        assert_eq!(view["configId"], "cfg-1");
        assert_eq!(view["name"], "dev");
        assert_eq!(view["updatedAt"], "2026-09-23T00:00:05Z");
        assert_eq!(view["active"], true, "Running 是活跃");
        assert!(
            view.get("title").is_some_and(|v| v.is_null()),
            "未起标题 = null（键必须在）: {view}"
        );
        assert!(view.get("model").is_some_and(|v| v.is_null()));
        assert_eq!(view["truncated"], false, "未截断 = false（键必须在）");
        assert_eq!(
            view["bridgeSeenAt"],
            serde_json::Value::Null,
            "从未连上 = null"
        );
        assert_eq!(view["bridgeConnected"], false, "无心跳 = 镜像模式");
        assert_eq!(view["launchMode"], "terminal", "旧记录缺省 = terminal");
        assert!(
            view.get("adapterName").is_some_and(|v| v.is_null()),
            "非 ACP 运行 adapter = null（键必须在）"
        );

        let mut connected = record();
        connected.bridge_seen_at = Some("2026-09-23T00:00:00Z".to_string());
        let view = run_json(&connected, "2026-09-23T00:00:10Z");
        assert_eq!(view["bridgeConnected"], true, "10s 内 = 在线");
        let view = run_json(&connected, "2026-09-23T00:00:20Z");
        assert_eq!(view["bridgeConnected"], false, "超过 15s 窗口 = 断开");

        let mut ended = connected.clone();
        ended.status = SessionStatus::Stopped;
        let view = run_json(&ended, "2026-09-23T00:00:01Z");
        assert_eq!(view["bridgeConnected"], false, "终态运行不标在线");
        assert!(view.get("stoppedAt").is_some_and(|v| v.is_null()));
    }

    /// 活跃位与终态判据同源：Stopped / Error 都是非活跃（前端状态点不必再解析状态枚举）
    #[test]
    fn run_view_active_flag_follows_terminal_state() {
        for (status, active) in [
            (SessionStatus::Running, true),
            (SessionStatus::Starting, true),
            (SessionStatus::Stopping, true),
            (SessionStatus::Stopped, false),
            (SessionStatus::Error(None), false),
        ] {
            let mut record = record();
            record.status = status.clone();
            assert_eq!(
                run_json(&record, "2026-09-23T00:00:06Z")["active"],
                serde_json::json!(active),
                "{status:?} 的活跃位"
            );
        }
    }

    /// 运行列表状态出字符串标签：错误态不得是 `{"error"}` 对象
    /// （桌面 `RunView.status` / `isLiveRun` 只认字符串；对象会让终态运行被判存活，
    /// 工作台据此把已结束的运行接上输出轮询 → 不存在的 PTY 每 tick 报错）
    #[test]
    fn run_view_status_is_wire_string() {
        let mut record = record();
        assert_eq!(
            run_json(&record, "2026-09-23T00:00:06Z")["status"],
            "running"
        );

        record.status =
            SessionStatus::Error(Some("host process restarted; run interrupted".to_string()));
        assert_eq!(run_json(&record, "2026-09-23T00:00:06Z")["status"], "error");

        record.status = SessionStatus::Error(None);
        assert_eq!(run_json(&record, "2026-09-23T00:00:06Z")["status"], "error");

        record.status = SessionStatus::Stopped;
        assert_eq!(
            run_json(&record, "2026-09-23T00:00:06Z")["status"],
            "stopped"
        );
    }

    /// structured run 的形态 / adapter / 失败摘要必须出现在运行视图，前端据此
    /// 禁止「打开终端」并展示只读诊断。
    #[test]
    fn run_view_carries_structured_facts() {
        let mut record = record();
        record.launch_mode = crate::session::model::LaunchMode::Structured;
        record.pty_id = None;
        record.adapter_name = Some("codex-acp".to_string());
        record.adapter_version = Some("2.13.0".to_string());
        record.failure_code = Some("adapter-missing".to_string());
        record.failure_summary = Some("codex-acp 2.13.0 is not installed".to_string());
        let view = run_json(&record, "2026-09-23T00:00:06Z");
        assert_eq!(view["launchMode"], "structured");
        assert_eq!(view["adapterName"], "codex-acp");
        assert_eq!(view["adapterVersion"], "2.13.0");
        assert_eq!(view["failureCode"], "adapter-missing");
        assert_eq!(view["failureSummary"], "codex-acp 2.13.0 is not installed");
    }

    /// 标题有值即透传（标题归 agent / 首条用户消息，视图不加工）
    #[test]
    fn run_view_passes_title_and_model_through() {
        let mut record = record();
        record.title = Some("修支付回调".to_string());
        record.model = Some("claude-sonnet-4".to_string());
        let view = run_json(&record, "2026-09-23T00:00:06Z");
        assert_eq!(view["title"], "修支付回调");
        assert_eq!(view["model"], "claude-sonnet-4");
    }
}
