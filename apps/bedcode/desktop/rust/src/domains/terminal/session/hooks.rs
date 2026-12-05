//! 会话域对任务域的窄回调口。
//!
//! 会话在输入提交与会话结束时需要驱动任务域收敛，但会话实现不能反向依赖
//! `task` 模块。任务域在激活阶段注册两个函数指针，会话只负责在对应时机通知。

use std::sync::Mutex;

use wasmnest_plugin_api::wasm_host::WasmHost;

use super::model::SessionEndTrigger;

pub(crate) type SubmittedInputHook = fn(&WasmHost, &str, &str);
pub(crate) type SessionEndHook = fn(&WasmHost, &str, Option<i32>, SessionEndTrigger);

static SUBMITTED_INPUT_HOOK: Mutex<Option<SubmittedInputHook>> = Mutex::new(None);
static SESSION_END_HOOK: Mutex<Option<SessionEndHook>> = Mutex::new(None);

/// 注册任务域回调；重复激活时覆盖为最新实现。
pub(crate) fn register(submitted_input: SubmittedInputHook, session_end: SessionEndHook) {
    *SUBMITTED_INPUT_HOOK
        .lock()
        .expect("session input hook lock poisoned") = Some(submitted_input);
    *SESSION_END_HOOK
        .lock()
        .expect("session end hook lock poisoned") = Some(session_end);
}

/// 停用插件时清空回调，避免生命周期结束后仍指向旧实现。
pub(crate) fn clear() {
    *SUBMITTED_INPUT_HOOK
        .lock()
        .expect("session input hook lock poisoned") = None;
    *SESSION_END_HOOK
        .lock()
        .expect("session end hook lock poisoned") = None;
}

pub(crate) fn notify_submitted_input(host: &WasmHost, session_id: &str, text: &str) {
    let hook = *SUBMITTED_INPUT_HOOK
        .lock()
        .expect("session input hook lock poisoned");
    if let Some(hook) = hook {
        hook(host, session_id, text);
    }
}

pub(crate) fn notify_session_end(
    host: &WasmHost,
    session_id: &str,
    exit_code: Option<i32>,
    trigger: SessionEndTrigger,
) {
    let hook = *SESSION_END_HOOK
        .lock()
        .expect("session end hook lock poisoned");
    if let Some(hook) = hook {
        hook(host, session_id, exit_code, trigger);
    }
}
