//! 改名兼容：旧 id 转发到新实现，并只告警一次。

use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};

#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::HostLog;
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::wasm_host::WasmHost;

static WARNED: OnceLock<Mutex<HashSet<&'static str>>> = OnceLock::new();

fn warned() -> &'static Mutex<HashSet<&'static str>> {
    WARNED.get_or_init(|| Mutex::new(HashSet::new()))
}

/// 记录一次旧 id 使用并转发告警；同一旧 id 每进程只告警一次。
pub(crate) fn warn_once(old: &'static str, new: &'static str) {
    let mut warned = warned().lock().expect("legacy warn lock poisoned");
    if !warned.insert(old) {
        return;
    }
    drop(warned);
    emit_warn(old, new);
}

#[cfg(target_arch = "wasm32")]
fn emit_warn(old: &str, new: &str) {
    WasmHost.log_warn(&format!("legacy command id {old} -> {new}"));
}

/// native 测试环境没有宿主日志，去重集合仍按进程维护。
#[cfg(not(target_arch = "wasm32"))]
fn emit_warn(_old: &str, _new: &str) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn warned_len() -> usize {
        warned().lock().expect("legacy warn lock poisoned").len()
    }

    #[test]
    fn warn_once_deduplicates_per_process() {
        let before = warned_len();
        warn_once("legacy.probe.old", "legacy.probe.new");
        warn_once("legacy.probe.old", "legacy.probe.new");
        assert_eq!(
            warned_len(),
            before + 1,
            "same legacy id must warn once per process"
        );
    }
}
