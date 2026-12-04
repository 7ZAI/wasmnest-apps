//! 进程内测试串行锁
//!
//! 凭据密钥是进程全局会话状态，涉及它的测试必须串行执行；`cargo test`
//! 默认多线程，故用一个共享互斥量把测试段串起来。

use std::sync::{Mutex, MutexGuard};

static TEST_SERIAL: Mutex<()> = Mutex::new(());

pub(crate) fn serial() -> MutexGuard<'static, ()> {
    TEST_SERIAL
        .lock()
        .unwrap_or_else(|error| error.into_inner())
}
