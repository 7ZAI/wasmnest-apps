//! 命令面一致性锁。
//!
//! 四条判据全部读真实数据：`plugin.json` 的声明面、`command_surface` 常量表、
//! 本期新建文件清单。校验逻辑拆成纯函数，另以注入数据证明每条判据都会失败并
//! 点名具体 id，避免「锁永远绿」和「失败只说长度不对」。

use std::collections::{BTreeSet, HashSet};
use std::path::Path;

use serde_json::Value;

use crate::command_surface::{self, Visibility};

const MANIFEST_JSON: &str = include_str!("../../plugin.json");

const DOMAIN_VOCABULARY: [&str; 7] = [
    "session",
    "task",
    "agent",
    "project",
    "code",
    "run",
    "orchestration",
];

/// 改名前的历史命名：只允许出现在别名表与兼容测试里。
const LEGACY_ID_PREFIXES: [&str; 2] = ["session.task.", "session.orchestration.tick"];

/// 允许出现旧 id 字面量的源文件：别名表真源与旧 id 兼容测试。
const LEGACY_ID_ALLOWED_SOURCES: [&str; 3] = [
    "entry/command_surface/mod.rs",
    "command_surface_test.rs",
    "tests/dispatch.rs",
];

/// 存量四段 id：`session.settings.ttl.get/set` 早于三段形态约束，改名时统一消除。
/// 豁免必须逐条存在且确实不满足标准形态，否则视为过期豁免而失败。
const ID_SHAPE_EXCEPTIONS: [&str; 2] = ["session.settings.ttl.get", "session.settings.ttl.set"];

const DOMAIN_RULES: [(&str, command_surface::Domain); 7] = [
    ("session", command_surface::Domain::Session),
    ("task", command_surface::Domain::Task),
    ("agent", command_surface::Domain::Agent),
    ("project", command_surface::Domain::Project),
    ("code", command_surface::Domain::Code),
    ("run", command_surface::Domain::Run),
    ("orchestration", command_surface::Domain::Orchestration),
];

const SHUFFLED_DOMAIN_RULES: [(&str, command_surface::Domain); 7] = [
    ("orchestration", command_surface::Domain::Orchestration),
    ("run", command_surface::Domain::Run),
    ("code", command_surface::Domain::Code),
    ("project", command_surface::Domain::Project),
    ("agent", command_surface::Domain::Agent),
    ("task", command_surface::Domain::Task),
    ("session", command_surface::Domain::Session),
];

/// 各域入口兜底的形态；未登记的域没有前缀兜底。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum DomainFallback {
    /// `agent.profile.*` 与 `agent.*` 按第二段相等分流，不存在顺序截获。
    TwoSegment,
    /// 除精确臂外还有一个无第二段约束的域前缀兜底。
    WholeDomain,
}

const DOMAIN_FALLBACKS: [(&str, DomainFallback); 2] = [
    ("agent", DomainFallback::TwoSegment),
    ("orchestration", DomainFallback::WholeDomain),
];

const COMMAND_SURFACE_SOURCES: [(&str, &str); 7] = [
    (
        "entry/command_surface/mod.rs",
        include_str!("entry/command_surface/mod.rs"),
    ),
    (
        "entry/command_surface/session.rs",
        include_str!("entry/command_surface/session.rs"),
    ),
    (
        "entry/command_surface/task.rs",
        include_str!("entry/command_surface/task.rs"),
    ),
    (
        "entry/command_surface/agent.rs",
        include_str!("entry/command_surface/agent.rs"),
    ),
    (
        "entry/command_surface/project.rs",
        include_str!("entry/command_surface/project.rs"),
    ),
    (
        "entry/command_surface/run.rs",
        include_str!("entry/command_surface/run.rs"),
    ),
    (
        "entry/command_surface/orchestration.rs",
        include_str!("entry/command_surface/orchestration.rs"),
    ),
];

const NEW_FILE_SOURCES: [(&str, &str); 37] = [
    (
        "entry/command_surface/mod.rs",
        include_str!("entry/command_surface/mod.rs"),
    ),
    (
        "entry/command_surface/session.rs",
        include_str!("entry/command_surface/session.rs"),
    ),
    (
        "entry/command_surface/task.rs",
        include_str!("entry/command_surface/task.rs"),
    ),
    (
        "entry/command_surface/agent.rs",
        include_str!("entry/command_surface/agent.rs"),
    ),
    (
        "entry/command_surface/project.rs",
        include_str!("entry/command_surface/project.rs"),
    ),
    (
        "entry/command_surface/run.rs",
        include_str!("entry/command_surface/run.rs"),
    ),
    (
        "entry/command_surface/orchestration.rs",
        include_str!("entry/command_surface/orchestration.rs"),
    ),
    (
        "command_surface_test.rs",
        include_str!("command_surface_test.rs"),
    ),
    (
        "domains/task/command/mod.rs",
        include_str!("domains/task/command/mod.rs"),
    ),
    (
        "domains/task/command/queue.rs",
        include_str!("domains/task/command/queue.rs"),
    ),
    (
        "domains/task/command/preset.rs",
        include_str!("domains/task/command/preset.rs"),
    ),
    (
        "domains/task/command/scheduled.rs",
        include_str!("domains/task/command/scheduled.rs"),
    ),
    (
        "domains/task/command/history.rs",
        include_str!("domains/task/command/history.rs"),
    ),
    (
        "domains/task/command/settings.rs",
        include_str!("domains/task/command/settings.rs"),
    ),
    (
        "entry/dispatch/mod.rs",
        include_str!("entry/dispatch/mod.rs"),
    ),
    (
        "entry/dispatch/session.rs",
        include_str!("entry/dispatch/session.rs"),
    ),
    (
        "entry/dispatch/agent.rs",
        include_str!("entry/dispatch/agent.rs"),
    ),
    (
        "entry/dispatch/project.rs",
        include_str!("entry/dispatch/project.rs"),
    ),
    (
        "entry/dispatch/code.rs",
        include_str!("entry/dispatch/code.rs"),
    ),
    (
        "entry/dispatch/run.rs",
        include_str!("entry/dispatch/run.rs"),
    ),
    (
        "entry/dispatch/internal.rs",
        include_str!("entry/dispatch/internal.rs"),
    ),
    (
        "entry/dispatch/legacy.rs",
        include_str!("entry/dispatch/legacy.rs"),
    ),
    (
        "entry/plugin/activation.rs",
        include_str!("entry/plugin/activation.rs"),
    ),
    ("tests/mod.rs", include_str!("tests/mod.rs")),
    ("tests/manifest.rs", include_str!("tests/manifest.rs")),
    ("tests/structure.rs", include_str!("tests/structure.rs")),
    ("tests/dispatch.rs", include_str!("tests/dispatch.rs")),
    (
        "domains/terminal/ws_terminal/mod.rs",
        include_str!("domains/terminal/ws_terminal/mod.rs"),
    ),
    (
        "domains/terminal/ws_terminal/watermark.rs",
        include_str!("domains/terminal/ws_terminal/watermark.rs"),
    ),
    (
        "domains/terminal/ws_terminal/connection.rs",
        include_str!("domains/terminal/ws_terminal/connection.rs"),
    ),
    (
        "domains/terminal/ws_terminal/frame.rs",
        include_str!("domains/terminal/ws_terminal/frame.rs"),
    ),
    (
        "domains/terminal/ws_terminal/drain.rs",
        include_str!("domains/terminal/ws_terminal/drain.rs"),
    ),
    (
        "domains/terminal/ws_terminal/tests/mod.rs",
        include_str!("domains/terminal/ws_terminal/tests/mod.rs"),
    ),
    (
        "domains/terminal/ws_terminal/tests/watermark.rs",
        include_str!("domains/terminal/ws_terminal/tests/watermark.rs"),
    ),
    (
        "domains/terminal/ws_terminal/tests/drain.rs",
        include_str!("domains/terminal/ws_terminal/tests/drain.rs"),
    ),
    (
        "domains/terminal/ws_terminal/tests/frames.rs",
        include_str!("domains/terminal/ws_terminal/tests/frames.rs"),
    ),
    (
        "domains/terminal/ws_terminal/tests/structure.rs",
        include_str!("domains/terminal/ws_terminal/tests/structure.rs"),
    ),
];

const FORBIDDEN_DOMAIN_IMPORTS: [&str; 9] = [
    "session",
    "task",
    "agent_pool",
    "hub",
    "project",
    "run",
    "orchestration",
    "plugin",
    "dispatch",
];

const FILE_LINE_BUDGET: usize = 1_000;
const FUNCTION_LINE_BUDGET: usize = 200;
const DISPATCH_LINE_BUDGET: usize = 150;

fn manifest_command_ids() -> Vec<String> {
    let manifest: Value =
        serde_json::from_str(MANIFEST_JSON).expect("plugin.json must be valid JSON");
    manifest["contributes"]["commands"]
        .as_array()
        .expect("contributes.commands must be an array")
        .iter()
        .map(|entry| {
            entry["id"]
                .as_str()
                .expect("command id must be a string")
                .to_owned()
        })
        .collect()
}

fn declared_ids() -> Vec<&'static str> {
    command_surface::COMMANDS
        .iter()
        .filter(|spec| spec.visibility == Visibility::Declared)
        .map(|spec| spec.id)
        .collect()
}

fn internal_ids() -> Vec<&'static str> {
    command_surface::COMMANDS
        .iter()
        .filter(|spec| matches!(spec.visibility, Visibility::Internal { .. }))
        .map(|spec| spec.id)
        .collect()
}

/// 声明面与常量表的双向一致性。
fn check_declaration_sets(manifest: &[String], declared: &[&str]) -> Result<(), String> {
    let mut seen = HashSet::new();
    let duplicates: Vec<&str> = manifest
        .iter()
        .map(String::as_str)
        .filter(|id| !seen.insert(*id))
        .collect();
    if !duplicates.is_empty() {
        return Err(format!("duplicate declarations: {duplicates:?}"));
    }
    let manifest_set: BTreeSet<&str> = manifest.iter().map(String::as_str).collect();
    let declared_set: BTreeSet<&str> = declared.iter().copied().collect();
    let missing: Vec<&str> = declared_set.difference(&manifest_set).copied().collect();
    let undeclared: Vec<&str> = manifest_set.difference(&declared_set).copied().collect();
    let mut problems = Vec::new();
    if !duplicates.is_empty() {
        problems.push(format!("duplicate declarations: {duplicates:?}"));
    }
    if !missing.is_empty() {
        problems.push(format!("missing in declaration: {missing:?}"));
    }
    if !undeclared.is_empty() {
        problems.push(format!("undeclared: {undeclared:?}"));
    }
    if problems.is_empty() {
        Ok(())
    } else {
        Err(problems.join("; "))
    }
}

fn first_segment(id: &str) -> &str {
    id.split_once('.').map_or(id, |(head, _)| head)
}

/// 一级前缀必须命中域词汇表。
fn check_domain_vocabulary(ids: &[&str]) -> Result<(), String> {
    let outside: Vec<&str> = ids
        .iter()
        .copied()
        .filter(|id| !DOMAIN_VOCABULARY.contains(&first_segment(id)))
        .collect();
    if outside.is_empty() {
        Ok(())
    } else {
        Err(format!("outside domain vocabulary: {outside:?}"))
    }
}

/// 标准 id 形态：2–3 段，每段小写字母开头、其余为小写字母 / 数字 / 连字符。
fn is_standard_id_shape(id: &str) -> bool {
    let segments: Vec<&str> = id.split('.').collect();
    if !(2..=3).contains(&segments.len()) {
        return false;
    }
    segments.iter().all(|segment| {
        let mut chars = segment.chars();
        matches!(chars.next(), Some(first) if first.is_ascii_lowercase())
            && chars.all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
    })
}

fn check_shape_exceptions(ids: &[&str]) -> Result<(), String> {
    for exception in ID_SHAPE_EXCEPTIONS {
        if !ids.contains(&exception) {
            return Err(format!(
                "stale shape exception, command is gone: {exception}"
            ));
        }
        if is_standard_id_shape(exception) {
            return Err(format!(
                "stale shape exception, command now matches standard shape: {exception}"
            ));
        }
    }
    Ok(())
}

fn check_id_shape(ids: &[&str]) -> Result<(), String> {
    let bad: Vec<&str> = ids
        .iter()
        .copied()
        .filter(|id| !ID_SHAPE_EXCEPTIONS.contains(id))
        .filter(|id| !is_standard_id_shape(id))
        .collect();
    if bad.is_empty() {
        Ok(())
    } else {
        Err(format!("invalid command id shape: {bad:?}"))
    }
}

fn is_legacy_id(id: &str) -> bool {
    LEGACY_ID_PREFIXES
        .iter()
        .any(|prefix| id == *prefix || id.starts_with(prefix))
}

fn check_no_legacy_ids(ids: &[&str]) -> Result<(), String> {
    let hits: Vec<&str> = ids.iter().copied().filter(|id| is_legacy_id(id)).collect();
    if hits.is_empty() {
        Ok(())
    } else {
        Err(format!("legacy command id outside alias table: {hits:?}"))
    }
}

/// 点分段前缀：`right` 的全部段与 `left` 的前若干段逐段相等。
/// 字符串前缀会把 `preset-enqueue` 与 `preset-enqueue-queue` 这类同段不同叶子
/// 误判为重叠，而路由只在段边界上产生歧义，因此按段比较。
fn is_segment_prefix(right: &str, left: &str) -> bool {
    let mut right_segments = right.split('.');
    let mut left_segments = left.split('.');
    loop {
        match (right_segments.next(), left_segments.next()) {
            (None, _) => return true,
            (Some(a), Some(b)) if a == b => {}
            _ => return false,
        }
    }
}

fn check_prefix_overlap(ids: &[&str], fallbacks: &[(&str, DomainFallback)]) -> Result<(), String> {
    for left in ids {
        for right in ids {
            if left != right && is_segment_prefix(right, left) {
                return Err(format!(
                    "prefix overlap: {right} is a segment prefix of {left}"
                ));
            }
        }
    }
    for (domain, fallback) in fallbacks {
        if *fallback != DomainFallback::WholeDomain {
            continue;
        }
        for id in ids {
            if first_segment(id) == *domain && id.split('.').count() > 2 {
                return Err(format!(
                    "prefix overlap: {domain}. fallback captures deeper command {id}"
                ));
            }
        }
    }
    Ok(())
}

fn route_with_rules(
    name: &str,
    rules: &[(&str, command_surface::Domain)],
) -> Option<command_surface::Domain> {
    let (prefix, _) = name.split_once('.')?;
    rules
        .iter()
        .find(|(head, _)| *head == prefix)
        .map(|(_, domain)| *domain)
}

fn release_version(line: &str) -> Option<(u64, u64, u64)> {
    let rest = line.strip_prefix("apps-v")?;
    let mut parts = rest.split('.').map(|part| part.parse::<u64>().ok());
    Some((parts.next()??, parts.next()??, parts.next()??))
}

fn release_line_reached(alias: &str, current: &str) -> bool {
    let alias_version =
        release_version(alias).unwrap_or_else(|| panic!("invalid alias release line: {alias}"));
    let current_version =
        release_version(current).unwrap_or_else(|| panic!("invalid retire line: {current}"));
    alias_version <= current_version
}

/// 把注释、字符串、字符字面量替换为空格，保留换行与其余 ASCII 结构字符。
fn strip_literals(source: &str) -> String {
    let bytes = source.as_bytes();
    let mut out = String::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'/' if bytes.get(i + 1) == Some(&b'/') => {
                while i < bytes.len() && bytes[i] != b'\n' {
                    out.push(' ');
                    i += 1;
                }
            }
            b'/' if bytes.get(i + 1) == Some(&b'*') => {
                out.push(' ');
                out.push(' ');
                i += 2;
                while i < bytes.len() {
                    if bytes[i] == b'*' && bytes.get(i + 1) == Some(&b'/') {
                        out.push(' ');
                        out.push(' ');
                        i += 2;
                        break;
                    }
                    out.push(if bytes[i] == b'\n' { '\n' } else { ' ' });
                    i += 1;
                }
            }
            b'"' => {
                out.push(' ');
                i += 1;
                while i < bytes.len() {
                    match bytes[i] {
                        b'\\' => {
                            out.push(' ');
                            i += 1;
                            if i < bytes.len() {
                                out.push(if bytes[i] == b'\n' { '\n' } else { ' ' });
                                i += 1;
                            }
                        }
                        b'"' => {
                            out.push(' ');
                            i += 1;
                            break;
                        }
                        b'\n' => {
                            out.push('\n');
                            i += 1;
                        }
                        _ => {
                            out.push(' ');
                            i += 1;
                        }
                    }
                }
            }
            b'\'' => {
                let is_char = matches!(
                    (bytes.get(i + 1), bytes.get(i + 2)),
                    (Some(b'\\'), _) | (Some(_), Some(b'\''))
                );
                if !is_char {
                    out.push(' ');
                    i += 1;
                    continue;
                }
                out.push(' ');
                i += 1;
                if i < bytes.len() && bytes[i] == b'\\' {
                    out.push(' ');
                    i += 1;
                    if i < bytes.len() {
                        out.push(' ');
                        i += 1;
                    }
                    while i < bytes.len() && bytes[i] != b'\'' {
                        out.push(if bytes[i] == b'\n' { '\n' } else { ' ' });
                        i += 1;
                    }
                    if i < bytes.len() {
                        out.push(' ');
                        i += 1;
                    }
                } else {
                    out.push(' ');
                    i += 1;
                    if i < bytes.len() && bytes[i] == b'\'' {
                        out.push(' ');
                        i += 1;
                    }
                }
            }
            other => {
                out.push(if other == b'\n' {
                    '\n'
                } else if other.is_ascii() {
                    other as char
                } else {
                    ' '
                });
                i += 1;
            }
        }
    }
    out
}

fn is_ident_byte(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

/// 按花括号配平提取每个函数的行数（从 `fn` 所在行到函数体闭合行）。
fn function_lengths(source: &str) -> Vec<(String, usize)> {
    let stripped = strip_literals(source);
    let bytes = stripped.as_bytes();
    let mut result = Vec::new();
    let mut i = 0;
    let mut line = 1usize;
    while i < bytes.len() {
        if bytes[i] == b'\n' {
            line += 1;
            i += 1;
            continue;
        }
        let is_fn_keyword = bytes[i] == b'f'
            && bytes.get(i + 1) == Some(&b'n')
            && (i == 0 || !is_ident_byte(bytes[i - 1]))
            && !is_ident_byte(*bytes.get(i + 2).unwrap_or(&b' '));
        if !is_fn_keyword {
            i += 1;
            continue;
        }
        let fn_start_line = line;
        let mut cursor = i + 2;
        while cursor < bytes.len() && (bytes[cursor] == b' ' || bytes[cursor] == b'\t') {
            cursor += 1;
        }
        let name_start = cursor;
        while cursor < bytes.len() && is_ident_byte(bytes[cursor]) {
            cursor += 1;
        }
        let name = stripped[name_start..cursor].to_owned();
        let mut depth = 0usize;
        let mut body_started = false;
        let mut end_line = fn_start_line;
        while cursor < bytes.len() {
            match bytes[cursor] {
                b'\n' => line += 1,
                b'{' => {
                    depth += 1;
                    body_started = true;
                }
                b'}' => {
                    if body_started {
                        depth -= 1;
                        if depth == 0 {
                            end_line = line;
                            break;
                        }
                    }
                }
                b';' if !body_started => break,
                _ => {}
            }
            cursor += 1;
        }
        if body_started && end_line >= fn_start_line {
            result.push((name, end_line - fn_start_line + 1));
        }
        i = cursor.saturating_add(1);
    }
    result
}

fn check_domain_imports(source_name: &str, source: &str) -> Result<(), String> {
    for (index, line) in source.lines().enumerate() {
        let line = line.trim();
        let Some(rest) = line.strip_prefix("use crate::") else {
            continue;
        };
        let module = rest.split([':', ';', ' ', '{']).next().unwrap_or("");
        if FORBIDDEN_DOMAIN_IMPORTS.contains(&module) {
            return Err(format!(
                "{source_name}:{} imports crate::{module}",
                index + 1
            ));
        }
    }
    Ok(())
}

fn check_file_line_budget(name: &str, source: &str) -> Result<(), String> {
    let lines = source.lines().count();
    if lines <= FILE_LINE_BUDGET {
        Ok(())
    } else {
        Err(format!(
            "{name} has {lines} lines, budget {FILE_LINE_BUDGET}"
        ))
    }
}

fn check_function_line_budget(name: &str, source: &str) -> Result<(), String> {
    for (function, lines) in function_lengths(source) {
        let budget = if function == "dispatch_command" {
            DISPATCH_LINE_BUDGET
        } else {
            FUNCTION_LINE_BUDGET
        };
        if lines > budget {
            return Err(format!(
                "{name}: fn {function} has {lines} lines, budget {budget}"
            ));
        }
    }
    Ok(())
}

#[test]
fn lock_01_declaration_matches_declared_commands() {
    let manifest = manifest_command_ids();
    let declared = declared_ids();
    check_declaration_sets(&manifest, &declared).unwrap_or_else(|error| panic!("{error}"));

    let manifest_set: BTreeSet<&str> = manifest.iter().map(String::as_str).collect();
    let leaked: Vec<&str> = internal_ids()
        .into_iter()
        .filter(|id| manifest_set.contains(id))
        .collect();
    assert!(leaked.is_empty(), "internal leaked: {leaked:?}");

    let mut internal_expected: BTreeSet<&str> = BTreeSet::new();
    internal_expected.insert("bedcode.tick");
    internal_expected.insert("orchestration.tick");
    internal_expected.insert("task.scheduler-tick");
    internal_expected.insert("session.ws.control");
    let internal_actual: BTreeSet<&str> = internal_ids().into_iter().collect();
    assert_eq!(
        internal_actual, internal_expected,
        "internal whitelist changed without updating its lock"
    );

    for spec in command_surface::COMMANDS
        .iter()
        .filter(|spec| spec.visibility == Visibility::Declared)
    {
        assert_eq!(
            command_surface::domain_of(spec.id),
            Some(spec.domain),
            "domain metadata disagrees with routing: {}",
            spec.id
        );
    }
}

#[test]
fn lock_01_reports_missing_and_undeclared_by_name() {
    let manifest = vec!["task.queue-add".to_owned(), "task.queue-list".to_owned()];
    let declared = vec!["task.queue-add", "task.queue-cancel"];
    let error =
        check_declaration_sets(&manifest, &declared).expect_err("mismatched sets must fail");
    assert!(
        error.contains("missing in declaration: [\"task.queue-cancel\"]"),
        "{error}"
    );
    assert!(
        error.contains("undeclared: [\"task.queue-list\"]"),
        "{error}"
    );
}

#[test]
fn lock_02_declared_ids_use_domain_vocabulary() {
    let declared = declared_ids();
    check_domain_vocabulary(&declared).unwrap_or_else(|error| panic!("{error}"));
    let error = check_domain_vocabulary(&["foo.bar"]).expect_err("unknown prefix must fail");
    assert!(error.contains("foo.bar"), "{error}");
}

#[test]
fn lock_02_command_id_shape() {
    let all: Vec<&str> = command_surface::COMMANDS
        .iter()
        .map(|spec| spec.id)
        .collect();
    check_shape_exceptions(&all).unwrap_or_else(|error| panic!("{error}"));
    check_id_shape(&all).unwrap_or_else(|error| panic!("{error}"));
    let error = check_id_shape(&["Task.queue-add"]).expect_err("uppercase id must fail");
    assert!(error.contains("Task.queue-add"), "{error}");
}

#[test]
fn lock_02_no_legacy_ids_after_rename() {
    let all: Vec<&str> = command_surface::COMMANDS
        .iter()
        .map(|spec| spec.id)
        .collect();
    check_no_legacy_ids(&all).unwrap_or_else(|error| panic!("{error}"));

    let targets: Vec<&str> = command_surface::LEGACY_ALIASES
        .iter()
        .map(|alias| alias.new)
        .collect();
    check_no_legacy_ids(&targets).unwrap_or_else(|error| panic!("{error}"));

    let error = check_no_legacy_ids(&["session.task.ghost"]).expect_err("legacy id must fail");
    assert!(error.contains("session.task.ghost"), "{error}");
}

#[test]
fn lock_02_legacy_literals_live_only_in_the_alias_table() {
    let mut hits = Vec::new();
    for (name, source) in COMMAND_SURFACE_SOURCES
        .iter()
        .chain(NEW_FILE_SOURCES.iter())
    {
        if LEGACY_ID_ALLOWED_SOURCES.contains(name) {
            continue;
        }
        if source.contains("session.task.") || source.contains("session.orchestration.tick") {
            hits.push(*name);
        }
    }
    assert!(
        hits.is_empty(),
        "legacy command ids leaked outside the alias table: {hits:?}"
    );
}

#[test]
fn lock_02_no_prefix_overlap() {
    let declared = declared_ids();
    check_prefix_overlap(&declared, &DOMAIN_FALLBACKS).unwrap_or_else(|error| panic!("{error}"));

    let fallback = [("agent", DomainFallback::WholeDomain)];
    let error = check_prefix_overlap(&["agent.profile.list"], &fallback)
        .expect_err("deep command under a whole-domain fallback must fail");
    assert!(error.contains("agent.profile.list"), "{error}");
}

#[test]
fn lock_02_domain_routing_is_order_independent() {
    for id in declared_ids() {
        let expected = command_surface::domain_of(id);
        assert_eq!(
            route_with_rules(id, &DOMAIN_RULES),
            expected,
            "routing differs with canonical rule order: {id}"
        );
        assert_eq!(
            route_with_rules(id, &SHUFFLED_DOMAIN_RULES),
            expected,
            "routing depends on rule order: {id}"
        );
    }
}

#[test]
fn lock_02_retired_aliases_are_removed() {
    if command_surface::LEGACY_ALIASES.is_empty() {
        return;
    }
    let map_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../command-map.json");
    let text = std::fs::read_to_string(&map_path)
        .unwrap_or_else(|error| panic!("read {}: {error}", map_path.display()));
    let map: Value = serde_json::from_str(&text).expect("command-map.json must be valid JSON");
    let retire_line = map["retireLine"]
        .as_str()
        .expect("command-map.json needs a string retireLine");
    for alias in command_surface::LEGACY_ALIASES {
        assert!(
            !release_line_reached(alias.retire_after, retire_line),
            "retired alias still present: {} -> {} (retire_after {})",
            alias.old,
            alias.new,
            alias.retire_after
        );
    }
}

#[test]
fn release_line_comparison_is_numeric() {
    assert!(release_line_reached("apps-v0.2.0", "apps-v0.10.0"));
    assert!(release_line_reached("apps-v0.10.0", "apps-v0.10.0"));
    assert!(!release_line_reached("apps-v0.11.0", "apps-v0.10.0"));
}

#[test]
fn lock_05_new_files_stay_within_line_budget() {
    for (name, source) in NEW_FILE_SOURCES {
        check_file_line_budget(name, source).unwrap_or_else(|error| panic!("{error}"));
    }
    let oversized = "line\n".repeat(FILE_LINE_BUDGET + 1);
    let error =
        check_file_line_budget("synthetic.rs", &oversized).expect_err("over-budget file must fail");
    assert!(error.contains("synthetic.rs"), "{error}");
}

#[test]
fn lock_05_lib_and_runtime_stay_within_line_budget() {
    for name in ["src/lib.rs", "src/entry/plugin/runtime.rs"] {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(name);
        let source = std::fs::read_to_string(&path)
            .unwrap_or_else(|error| panic!("read {}: {error}", path.display()));
        check_file_line_budget(name, &source).unwrap_or_else(|error| panic!("{error}"));
    }
}

#[test]
fn lock_05_ws_terminal_stay_within_budget() {
    let files = [
        (
            "domains/terminal/ws_terminal/mod.rs",
            include_str!("domains/terminal/ws_terminal/mod.rs"),
            800,
        ),
        (
            "domains/terminal/ws_terminal/watermark.rs",
            include_str!("domains/terminal/ws_terminal/watermark.rs"),
            800,
        ),
        (
            "domains/terminal/ws_terminal/connection.rs",
            include_str!("domains/terminal/ws_terminal/connection.rs"),
            800,
        ),
        (
            "domains/terminal/ws_terminal/frame.rs",
            include_str!("domains/terminal/ws_terminal/frame.rs"),
            800,
        ),
        (
            "domains/terminal/ws_terminal/drain.rs",
            include_str!("domains/terminal/ws_terminal/drain.rs"),
            800,
        ),
        (
            "domains/terminal/ws_terminal/tests/mod.rs",
            include_str!("domains/terminal/ws_terminal/tests/mod.rs"),
            800,
        ),
        (
            "domains/terminal/ws_terminal/tests/watermark.rs",
            include_str!("domains/terminal/ws_terminal/tests/watermark.rs"),
            400,
        ),
        (
            "domains/terminal/ws_terminal/tests/drain.rs",
            include_str!("domains/terminal/ws_terminal/tests/drain.rs"),
            400,
        ),
        (
            "domains/terminal/ws_terminal/tests/frames.rs",
            include_str!("domains/terminal/ws_terminal/tests/frames.rs"),
            400,
        ),
        (
            "domains/terminal/ws_terminal/tests/structure.rs",
            include_str!("domains/terminal/ws_terminal/tests/structure.rs"),
            400,
        ),
    ];
    for (name, source, budget) in files {
        let lines = source.lines().count();
        assert!(lines <= budget, "{name} has {lines} lines, budget {budget}");
    }
}

#[test]
fn lock_05_new_functions_stay_within_line_budget() {
    for (name, source) in NEW_FILE_SOURCES {
        check_function_line_budget(name, source).unwrap_or_else(|error| panic!("{error}"));
    }
    let mut oversized = String::from("fn synthetic() {\n");
    for _ in 0..FUNCTION_LINE_BUDGET {
        oversized.push_str("    work();\n");
    }
    oversized.push_str("}\n");
    let error = check_function_line_budget("synthetic.rs", &oversized)
        .expect_err("over-budget function must fail");
    assert!(error.contains("synthetic"), "{error}");

    let mut dispatch = String::from("fn dispatch_command() {\n");
    for _ in 0..DISPATCH_LINE_BUDGET {
        dispatch.push_str("    work();\n");
    }
    dispatch.push_str("}\n");
    let error = check_function_line_budget("synthetic.rs", &dispatch)
        .expect_err("over-budget dispatch must fail");
    assert!(error.contains("dispatch_command"), "{error}");
}

#[test]
fn lock_05_command_surface_has_no_domain_dependencies() {
    for (name, source) in COMMAND_SURFACE_SOURCES {
        check_domain_imports(name, source).unwrap_or_else(|error| panic!("{error}"));
    }
    for name in [
        "domains/task/queue.rs",
        "domains/task/hooks.rs",
        "domains/task/state.rs",
    ] {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("src").join(name);
        if !path.is_file() {
            continue;
        }
        let source = std::fs::read_to_string(&path)
            .unwrap_or_else(|error| panic!("read {}: {error}", path.display()));
        for (index, line) in source.lines().enumerate() {
            assert!(
                !line.trim().starts_with("use crate::dispatch"),
                "{name}:{} imports the dispatch layer",
                index + 1
            );
        }
    }
    let error = check_domain_imports("synthetic.rs", "use crate::task::queue::Queue;")
        .expect_err("domain import must fail");
    assert!(error.contains("crate::task"), "{error}");
}

#[test]
fn lock_05_lib_stays_at_src_root() {
    let lib = Path::new(env!("CARGO_MANIFEST_DIR")).join("src/lib.rs");
    assert!(
        lib.is_file(),
        "src/lib.rs moved before the split tasks landed: {}",
        lib.display()
    );
}
