//! 插件单测：manifest、命令分派行为与源码结构锁。
//!
//! 共享静态状态（`CURRENT_CODE` / `QR_MANAGER`）在 native 下是真共享，涉及配对 /
//! QR 的用例必须先拿串行锁并清空状态。

use crate::contract::{qr_manager, CURRENT_CODE};
use std::sync::Mutex;

mod dispatch;
mod manifest;
mod structure;

static PAIRING_STATE_LOCK: Mutex<()> = Mutex::new(());

fn pairing_state_guard() -> std::sync::MutexGuard<'static, ()> {
    PAIRING_STATE_LOCK.lock().expect("pairing state lock")
}

fn reset_pairing_state() {
    *CURRENT_CODE.lock().expect("lock") = None;
    qr_manager().clear();
}
