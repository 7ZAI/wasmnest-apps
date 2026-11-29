//! 助手附件挑选与文本读取门禁。
//!
//! 平台 `pick-files` 返回用户选中的路径且无类型过滤器；host-fs 只有 UTF-8 文本
//! 读取原语，所以附件只支持文本文件：超限 / 无法按文本读 / 空文件逐文件点名
//! 拒绝，不静默丢弃。文件内容只进命令回复，不进日志。

#![cfg_attr(not(target_arch = "wasm32"), allow(dead_code))]

use serde_json::{json, Value};

#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostFs, HostPlatform};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 单文件大小上限（原始字节）：与宿主 file-content 的 2 MiB 语义一致。
const MAX_ATTACHMENT_BYTES: u64 = 2 * 1024 * 1024;

/// 单次附加的文件数上限：挡住多选带来的巨量内联；超出部分逐文件点名。
const MAX_ATTACHMENT_COUNT: usize = 8;

/// 逐文件拒绝理由（前后端强契约，前端按 reason 映射文案）。
pub(crate) const REJECT_TOO_LARGE: &str = "too-large";
pub(crate) const REJECT_UNREADABLE: &str = "unreadable";
pub(crate) const REJECT_EMPTY: &str = "empty";
pub(crate) const REJECT_TOO_MANY: &str = "too-many";

/// 单文件读取门禁（纯函数，native 可测）：stat 大小 → 文本读取 → 空文件判定。
///
/// `size` 为 `fs_stat` 的结果；`read` 为 `fs_read` 的结果（文本 / 缺失或非 UTF-8）。
pub(crate) fn classify_attachment(
    size: Option<u64>,
    read: Option<String>,
) -> Result<String, &'static str> {
    if let Some(size) = size {
        if size > MAX_ATTACHMENT_BYTES {
            return Err(REJECT_TOO_LARGE);
        }
    }
    let content = read.ok_or(REJECT_UNREADABLE)?;
    if content.trim().is_empty() {
        return Err(REJECT_EMPTY);
    }
    Ok(content)
}

/// 从路径取展示名：兼容 `/` 与 `\` 分隔；空路径回退原串。
pub(crate) fn attachment_name(path: &str) -> &str {
    let trimmed = path.trim();
    let candidate = trimmed.rsplit(['/', '\\']).next().unwrap_or(trimmed);
    if candidate.is_empty() {
        trimmed
    } else {
        candidate
    }
}

/// `assistant.attach-pick` 命令入口：弹系统选择框 → 逐文件门禁 → 汇总回复。
pub fn pick_attachments(_args: &Value) -> Value {
    match pick_result() {
        Ok(reply) => reply,
        Err(message) => json!({ "ok": false, "code": "attach-failed", "message": message }),
    }
}

fn pick_result() -> Result<Value, String> {
    #[cfg(target_arch = "wasm32")]
    {
        let paths = WasmHost
            .platform_pick_files()
            .map_err(|error| format!("attach-pick failed: {error}"))?;
        let mut accepted: Vec<Value> = Vec::new();
        let mut rejected: Vec<Value> = Vec::new();
        for path in paths {
            let name = attachment_name(&path).to_string();
            if accepted.len() >= MAX_ATTACHMENT_COUNT {
                rejected.push(json!({ "path": path, "name": name, "reason": REJECT_TOO_MANY }));
                continue;
            }
            let size = WasmHost
                .fs_stat(&path)
                .ok()
                .flatten()
                .filter(|stat| stat.is_file)
                .map(|stat| stat.size);
            let read = WasmHost.fs_read(&path).ok().flatten();
            match classify_attachment(size, read) {
                Ok(content) => accepted.push(json!({
                    "path": path,
                    "name": name,
                    "size": size.unwrap_or(0),
                    "content": content,
                })),
                Err(reason) => {
                    rejected.push(json!({ "path": path, "name": name, "reason": reason }))
                }
            }
        }
        Ok(json!({ "attachments": accepted, "rejected": rejected }))
    }
    #[cfg(not(target_arch = "wasm32"))]
    Err("attach-pick requires the wasm host runtime".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classify_rejects_oversized_file_before_reading() {
        let failure =
            classify_attachment(Some(MAX_ATTACHMENT_BYTES + 1), Some("ignored".to_string()))
                .expect_err("must fail");
        assert_eq!(failure, REJECT_TOO_LARGE);
        // 超限时不读内容：读取结果缺失也仍然报超限
        assert_eq!(
            classify_attachment(Some(MAX_ATTACHMENT_BYTES + 1), None).unwrap_err(),
            REJECT_TOO_LARGE
        );
    }

    #[test]
    fn classify_maps_missing_or_binary_read_to_unreadable() {
        assert_eq!(
            classify_attachment(Some(10), None).unwrap_err(),
            REJECT_UNREADABLE
        );
        assert_eq!(
            classify_attachment(None, None).unwrap_err(),
            REJECT_UNREADABLE
        );
    }

    #[test]
    fn classify_rejects_blank_files() {
        assert_eq!(
            classify_attachment(Some(4), Some("   \n".to_string())).unwrap_err(),
            REJECT_EMPTY
        );
    }

    #[test]
    fn classify_passes_text_content_through() {
        let content = "hello 助手".to_string();
        assert_eq!(
            classify_attachment(Some(16), Some(content.clone())).expect("must pass"),
            content
        );
    }

    #[test]
    fn attachment_name_takes_last_segment_of_both_separators() {
        assert_eq!(attachment_name("/home/u/report.md"), "report.md");
        assert_eq!(attachment_name("C:\\tmp\\notes.txt"), "notes.txt");
        assert_eq!(attachment_name("plain.md"), "plain.md");
        assert_eq!(attachment_name("/"), "/");
    }
}
