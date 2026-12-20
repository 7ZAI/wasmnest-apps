//! manifest 与 crate 常量的身份一致性、声明面与内部命令白名单。

use crate::*;
use wasmnest_plugin_api::wasm::WasmPlugin;

/// manifest 与 crate 常量的身份一致性：id / rustLibrary 任一处改名而另一处
/// 未跟，宿主加载即按目录绑定校验失败——在单测阶段先撞红
#[test]
fn manifest_identity_matches_plugin_constants() {
    let manifest = SessionPlugin::manifest();
    assert_eq!(manifest.id, SessionPlugin::ID);
    assert_eq!(manifest.id, "com.wasmnest.bedcode");
    assert_eq!(manifest.rust_library, "bedcode_plugin_terminal_session");
    assert_eq!(env!("CARGO_PKG_NAME"), "bedcode-plugin-terminal-session");
}

/// 能力面声明只随已落地语义增长：票 05 = pairing 八项 + trust 两项 + consent 一项；
/// 票 08 = config 三项（配置真源私有库）；票 09 = session-create（创建编排）；
/// 票 10 = 会话动作四项 + 配置面只读化（v22，`session:config` 权限随写原语退役）；
/// 票 11 = annotate（注解槽写面）+ devices-connect-list（设备派生视图）；
/// 会话下沉票 04 = `connection:read`（连接清单换独立原语 `host-connection` 的判据位）。
/// 权限 = `auth`（host-auth 密钥托管 + 记录面）+ `peer`（consent 取可信集 /
/// trust peer 段）+ `storage`（票 08 私有库）+ `session:read`（配置读取面 + 会话
/// 记录）+ `session:write`（创建与动作原语）。未经评审不得预声明（D2 权限
/// 与能力映射一对一对应）
#[test]
fn declares_only_landed_domain_surface() {
    let manifest = SessionPlugin::manifest();
    assert_eq!(
        manifest.permissions,
        vec![
            // Agent 管理域（原 agent-hub 并入）：Node 引导经 host-app
            // register-path 登记 PATH（`app:path` 原语）
            "app:path".to_string(),
            // 终端语音输入：采集已迁到 Speech 服务；本 app 不再直接调用
            // host-audio，保留该权限作为回退预留，不新增调用方。
            "audio:capture".to_string(),
            // 读面：tick 读流状态、停止时拉帧环（当前同样无调用方，保留预留）
            "audio:io".to_string(),
            "auth".to_string(),
            // 票 15 任务域按 D2 能力映射补的权限位：
            // `fs:read` / `fs:write`（Agent 集成写项目 hook）、
            // `terminal:input`（终端窗口键盘输入；v27 起经本插件自有命令通道
            // `session.input` 写入，宿主那条导流命令已注销）、
            // `broadcast`（任务/模式/队列状态广播）、
            // `timer:schedule`（队列延迟 clear 与静默超时的周期驱动）
            // **v27（票 10）退役两位**：`session:write`（宿主会话写原语随
            // `host-session` 整 interface 删除）与 `terminal:observe`
            // （提交输入行观察面，注册表/派发点在票 03 已删）。
            "broadcast".to_string(),
            // NSH 前端迁移：复制走宿主 host.clipboard_write（应用不再持有
            // navigator.clipboard），该原语由 clipboard:write 权限门控
            "clipboard:write".to_string(),
            // 票 04：在册连接清单从 `host-session.connections-list` 迁独立原语
            // `host-connection.connections-list`，权限判据同步换挂 `connection:read`
            // （审计单值化：谁能读连接清单只由本位回答，`session:read` 不再代答）
            "connection:read".to_string(),
            // Agent 管理域（原 agent-hub 并入）：工作目录/用量来源目录/技能
            // 本地导入的系统目录选取对话框
            "fs:pick".to_string(),
            "fs:read".to_string(),
            "fs:write".to_string(),
            // ABI v29（HTTP 路由代码注册下沉）：host-http 服务端域
            // register-endpoint / unregister-endpoint（动态路由注册，与前端面
            // `http.registerEndpoint` 同权限位）
            "network:http".to_string(),
            "peer".to_string(),
            // 票 03：文件浏览域 git diff 经 host-process run-sync（同步执行并
            // 捕获输出；与 process:run 同信任域——执行任意命令，声明即信任）
            "process:run".to_string(),
            // 票 08：`session:read`（config-list 精简列表 + get 全量行）——
            // v22 起配置面只读，`session:config` 权限已随写原语退役；
            // 读取面是迁移读 legacy 主库的唯一通道
            // 会话引擎下沉 P1-b：业务会话改走 host-pty 原语——
            // `pty:spawn`（spawn/kill，高风险面）+ `pty:io`（write/resize/
            // ring_fetch/is_running 数据面），会话真源切换的必要能力
            // 排序形态 = manifest-gen 的 `[...permissions].sort()`（ASCII 升序，
            // pty:io < pty:spawn）：本 pin 读的是构建链归一后的清单，非手改顺序
            "pty:io".to_string(),
            "pty:spawn".to_string(),
            "session:read".to_string(),
            // 票 08：host-plugin-database（配置真源私有库）
            "storage".to_string(),
            // 票 21（v20 host-task）：`task:run` ——git 域 diff_file_tree 三路只读
            // 命令改走 execute-batch 并行（池线程真并发，替代 run-sync 串行）
            "task:run".to_string(),
            "terminal:input".to_string(),
            "timer:schedule".to_string(),
            // T06/T07（内网穿透）：`tunnel:serve` = host-tunnel 的
            // expose / unexpose / issue-pairing-ticket（本端是服务端）；
            // `tunnel:connect` 不声明——桌面不拨号，声明即越权。
            "tunnel:serve".to_string(),
            // 票 17：任务队列弹窗的终端工具栏入口（`ui.registerTerminalToolbarItem`
            // 与 `ui.registerInputExtension` 同权限门），纯前端贡献面
            // 会话引擎下沉 P1-b：`pty:spawn`/`pty:io` 按词汇表 apiMap 归位
            // （manifest-gen RUST_PERMISSION_RULES 与 apiMap 逐字对应）
            // 清单顺序 = manifest-gen 的 ASCII 升序口径（release 构建会重排）
            "ui:input".to_string(),
            "ui:settings".to_string(),
            "ui:sidebar".to_string(),
            // NSH 前端迁移：版本检查走宿主 app.update.check，该原语由
            // updates:check 权限门控
            "updates:check".to_string(),
            // 符号大纲解析搬进内嵌 worker：`worker:run` 管「占用宿主线程资源」
            // 这件事本身（submit / cancel 同门）。worker 本体是本插件的私属子资源
            // （manifest `workers` 块 + 包内 `worker/` 目录），零宿主 import，
            // 故没有第二道域权限门。
            "worker:run".to_string(),
            // 票 09b：`ws:server` ——声明端点 `session-control` 的 events-ws
            // 回包经 host-websocket send-text-to-client（服务端域判据位）
            "ws:server".to_string(),
        ],
        "spec D2 权限表：认证 auth/peer + 进程 process:run（票 03 git）+ 会话 \
             session:read/session:config/session:write + storage + ui:input/ui:sidebar/ui:settings\
             + ws:server（票 09b）+ network:http（ABI v29 动态路由注册）\
             + audio:capture（终端语音输入采集）\
             + audio:io（采集状态与帧环读取）"
    );
    // 能力域自报的权限集合必须与 manifest 逐位一致：少一位会让对应原语被门禁拒绝。
    let audio_permissions: Vec<&str> = manifest
        .permissions
        .iter()
        .filter(|permission| permission.starts_with("audio:"))
        .map(String::as_str)
        .collect();
    assert_eq!(
        audio_permissions,
        vec!["audio:capture", "audio:io"],
        "audio 权限保留为终端语音输入的预留位；采集已由 Speech 服务承担"
    );
    let mut expected = SessionApiDispatcher::API_NAMES
        .iter()
        .map(|s| s.to_string())
        .collect::<Vec<_>>();
    expected.sort();
    let mut actual = manifest.api.clone();
    actual.sort();
    assert_eq!(actual, expected, "manifest api 必须与 trait 声明一致");
    assert_eq!(
        manifest.api.len(),
        34,
        "pairing 八项 + trust 两项（list/revoke）+ consent 一项（decide）+ config 三项 + \
             session-create 一项（票 09）+ 会话动作四项（票 10 restart/remove/rename/resize）\
             + 票 11 annotate + devices-connect-list 两项 + 票 02 quick-actions-import 一项 + \
             2026-09-22 认证记录下沉五项（auth-records-import / devices-list / history-list / \
             connection-touch / connection-close）+ 会话引擎下沉 P1 登记域读取面两项 \
             （session-list / session-get）+ P1-b 停止/输入两项（session-close / session-input）\
             + 票 08 历史快照一项（session-history，websocket 业务下沉）\
             + 票 09b WS 会话控制词表分派一项（session-ws-control）\
             + v32 认证中心组合式出口一项（auth-grant，ADR 0031：宿主 \
             `auth-method-invoke` 零解析窄转发到它，未声明即被互调门禁整片拒）"
    );
}

/// 统一 tick 的命令名是宿主回调契约，改名必须同步升级路径与回归断言。
#[test]
fn unified_tick_command_name_is_stable() {
    assert_eq!(tick::TICK_COMMAND, "bedcode.tick");
}
