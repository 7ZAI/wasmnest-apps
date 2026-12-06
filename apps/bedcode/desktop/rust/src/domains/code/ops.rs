//! 大纲编排：语言判定 → 上限检查 → 缓存校验 → 解析 → 落索引
//!
//! 全是纯逻辑（注入 [`CodeIndex`]），native 单测覆盖「命中 / 未命中 / 索引损坏
//! 回退重解析 / 超限 / 不支持语言 / 解析失败」。宿主能力只出现在 `mod.rs` 的
//! wasm 入口里。

use super::model::{
    detect_lang, Lang, Outline, Symbol, REASON_PARSE_FAILED, REASON_TOO_LARGE,
    REASON_UNSUPPORTED_LANGUAGE,
};
use super::parse::{parse_rust, ParseOutcome};
use super::parse_html::parse_html;
use super::parse_ts::parse_ts;
use super::store::CodeIndex;

/// 符号提取的文件上限（读文件上限仍是 2MB；超此值的文件只给高亮）
///
/// 512KB 是实测出来的：1MB 的 Rust 文件解析一次线性内存到 73.7 MiB，已经超过宿主
/// 64 MiB 的硬顶——超限时 guest 拿到的是 `memory allocation failed` trap，而不是一个
/// 可以显性说明的状态，所以在读文件之前就按这个上限挡掉。
pub const MAX_SYMBOL_SOURCE_BYTES: u64 = 512 * 1024;

/// 一次大纲请求的结果 + 索引写入失败（只丢缓存，不影响本次结果）
pub struct OutlineResult {
    pub outline: Outline,
    /// 索引写失败的原因：由调用方记日志（索引是派生物，写不进去不该让大纲失败）
    pub cache_error: Option<String>,
}

/// 内容哈希（FNV-1a 64 位，十六进制）：只用于判定缓存是否可复用
///
/// 不用 mtime：宿主 `stat` 不返回修改时间；用内容哈希顺带覆盖「同长度改写」，
/// 大纲跳错行比大纲慢一拍更糟。
pub fn content_hash(content: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for byte in content.as_bytes() {
        hash ^= *byte as u64;
        hash = hash.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{hash:016x}")
}

/// 按语言选解析器
///
/// 没有解析器的语言在 [`outline_source`] 里已经被挡下；这里把那两种语言映射成
/// 「解析失败」只为让分派是全覆盖的——真走到这一支，说明新增语言时漏了接解析器。
fn parse_symbols(lang: Lang, file_path: &str, source: &str) -> ParseOutcome {
    match lang {
        Lang::Rust => parse_rust(source),
        // TypeScript / JavaScript 的方言（TS / TSX / JSX / 模块种类）由文件扩展名决定
        Lang::Ts | Lang::Js => parse_ts(file_path, source),
        // HTML 解析是容错的：畸形输入也产出符号，没有「解析失败」这一态
        Lang::Html => parse_html(source),
        Lang::Unknown => ParseOutcome::Failed,
    }
}

/// 按语言、上限与缓存状态生成大纲
pub fn outline_source(
    index: &impl CodeIndex,
    project_id: &str,
    file_path: &str,
    source: &str,
    size: u64,
) -> OutlineResult {
    // 语言 / 上限 / 缓存三道都不需要解析：命中即终态回执
    if let Some(outline) = outline_without_parsing(index, project_id, file_path, source, size) {
        return OutlineResult {
            outline,
            cache_error: None,
        };
    }

    let file_name = file_path.rsplit('/').next().unwrap_or(file_path);
    let lang = detect_lang(file_name);
    match parse_symbols(lang, file_path, source) {
        ParseOutcome::Failed => OutlineResult {
            outline: Outline::unavailable(lang, REASON_PARSE_FAILED),
            cache_error: None,
        },
        ParseOutcome::Ok(symbols) => {
            let cache_error = write_index(
                index,
                project_id,
                file_path,
                &content_hash(source),
                lang.as_str(),
                size,
                &symbols,
            );
            OutlineResult {
                outline: Outline::ready(lang, symbols),
                cache_error,
            }
        }
    }
}

/// 不解析就能给出的终态回执：语言不支持 / 超上限 / 缓存命中。
///
/// `None` = 这份源码需要真解析（进程内解析，或交给 worker）。
///
/// 拆出来是为了让「解析搬进 worker」之后主插件仍能在**不提交 job** 的前提下答完
/// 常见情形：超限与不支持语言根本不该起一个 job（省掉冷启动），缓存命中更不该
/// 让用户等一次往返。
pub fn outline_without_parsing(
    index: &impl CodeIndex,
    project_id: &str,
    file_path: &str,
    source: &str,
    size: u64,
) -> Option<Outline> {
    let file_name = file_path.rsplit('/').next().unwrap_or(file_path);
    let lang = detect_lang(file_name);

    if !lang.has_parser() {
        return Some(Outline::unavailable(lang, REASON_UNSUPPORTED_LANGUAGE));
    }
    if size > MAX_SYMBOL_SOURCE_BYTES {
        return Some(Outline::unavailable(lang, REASON_TOO_LARGE));
    }

    // 读缓存失败（索引损坏 / 私有库读不出来）按未命中处理：重新解析是安全的兜底
    if let Ok(Some(cached)) = index.read(project_id, file_path) {
        if cached.content_hash == content_hash(source) && cached.lang == lang.as_str() {
            return Some(Outline::ready(lang, cached.symbols));
        }
    }
    None
}

/// 把已解析的符号落索引；返回写失败原因（索引是派生物，写不进去不该让大纲失败）。
///
/// `content_hash` 由调用方在**还持有源码时**算好传进来：worker 终态回调里已经没有
/// 源码了（job 用完即弃），再读一次盘只为算哈希等于把重计算搬回主插件。
pub fn write_index(
    index: &impl CodeIndex,
    project_id: &str,
    file_path: &str,
    content_hash: &str,
    lang: &str,
    size: u64,
    symbols: &[Symbol],
) -> Option<String> {
    index
        .write(project_id, file_path, content_hash, lang, size, symbols)
        .err()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::code::model::{
        KIND_CLASS, KIND_ELEMENT, KIND_FN, KIND_FUNCTION, KIND_IMPL, KIND_INTERFACE, KIND_METHOD,
        KIND_SCRIPT, KIND_STRUCT,
    };
    use crate::code::store::tests::MemoryIndex;

    const SOURCE: &str =
        "pub struct Alpha;\n\nimpl Alpha {\n    pub fn go(&self) {}\n}\n\nfn tail() {}\n";

    fn outline(index: &MemoryIndex, source: &str, size: u64) -> OutlineResult {
        outline_source(index, "p-1", "src/a.rs", source, size)
    }

    #[test]
    fn returns_flat_symbols_with_parent_links() {
        let index = MemoryIndex::new();
        let result = outline(&index, SOURCE, SOURCE.len() as u64);
        assert!(result.outline.supported);
        assert_eq!(result.outline.reason, None);
        assert_eq!(result.outline.lang, "rust");
        let shape: Vec<(&str, &str, u32)> = result
            .outline
            .symbols
            .iter()
            .map(|symbol| (symbol.kind.as_str(), symbol.name.as_str(), symbol.depth))
            .collect();
        assert_eq!(
            shape,
            vec![
                (KIND_STRUCT, "Alpha", 0),
                (KIND_IMPL, "Alpha", 0),
                (KIND_FN, "go", 1),
                (KIND_FN, "tail", 0)
            ]
        );
        assert_eq!(result.outline.symbols[2].parent_index, Some(1));
    }

    #[test]
    fn second_call_hits_the_index_instead_of_reparsing() {
        let index = MemoryIndex::new();
        let first = outline(&index, SOURCE, SOURCE.len() as u64);
        assert!(first.outline.supported);
        let cached = index
            .read("p-1", "src/a.rs")
            .unwrap()
            .expect("index should be written");
        assert_eq!(cached.content_hash, content_hash(SOURCE));

        // 内容没变：直接复用索引（不需要知道其内部是否重新解析——只要结果一致）
        let second = outline(&index, SOURCE, SOURCE.len() as u64);
        assert_eq!(second.outline, first.outline);
    }

    #[test]
    fn changed_content_invalidates_the_cache_even_with_same_size() {
        let index = MemoryIndex::new();
        outline(&index, SOURCE, SOURCE.len() as u64);
        // 同长度改写（只改一个字符）
        let edited = SOURCE.replace("tail", "tall");
        assert_eq!(edited.len(), SOURCE.len());
        let result = outline(&index, &edited, edited.len() as u64);
        assert!(result.outline.supported);
        assert!(
            result
                .outline
                .symbols
                .iter()
                .any(|symbol| symbol.name == "tall"),
            "同长度改写必须重新解析: {:?}",
            result.outline.symbols
        );
    }

    #[test]
    fn corrupted_index_falls_back_to_reparsing() {
        let index = MemoryIndex::broken();
        let result = outline(&index, SOURCE, SOURCE.len() as u64);
        assert!(result.outline.supported);
        assert_eq!(result.outline.symbols.len(), 4);
    }

    #[test]
    fn write_failure_keeps_the_outline_but_reports_the_cache_error() {
        let index = MemoryIndex::new();
        *index.reject_write.borrow_mut() = true;
        let result = outline(&index, SOURCE, SOURCE.len() as u64);
        assert!(result.outline.supported);
        assert_eq!(result.outline.symbols.len(), 4);
        assert!(result.cache_error.is_some());
    }

    #[test]
    fn over_limit_and_unsupported_languages_are_explicit() {
        let index = MemoryIndex::new();
        let too_large = outline(&index, SOURCE, MAX_SYMBOL_SOURCE_BYTES + 1);
        assert_eq!(too_large.outline.reason.as_deref(), Some(REASON_TOO_LARGE));
        assert!(!too_large.outline.supported);

        let unknown = outline_source(&index, "p-1", "notes.md", "# hi", 4);
        assert_eq!(
            unknown.outline.reason.as_deref(),
            Some(REASON_UNSUPPORTED_LANGUAGE)
        );

        let stylesheet = outline_source(&index, "p-1", "styles.css", "a {}", 4);
        assert_eq!(stylesheet.outline.lang, "unknown");
        assert_eq!(
            stylesheet.outline.reason.as_deref(),
            Some(REASON_UNSUPPORTED_LANGUAGE)
        );
    }

    const TS_SOURCE: &str = "export interface Shape {\n  area(): number\n}\n\nexport class Circle implements Shape {\n  area(): number {\n    return 1\n  }\n}\n\nexport const describe = (shape: Shape): string => ''\n";

    fn outline_in(index: &MemoryIndex, path: &str, source: &str) -> OutlineResult {
        outline_source(index, "p-1", path, source, source.len() as u64)
    }

    #[test]
    fn typescript_and_javascript_files_go_through_the_same_pipeline() {
        let index = MemoryIndex::new();
        let ts = outline_in(&index, "src/a.ts", TS_SOURCE);
        assert!(ts.outline.supported, "{:?}", ts.outline.reason);
        assert_eq!(ts.outline.lang, "typescript");
        let shape: Vec<(&str, &str, u32)> = ts
            .outline
            .symbols
            .iter()
            .map(|symbol| (symbol.kind.as_str(), symbol.name.as_str(), symbol.depth))
            .collect();
        assert_eq!(
            shape,
            vec![
                (KIND_INTERFACE, "Shape", 0),
                (KIND_METHOD, "area", 1),
                (KIND_CLASS, "Circle", 0),
                (KIND_METHOD, "area", 1),
                (KIND_FUNCTION, "describe", 0),
            ]
        );
        // 两个同名方法各归各的父节点：接口的挂接口，类的挂类
        assert_eq!(ts.outline.symbols[1].parent_index, Some(0));
        assert_eq!(ts.outline.symbols[3].parent_index, Some(2));

        let js_source = "export class Circle {\n  area() {\n    return 1\n  }\n}\n\nexport const describe = () => ''\n";
        let js = outline_in(&index, "src/a.js", js_source);
        assert!(js.outline.supported, "{:?}", js.outline.reason);
        assert_eq!(js.outline.lang, "javascript");
        assert_eq!(js.outline.symbols.len(), 3);
        let cached = index
            .read("p-1", "src/a.js")
            .unwrap()
            .expect("index should be written");
        assert_eq!(cached.lang, "javascript");
    }

    #[test]
    fn cache_rows_from_another_language_are_not_trusted() {
        let index = MemoryIndex::new();
        // 内容哈希对得上、语言对不上：必须重新解析，而不是把别人的结果当成缓存命中
        index
            .write(
                "p-1",
                "src/a.ts",
                &content_hash(TS_SOURCE),
                "javascript",
                TS_SOURCE.len() as u64,
                &[],
            )
            .unwrap();
        let result = outline_in(&index, "src/a.ts", TS_SOURCE);
        assert_eq!(result.outline.symbols.len(), 5);
        assert_eq!(
            index.read("p-1", "src/a.ts").unwrap().unwrap().lang,
            "typescript"
        );
    }

    #[test]
    fn typescript_syntax_errors_report_parse_failure() {
        let index = MemoryIndex::new();
        let result = outline_in(&index, "src/a.ts", "export const broken = ;");
        assert_eq!(result.outline.reason.as_deref(), Some(REASON_PARSE_FAILED));
        assert!(!result.outline.supported);
        assert!(index.read("p-1", "src/a.ts").unwrap().is_none());
    }

    const HTML_SOURCE: &str =
        "<div id=\"app\">\n  <script>\n    const a = 1\n  </script>\n</div>\n";

    #[test]
    fn html_files_go_through_the_same_pipeline() {
        let index = MemoryIndex::new();
        let result = outline_in(&index, "src/a.html", HTML_SOURCE);
        assert!(result.outline.supported, "{:?}", result.outline.reason);
        assert_eq!(result.outline.lang, "html");
        let shape: Vec<(&str, &str, u32)> = result
            .outline
            .symbols
            .iter()
            .map(|symbol| (symbol.kind.as_str(), symbol.name.as_str(), symbol.depth))
            .collect();
        assert_eq!(
            shape,
            vec![(KIND_ELEMENT, "div#app", 0), (KIND_SCRIPT, "script", 1)]
        );
        assert_eq!(result.outline.symbols[1].parent_index, Some(0));
        let cached = index
            .read("p-1", "src/a.html")
            .unwrap()
            .expect("index should be written");
        assert_eq!(cached.lang, "html");
    }

    /// vue / svelte 不做 SFC 语义：按 HTML 走，内嵌 script 就是可跳转节点
    #[test]
    fn single_file_components_degrade_to_html() {
        let index = MemoryIndex::new();
        let source = "<template>\n  <p id=\"greeting\">hi</p>\n</template>\n<script setup>\nconst a = 1\n</script>\n";
        let result = outline_in(&index, "src/a.vue", source);
        assert_eq!(result.outline.lang, "html");
        assert!(result.outline.supported, "{:?}", result.outline.reason);
        assert!(result
            .outline
            .symbols
            .iter()
            .any(|symbol| symbol.kind == KIND_SCRIPT));
    }

    #[test]
    fn parse_failure_is_reported_not_silently_empty() {
        let index = MemoryIndex::new();
        let result = outline(&index, "fn broken(", 11);
        assert_eq!(result.outline.reason.as_deref(), Some(REASON_PARSE_FAILED));
        assert!(index.read("p-1", "src/a.rs").unwrap().is_none());
    }

    #[test]
    fn content_hash_is_stable_and_distinguishes_edits() {
        assert_eq!(content_hash("abc"), content_hash("abc"));
        assert_ne!(content_hash("abc"), content_hash("abd"));
        assert_eq!(content_hash("").len(), 16);
    }
}
