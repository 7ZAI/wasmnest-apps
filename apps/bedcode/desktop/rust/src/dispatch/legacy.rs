//! 改名兼容：旧 id 转发到新实现，并只告警一次。

use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};

use wasmnest_plugin_api::host::HostLog;
use wasmnest_plugin_api::wasm_host::WasmHost;

static WARNED: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();

/// 记录一次旧 id 使用并转发告警；同一旧 id 只告警一次。
pub(crate) fn warn_once(old: &str, new: &str) {
    let mut warned = WARNED
        .get_or_init(|| Mutex::new(HashSet::new()))
        .lock()
        .unwrap_or_else(|error| error.into_inner());
    if !warned.insert(old.to_owned()) {
        return;
    }
    WasmHost.log_warn(&format!("deprecated command id {old} -> {new}"));
}
