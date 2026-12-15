//! activate 的五个阶段：顺序不可变。
//!
//! 认证阶段失败阻断激活；其余阶段失败只降级本域并留痕。

use wasmnest_plugin_api::host::{HostBus, HostLog, HostTimer};
use wasmnest_plugin_api::wasm::WasmPlugin;
use wasmnest_plugin_api::wasm_host::WasmHost;

use crate::contract::SessionApiDispatcher;
use crate::plugin::SessionPlugin;
use crate::{
    agent_pool, auth_records, code, config, http_routes, hub, orchestration, pairing, project,
    quick_actions, relay_center, schema, session, task, tick,
};

/// 清理旧密钥并读回插件自有密钥环；失败阻断激活。
pub(crate) fn activate_auth() -> anyhow::Result<()> {
    let host = WasmHost;
    SessionApiDispatcher::register()?;
    // v32（ADR 0031 K1）的注册调用在**本函数末尾**（就位 = 激活全部成功），
    // 理由见末尾注释。
    // v33（ADR 0033）：入场密钥的真源在本插件。activate 期做两件事：
    // ① 清理 ADR 0033 之前的**死**密钥行（`jwt.key`）——迁移前本插件就在写
    //    它，但生产签发走宿主代签，故它零生产调用点；D1 之后签发权归本插件，
    //    新真源是密钥环（`jwt.keyring`），这行是不可达的旧密钥材料；
    // ② 读回密钥环（首启生成）——**失败阻断激活**（F4 fail-visible）。
    //    禁止降级为 warn 继续：那会让中心在没有可用入场密钥的情况下对外服务，
    //    表现为「配对时看着成功、之后一律连不上」，比直接失败难排障得多。
    match pairing::keys::purge_legacy_key_from_host_auth() {
        Ok(true) => host.log_info("retired jwt.key secret purged (superseded by keyring)"),
        Ok(false) => {}
        Err(e) => host.log_warn(&format!("retired jwt.key purge failed (harmless): {}", e)),
    }
    let keyring = pairing::keys::keyring_from_host_auth()
        .map_err(|e| anyhow::anyhow!("auth keyring unavailable at activate: {e}"))?;
    host.log_info(&format!(
        "device token signing key ready from plugin-owned keyring (kid {}, len {})",
        keyring.active_kid(),
        keyring.signing_key().map(|k| k.len()).unwrap_or(0)
    ));
    Ok(())
}

/// 表名迁移与各域建表；域内失败只降级。
pub(crate) fn activate_storage() -> anyhow::Result<()> {
    let host = WasmHost;
    // 票 16（spec D5）：私有库表名前缀统一迁移——**必须在任何建表之前**跑。
    // 顺序是本票唯一的静默风险点：先建后改会让统一名以空表先占位，迁移因
    // 「新旧名同时存在」跳过该条，旧表里的真实数据留在无人读的名字下（现象是
    // 升级后列表变空而不是报错）。失败只降级：不改名则各域仍按旧名读写
    // （票 15 的实现已随旧名建表），产品面可用但命名不统一，warn 留痕。
    match schema::migrate_via_host() {
        Ok(report) => {
            if !report.renamed.is_empty() {
                host.log_info(&format!(
                    "private schema renamed to domain prefixes: {:?} (indexes dropped: {})",
                    report.renamed, report.indexes_dropped
                ));
            }
            if !report.ambiguous.is_empty() {
                host.log_warn(&format!(
                    "private schema has both legacy and prefixed names, untouched: {:?} \
                     (需人工判定合并方向，见票 16)",
                    report.ambiguous
                ));
            }
        }
        Err(e) => host.log_warn(&format!(
            "private schema prefix migration failed (names left as-is): {}",
            e
        )),
    }
    // 票 08：配置真源在本插件私有库——建表（幂等）。
    //
    // **失败不阻断激活**（与上方密钥探活同口径，D7 故障隔离）：配置存储不可用时
    // 只降级配置面——配对 / 信任 / 同意 / auth-policy 必须照常工作，不能让一个
    // 「私有库建不出来」把整个插件（连带认证路径）打成 Degraded。宿主侧对此有
    // 降级轨兜底（命令面回落主库投影，见 spec 票 08 §4），故配置面故障 ≠ 产品面故障。
    //
    // **v24**：legacy 迁移通道（host-session config-list/get 读取面）随
    // `session_configs` 表退役删除——私有库即真源，无迁移步骤。
    match config::ensure_schema_via_host() {
        Ok(()) => host.log_info(
            "session config store ready (no legacy migration; private store is source of truth)",
        ),
        Err(e) => host.log_warn(&format!(
            "session config schema init failed at activate (config face degraded): {}",
            e
        )),
    }
    // ADR 0003 容器迁移（issue #23）：`sessions` → `runs`（补容器列）、
    // `session_configs` → `projects`（同目录同执行环境合并）、运行归属回填、
    // 无主运行丢弃、任务队列绑定键补列。
    //
    // **顺序**：在表名统一迁移之后（`task_*` 已是新名）、各域 `ensure_schema`
    // 之前——先建 `runs` 会让重命名被跳过，旧 `sessions` 数据永久留在无人读的
    // 名字下（现象是「升级后项目里一条运行都没有」）。
    //
    // **失败口径**：配置表可能因上一段降级而未建（此时 `configs()` 返回空，
    // 迁移把全部运行判成无主并删除——这是最坏结果）。因此迁移失败**不阻断**
    // 激活（配对 / 认证必须可用），但必须 warn 到位；而「配置面不可用」本身
    // 已在上一步 warn 过，排障时两条日志连起来读。
    match project::migrate_via_host() {
        Ok(report) => {
            if report.changed() {
                host.log_info(&format!(
                    "project container migration: renamed={:?} projectsCreated={} runsAttributed={} runsDropped={:?} tasksBound={} tasksUnbound={}",
                    report.renamed,
                    report.projects_created.len(),
                    report.runs_attributed,
                    report.runs_dropped,
                    report.tasks_bound,
                    report.tasks_unbound
                ));
            } else {
                host.log_debug("project container migration: nothing to do");
            }
            if !report.ambiguous.is_empty() {
                host.log_warn(&format!(
                    "project container migration: both legacy and new table names present, untouched: {:?}",
                    report.ambiguous
                ));
            }
            if !report.skipped_configs.is_empty() {
                host.log_warn(&format!(
                    "project container migration: config(s) without workingDir cannot form a project, their runs were dropped: {:?}",
                    report.skipped_configs
                ));
            }
            if !report.runs_unattributed.is_empty() {
                host.log_warn(&format!(
                    "project container migration: config store unavailable, {} run(s) kept unattributed: {:?}",
                    report.runs_unattributed.len(),
                    report.runs_unattributed
                ));
            }
        }
        Err(e) => host.log_warn(&format!(
            "project container migration failed (runs stay unattributed; project face degraded): {}",
            e
        )),
    }
    match project::ensure_schema_via_host() {
        Ok(()) => host.log_info("project store ready (private table projects)"),
        Err(e) => host.log_warn(&format!(
            "project schema init failed at activate (project face degraded): {}",
            e
        )),
    }
    // 会话引擎整体下沉 P1-b（`.scratch/2026-09-23-session-engine-downsink`）：
    // 运行表建表（幂等）+ 进程启动对账（把上一进程遗留的非终态运行收敛到
    // Error 并清空 PTY 句柄——句柄是进程内存，行是历史，理由见 session 模块文档）。
    //
    // **P1-b 起失败必须阻断激活**：本域已是会话真源，建表失败 = 会话面不可用，
    // 继续激活只会让创建 / 停止 / 输入全线报「存储不可用」的半生不熟状态——
    // 显性失败让宿主把插件标记为不可用，用户路径立刻可见（不再降级镜像）。
    session::ensure_schema_via_host().map_err(|e| {
        anyhow::anyhow!(
            "session registry schema init failed at activate (session face unavailable): {e}"
        )
    })?;
    host.log_info(
        "run registry store ready (private tables runs / session_annotations / run_events / permission_audit)",
    );
    // 票 02：快捷指令域（第 4 域）建表（幂等）。与配置面同口径——失败只降级
    // 快捷指令面：配对 / 信任 / 会话 / 任务必须照常工作。迁移数据由宿主侧
    // handoff（quick_actions_migration）经互调 api 推送，不在此拉取。
    // 代码智能域（符号索引）：纯派生物，建不出来只丢大纲缓存，不阻断激活
    match code::ensure_schema_via_host() {
        Ok(()) => host.log_debug("code symbol index ready"),
        Err(e) => host.log_warn(&format!(
            "code symbol index schema init failed (outline falls back to parsing each time): {}",
            e
        )),
    }
    match quick_actions::ensure_schema_via_host() {
        Ok(()) => host.log_info("quick action store ready (private table quick_actions)"),
        Err(e) => host.log_warn(&format!(
            "quick action schema init failed at activate (quick action face degraded): {}",
            e
        )),
    }
    // 2026-09-22 认证记录下沉：认证记录域（配对设备 + 连接历史）建表（幂等）。
    // 与配置面同口径——失败只降级认证记录域：配对 / 信任 / 认证链按「无记录」
    // 降级（撤销是唯一显式拒绝信号，读取失败从宽放行），不阻断激活（D7）。
    // 存量数据由宿主侧 handoff（auth_records_migration）经互调 api 推送，不在此拉取。
    match auth_records::ensure_schema_via_host() {
        Ok(()) => host.log_info(
            "auth records store ready (private tables auth_pairings / auth_connection_history)",
        ),
        Err(e) => host.log_warn(&format!(
            "auth records schema init failed at activate (auth records face degraded): {}",
            e
        )),
    }
    // 任务域建表（幂等，六张表：task_history / task_session_mapping /
    // task_session_settings / task_queue / task_preset / task_scheduled）。
    // 与配置面同口径——失败只降级任务域：配对 / 信任 / 会话面必须照常工作
    // （D7 故障隔离，不让任务表建不出来把整个插件连带认证路径打成 Degraded）。
    match task::ensure_schema_via_host(&host) {
        Ok(()) => host.log_info(
            "task domain schema ready (task_history / task_session_mapping / \
             task_session_settings / task_queue / task_preset / task_scheduled)",
        ),
        Err(e) => host.log_warn(&format!(
            "task domain schema init failed at activate (task face degraded): {}",
            e
        )),
    }
    // 会话域通过回调驱动任务域（输入提交 / 会话结束），激活期注册避免会话
    // 反向依赖任务实现；停用阶段清理。
    session::hooks::register(
        task::state::handle_submitted_input,
        task::state::interrupt_running_tasks_on_session_end,
    );
    // Agent 池建表（幂等，一张表：agent_profiles）。池不可用只降级编排的选人面；
    // 命令缺表会显性报错，不影响会话核心。
    match agent_pool::ensure_schema() {
        Ok(()) => host.log_info("agent pool schema ready (agent_profiles)"),
        Err(e) => host.log_warn(&format!(
            "agent pool schema init failed at activate (orchestration agents degraded): {}",
            e
        )),
    }
    // 编排域建表（幂等，四张表：orchestrations / orchestration_nodes /
    // orchestration_events / orchestration_evidence）。失败只降级编排域（D7），
    // 不阻断会话核心；tick 定时器仍在下方注册，缺表会以命令错误显性暴露。
    match orchestration::ensure_schema() {
        Ok(()) => host.log_info(
            "orchestration schema ready (orchestrations / orchestration_nodes / \
             orchestration_events / orchestration_evidence)",
        ),
        Err(e) => host.log_warn(&format!(
            "orchestration schema init failed at activate (orchestration degraded): {}",
            e
        )),
    }
    Ok(())
}

/// 编排对账与两类遗留任务恢复。
pub(crate) fn activate_recovery() {
    let host = WasmHost;
    // 编排恢复对账：只标失败 / 暂停，不重发 prompt（设计不变量 10）。
    orchestration::recover_on_activate();
    // 任务域启动恢复（与下方定时域 recover_creating_jobs 互补）：上一进程遗留的
    // 运行中任务行（in_progress / asking / retrying）与未终结队列项（pending /
    // waiting / executing）所属会话已随进程销毁（会话表刚被清空、agent 进程已死），
    // 新进程里不会再有任何终态推送——不收敛就会永久悬挂：历史页长期显示「重试中」、
    // has_active_task 恒真把整个队列堵死（后续任务永不下发）、定时任务的会话回收
    // 也不再触发。放在建表之后（表不在就无从更新）、定时器注册之前。
    match task::state::recover_running_tasks_on_restart(&host) {
        Ok(r) if r.sessions > 0 => host.log_warn(&format!(
            "task recovery at activate: {} orphan session(s) converged ({} running \
             task(s) and {} queue item(s) -> interrupted)",
            r.sessions, r.tasks, r.queue_items
        )),
        Ok(_) => host.log_debug("task recovery at activate: no stale running task"),
        Err(e) => host.log_warn(&format!(
            "task recovery at activate failed (task face degraded): {}",
            e
        )),
    }
    // 票 16 启动恢复（ADR 0003）：上次进程退出前处于 creating 态的定时任务，其
    // 会话已随进程销毁、Created 事件永不到达（新进程的会话不属于该任务），
    // 直接终结避免永久卡死。放在建表之后、定时器注册之前（表不在就无从更新）。
    match task::scheduled::recover_creating_jobs(&host) {
        Ok(count) if count > 0 => host.log_warn(&format!(
            "recover_creating_jobs: {} job(s) marked failed (session lost on restart)",
            count
        )),
        Ok(_) => host.log_debug("recover_creating_jobs: no interrupted scheduled job"),
        Err(e) => host.log_warn(&format!(
            "scheduled job recovery failed at activate (scheduled face degraded): {}",
            e
        )),
    }
}

/// pty 事件订阅、统一 tick 注册与 HTTP 路由注册。
pub(crate) fn activate_runtime() -> anyhow::Result<()> {
    let host = WasmHost;
    // 票 03（会话引擎下沉）：**不再注册宿主的两条观察面**。
    //
    // 历史形态是插件在 activate 里调 `host-session.lifecycle-register` /
    // `input-register`，宿主把「会话生命周期」与「用户提交的输入行」回调回来。
    // P1-b 真源下沉后这两条通道的**生产流量已归零**：创建/终态由本插件自驱
    // （`launch::spawn_session` 先行 Creating/Created、`<owner>::pty:exit` 驱动终态），
    // 提交行重建在本域 `session::input_via_pty` 内完成——回调只剩宿主内核直连路径
    // （测试）能触发。宿主侧的注册表 / 派发点 / 内核逐帧输入修饰链随票 03 一并删除，
    // 留着「代码在、永远不触发」正是下一处断链的种子。
    //
    // 导出面（`events.on-session-lifecycle` / `events.on-input-submitted` /
    // `terminal-hooks`）在 WIT 里**只登记不动**：interface 级删除与 ABI bump
    // 统一在票 10 定稿（契约硬约束只 bump 一次）。

    // 会话引擎下沉 P1-b：订阅本属主私有 PTY 退出事件（`<owner>::pty:exit`）——
    // 会话终态（自然退出 / kill）由该事件驱动（见 `session::on_pty_exit`）。
    // **失败必须阻断激活**：订阅不到 = 会话终态收尾失效（会话永久卡 Running
    // / Stopping，任务域同步卡 in_progress）——这是真源能力，不是可降级面。
    host.bus_subscribe(&wasmnest_plugin_api::host::pty_event_topic(
        wasmnest_plugin_api::host::PTY_EXIT,
        SessionPlugin::ID,
    ))
    .map_err(|e| anyhow::anyhow!("pty exit subscription failed (session lifecycle driver): {e}"))?;
    host.log_info("pty exit event subscribed (session lifecycle driver)");

    // P2：订阅输出可用通知（`<owner>::pty:output`，宿主限频唤醒）——把「空闲期
    // 新输出到达」的感知延迟从轮询档位（250 ms）压到毫秒级。它是**加速器而非真源**
    // （通知可被限频合并 / 队列满丢弃），前端轮询 + resync 仍是唯一正确性兜底，
    // 故订阅失败只降级为「退回纯轮询」，不阻断激活（与上方 pty:exit 的强弱档不同）。
    match host.bus_subscribe(&wasmnest_plugin_api::host::pty_event_topic(
        wasmnest_plugin_api::host::PTY_OUTPUT,
        SessionPlugin::ID,
    )) {
        Ok(()) => host.log_info(
            "pty output notify subscribed (rate-limited wakeup; polling remains fallback)",
        ),
        Err(e) => host.log_warn(&format!(
            "pty output notify subscription failed (falls back to polling): {e}"
        )),
    }

    // 票 04：订阅 WS 终端连接的断开事件（`<owner>::ws:client-disconnect`）——
    // 摘除该连接的终端订阅态。**失败必须阻断激活**：订不到 = 断开后订阅
    // 状态残留（幽灵订阅继续 drain 已断开的客户端，发送失败刷屏）。
    host.bus_subscribe(&wasmnest_plugin_api::host::ws::ws_event_topic(
        wasmnest_plugin_api::host::ws::WS_CLIENT_DISCONNECT,
        SessionPlugin::ID,
    ))
    .map_err(|e| {
        anyhow::anyhow!("ws client-disconnect subscription failed (ws terminal cleanup): {e}")
    })?;
    host.log_info("ws client-disconnect event subscribed (ws terminal cleanup)");

    // 票 07：订阅 WS 端点连接接入事件（`<owner>::ws:client-connect`）——
    // 设备派生事件（emit `device:connected`）与认证记录 touch 由本插件自驱
    // （连接身份经 `connection-context` 脱敏解析，凭据不出宿主）。
    // **失败必须阻断激活**：订不到 = 设备事件缺失（前端在线提示与认证记录
    // last_seen / connect_count 停滞）——这是真源能力，不是可降级面。
    host.bus_subscribe(&wasmnest_plugin_api::host::ws::ws_event_topic(
        wasmnest_plugin_api::host::ws::WS_CLIENT_CONNECT,
        SessionPlugin::ID,
    ))
    .map_err(|e| {
        anyhow::anyhow!("ws client-connect subscription failed (device derivation): {e}")
    })?;
    host.log_info("ws client-connect event subscribed (device derivation & auth records)");

    // 宿主对同一插件只保留一个定时器，重复注册会中止旧句柄。任务域与编排域
    // 各自注册会互相顶掉，故统一注册一次 `bedcode.tick`：回调内按域独立执行，
    // 单域失败只降级本域，不中断另一域与终端兜底 drain。
    match host.timer_register(tick::TICK_INTERVAL_SECS, tick::TICK_COMMAND) {
        Ok(()) => {
            tick::set_timer_ready(true);
            host.log_info(&format!(
                "unified tick timer registered: interval={}s",
                tick::TICK_INTERVAL_SECS
            ));
        }
        Err(e) => {
            tick::set_timer_ready(false);
            host.log_warn(&format!(
                "unified tick timer registration failed (task, orchestration and voice schedulers degraded): {}",
                e
            ));
        }
    }

    // ABI v29（HTTP 路由代码注册下沉）：activate 期注册自身全部 HTTP 路由
    // （业务别名 + 任务域内部路径 + sessions REST + terminal-bg）。
    // 单条失败只 warn（该路由 404 可见，不把整个插件打成 Error——D7 故障隔离）。
    // issue #6 切换：认证七端点已随中心迁出（由 `com.wasmnest.auth-center`
    // 注册 `/api/auth/*`）；本插件不再登记任何认证路由，也不再注册认证中心。
    http_routes::register_all(&host);
    Ok(())
}

/// Agent Hub、relay 迁移与 WAN 注册；失败降级。
pub(crate) fn activate_hub_and_relay() {
    let host = WasmHost;
    // Agent 管理域（原 agent-hub 并入）激活：授权/建表失败不阻断整体激活
    // （会话核心域独立可用），错误留痕 fail-visible。
    if let Err(e) = hub::activate(&host) {
        host.log_error(&format!(
            "agent hub activate failed (agent management degraded): {e}"
        ));
    }
    // ACP 结构化运行对账：sidecar 心跳新鲜则继续（热重载），否则显性中断。
    // 放在 hub activate 之后是因为探针需要插件数据目录与 Agent CLI 安装事实。
    crate::run::acp::reconcile_via_host();

    // T18：把本地 relay 配置迁移到网络配置中心（中心已有值则不覆盖）。
    // **失败不阻断激活**：迁移只是补空，失败时本地键仍是可用的缓存；结果写入
    // `network.relay.migration`，设置页据此显性提示「需重新导入」。
    match relay_center::migrate_on_activate() {
        Ok(status) => {
            let state = status
                .get("state")
                .and_then(|v| v.as_str())
                .unwrap_or("unknown");
            if state == "failed" {
                host.log_warn(&format!(
                    "relay config migration to net-config failed (local cache retained): {status}"
                ));
            } else if state != "none" {
                host.log_info(&format!("relay config migration to net-config: {state}"));
            }
        }
        Err(e) => host.log_warn(&format!(
            "relay config migration skipped (net-config centre unavailable): {e}"
        )),
    }

    // T18：把本业务自注册进网络配置中心的 WAN 注册表（缺则建、有则不覆盖）。
    // **失败不阻断激活**：注册只是登记外网接入意图，失败留痕、下次 activate 重试；
    // 成功是终态（记入 KV），不重复发起互调。
    match relay_center::register_wan_on_activate() {
        Ok(status) => {
            let state = status
                .get("state")
                .and_then(|v| v.as_str())
                .unwrap_or("unknown");
            if state == "failed" {
                host.log_warn(&format!(
                    "wan registry self-registration failed (will retry): {status}"
                ));
            } else {
                host.log_info(&format!("wan registry self-registration: {state}"));
            }
        }
        Err(e) => host.log_warn(&format!(
            "wan registry self-registration skipped (net-config centre unavailable): {e}"
        )),
    }
}
