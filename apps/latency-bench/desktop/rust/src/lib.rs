//! Latency Bench Plugin (WASM, wasm32-wasip3)
//!
//! 前端全环时延测量仪：`bench.noop` 空进空出（命令分发地板），`bench.echo`
//! 携带任意大小 payload 回显——`ack` 模式只回元数据（下行小载荷），`full`
//! 模式原样回显（下行同体积）。供 GUI E2E 测「点击 → wasm(rust) 命令执行 →
//! 返回前端 → 渲染完成」的完整耗时随参数体积的缩放。
//!
//! 不访问任何宿主能力（manifest 无权限声明）；payload 由前端按测量档构造，
//! 本插件只做模式校验与完整性元数据（长度 + FNV-1a 64 校验），让 E2E 能断言
//! 回环没有丢字节。测量语义上不做任何「优化」：收到什么算什么，处理路径
//! 恒定（序列化进 → 校验 → 序列化出）。

use wasmnest_plugin_api::host::HostLog;
use wasmnest_plugin_api::types::PluginManifest;
use wasmnest_plugin_api::{WasmHost, WasmPlugin};

const PLUGIN_ID: &str = "com.wasmnest.latency-bench";

struct LatencyBenchPlugin;

/// `bench.echo` 入参
#[derive(serde::Deserialize)]
struct EchoRequest {
    /// 回显模式（非法值在反序列化层显性报错，不用 bool 参数）
    mode: EchoMode,
    /// 回显载荷（前端按测量档构造；字节口径 = UTF-8 字节数）
    payload: String,
}

/// 回显模式：`ack` 只回元数据（下行小载荷）；`full` 原样回显（下行同体积）
#[derive(serde::Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
enum EchoMode {
    Ack,
    Full,
}

/// FNV-1a 64（无第三方依赖的传输完整性校验；前端不重算，只对比长度）
fn fnv1a64(data: &str) -> u64 {
    // FNV-1a 64 位标准偏移基与素数
    const OFFSET_BASIS: u64 = 0xcbf2_9ce4_8422_2325;
    const PRIME: u64 = 0x0000_0100_0000_01b3;
    let mut hash = OFFSET_BASIS;
    for byte in data.as_bytes() {
        hash ^= u64::from(*byte);
        hash = hash.wrapping_mul(PRIME);
    }
    hash
}

impl WasmPlugin for LatencyBenchPlugin {
    const ID: &'static str = PLUGIN_ID;

    fn manifest() -> PluginManifest {
        serde_json::from_str(include_str!("../../plugin.json"))
            .expect("plugin.json must be valid PluginManifest")
    }

    fn activate() -> anyhow::Result<()> {
        WasmHost.log_info("Latency bench activated (noop/echo, no host capabilities)");
        Ok(())
    }

    fn deactivate() -> anyhow::Result<()> {
        WasmHost.log_info("Latency bench deactivated");
        Ok(())
    }

    /// # Errors
    /// 未知命令 / 入参形状不符时返回 `Err`（fail-visible：静默降级会把
    /// 「命令面坏了」伪装成「测量正常」）。
    fn invoke_command(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
        match name {
            "bench.noop" => Ok(serde_json::json!({ "ok": true })),
            "bench.echo" => {
                let request: EchoRequest = serde_json::from_value(args)
                    .map_err(|e| anyhow::anyhow!("bench.echo expects {{mode, payload}}: {e}"))?;
                let EchoRequest { mode, payload } = request;
                let len = payload.len();
                let hash = fnv1a64(&payload);
                match mode {
                    EchoMode::Ack => Ok(serde_json::json!({
                        "mode": "ack", "len": len, "hash": hash,
                    })),
                    EchoMode::Full => Ok(serde_json::json!({
                        "mode": "full", "len": len, "hash": hash, "payload": payload,
                    })),
                }
            }
            _ => Err(anyhow::anyhow!("Unknown command: {name}")),
        }
    }
}

wasmnest_plugin_api::wasm_entry!(LatencyBenchPlugin);

#[cfg(test)]
mod tests {
    use super::*;

    /// noop 恒成功且形状恒定（分发地板的基线语义）
    #[test]
    fn noop_returns_ok_object() {
        let out = LatencyBenchPlugin::invoke_command("bench.noop", serde_json::json!({}))
            .expect("noop 必须成功");
        assert_eq!(out, serde_json::json!({ "ok": true }));
    }

    /// ack 模式回元数据：长度与校验对得上，且不携带载荷本体
    #[test]
    fn echo_ack_returns_metadata_without_payload() {
        let out = LatencyBenchPlugin::invoke_command(
            "bench.echo",
            serde_json::json!({ "mode": "ack", "payload": "hello" }),
        )
        .expect("ack 必须成功");
        assert_eq!(out["mode"], "ack");
        assert_eq!(out["len"], 5);
        assert_eq!(out["hash"], fnv1a64("hello"));
        assert!(out.get("payload").is_none(), "ack 不得携带载荷本体");
    }

    /// full 模式原样回显：长度 + 校验 + 载荷三者自洽
    #[test]
    fn echo_full_roundtrips_payload() {
        let payload = "x".repeat(1024);
        let out = LatencyBenchPlugin::invoke_command(
            "bench.echo",
            serde_json::json!({ "mode": "full", "payload": payload }),
        )
        .expect("full 必须成功");
        assert_eq!(out["mode"], "full");
        assert_eq!(out["len"], 1024);
        assert_eq!(out["hash"], fnv1a64(&"x".repeat(1024)));
        assert_eq!(out["payload"], "x".repeat(1024));
    }

    /// 缺 mode / 非法 mode / 缺 payload 显性报错（不静默取默认值）
    #[test]
    fn echo_rejects_bad_shape() {
        for (args, expect) in [
            (serde_json::json!({ "payload": "x" }), "expects"),
            (
                serde_json::json!({ "mode": "nope", "payload": "x" }),
                "expects",
            ),
            (serde_json::json!({ "mode": "ack" }), "expects"),
        ] {
            let err = LatencyBenchPlugin::invoke_command("bench.echo", args)
                .expect_err("形状不符必须报错");
            assert!(err.to_string().contains(expect), "got: {err}");
        }
    }

    /// 未知命令显性报错（不静默返回空对象冒充成功）
    #[test]
    fn unknown_command_is_rejected() {
        let err = LatencyBenchPlugin::invoke_command("bench.nope", serde_json::json!({}))
            .expect_err("未知命令必须报错");
        assert!(err.to_string().contains("Unknown command"), "got: {err}");
    }
}
