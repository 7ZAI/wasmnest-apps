//! 定义跳转：光标处的标识符 → 同文件精确 → 跨文件按符号名找候选
//!
//! 这里只有纯逻辑：从源码行取词、在扁平符号里匹配定义、把候选裁剪成回执。
//! 读文件与跨文件预筛在编排层做（`mod.rs`），这样解析与匹配可以在 native 单测里
//! 直接用 fixture 覆盖，不需要宿主。
//!
//! **歧义永远不自动选第一个**：候选多于一个就回 `ambiguous`，由界面列出让人选。
//! 按名字猜一个「最可能的定义」在工具能力边界上不成立——猜错的代价是读者顺着
//! 错的调用链读下去，比多一次选择贵得多。

use serde::{Deserialize, Serialize};

use super::model::{Lang, Symbol, KIND_ELEMENT, KIND_IMPL, KIND_SCRIPT, KIND_STYLE};
use crate::file_browse::ops;
use crate::file_browse::source::FsPort;

pub const STATUS_FOUND: &str = "found";
pub const STATUS_AMBIGUOUS: &str = "ambiguous";
pub const STATUS_NOT_FOUND: &str = "not-found";

/// 单次回执的候选上限（防御异常工程把命令回执撑爆；正常重名远低于此）
pub const MAX_CANDIDATES: usize = 50;
/// 跨文件解析的候选文件上限：文本预筛后仍过多时只解析前面的，并显性标记截断
pub const MAX_CANDIDATE_FILES: usize = 8;
/// 跨文件预筛的扫描预算：文件数与总字节都封顶，不做全项目无限遍历
pub const MAX_SCAN_FILES: usize = 2_000;
pub const MAX_SCAN_BYTES: u64 = 16 * 1024 * 1024;
/// 候选代码片段的字符上限（超长压缩成一行，回执不携带整行源码）
pub const SNIPPET_MAX_CHARS: usize = 160;

/// 一个定义候选（wire 形状 camelCase）
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DefinitionCandidate {
    pub path: String,
    pub line: u32,
    pub column: u32,
    pub name: String,
    pub kind: String,
    pub snippet: String,
}

/// 定义跳转回执
///
/// `word` 是后端真正取到的标识符（前端显示「未找到 X 的定义」时用它，而不是
/// 用点击坐标再猜一次）；坐标取不到词时为 `null`。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DefinitionResult {
    pub status: String,
    pub word: Option<String>,
    pub candidates: Vec<DefinitionCandidate>,
    /// 候选文件 / 候选数被上限截断（界面要显性说明，不静默少给）
    pub truncated: bool,
}

/// 行文本（按 `\n` 切；与代码区的行模型同口径，末尾空行算一行）
pub fn line_text(source: &str, line: u32) -> &str {
    if line == 0 {
        return "";
    }
    source.split('\n').nth(line as usize - 1).unwrap_or("")
}

fn is_ident_char(ch: char, lang: Lang) -> bool {
    if ch.is_alphanumeric() || ch == '_' {
        return true;
    }
    match lang {
        Lang::Ts | Lang::Js => ch == '$',
        // HTML 的 id / class 允许连字符；把 `foo-bar` 当一个词，点其中一段也不拆开
        Lang::Html => ch == '-' || ch == '$',
        _ => false,
    }
}

fn trim_word(word: &str) -> bool {
    !word.is_empty() && word.chars().any(|ch| !ch.is_ascii_digit())
}

/// 取源码位置处的标识符
///
/// `line` 1 起，`column` 1 起（前端按「行内文本的字符偏移 + 1」传）。光标落在词
/// 中间、词右边界、词左侧空白后的第一个字符都能取到整词；落在空白 / 标点之外
/// 返回 `None`。纯数字不当作符号名（跳数字没有定义可找）。
pub fn locate_word(source: &str, line: u32, column: u32, lang: Lang) -> Option<String> {
    let text = line_text(source, line);
    if text.is_empty() {
        return None;
    }
    let chars: Vec<char> = text.chars().collect();
    let len = chars.len();
    let cursor = (column.max(1) as usize - 1).min(len);

    let anchor = if cursor < len && is_ident_char(chars[cursor], lang) {
        cursor
    } else if cursor > 0 && is_ident_char(chars[cursor - 1], lang) {
        cursor - 1
    } else {
        return None;
    };

    let mut start = anchor;
    while start > 0 && is_ident_char(chars[start - 1], lang) {
        start -= 1;
    }
    let mut end = anchor + 1;
    while end < len && is_ident_char(chars[end], lang) {
        end += 1;
    }
    let word: String = chars[start..end].iter().collect();
    if word.chars().count() > 128 || !trim_word(&word) {
        return None;
    }
    Some(word)
}

/// 词边界匹配（跨文件预筛用；不解析源码，只判断这份文本是否可能出现该词）
///
/// 词本身可能含 `-`（HTML id），所以边界字符集按语言区分——否则 `foo` 会在
/// `foo-bar` 里误命中，把无关文件拉进解析预算。
pub fn contains_word(text: &str, word: &str, lang: Lang) -> bool {
    if word.is_empty() {
        return false;
    }
    let mut from = 0;
    while let Some(offset) = text[from..].find(word) {
        let start = from + offset;
        let end = start + word.len();
        let before_ok = text[..start]
            .chars()
            .next_back()
            .is_none_or(|ch| !is_ident_char(ch, lang));
        let after_ok = text[end..]
            .chars()
            .next()
            .is_none_or(|ch| !is_ident_char(ch, lang));
        if before_ok && after_ok {
            return true;
        }
        from = end.max(start + 1);
        if from >= text.len() {
            break;
        }
    }
    false
}

/// 文本里「像定义」的行数：只用于候选文件排序，不参与最终判定
///
/// 最终候选仍以解析出的符号为准；这个分数只决定先解析哪些文件，避免把解析预算
/// 花在仅仅提到过该词的引用文件上。
pub fn definition_shape_hits(source: &str, word: &str, lang: Lang) -> usize {
    let keywords: &[&str] = match lang {
        Lang::Rust => &[
            "fn ", "struct ", "enum ", "trait ", "impl ", "mod ", "const ", "static ", "type ",
        ],
        Lang::Ts | Lang::Js => &[
            "class ",
            "interface ",
            "function ",
            "const ",
            "let ",
            "var ",
            "type ",
            "enum ",
        ],
        Lang::Html => &["id=\"", "id='"],
        Lang::Unknown => &[],
    };
    source
        .split('\n')
        .filter(|line| {
            contains_word(line, word, lang) && keywords.iter().any(|keyword| line.contains(keyword))
        })
        .count()
}

fn symbol_matches(symbol: &Symbol, word: &str, lang: Lang) -> bool {
    match lang {
        Lang::Html => {
            // HTML 的定义是元素上的 id；标签名本身不是可跳转的定义
            symbol.kind == KIND_ELEMENT
                && symbol
                    .name
                    .rsplit_once('#')
                    .is_some_and(|(_, id)| id == word)
        }
        Lang::Rust => {
            if symbol.kind == KIND_IMPL {
                // impl 显示名是 `Foo` 或 `Trait for Foo`：两侧类型名都算定义
                symbol.name.split(" for ").any(|part| part == word)
            } else {
                symbol.name == word
            }
        }
        _ => {
            if symbol.kind == KIND_SCRIPT || symbol.kind == KIND_STYLE {
                return false;
            }
            symbol.name == word
        }
    }
}

fn candidate_of(symbol: &Symbol, word: &str, path: &str, source: &str) -> DefinitionCandidate {
    let text = line_text(source, symbol.start_line);
    let column = match text.find(word) {
        Some(byte) => text[..byte].chars().count() as u32 + 1,
        None => 1,
    };
    let trimmed = text.trim();
    let mut snippet: String = trimmed.chars().take(SNIPPET_MAX_CHARS).collect();
    if trimmed.chars().count() > SNIPPET_MAX_CHARS {
        snippet.push('…');
    }
    DefinitionCandidate {
        path: path.to_string(),
        line: symbol.start_line,
        column,
        name: symbol.name.clone(),
        kind: symbol.kind.clone(),
        snippet,
    }
}

/// 在同一份符号表里找 `word` 的定义候选
pub fn candidates_for_symbols(
    symbols: &[Symbol],
    word: &str,
    path: &str,
    source: &str,
    lang: Lang,
) -> Vec<DefinitionCandidate> {
    let mut out = Vec::new();
    for symbol in symbols {
        if symbol_matches(symbol, word, lang) {
            out.push(candidate_of(symbol, word, path, source));
        }
    }
    out
}

fn dedupe(mut candidates: Vec<DefinitionCandidate>) -> Vec<DefinitionCandidate> {
    let mut seen = std::collections::HashSet::new();
    candidates.retain(|candidate| {
        seen.insert((
            candidate.path.clone(),
            candidate.line,
            candidate.name.clone(),
            candidate.kind.clone(),
        ))
    });
    candidates
}

/// 把候选裁成回执：0 条 `not-found`、1 条 `found`、多条 `ambiguous`
pub fn finalize(
    word: Option<String>,
    candidates: Vec<DefinitionCandidate>,
    truncated: bool,
) -> DefinitionResult {
    let mut candidates = dedupe(candidates);
    let mut truncated = truncated;
    if candidates.len() > MAX_CANDIDATES {
        candidates.truncate(MAX_CANDIDATES);
        truncated = true;
    }
    let status = match candidates.len() {
        0 => STATUS_NOT_FOUND,
        1 => STATUS_FOUND,
        _ => STATUS_AMBIGUOUS,
    };
    DefinitionResult {
        status: status.to_string(),
        word,
        candidates,
        truncated,
    }
}

// ==================== 跨文件预筛（目录遍历 + 文本匹配） ====================

/// 文本预筛命中的候选文件（内容留着给随后一次解析，避免再读一遍盘）
pub struct CandidateFile {
    pub path: String,
    pub content: String,
    /// 像定义的行数：只用于排序解析顺序
    pub shape_hits: usize,
    /// 与当前文件同目录（排序靠前，同目录重名的概率更高）
    pub same_dir: bool,
}

struct ScanState {
    files: usize,
    bytes: u64,
    stopped: bool,
    truncated: bool,
}

fn parent_dir(path: &str) -> &str {
    path.rsplit_once('/')
        .map(|(parent, _)| parent)
        .unwrap_or("")
}

fn join_rel(dir: &str, name: &str) -> String {
    if dir.is_empty() {
        name.to_string()
    } else {
        format!("{dir}/{name}")
    }
}

fn keep_best(hits: &mut Vec<CandidateFile>, candidate: CandidateFile) {
    if hits.len() < MAX_CANDIDATE_FILES {
        hits.push(candidate);
        return;
    }
    // 满员后只替换分数最低的那个（同分按路径字典序大者视为更差），
    // 保证保留集合与目录枚举顺序无关。
    let worst = hits
        .iter()
        .enumerate()
        .min_by(|(_, a), (_, b)| {
            a.shape_hits
                .cmp(&b.shape_hits)
                .then_with(|| b.path.cmp(&a.path))
        })
        .map(|(index, _)| index);
    let Some(index) = worst else { return };
    let current = &hits[index];
    if candidate.shape_hits > current.shape_hits
        || (candidate.shape_hits == current.shape_hits && candidate.path < current.path)
    {
        hits[index] = candidate;
    }
}

#[expect(
    clippy::too_many_arguments,
    reason = "遍历状态集中在一处，拆成结构体只会增加间接层"
)]
fn walk_for_word(
    fs: &impl FsPort,
    root: &str,
    rel_dir: &str,
    depth: usize,
    current_abs: &str,
    word: &str,
    lang: Lang,
    filters: &[ops::ExcludeFilter],
    state: &mut ScanState,
    hits: &mut Vec<CandidateFile>,
    hit_count: &mut usize,
) {
    use wasmnest_plugin_api::host::FsNodeType;

    if state.stopped || depth > ops::MAX_DEPTH {
        return;
    }
    let abs_dir = ops::join_path(root, rel_dir);
    let Ok(entries) = fs.read_dir(&abs_dir) else {
        return;
    };
    for entry in entries {
        if state.stopped {
            return;
        }
        if entry.name.starts_with('.') {
            continue;
        }
        match entry.node_type {
            FsNodeType::Folder => {
                if ops::should_exclude(rel_dir, &entry.name, filters) {
                    continue;
                }
                let child = join_rel(rel_dir, &entry.name);
                walk_for_word(
                    fs,
                    root,
                    &child,
                    depth + 1,
                    current_abs,
                    word,
                    lang,
                    filters,
                    state,
                    hits,
                    hit_count,
                );
            }
            FsNodeType::File => {
                let rel = join_rel(rel_dir, &entry.name);
                let abs = ops::join_path(root, &rel);
                // Windows 路径用反斜杠：比较与「同目录」判定统一按 `/`，与调用方传入的
                // 当前文件绝对路径同一口径（否则当前文件会被重复扫描）
                let abs_key = abs.replace('\\', "/");
                if abs_key == current_abs || !super::model::detect_lang(&entry.name).has_parser() {
                    continue;
                }
                state.files += 1;
                if state.files > MAX_SCAN_FILES {
                    state.truncated = true;
                    state.stopped = true;
                    return;
                }
                let Ok(Some(stat)) = fs.stat(&abs) else {
                    continue;
                };
                if !stat.is_file || stat.size > super::ops::MAX_SYMBOL_SOURCE_BYTES {
                    continue;
                }
                if state.bytes.saturating_add(stat.size) > MAX_SCAN_BYTES {
                    state.truncated = true;
                    state.stopped = true;
                    return;
                }
                let Ok(Some(content)) = fs.read(&abs) else {
                    continue;
                };
                state.bytes = state.bytes.saturating_add(content.len() as u64);
                if !contains_word(&content, word, lang) {
                    continue;
                }
                *hit_count += 1;
                if *hit_count > MAX_CANDIDATE_FILES {
                    state.truncated = true;
                }
                let shape_hits = definition_shape_hits(&content, word, lang);
                keep_best(
                    hits,
                    CandidateFile {
                        path: rel.clone(),
                        content,
                        shape_hits,
                        same_dir: parent_dir(&abs_key) == parent_dir(current_abs),
                    },
                );
            }
            FsNodeType::Other => {}
        }
    }
}

/// 跨文件预筛：遍历工作目录里的可解析源文件，把含目标词的缩到解析预算内
///
/// 返回的候选文件按「同目录优先、像定义的行数降序、路径升序」排序；`truncated`
/// 表示命中文件数 / 扫描预算被上限截断，界面要显性说明候选可能不全。
pub fn survey_candidates(
    fs: &impl FsPort,
    root: &str,
    current_abs: &str,
    word: &str,
    lang: Lang,
) -> (Vec<CandidateFile>, bool) {
    let excludes: Vec<String> = crate::project::files::DEFAULT_EXCLUDES
        .iter()
        .map(|name| name.to_string())
        .collect();
    let filters = ops::build_exclude_filters(&excludes);
    let mut state = ScanState {
        files: 0,
        bytes: 0,
        stopped: false,
        truncated: false,
    };
    let mut hits = Vec::new();
    let mut hit_count = 0;
    walk_for_word(
        fs,
        root,
        "",
        0,
        current_abs,
        word,
        lang,
        &filters,
        &mut state,
        &mut hits,
        &mut hit_count,
    );
    hits.sort_by(|a, b| {
        b.same_dir
            .cmp(&a.same_dir)
            .then_with(|| b.shape_hits.cmp(&a.shape_hits))
            .then_with(|| a.path.cmp(&b.path))
    });
    (hits, state.truncated)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::code::model::{KIND_ELEMENT, KIND_FN, KIND_IMPL, KIND_STRUCT};
    use crate::file_browse::source::tests::MockFs;

    fn symbol(name: &str, kind: &str, start_line: u32) -> Symbol {
        Symbol::new(name.to_string(), kind, start_line, start_line + 1, 0, None)
    }

    #[test]
    fn locates_a_word_from_inside_or_beside_it() {
        let source = "let alpha = beta;\n";
        assert_eq!(locate_word(source, 1, 6, Lang::Rust), Some("alpha".into()));
        assert_eq!(locate_word(source, 1, 5, Lang::Rust), Some("alpha".into()));
        assert_eq!(locate_word(source, 1, 10, Lang::Rust), Some("alpha".into()));
        assert_eq!(locate_word(source, 1, 13, Lang::Rust), Some("beta".into()));
        // 光标贴着词右边界（落在后面的空格 / 标点上）仍取到词
        assert_eq!(locate_word(source, 1, 17, Lang::Rust), Some("beta".into()));
    }

    #[test]
    fn whitespace_and_numbers_are_not_symbols() {
        let source = "let alpha = 42;\n";
        assert_eq!(locate_word("  alpha", 1, 1, Lang::Rust), None);
        assert_eq!(locate_word(source, 1, 13, Lang::Rust), None);
        assert_eq!(locate_word(source, 9, 1, Lang::Rust), None);
    }

    #[test]
    fn html_ids_keep_hyphens_together() {
        let source = "<div id=\"side-bar\"></div>\n";
        assert_eq!(
            locate_word(source, 1, 11, Lang::Html),
            Some("side-bar".into())
        );
        assert_eq!(
            locate_word(source, 1, 15, Lang::Html),
            Some("side-bar".into())
        );
    }

    #[test]
    fn word_boundaries_respect_the_language_identifier_set() {
        assert!(contains_word("fn alpha() {}", "alpha", Lang::Rust));
        assert!(!contains_word("fn alphabet() {}", "alpha", Lang::Rust));
        assert!(!contains_word("// alphabet", "alpha", Lang::Rust));
        assert!(contains_word(
            "<div id=\"side-bar\">",
            "side-bar",
            Lang::Html
        ));
        assert!(!contains_word("<div id=\"side-bar\">", "side", Lang::Html));
    }

    #[test]
    fn same_file_candidates_cover_struct_and_impl_but_report_ambiguity() {
        let source = "struct Alpha;\nimpl Alpha {\n    fn go(&self) {}\n}\n";
        let symbols = vec![
            symbol("Alpha", KIND_STRUCT, 1),
            symbol("Alpha", KIND_IMPL, 2),
            symbol("go", KIND_FN, 3),
        ];
        let candidates = candidates_for_symbols(&symbols, "Alpha", "src/a.rs", source, Lang::Rust);
        assert_eq!(candidates.len(), 2);
        assert_eq!(candidates[0].line, 1);
        assert_eq!(candidates[0].snippet, "struct Alpha;");
        assert_eq!(candidates[1].line, 2);
        assert_eq!(candidates[1].column, 6);
        let result = finalize(Some("Alpha".into()), candidates, false);
        assert_eq!(result.status, STATUS_AMBIGUOUS);
    }

    #[test]
    fn a_single_definition_is_found_and_missing_is_not() {
        let source = "struct Alpha;\nimpl Alpha {\n    fn go(&self) {}\n}\n";
        let symbols = vec![symbol("go", KIND_FN, 3)];
        let found = finalize(
            Some("go".into()),
            candidates_for_symbols(&symbols, "go", "src/a.rs", source, Lang::Rust),
            false,
        );
        assert_eq!(found.status, STATUS_FOUND);
        assert_eq!(found.candidates[0].line, 3);

        let missing = finalize(
            Some("nope".into()),
            candidates_for_symbols(&symbols, "nope", "src/a.rs", source, Lang::Rust),
            false,
        );
        assert_eq!(missing.status, STATUS_NOT_FOUND);
        assert!(missing.candidates.is_empty());
        assert_eq!(missing.word.as_deref(), Some("nope"));
    }

    #[test]
    fn trait_impl_name_matches_either_side() {
        let source = "impl Runner for Alpha {}\n";
        let symbols = vec![symbol("Runner for Alpha", KIND_IMPL, 1)];
        let runner = candidates_for_symbols(&symbols, "Runner", "src/a.rs", source, Lang::Rust);
        let alpha = candidates_for_symbols(&symbols, "Alpha", "src/a.rs", source, Lang::Rust);
        assert_eq!(runner.len(), 1);
        assert_eq!(alpha.len(), 1);
        assert_eq!(runner[0].column, 6);
        assert_eq!(alpha[0].column, 17);
    }

    #[test]
    fn html_definitions_are_ids_and_duplicates_stay_as_candidates() {
        let source = "<div id=\"row\"></div>\n<span id=\"row\"></span>\n";
        let symbols = vec![
            symbol("div#row", KIND_ELEMENT, 1),
            symbol("span#row", KIND_ELEMENT, 2),
        ];
        let candidates = candidates_for_symbols(&symbols, "row", "a.html", source, Lang::Html);
        assert_eq!(candidates.len(), 2);
        assert_eq!(
            finalize(Some("row".into()), candidates, false).status,
            STATUS_AMBIGUOUS
        );

        let tag = candidates_for_symbols(&symbols, "div", "a.html", source, Lang::Html);
        assert!(tag.is_empty(), "标签名不是定义");
    }

    #[test]
    fn cross_file_merge_keeps_every_candidate_and_marks_ambiguity() {
        let a = DefinitionCandidate {
            path: "src/a.ts".into(),
            line: 3,
            column: 14,
            name: "Widget".into(),
            kind: "class".into(),
            snippet: "export class Widget {}".into(),
        };
        let b = DefinitionCandidate {
            path: "src/b.ts".into(),
            line: 8,
            column: 7,
            name: "Widget".into(),
            kind: "interface".into(),
            snippet: "export interface Widget {}".into(),
        };
        let result = finalize(Some("Widget".into()), vec![a, b], false);
        assert_eq!(result.status, STATUS_AMBIGUOUS);
        assert_eq!(result.candidates.len(), 2);
    }

    #[test]
    fn duplicate_candidates_and_candidate_cap_are_visible() {
        let candidate = DefinitionCandidate {
            path: "src/a.rs".into(),
            line: 3,
            column: 1,
            name: "go".into(),
            kind: KIND_FN.into(),
            snippet: "fn go()".into(),
        };
        let deduped = finalize(
            Some("go".into()),
            vec![candidate.clone(), candidate.clone()],
            false,
        );
        assert_eq!(deduped.status, STATUS_FOUND);

        let many: Vec<DefinitionCandidate> = (0..MAX_CANDIDATES + 3)
            .map(|index| DefinitionCandidate {
                line: index as u32,
                ..candidate.clone()
            })
            .collect();
        let capped = finalize(Some("go".into()), many, false);
        assert_eq!(capped.status, STATUS_AMBIGUOUS);
        assert_eq!(capped.candidates.len(), MAX_CANDIDATES);
        assert!(capped.truncated);
    }

    #[test]
    fn snippets_are_trimmed_and_capped_by_characters() {
        let long = format!("struct Alpha {{ {} }}", "x".repeat(300));
        let symbols = vec![symbol("Alpha", KIND_STRUCT, 1)];
        let candidates = candidates_for_symbols(&symbols, "Alpha", "src/a.rs", &long, Lang::Rust);
        assert!(candidates[0].snippet.chars().count() <= SNIPPET_MAX_CHARS + 1);
        assert!(candidates[0].snippet.ends_with('…'));
    }

    fn temp_workspace() -> (std::path::PathBuf, tempfile::TempDir) {
        let dir = tempfile::tempdir().expect("tempdir");
        let root = dir.path().join("work");
        std::fs::create_dir_all(&root).expect("create root");
        (root, dir)
    }

    fn write_file(root: &std::path::Path, rel: &str, content: &str) {
        let path = root.join(rel);
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).expect("create parent");
        }
        std::fs::write(path, content).expect("write fixture");
    }

    #[test]
    fn survey_skips_excluded_current_and_non_parser_files_and_ranks_definition_like_files() {
        let (root, _dir) = temp_workspace();
        write_file(&root, "src/a.rs", "pub struct Alpha;\n");
        write_file(&root, "src/b.rs", "use crate::Alpha;\n");
        write_file(&root, "src/current.rs", "fn Alpha() {}\n");
        write_file(&root, "node_modules/x.rs", "pub struct Alpha;\n");
        write_file(&root, "notes.md", "Alpha\n");
        write_file(&root, "docs/c.rs", "impl Alpha {}\n");

        let fs = MockFs;
        let root_text = root.to_string_lossy().to_string();
        let current_abs = root.join("src/current.rs").to_string_lossy().to_string();
        let (hits, truncated) =
            survey_candidates(&fs, &root_text, &current_abs, "Alpha", Lang::Rust);
        let paths: Vec<&str> = hits.iter().map(|hit| hit.path.as_str()).collect();
        assert_eq!(
            paths,
            vec!["src/a.rs", "src/b.rs", "docs/c.rs"],
            "同目录优先、像定义的行数降序"
        );
        assert!(!truncated);
        assert_eq!(hits[0].shape_hits, 1);
        assert_eq!(hits[1].shape_hits, 0);
        assert!(hits[0].same_dir);
        assert!(!hits[2].same_dir);
    }

    #[test]
    fn survey_marks_truncation_when_more_files_match_than_the_parse_budget() {
        let (root, _dir) = temp_workspace();
        for index in 0..MAX_CANDIDATE_FILES + 4 {
            write_file(
                &root,
                &format!("src/f{index}.rs"),
                &format!("pub struct Alpha{index};\nfn alpha() {{ let Alpha = 1; }}\n"),
            );
        }
        let fs = MockFs;
        let root_text = root.to_string_lossy().to_string();
        let current_abs = root.join("src/current.rs").to_string_lossy().to_string();
        let (hits, truncated) =
            survey_candidates(&fs, &root_text, &current_abs, "Alpha", Lang::Rust);
        assert_eq!(hits.len(), MAX_CANDIDATE_FILES);
        assert!(truncated, "命中文件超过解析预算必须显性标记截断");
    }
}
