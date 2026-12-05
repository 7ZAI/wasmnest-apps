//! bedcode 符号大纲的内嵌 worker
//!
//! 把主插件的符号提取（`syn` + `oxc` + `html5ever`）搬进一个**即用即弃**的 wasm 子资源：
//! 宿主为每个 job 起一线程一 Store，跑完即弃，线性内存在终态事件投递之前就释放。主插件
//! 因此不被解析占住——插件是单实例串行执行，一次 512KB Rust 解析（实测 215ms）挂在命令
//! 路径上会连带卡住整条命令队列。
//!
//! **解析器源码不复制**：`model.rs` / `parse.rs` / `parse_ts.rs` / `parse_html.rs` 经
//! `#[path]` 直接编主插件的同一份文件，两边永不漂移。`Outline` 定义也在 `model.rs` 里，
//! 主插件把本 worker 的输出原样反序列化回来。
//!
//! 契约（`worker.wit` 的 `world worker-guest`）：零宿主 import（仅 WASI），唯一导出
//! `run: func(input: string) -> string`，JSON in / JSON out。
//!
//! **失败通道 = trap**（该接口刻意没有 `result`）：正常返回即「本 job 成功」；job 级
//! 失败用 trap 表达，宿主统一归入终态 `failed` 的 `error`。业务级的「解析失败」不是
//! trap——它是**成功返回**里的一份显性状态（`supported: false` + `reason`），因为
//! 「这份文件语法不对」是正常结果，不是 worker 坏了。

// 相对 `src/`（本文件所在目录）解析，落到 `desktop/rust/src/domains/code/`
#[path = "../../rust/src/domains/code/model.rs"]
mod model;
#[path = "../../rust/src/domains/code/parse.rs"]
mod parse;
#[path = "../../rust/src/domains/code/parse_html.rs"]
mod parse_html;
#[path = "../../rust/src/domains/code/parse_ts.rs"]
mod parse_ts;

use model::{
    detect_lang, Lang, Outline, REASON_PARSE_FAILED, REASON_UNSUPPORTED_LANGUAGE,
};
use parse::ParseOutcome;

wit_bindgen::generate!({
    // 能力仓契约真源里的 worker world（相对 CARGO_MANIFEST_DIR，即 worker/）
    path: "../../../../../wasmnest-lib/wasmnest-wasm-core/wit/worker.wit",
    world: "worker-guest",
});

/// 主插件提交的请求（`code.outline` 构造）
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    /// 文件路径——只用来判语言（扩展名）与选 TS 方言，不读盘
    file_path: String,
    /// 文件全文
    source: String,
}

struct OutlineWorker;

impl exports::wasmnest::plugin::worker::Guest for OutlineWorker {
    fn run(input: String) -> String {
        // 输入不是我们的形状 = 主插件侧 bug。trap 出去比返回一个「看起来正常」的
        // 空大纲好：宿主会把它记成 failed 并带上这段消息。
        let request: Request = serde_json::from_str(&input)
            .unwrap_or_else(|e| panic!("outline worker: malformed input JSON: {e}"));

        let file_name = request
            .file_path
            .rsplit('/')
            .next()
            .unwrap_or(&request.file_path);
        let lang = detect_lang(file_name);

        // 主插件在提交前已经按语言挡过一道；这里再挡是防御——worker 是独立组件，
        // 不能假设调用方一定守约。
        if !lang.has_parser() {
            return encode(Outline::unavailable(lang, REASON_UNSUPPORTED_LANGUAGE));
        }

        let outcome = match lang {
            Lang::Rust => parse::parse_rust(&request.source),
            // TypeScript / JavaScript 的方言（TS / TSX / JSX / 模块种类）由文件扩展名决定
            Lang::Ts | Lang::Js => parse_ts::parse_ts(&request.file_path, &request.source),
            Lang::Html => parse_html::parse_html(&request.source),
            Lang::Unknown => ParseOutcome::Failed,
        };
        let outline = match outcome {
            ParseOutcome::Ok(symbols) => Outline::ready(lang, symbols),
            ParseOutcome::Failed => Outline::unavailable(lang, REASON_PARSE_FAILED),
        };
        encode(outline)
    }
}

/// 输出上限 1 MiB 由宿主在投递时把（超限 = failed），这里不自己截断。
fn encode(outline: Outline) -> String {
    // 全是自有数据，序列化不会失败；真失败就 trap（= job failed），不返回半份 JSON。
    serde_json::to_string(&outline).expect("outline serialization is infallible for owned data")
}

export!(OutlineWorker);
