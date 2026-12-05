//! 终端屏幕证据
//!
//! 从终端输出环按游标续拉，只在尾部窗口内做逐行前缀/包含匹配，不做全文正则。
//! 读取失败按连续次数降级为「终端不可观察」，环淘汰时用实际起点重建窗口并
//! 标记截断。

/// 单次读取上限（字节），与宿主输出环单次拉取上限一致。
pub const SCREEN_FETCH_MAX_BYTES: usize = 16 * 1024;

/// 单 tick 全域读取预算（字节）。
pub const SCREEN_BUDGET_BYTES_PER_TICK: usize = 128 * 1024;

/// 尾部窗口大小（字节），规则匹配只在此窗口内进行。
pub const SCREEN_TAIL_WINDOW_BYTES: usize = 8 * 1024;
