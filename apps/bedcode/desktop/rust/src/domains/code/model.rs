//! 符号模型：扁平数组 + 父下标（不返回嵌套树）
//!
//! 扁平结构的理由：序列化小、前端渲染树只要「按顺序 + 深度缩进」，不必让后端
//! 和前端各自维护一套嵌套结构。`parent_index` 是同一数组里的下标，`depth` 是缩进
//! 层级——两者冗余但便宜，前端任取其一都能渲染。

use serde::{Deserialize, Serialize};

/// 单次返回的符号上限（防御异常文件把命令回执撑爆；正常工程文件远低于此）
pub const MAX_SYMBOLS: usize = 4_000;

/// 符号种类（按语言分域）：Rust 用 `impl` / `trait` / `fn` / `struct` / `enum` / `mod`，
/// TypeScript / JavaScript 用 `class` / `interface` / `function` / `method` / `property`，
/// HTML 用 `element` / `script` / `style`
pub const KIND_IMPL: &str = "impl";
pub const KIND_TRAIT: &str = "trait";
pub const KIND_FN: &str = "fn";
pub const KIND_STRUCT: &str = "struct";
pub const KIND_ENUM: &str = "enum";
pub const KIND_MOD: &str = "mod";
pub const KIND_CLASS: &str = "class";
pub const KIND_INTERFACE: &str = "interface";
pub const KIND_FUNCTION: &str = "function";
pub const KIND_METHOD: &str = "method";
pub const KIND_PROPERTY: &str = "property";
pub const KIND_ELEMENT: &str = "element";
pub const KIND_SCRIPT: &str = "script";
pub const KIND_STYLE: &str = "style";

/// 一个符号（行号 1 起，与代码区的行标识同口径）
///
/// `rename_all = "camelCase"`：命令回执的 wire 形状是 `startLine` / `endLine` /
/// `parentIndex`（前端按这三个键读，缺一个就把符号整条丢掉）。索引侧走 SQLite 列，
/// 不经 serde，故本属性只影响命令回执。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Symbol {
    pub name: String,
    pub kind: String,
    pub start_line: u32,
    pub end_line: u32,
    pub depth: u32,
    /// 同一扁平数组里的父符号下标；顶层为 `None`
    pub parent_index: Option<u32>,
}

impl Symbol {
    pub fn new(
        name: String,
        kind: &str,
        start_line: u32,
        end_line: u32,
        depth: u32,
        parent_index: Option<u32>,
    ) -> Self {
        Self {
            name,
            kind: kind.to_string(),
            start_line,
            end_line,
            depth,
            parent_index,
        }
    }
}

/// 语言白名单（v1 只做这三种；其余语言只保留高亮）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Lang {
    Rust,
    Ts,
    Js,
    Html,
    Unknown,
}

impl Lang {
    /// 前端显示用的语言标识
    pub fn as_str(self) -> &'static str {
        match self {
            Lang::Rust => "rust",
            Lang::Ts => "typescript",
            Lang::Js => "javascript",
            Lang::Html => "html",
            Lang::Unknown => "unknown",
        }
    }

    /// 该语言是否已有符号解析器；没有的语言只给高亮，大纲显性说明「不支持」
    pub fn has_parser(self) -> bool {
        matches!(self, Lang::Rust | Lang::Ts | Lang::Js | Lang::Html)
    }
}

/// 按文件名判语言（只看扩展名：内容嗅探会把「看起来像 TS 的笔记」误判成代码）
pub fn detect_lang(file_name: &str) -> Lang {
    let lower = file_name.to_ascii_lowercase();
    match lower.rsplit_once('.').map(|(_, ext)| ext) {
        Some("rs") => Lang::Rust,
        Some("ts") | Some("tsx") | Some("mts") | Some("cts") => Lang::Ts,
        Some("js") | Some("jsx") | Some("mjs") | Some("cjs") => Lang::Js,
        Some("html") | Some("htm") | Some("vue") | Some("svelte") => Lang::Html,
        _ => Lang::Unknown,
    }
}

/// 符号提取不可用的原因（`None` = 可用）
pub const REASON_TOO_LARGE: &str = "too-large";
pub const REASON_UNSUPPORTED_LANGUAGE: &str = "unsupported-language";
pub const REASON_PARSE_FAILED: &str = "parse-failed";

/// 大纲回执（前后端唯一契约形状）
///
/// 住本文件而不是编排层：worker 组件与主插件**共用这一份定义**——worker 的 `run`
/// 输出就是它的 JSON，主插件把终态事件的 `output` 原样反序列化回来。两处各写一份
/// 形状必然漂移，而漂移的表现是「回执成功但符号全丢」，很难归因。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Outline {
    pub lang: String,
    pub supported: bool,
    pub reason: Option<String>,
    /// 符号数被 [`MAX_SYMBOLS`] 截断
    pub truncated: bool,
    pub symbols: Vec<Symbol>,
}

impl Outline {
    pub fn unavailable(lang: Lang, reason: &str) -> Self {
        Self {
            lang: lang.as_str().to_string(),
            supported: false,
            reason: Some(reason.to_string()),
            truncated: false,
            symbols: Vec::new(),
        }
    }

    pub fn ready(lang: Lang, mut symbols: Vec<Symbol>) -> Self {
        // 解析器最多多收一个用于判断是否真的超出上限；恰好 4000 个不算截断
        let truncated = symbols.len() > MAX_SYMBOLS;
        if truncated {
            symbols.truncate(MAX_SYMBOLS);
        }
        Self {
            lang: lang.as_str().to_string(),
            supported: true,
            reason: None,
            truncated,
            symbols,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// wire 形状锁：前端按 `startLine` / `endLine` / `parentIndex` 读符号，缺任一键
    /// 就整条丢弃（回执看着成功、大纲却是空的）。这条测试把键名钉住——改名或漏掉
    /// `rename_all` 立刻转红，而不是等到真宿主里大纲空白才发现。
    #[test]
    fn symbol_serializes_with_camel_case_keys() {
        let symbol = Symbol::new("go".to_string(), KIND_FN, 7, 9, 1, Some(1));
        let value = serde_json::to_value(&symbol).expect("symbol serializes");
        assert_eq!(value["name"], "go");
        assert_eq!(value["kind"], KIND_FN);
        assert_eq!(value["startLine"], 7);
        assert_eq!(value["endLine"], 9);
        assert_eq!(value["depth"], 1);
        assert_eq!(value["parentIndex"], 1);
        assert!(
            value.get("start_line").is_none() && value.get("parent_index").is_none(),
            "snake_case 键必须不存在: {value}"
        );
    }

    /// 顶层符号的 `parentIndex` 是 `null`（不是缺键）：前端按 `typeof === 'number'`
    /// 判定，缺键与 null 走不同分支。
    #[test]
    fn top_level_symbol_keeps_parent_index_as_null() {
        let symbol = Symbol::new("Alpha".to_string(), KIND_STRUCT, 1, 2, 0, None);
        let value = serde_json::to_value(&symbol).expect("symbol serializes");
        assert!(value.get("parentIndex").is_some(), "parentIndex 键必须存在");
        assert!(value["parentIndex"].is_null());
    }

    /// 反序列化与序列化同形：worker 的输出经主插件回读，键名必须两边一致。
    #[test]
    fn symbol_round_trips_through_json() {
        let symbol = Symbol::new("go".to_string(), KIND_FN, 7, 9, 1, Some(1));
        let text = serde_json::to_string(&symbol).expect("serializes");
        let back: Symbol = serde_json::from_str(&text).expect("deserializes");
        assert_eq!(back, symbol);
    }

    #[test]
    fn detect_lang_uses_the_extension_only() {
        assert_eq!(detect_lang("a.rs"), Lang::Rust);
        assert_eq!(detect_lang("a.TSX"), Lang::Ts);
        assert_eq!(detect_lang("a.jsx"), Lang::Js);
        assert_eq!(detect_lang("a.vue"), Lang::Html);
        assert_eq!(detect_lang("notes.md"), Lang::Unknown);
        assert_eq!(detect_lang("noext"), Lang::Unknown);
    }
}
