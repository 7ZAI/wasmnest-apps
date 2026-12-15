//! bedcode 会话日志扫描的内嵌 worker
//!
//! 把会话 JSONL 的解析搬进一个**即用即弃**的 wasm 子资源：宿主为每个 job 起
//! 一线程一 Store，跑完即弃，线性内存在终态事件投递之前就释放。主插件因此不再
//! 被整段解析占住——插件是单实例串行执行，一次几百 MB 的日志解析挂在
//! `on_process_done` 上会连带卡住整条命令队列。
//!
//! **解析器源码不复制**：`usage_parse` 模块经 `#[path]` 直接编主插件的同一份
//! 文件，两边永不漂移。worker 只返回 [`SessionSummary`]（聚合字段，不含事件
//! 流），输出远小于 1 MiB 的 worker 上限；会话详情仍由主插件按需读盘解析。
//!
//! 契约（`worker.wit` 的 `world worker-guest`）：零宿主 import（仅 WASI），唯一
//! 导出 `run: func(input: string) -> string`，JSON in / JSON out。
//!
//! **失败通道 = trap**（该接口刻意没有 `result`）：正常返回即「本 job 成功」；
//! 输入 JSON 形状不对是主插件侧 bug，直接 trap 让宿主记成 failed，不返回一个
//! 看起来正常的空聚合。

// 共享解析器整模块编入；worker 只消费 summary 入口，其余函数/重导出在本
// crate 不可达。
#![allow(dead_code, unused_imports)]

#[path = "../../rust/src/domains/agent/hub/usage_parse/mod.rs"]
mod usage_parse;

use serde::Deserialize;
use usage_parse::{
    parse_claude_session_summary, parse_codex_session_summary, parse_pi_session_summary,
    ParsedSession, SessionSummary,
};

wit_bindgen::generate!({
    // 能力仓契约真源里的 worker world（相对 CARGO_MANIFEST_DIR，即 worker-usage/）
    path: "../../../../../wasmnest-lib/wasmnest-wasm-core/wit/worker.wit",
    world: "worker-guest",
});

/// 主插件提交的请求（`usage/scan.rs` 构造）
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    adapter: String,
    /// 会话 JSONL 全文（主插件已按 worker 输入预算限幅）
    content: String,
}

struct UsageWorker;

impl exports::wasmnest::plugin::worker::Guest for UsageWorker {
    fn run(input: String) -> String {
        // 输入不是我们的形状 = 主插件侧 bug。trap 出去比返回一份空聚合好：
        // 宿主会把它记成 failed 并带上这段消息。
        let request: Request = serde_json::from_str(&input)
            .unwrap_or_else(|e| panic!("usage worker: malformed input JSON: {e}"));

        let parsed = parse_summary(&request.adapter, &request.content);
        let summary = SessionSummary::from(&parsed);
        serde_json::to_string(&summary).expect("usage summary serialization is infallible")
    }
}

/// 按适配器分派；未知来源按 pi → claude 的顺序做与主插件同口径的 head 嗅探。
///
/// 不引入主插件的 `agents` 注册表：那里同时承载供应商读写，会把宿主 import
/// 带进 worker，而 worker 只允许 WASI。
fn parse_summary(adapter: &str, content: &str) -> ParsedSession {
    match adapter {
        "pi" => parse_pi_session_summary(content),
        "claude" => parse_claude_session_summary(content),
        "codex" => parse_codex_session_summary(content),
        _ => {
            let head: Vec<&str> = content.lines().take(64).collect();
            if head.iter().any(|l| l.contains("\"type\":\"message\"")) {
                parse_pi_session_summary(content)
            } else if head
                .iter()
                .any(|l| l.contains("\"type\":\"assistant\"") || l.contains("\"type\":\"user\""))
            {
                parse_claude_session_summary(content)
            } else {
                ParsedSession::default()
            }
        }
    }
}

export!(UsageWorker);
