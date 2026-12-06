//! 代码智能域（ADR 0014：插件侧自建，不引语言服务）
//!
//! v1 做两件事：当前文件的符号大纲（`code.outline`）与定义跳转（`code.definition`）。
//! 两者共用同一套按需解析与可丢弃索引；都是只读命令。
//!
//! 为什么解析是**按需**的：实测 512KB Rust 单次解析 215ms（见 issue 04 的实测），
//! 而插件是单实例串行执行——若挂在打开文件的路径上，读一个大文件会连带卡住整条
//! 命令队列。这里的所有入口都只在用户显式要大纲 / 跳定义时被调用。

pub mod definition;
pub mod model;
pub mod ops;
pub mod parse;
pub mod parse_html;
pub mod parse_ts;
pub mod store;
pub mod worker;

#[cfg(target_arch = "wasm32")]
use self::ops as outline_ops;
#[cfg(target_arch = "wasm32")]
use crate::file_browse::ops as file_ops;
#[cfg(target_arch = "wasm32")]
use crate::file_browse::source::FsPort;
#[cfg(target_arch = "wasm32")]
use store::CodeIndex;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostFs, HostLog};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 解析走 worker 还是进程内。
///
/// 当前为 `true`（worker 主路径）。置 `false` 即回到进程内同步解析——那是解析搬进
/// worker 之前的形态，保留它是为了有一个明确的切换点，而不是把它删掉后再也回不去。
/// 进程内路径会占住主插件实例（512KB Rust 实测 215ms），只在 worker 机制本身出
/// 问题、需要立刻恢复可用性时才切。
pub const OUTLINE_USE_WORKER: bool = true;

/// 建表（激活期调用；失败只降级本域）
#[cfg(target_arch = "wasm32")]
pub fn ensure_schema_via_host() -> Result<(), String> {
    WasmHost.ensure_schema()
}

#[cfg(not(target_arch = "wasm32"))]
pub fn ensure_schema_via_host() -> Result<(), String> {
    Err("code index unavailable outside wasm runtime".to_string())
}

/// 当前文件的符号大纲：`{projectId, filePath}` → [`ops::Outline`]，或 `{pending, jobId}`
///
/// 读面校验与 `project.file-content` 同口径（containment / 授权 / 2MB 上限）；
/// 差异只在于「超 512KB」不是错误，而是一个显性状态（`reason: too-large`）。
///
/// 需要真解析时**不阻塞**：提交 worker job 后立即回 `{ pending: true, jobId, lang }`，
/// 终态经 [`worker::on_worker_event`] 落索引并推前端事件
/// [`worker::EVENT_OUTLINE`]。语言不支持 / 超上限 / 缓存命中都不需要起 job，直接回终态。
#[cfg(target_arch = "wasm32")]
pub fn outline_via_host(project_id: &str, file_path: &str) -> Result<serde_json::Value, String> {
    let root = crate::project::files::authorized_working_dir(project_id)?;
    let path = file_path.trim();
    if path.is_empty() {
        return Err("Invalid input: filePath must not be empty".to_string());
    }
    let abs = if file_ops::is_absolute_path(path) {
        path.to_string()
    } else {
        file_ops::join_path(&root, path)
    };
    let stat = WasmHost
        .stat(&abs)?
        .ok_or_else(|| format!("File not found: {path}"))?;
    if !stat.is_file {
        return Err("Path is not a file".to_string());
    }
    if !file_ops::is_within_root(&WasmHost, &root, &abs) {
        return Err("Access denied: file is outside working directory".to_string());
    }

    // 先按语言 / 上限决定要不要读：不支持的语言与超大文件都不需要把内容拉进来
    let file_name = file_ops::file_name_of(path);
    let lang = model::detect_lang(&file_name);
    if !lang.has_parser() || stat.size > outline_ops::MAX_SYMBOL_SOURCE_BYTES {
        let empty = outline_ops::outline_source(&WasmHost, project_id, path, "", stat.size);
        return Ok(serde_json::to_value(empty.outline).unwrap_or(serde_json::Value::Null));
    }

    let content = match file_ops::read_file_content(&WasmHost, &root, path) {
        Ok(Ok((content, _))) => content,
        Ok(Err((_code, message))) => return Err(message),
        Err(e) => return Err(e),
    };

    if !OUTLINE_USE_WORKER {
        let result = outline_ops::outline_source(&WasmHost, project_id, path, &content, stat.size);
        if let Some(error) = result.cache_error {
            // 索引是派生物：写不进去只丢缓存，不影响这一次的大纲
            WasmHost.log_warn(&format!("code index write failed for {path}: {error}"));
        }
        return serde_json::to_value(result.outline)
            .map_err(|e| format!("outline serialization failed: {e}"));
    }

    // 语言 / 上限 / 缓存三道不需要解析：命中即终态回执，不起 job
    if let Some(outline) =
        outline_ops::outline_without_parsing(&WasmHost, project_id, path, &content, stat.size)
    {
        return serde_json::to_value(outline)
            .map_err(|e| format!("outline serialization failed: {e}"));
    }

    // 需要真解析：提交 worker，立即回 pending（**不在这里等结果**——终态投递与本命令
    // 共用实例锁，同步等待会自锁到燃料耗尽）
    let hash = outline_ops::content_hash(&content);
    let job_id = worker::submit(project_id, path, &content, &hash, lang.as_str(), stat.size)?;
    Ok(serde_json::json!({
        "pending": true,
        "jobId": job_id,
        "lang": lang.as_str(),
    }))
}

#[cfg(not(target_arch = "wasm32"))]
pub fn outline_via_host(_project_id: &str, _file_path: &str) -> Result<serde_json::Value, String> {
    Err("code outline unavailable outside wasm runtime".to_string())
}

/// 定义跳转：`{projectId, filePath, line, column}` → [`definition::DefinitionResult`]
///
/// 同文件先用同一份符号索引精确匹配；同文件没有定义时才做跨文件：先按词边界扫描
/// 可解析源文件做文本预筛，再解析预算内的候选文件、按符号名匹配。不做全项目预解析。
///
/// 解析走**进程内同步**而不是 worker：这是一次用户显式点击，命令行需要三态回执
/// （找到 / 歧义 / 未找到）；worker 的异步终态会把「歧义候选」拆成两条消息，反而
/// 让调用方维护两套状态。最坏情况下单文件解析 215ms 会占住实例——与打开大纲时的
/// 一次性延迟同级，不挂在文件打开路径上。
#[cfg(target_arch = "wasm32")]
pub fn definition_via_host(
    project_id: &str,
    file_path: &str,
    line: u32,
    column: u32,
) -> Result<serde_json::Value, String> {
    let root = crate::project::files::authorized_working_dir(project_id)?;
    let path = file_path.trim();
    if path.is_empty() {
        return Err("Invalid input: filePath must not be empty".to_string());
    }
    let abs = if file_ops::is_absolute_path(path) {
        path.to_string()
    } else {
        file_ops::join_path(&root, path)
    };
    let stat = WasmHost
        .stat(&abs)?
        .ok_or_else(|| format!("File not found: {path}"))?;
    if !stat.is_file {
        return Err("Path is not a file".to_string());
    }
    if !file_ops::is_within_root(&WasmHost, &root, &abs) {
        return Err("Access denied: file is outside working directory".to_string());
    }
    let content = match file_ops::read_file_content(&WasmHost, &root, path) {
        Ok(Ok((content, _))) => content,
        Ok(Err((_code, message))) => return Err(message),
        Err(e) => return Err(e),
    };

    let lang = model::detect_lang(&file_ops::file_name_of(path));
    let Some(word) = definition::locate_word(&content, line, column, lang) else {
        return serde_json::to_value(definition::finalize(None, Vec::new(), false))
            .map_err(|e| format!("definition serialization failed: {e}"));
    };

    let mut candidates = Vec::new();
    if lang.has_parser() && stat.size <= outline_ops::MAX_SYMBOL_SOURCE_BYTES {
        let parsed = outline_ops::outline_source(&WasmHost, project_id, path, &content, stat.size);
        if let Some(error) = parsed.cache_error {
            WasmHost.log_warn(&format!("code index write failed for {path}: {error}"));
        }
        if parsed.outline.supported {
            candidates = definition::candidates_for_symbols(
                &parsed.outline.symbols,
                &word,
                path,
                &content,
                lang,
            );
        }
    }

    // 同文件精确命中：不再跨文件（同文件有定义时用户要的就是这里）
    if !candidates.is_empty() {
        return serde_json::to_value(definition::finalize(Some(word), candidates, false))
            .map_err(|e| format!("definition serialization failed: {e}"));
    }

    let current_abs = abs.replace('\\', "/");
    let (files, truncated) =
        definition::survey_candidates(&WasmHost, &root, &current_abs, &word, lang);
    for file in files {
        let file_lang = model::detect_lang(&file_ops::file_name_of(&file.path));
        let parsed = outline_ops::outline_source(
            &WasmHost,
            project_id,
            &file.path,
            &file.content,
            file.content.len() as u64,
        );
        if let Some(error) = parsed.cache_error {
            WasmHost.log_warn(&format!(
                "code index write failed for {}: {error}",
                file.path
            ));
        }
        if !parsed.outline.supported {
            continue;
        }
        candidates.extend(definition::candidates_for_symbols(
            &parsed.outline.symbols,
            &word,
            &file.path,
            &file.content,
            file_lang,
        ));
        if candidates.len() > definition::MAX_CANDIDATES {
            break;
        }
    }

    serde_json::to_value(definition::finalize(Some(word), candidates, truncated))
        .map_err(|e| format!("definition serialization failed: {e}"))
}

#[cfg(not(target_arch = "wasm32"))]
pub fn definition_via_host(
    _project_id: &str,
    _file_path: &str,
    _line: u32,
    _column: u32,
) -> Result<serde_json::Value, String> {
    Err("code definition unavailable outside wasm runtime".to_string())
}

/// worker 终态回调入口（`WasmPlugin::on_worker_event` 转发到这里）
#[cfg(target_arch = "wasm32")]
pub fn on_worker_event_via_host(event_json: &str) -> anyhow::Result<()> {
    worker::on_worker_event(&WasmHost, event_json)
}

#[cfg(not(target_arch = "wasm32"))]
pub fn on_worker_event_via_host(_event_json: &str) -> anyhow::Result<()> {
    Ok(())
}
