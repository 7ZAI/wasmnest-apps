//! 网络配置中心（`com.wasmnest.net-config`）消费面 —— relay 地址去重（T21 收尾）
//!
//! T18 起 relay 地址的**真源**是「内网穿透」配置中心（`servers/net-config`）；本插件
//! 的 settings KV `relayAddrs` 降级为**本地缓存**（中心不可用时兜底，与 BedCode
//! `relay_center` 同口径）。
//!
//! ## 为什么在插件后端读
//!
//! 宿主给应用前端的命令白名单里没有跨插件调用原语（`host-api-call` 只在 wasm
//! guest 侧可用），所以「业务取中心配置」只能由业务后端转发。本模块是**薄读取
//! 层 + 一条激活期自注册写入口**：读只调中心的只读 api `relay-config`，注册调
//! `wan-register`（缺则建、有则不覆盖），不代任何业务 `expose` / `connect`，
//! 也不写中心的 relay 地址等全局配置。
//!
//! ## 失败语义（fail-visible）
//!
//! - 中心明确「未配置」（`configured:false`）→ 空地址 = 仅 LAN，**不**回落到本地
//!   缓存（用户可能是主动清空的，复活旧值等于静默撤销）；
//! - 中心不可用（超时 / 未登记 / 被禁用 / 载荷损坏）→ 用本地缓存，并把中心错误
//!   带出，由界面显性提示；
//! - 移动端没有配置中心（`net-config` 只有桌面端；移动宿主的 `host-api-call` 是
//!   显性 unsupported 桩）→ 直接用本地缓存，不报错。
//!
//! 测试策略：纯解析 / 降级编排经 [`RelayCenter`] 注入假实现 native 直测；wasm
//! 侧真正的互调闭环由构建期 `#[plugin_api]` 的 manifest 比对 + 宿主测试覆盖。
//!
//! native 构建只有编排层单测在用（client / 入口是 wasm-only），故 dead_code
//! 仅在 native 放宽；wasm 侧的真正死代码仍会被 clippy 报出来。
#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

use serde_json::Value;
use wasmnest_file_transfer_core::settings::normalize_relay_addrs;

use crate::platform::Platform;

/// 网络配置中心插件 id（仅 wasm 端使用）
#[cfg(target_arch = "wasm32")]
pub(crate) const NET_CONFIG_ID: &str = "com.wasmnest.net-config";

/// 单次互调超时（毫秒）：读面在人机交互窗口内
#[cfg(target_arch = "wasm32")]
const CALL_TIMEOUT_MS: u64 = 5_000;

#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::HostBus;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::plugin_api;

/// 消费方镜像（判据 `trait ⊆ manifest`：只声明真正调用的两条）
///
/// 仅 wasm 目标声明：native（cargo test）不消费 client，跳过宏展开。
#[cfg(target_arch = "wasm32")]
#[plugin_api(manifest = "../../../../servers/net-config/desktop/plugin.json")]
#[allow(dead_code)]
pub(crate) trait NetConfigApi {
    #[api("relay-config")]
    fn relay_config() -> Result<Value, String>;

    /// 把本业务自注册进中心 WAN 注册表 → `{registered, reason?, entry}`
    ///
    /// 参数与中心 `wan-register` 一致：只登记自身，`note` 留空由中心写缺省值。
    #[api("wan-register")]
    fn wan_register(plugin_id: String, note: Option<String>) -> Result<Value, String>;
}

/// 中心 relay 配置读面（native 单测注入假实现）
pub(crate) trait RelayCenter {
    fn relay_config(&self) -> Result<Value, String>;
}

/// 把本业务自注册进中心 WAN 注册表（激活期 best-effort，幂等）。
///
/// 注册语义 = 缺则建、有则不覆盖：中心只在条目缺失时写入（缺省允许），用户已显式
/// 开关过的业务不会被重注册撤销。桌面宿主有配置中心，注册生效；移动宿主没有中心
/// （互调是显性 unsupported 桩），直接跳过——移动端不消费这张注册表，跳过不影响
/// 任何功能。注册失败只留痕，由调用方决定提示，不翻成激活失败。
#[cfg(target_arch = "wasm32")]
pub(crate) fn register_wan(platform: Platform) -> Result<Value, String> {
    if !matches!(platform, Platform::Desktop) {
        return Ok(serde_json::json!({ "registered": false, "reason": "no-centre" }));
    }
    NetConfigApiClient::new(NET_CONFIG_ID)
        .with_timeout(CALL_TIMEOUT_MS)
        .wan_register(crate::peer::PLUGIN_ID.to_string(), None)
        .map_err(|e| e.to_string())
}

#[cfg(not(target_arch = "wasm32"))]
pub(crate) fn register_wan(_platform: Platform) -> Result<Value, String> {
    Err("net-config centre unavailable outside wasm runtime".to_string())
}

/// wasm 真实现：宏生成 client 直连配置中心
#[cfg(target_arch = "wasm32")]
pub(crate) struct WasmRelayCenter;

#[cfg(target_arch = "wasm32")]
impl RelayCenter for WasmRelayCenter {
    fn relay_config(&self) -> Result<Value, String> {
        NetConfigApiClient::new(NET_CONFIG_ID)
            .with_timeout(CALL_TIMEOUT_MS)
            .relay_config()
            .map_err(|e| e.to_string())
    }
}

/// 地址来源（界面据此区分「中心已配置」与「降级用缓存 / 导入」）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum RelaySource {
    Center,
    Cache,
    /// 邀请导入的地址（`relay_origin = invite`）：中心明确未配置时允许生效
    Invite,
    /// 扫码导入穿透配置分享（`relay_origin = qr`）
    Qr,
    /// 内网连接成功后从已配对设备同步获取（`relay_origin = sync`）
    Sync,
}

impl RelaySource {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            Self::Center => "center",
            Self::Cache => "cache",
            Self::Invite => "invite",
            Self::Qr => "qr",
            Self::Sync => "sync",
        }
    }
}

/// `relay_origin` → 缓存来源（空 / 未知 = 手动缓存）。
///
/// 判定与核内 `normalize_relay_origin` 的合法值同口径：未知值不猜成导入，
/// 一律按手动缓存处理（写入口已拒绝未知来源，这里只防旧数据）。
pub(crate) fn origin_source(origin: &str) -> Option<RelaySource> {
    match origin.trim() {
        "invite" => Some(RelaySource::Invite),
        "qr" => Some(RelaySource::Qr),
        "sync" => Some(RelaySource::Sync),
        _ => None,
    }
}

/// 解析后的 relay 视图
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RelayView {
    /// 生效地址（来源见 `source`；空 = 仅内网）
    pub addrs: Vec<String>,
    pub source: RelaySource,
    /// 读取 / 解析中心的错误（仅降级时非空；不吞，交界面展示）
    pub error: Option<String>,
}

impl RelayView {
    /// 仅用本机缓存（移动端 / native 测试）
    pub(crate) fn from_cache(cache: &[String], error: Option<String>) -> Self {
        Self {
            addrs: cache.to_vec(),
            source: RelaySource::Cache,
            error,
        }
    }

    /// 导入来源（邀请 / 扫码 / 内网同步）：用户显式动作，来源与手动缓存区分开
    fn from_source(cache: &[String], source: RelaySource, error: Option<String>) -> Self {
        Self {
            addrs: cache.to_vec(),
            source,
            error,
        }
    }
}

/// 解析中心只读 api 回执：`{configured, config: {relayAddrs: [...]} | null}`。
///
/// 地址再过一遍核内 `normalize_relay_addrs`（形状 / 去重 / 禁 `/p2p-circuit`）：
/// 中心导入时已校验，但存储可能被旧版本或手工改坏——坏值整批拒绝并点名，
/// 不静默丢单条。
pub(crate) fn parse_center_relay(view: &Value) -> Result<Vec<String>, String> {
    let configured = view
        .get("configured")
        .and_then(Value::as_bool)
        .ok_or_else(|| "relay-config: missing boolean `configured`".to_string())?;
    if !configured {
        return Ok(Vec::new());
    }
    let raw = view
        .get("config")
        .and_then(|c| c.get("relayAddrs"))
        .and_then(Value::as_array)
        .ok_or_else(|| "relay-config: configured but `config.relayAddrs` missing".to_string())?;
    let mut addrs = Vec::with_capacity(raw.len());
    for item in raw {
        let addr = item
            .as_str()
            .ok_or_else(|| "relay-config: `relayAddrs` contains non-string".to_string())?;
        addrs.push(addr.to_string());
    }
    normalize_relay_addrs(&addrs)
}

/// 中心优先、缓存兜底。中心「明确未配置」= 空（不复活手动缓存）。
///
/// 例外是导入来源（`invite` / `qr` / `sync`）：都是显式用户动作（扫码 / 按邀请
/// 加入 / 已配对设备同步），中心为空 / 不可用时允许使用其缓存地址。中心已配置
/// 时仍中心优先——冲突留给界面提示，不在这里静默覆盖。
pub(crate) fn resolve(center: &dyn RelayCenter, cache: &[String], origin: &str) -> RelayView {
    // 导入来源只在「确实有导入缓存」时生效；空缓存仍按「中心为空 = 仅内网」
    let imported = origin_source(origin).filter(|_| !cache.is_empty());
    match center.relay_config().and_then(|v| parse_center_relay(&v)) {
        Ok(addrs) if !addrs.is_empty() => RelayView {
            addrs,
            source: RelaySource::Center,
            error: None,
        },
        // 中心明确未配置（或配置为空表）：导入缓存可以生效，手动缓存不复活
        Ok(_) => match imported {
            Some(source) => RelayView::from_source(cache, source, None),
            None => RelayView {
                addrs: Vec::new(),
                source: RelaySource::Center,
                error: None,
            },
        },
        Err(e) => RelayView::from_source(cache, imported.unwrap_or(RelaySource::Cache), Some(e)),
    }
}

/// 按端解析生效 relay 地址：桌面读中心（失败回退缓存），移动直接用本地缓存。
///
/// 单产物双端共用：`activate` 与 `get-my-device` 都经这里，避免两处口径漂移。
pub(crate) fn effective(platform: Platform, cache: &[String], origin: &str) -> RelayView {
    match platform {
        Platform::Desktop => center_relay_view(cache, origin),
        // 移动端没有配置中心：导入来源只影响提示 / 溯源，地址直接用本地缓存
        Platform::Mobile if !cache.is_empty() => RelayView::from_source(
            cache,
            origin_source(origin).unwrap_or(RelaySource::Cache),
            None,
        ),
        Platform::Mobile => RelayView::from_cache(cache, None),
    }
}

/// 桌面：中心优先、缓存兜底。native 构建（cargo test）不触达互调，只用缓存。
#[cfg(target_arch = "wasm32")]
fn center_relay_view(cache: &[String], origin: &str) -> RelayView {
    resolve(&WasmRelayCenter, cache, origin)
}

#[cfg(not(target_arch = "wasm32"))]
fn center_relay_view(cache: &[String], origin: &str) -> RelayView {
    if cache.is_empty() {
        return RelayView::from_cache(cache, None);
    }
    RelayView::from_source(
        cache,
        origin_source(origin).unwrap_or(RelaySource::Cache),
        None,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    struct Fake(Result<Value, String>);

    impl RelayCenter for Fake {
        fn relay_config(&self) -> Result<Value, String> {
            self.0.clone()
        }
    }

    fn relay_addr() -> &'static str {
        "/ip4/203.0.113.9/tcp/4001/p2p/12D3KooWRelay"
    }

    #[test]
    fn parse_accepts_configured_payload() {
        let view = json!({
            "configured": true,
            "config": { "relayAddrs": [relay_addr()] }
        });
        assert_eq!(parse_center_relay(&view).unwrap(), vec![relay_addr()]);
    }

    #[test]
    fn parse_treats_explicitly_unconfigured_as_empty() {
        let view = json!({ "configured": false, "config": null });
        assert_eq!(parse_center_relay(&view).unwrap(), Vec::<String>::new());
    }

    #[test]
    fn parse_rejects_missing_flag_and_missing_addrs() {
        assert!(parse_center_relay(&json!({})).is_err());
        assert!(parse_center_relay(&json!({ "configured": true, "config": {} })).is_err());
        assert!(parse_center_relay(
            &json!({ "configured": true, "config": { "relayAddrs": [1] } })
        )
        .is_err());
    }

    #[test]
    fn parse_rejects_corrupt_addresses() {
        // 带 /p2p-circuit 的是拨号目标，不是中继端点——整批拒绝
        let view = json!({
            "configured": true,
            "config": { "relayAddrs": [format!("{}/p2p-circuit/p2p/abc", relay_addr())] }
        });
        assert!(parse_center_relay(&view).is_err());
    }

    #[test]
    fn resolve_prefers_center_and_ignores_cache() {
        let center = Fake(Ok(json!({
            "configured": true,
            "config": { "relayAddrs": [relay_addr()] }
        })));
        let view = resolve(
            &center,
            &["/ip4/198.51.100.7/tcp/4001/p2p/old".to_string()],
            "",
        );
        assert_eq!(view.source, RelaySource::Center);
        assert_eq!(view.addrs, vec![relay_addr()]);
        assert!(view.error.is_none());
    }

    #[test]
    fn resolve_does_not_resurrect_manual_cache_when_center_is_empty() {
        let center = Fake(Ok(json!({ "configured": false, "config": null })));
        let view = resolve(&center, &[relay_addr().to_string()], "");
        assert_eq!(view.source, RelaySource::Center);
        assert!(view.addrs.is_empty());
        assert!(view.error.is_none());
    }

    #[test]
    fn resolve_uses_invite_cache_when_center_is_empty() {
        let center = Fake(Ok(json!({ "configured": false, "config": null })));
        let view = resolve(&center, &[relay_addr().to_string()], "invite");
        assert_eq!(view.source, RelaySource::Invite);
        assert_eq!(view.addrs, vec![relay_addr()]);
        assert!(view.error.is_none());
    }

    #[test]
    fn resolve_marks_qr_and_sync_imports() {
        let center = Fake(Ok(json!({ "configured": false, "config": null })));
        for (origin, expected) in [("qr", RelaySource::Qr), ("sync", RelaySource::Sync)] {
            let view = resolve(&center, &[relay_addr().to_string()], origin);
            assert_eq!(view.source, expected, "origin={origin}");
            assert_eq!(view.addrs, vec![relay_addr()]);
            assert!(view.error.is_none());
        }
    }

    #[test]
    fn resolve_unknown_origin_falls_back_to_manual_cache_semantics() {
        // 旧数据 / 手工写入的未知 origin：不当成导入来源（不复活缓存）
        let center = Fake(Ok(json!({ "configured": false, "config": null })));
        let view = resolve(&center, &[relay_addr().to_string()], "legacy");
        assert_eq!(view.source, RelaySource::Center);
        assert!(view.addrs.is_empty());

        // 中心不可用时按手动缓存兜底（来源 cache，不冒充导入）
        let broken = Fake(Err("api-call: timeout".to_string()));
        let view = resolve(&broken, &[relay_addr().to_string()], "legacy");
        assert_eq!(view.source, RelaySource::Cache);
    }

    #[test]
    fn resolve_keeps_center_over_invite_cache() {
        let center = Fake(Ok(
            json!({ "configured": true, "config": { "relayAddrs": [relay_addr()] } }),
        ));
        let view = resolve(
            &center,
            &["/ip4/198.51.100.7/tcp/4001/p2p/invite".to_string()],
            "invite",
        );
        assert_eq!(view.source, RelaySource::Center);
        assert_eq!(view.addrs, vec![relay_addr()]);
        assert!(view.error.is_none());
    }

    #[test]
    fn resolve_invite_with_empty_cache_falls_back_to_center_semantics() {
        let center = Fake(Ok(json!({ "configured": false, "config": null })));
        let view = resolve(&center, &[], "invite");
        assert_eq!(view.source, RelaySource::Center);
        assert!(view.addrs.is_empty());
        assert!(view.error.is_none());
    }

    #[test]
    fn resolve_falls_back_to_cache_on_center_failure() {
        let center = Fake(Err("api-call: timeout".to_string()));
        let view = resolve(&center, &[relay_addr().to_string()], "");
        assert_eq!(view.source, RelaySource::Cache);
        assert_eq!(view.addrs, vec![relay_addr()]);
        assert_eq!(view.error.as_deref(), Some("api-call: timeout"));
    }

    #[test]
    fn resolve_marks_invite_cache_with_center_error_on_failure() {
        let center = Fake(Err("api-call: timeout".to_string()));
        let view = resolve(&center, &[relay_addr().to_string()], "invite");
        assert_eq!(view.source, RelaySource::Invite);
        assert_eq!(view.addrs, vec![relay_addr()]);
        assert_eq!(view.error.as_deref(), Some("api-call: timeout"));
    }

    #[test]
    fn resolve_falls_back_when_center_payload_is_corrupt() {
        let center = Fake(Ok(
            json!({ "configured": true, "config": { "relayAddrs": "x" } }),
        ));
        let view = resolve(&center, &[relay_addr().to_string()], "");
        assert_eq!(view.source, RelaySource::Cache);
        assert_eq!(view.addrs, vec![relay_addr()]);
        assert!(view.error.is_some());
    }
}
