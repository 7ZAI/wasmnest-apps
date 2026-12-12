//! `WasmPlugin` 宿主契约实现：生命周期、事件回调与命令入口。

use crate::contract::resolve_endpoint_path;
use crate::contract::SessionApiDispatcher;
use crate::plugin::activation;
use crate::plugin::SessionPlugin;
use crate::{
    devices_events, http_routes, hub, output, policy, session, task, tunnel, ws_control, ws_events,
    ws_terminal,
};
use wasmnest_plugin_api::host::HostLog;
use wasmnest_plugin_api::types::PluginManifest;
use wasmnest_plugin_api::wasm::WasmPlugin;
use wasmnest_plugin_api::wasm_host::WasmHost;
use wasmnest_plugin_api::BusMessage;

impl WasmPlugin for SessionPlugin {
    const ID: &'static str = "com.wasmnest.bedcode";

    fn manifest() -> PluginManifest {
        // ADR-0005 单一真源：plugin.json（与 `#[plugin_api]` 防漂移比对同一份）
        serde_json::from_str(include_str!("../../../../plugin.json"))
            .expect("plugin.json must be valid PluginManifest")
    }

    /// 声明端点的入站帧（events-ws 服务端域回调）——宿主仅转发原始帧，按端点
    /// 路径分派给对应协议域：`terminal` → [`crate::ws_terminal`]（终端流，票 04），
    /// `session-control` → [`crate::ws_control`]（动作词表）。
    /// 端点句柄 → 路径经 [`resolve_endpoint_path`] 解析（句柄由宿主登记，
    /// 插件自 list-endpoints 缓存）。
    fn on_ws_client_message(
        endpoint_id: &str,
        client_id: &str,
        kind: &str,
        payload: &[u8],
    ) -> anyhow::Result<()> {
        // 显式匹配两个已知端点路径；未知路径 / 解析失败 → 显性报错（fail-closed）：
        // 旧实现 `_` 兜底把**任何**未解析端点（含终端端点解析失败时）送进
        // ws_control 的 JSON 控制帧解析器——终端帧是裸二进制 PTY 字节，被当
        // JSON 解析可误解析/误解，未知端点的控制帧也被照单全收
        match resolve_endpoint_path(endpoint_id).as_deref() {
            Some(crate::ws_terminal::ENDPOINT_PATH) => {
                crate::ws_terminal::on_client_message(endpoint_id, client_id, kind, payload)
            }
            // 控制端点路径字面量与 plugin.json 声明一致（ws_control 未抽常量，
            // 与 ws_terminal::ENDPOINT_PATH 同源清单）
            Some("session-control") => {
                ws_control::on_client_message(endpoint_id, client_id, kind, payload)
            }
            Some(other) => Err(anyhow::anyhow!(
                "ws terminal: unknown endpoint path '{other}' (endpoint_id={endpoint_id}) — frame dropped"
            )),
            None => Err(anyhow::anyhow!(
                "ws terminal: endpoint path unresolvable (endpoint_id={endpoint_id}) — frame dropped"
            )),
        }
    }

    fn activate() -> anyhow::Result<()> {
        let host = WasmHost;
        host.log_info("WasmNest plugin activated");
        activation::activate_auth()?;
        activation::activate_storage()?;
        activation::activate_recovery();
        activation::activate_runtime()?;
        activation::activate_hub_and_relay();
        host.log_info(
            "WasmNest plugin activated (auth center role moved to com.wasmnest.auth-center)",
        );
        Ok(())
    }

    fn deactivate() -> anyhow::Result<()> {
        let host = WasmHost;
        host.log_info("WasmNest plugin deactivated");
        // 隧道暴露面属于本插件：停用即撤规则，否则宿主侧租约 / relay 预留 /
        // 对等面 listener 会一直挂到进程退出（H1）。失败只留痕（实例即将销毁，
        // 不把停用流程打红）；成功时 `tunnel_unexpose` 会释放 net.tunnel 租约。
        match tunnel::unexpose_via_host() {
            Ok(true) => host.log_info("Tunnel expose rule revoked on deactivate"),
            Ok(false) => {}
            Err(e) => host.log_error(&format!("Tunnel expose cleanup on deactivate failed: {e}")),
        }
        // ABI v29：路由回收依赖宿主停用 purge（同 host-websocket 先例）；
        // 此处留痕 + 状态自清（双保险）
        http_routes::unregister_all(&host);
        // 票 15：插件停用时撤离所有项目的 Agent 集成（与旧插件同语义）——残留集成
        // 在插件停用后仍会被 agent 调用，指向已停止的端点。
        let result = task::hooks::cleanup_all_agent_integrations(&host);
        host.log_info(&format!(
            "Agent integration cleanup on deactivate: cleaned={}, skipped={}, failed={}",
            result.cleaned, result.skipped, result.failed
        ));
        session::hooks::clear();
        // 票 04：清空 WS 终端订阅态（插件停用不残留连接级状态；连接由宿主
        // 按属主回收关闭）
        ws_terminal::purge_all();
        // 票 07：清空设备接入期记忆（连接由宿主按属主回收关闭，断开事件可能
        // 不再投递；记忆不跨生命周期，避免重启后误关旧连接）
        devices_events::clear_connected();
        // ACP sidecar 属本插件进程：停用即终止，避免占进程配额 / 继续轮询已卸载的
        // 路由。运行事实保留为历史（其终态由下一次激活对账收口）。
        crate::run::acp::shutdown();
        // Agent 管理域（原 agent-hub 并入）停用：清在途归属，终止在途安装/引导进程
        hub::deactivate(&host);
        Ok(())
    }

    /// 认证策略导出（票 05 随 trust 自认证中心搬入）：宿主 server 中间件验签后
    /// 取本插件策略。结构/claims/时效策略 + 信任撤销检查（见 `policy` 模块）；
    /// 默认拒绝由 SDK 提供，本插件覆盖为真实策略。
    fn verify_device_token_policy(token: &str) -> Result<String, String> {
        policy::verify_device_token(token)
    }

    /// 总线消息入口：互调请求先经宏生成的分派器（命中 api topic 则处理并回复）；
    /// 本属主私有 `pty:exit` 事件（会话终态驱动）在此分流处理。
    fn on_message(msg: &BusMessage) -> anyhow::Result<()> {
        // pty:exit（引擎按属主投递；topic = `<owner>::pty:exit`，payload
        // `{ ptyId, reason, exitCode? }` camelCase）→ 会话终态收尾
        if msg.topic
            == wasmnest_plugin_api::host::pty_event_topic(
                wasmnest_plugin_api::host::PTY_EXIT,
                Self::ID,
            )
        {
            let pty_id = msg
                .payload
                .get("ptyId")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let reason = msg
                .payload
                .get("reason")
                .and_then(|v| v.as_str())
                .unwrap_or("stopped")
                .to_string();
            let exit_code = msg
                .payload
                .get("exitCode")
                .and_then(|v| v.as_i64())
                .map(|c| c as i32);
            if !pty_id.is_empty() {
                // 票 04 + #12B：数据面先行——WS 终端收尾（尾帧有界取净 +
                // session_stopped 停止帧）先于会话终态收尾，控制面
                // `session:stopped` 广播在两帧之后才发出（移动端据此把
                // 「在途尾帧被丢弃」收敛为「先落屏再停止」；跨通道仍无
                // 强序，移动端另有宽限窗兑底）
                if let Some(session_id) = session::session_id_by_pty(&pty_id) {
                    ws_terminal::on_session_terminated(&session_id, &reason, exit_code);
                }
                session::on_pty_exit(&pty_id, &reason, exit_code);
            }
            return Ok(());
        }
        // pty:output（P2 宿主限频唤醒；payload `{ ptyId }`，只提示「环有新字节」）→
        // 只唤醒插件自己的前端（终端组件据此立即拉一轮；字节仍走
        // `session.output.pull` 拉取）。WS 连接的字节由宿主侧搬运流自主推送，
        // 不再经本通知转发——那条路径不依赖插件调度 tick。
        if msg.topic
            == wasmnest_plugin_api::host::pty_event_topic(
                wasmnest_plugin_api::host::PTY_OUTPUT,
                Self::ID,
            )
        {
            let _ = output::on_pty_output(&msg.payload);
            return Ok(());
        }
        // ws:client-connect（属主私有 topic，票 07）：设备派生事件与认证记录 touch
        // 由本插件自驱（连接身份经 connection-context 脱敏解析，凭据不出宿主）。
        // payload `{ endpointId, clientId, addr, authenticated }` camelCase。
        if msg.topic
            == wasmnest_plugin_api::host::ws::ws_event_topic(
                wasmnest_plugin_api::host::ws::WS_CLIENT_CONNECT,
                Self::ID,
            )
        {
            let endpoint_id = msg
                .payload
                .get("endpointId")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            let client_id = msg
                .payload
                .get("clientId")
                .and_then(|v| v.as_str())
                .unwrap_or_default()
                .to_string();
            // 广播端点缓存的 clientCount 是快照：客户端接入后必须失效，否则
            // 「缓存记 0 但客户端已连上」会让后续事件永久静默（不可自愈）
            ws_events::invalidate_endpoint_cache();
            if !endpoint_id.is_empty() && !client_id.is_empty() {
                devices_events::on_client_connected(&endpoint_id, &client_id);
            }
            return Ok(());
        }
        // ws:client-disconnect（属主私有 topic，票 04/07）：摘除该连接的终端订阅态
        // （不残留连接级任务/状态）+ 设备派生事件与认证记录 close（票 07 自驱）。
        // 连接 id 在 payload `clientId`。
        if msg.topic
            == wasmnest_plugin_api::host::ws::ws_event_topic(
                wasmnest_plugin_api::host::ws::WS_CLIENT_DISCONNECT,
                Self::ID,
            )
        {
            if let Some(client_id) = msg.payload.get("clientId").and_then(|v| v.as_str()) {
                // 同 client-connect：客户端数变化后广播缓存失效（归零即静默）
                ws_events::invalidate_endpoint_cache();
                ws_terminal::on_client_disconnect(client_id);
                let endpoint_id = msg
                    .payload
                    .get("endpointId")
                    .and_then(|v| v.as_str())
                    .unwrap_or_default()
                    .to_string();
                if !endpoint_id.is_empty() {
                    devices_events::on_client_disconnected(&endpoint_id, client_id);
                }
            }
            return Ok(());
        }
        SessionApiDispatcher::dispatch::<Self>(msg)?;
        Ok(())
    }

    /// 进程完成回调（hub 域）：按 run_id 归属消费安装/引导/探测/Skills/用量扫描；
    /// 非 hub 的 run_id 放行（默认实现为空，转发后语义不变）。
    fn on_process_done(
        event: &wasmnest_plugin_api::events::ProcessDoneEvent,
    ) -> anyhow::Result<()> {
        // ACP sidecar 与 hub 的安装/探测进程共用宿主进程回调：先按 sidecar
        // run-id 归属，未命中再交给 hub。
        if crate::run::acp::on_process_done(event) {
            return Ok(());
        }
        hub::on_process_done(event)
    }

    /// 内嵌 worker 终态回调：usage 扫描先认领，其余落符号索引并把结果推给前端。
    ///
    /// 宿主对每个 job 只投递**终态**一条（无排队 / 运行中过程事件），事件 JSON 形如
    /// `{ jobId, state: "succeeded"|"failed"|"canceled", output?, error? }`。查不到
    /// 归属的 jobId（插件停用 / 重新激活后的迟到回调）在对应域内放行。
    fn on_worker_event(event_json: &str) -> anyhow::Result<()> {
        if crate::hub::on_usage_worker_event(event_json)? {
            return Ok(());
        }
        crate::code::on_worker_event_via_host(event_json)
    }

    // v27（票 10）：`on_session_lifecycle` / `on_input_submitted` 两个导出已随
    // WIT 面退役（宿主派发源在票 03 就没了）。原先两条回调上的动作在**生产路径**
    // 上早已由本插件自驱覆盖，逐条对应关系：
    //   Created  → `launch::spawn_session`（`flush_pending_restart` +
    //              `task::scheduled::handle_session_created`）；
    //   Stopped  → `session::on_pty_exit`（`interrupt_running_tasks_on_session_end`）；
    //   提交行    → `session::input_via_pty`（`task::state::handle_submitted_input`）；
    //   状态对账  → `session::note_status`（本地登记域内部调用）。
    // 因此删除不是能力收窄：等价逻辑仍在，只是不再经宿主回调绕一圈。

    fn invoke_command(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        crate::dispatch::dispatch_command(name, args)
    }
}
