//! 任务终态输出快照：把会话 PTY 环尾部的屏幕文本归档到任务历史
//!
//! 任务终态的权威信号来自 agent hook 推送；推送丢失时只能兜底收敛，而兜底收敛
//! 之后若只剩一句 `exit_reason`，失败现场就永久消失。本模块在收敛时从会话 PTY
//! 的输出环尾部取一段文本，剥离控制序列后写入 `task_history.output_snapshot`，
//! 让历史页能回答「它到底跑到哪一步了」。
//!
//! **尽力而为**：会话已释放 PTY / 环已淘汰 / 读取失败都不影响收敛本身，取不到
//! 就不写（保留 `NULL`），不伪造内容。

// wasm32 分支才调用宿主原语；native 下这些 trait 不会被用到，编译期剪掉
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostLog, HostPluginDatabase, HostPty};
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 尾部窗口字节数：环按字节驻留，64 KiB 足以覆盖常见 agent 回复的收尾段
#[cfg(target_arch = "wasm32")]
const SNAPSHOT_TAIL_BYTES: u32 = 64 * 1024;

/// 单次 ring-fetch 上限（宿主 `PLUGIN_PTY_RING_FETCH_MAX_BYTES` = 16 KiB，超出被钳位）
#[cfg(target_arch = "wasm32")]
const SNAPSHOT_FETCH_BYTES: u32 = 16 * 1024;

/// 归档保留的最大行数：终端重绘会刷出大量控制序列行，超出部分只留尾部
#[cfg(target_arch = "wasm32")]
const SNAPSHOT_MAX_LINES: usize = 2000;

/// 一次快照结果
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Snapshot {
    /// 剥离控制序列后的屏幕文本（已按行数上限裁剪）
    pub text: String,
    /// 窗口不完整：环已淘汰窗口起点，或行数被上限裁掉
    pub truncated: bool,
}

/// 跳过开头的 UTF-8 续字节。
///
/// 环窗口起点是任意字节位置，直接解码会在开头留下一个替换字符；跳过续字节后
/// 从第一个完整字符起，避免快照首行出现脏字。
#[cfg(any(target_arch = "wasm32", test))]
fn utf8_start(bytes: &[u8]) -> usize {
    let mut i = 0;
    while i < bytes.len() && i < 3 && (bytes[i] & 0b1100_0000) == 0b1000_0000 {
        i += 1;
    }
    i
}

/// 剥离 ANSI 控制序列（CSI / OSC / 字符集选择 / 单字符转义）。
///
/// 归档的用途是给人读，颜色、光标移动、清屏、窗口标题都是噪声；保留它们会让
/// 历史页显示一堆 `[0m` 之类的残渣。
pub fn strip_ansi(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        if c != '\x1b' {
            out.push(c);
            continue;
        }
        match chars.next() {
            // CSI：参数 / 中间字节之后的首个 0x40..=0x7E 是最终字节
            Some('[') => {
                for c in chars.by_ref() {
                    if ('\x40'..='\x7e').contains(&c) {
                        break;
                    }
                }
            }
            // OSC：直到 BEL 或 ESC \
            Some(']') => {
                for c in chars.by_ref() {
                    if c == '\x07' {
                        break;
                    }
                    if c == '\x1b' {
                        // 消费 ST 的 `\`（缺失说明序列被窗口截断，直接结束）
                        let _ = chars.next();
                        break;
                    }
                }
            }
            // 字符集选择：ESC ( B / ESC ) 0 / ESC * A …
            Some('(') | Some(')') | Some('*') | Some('+') => {
                let _ = chars.next();
            }
            // 其它单字符转义（ESC 7 / ESC 8 / ESC M …）
            Some(_) => {}
            None => {}
        }
    }
    out
}

/// 按行语义整理：`\r` 表示回到行首重写，取最后一个 `\r` 之后的内容。
///
/// 进度条、TUI 状态行都用这种方式原地刷新；直接把 `\r` 留在文本里，历史页会
/// 把同一行的多次刷新串成一长串。
pub fn normalize_carriage_returns(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for (index, raw) in text.split('\n').enumerate() {
        if index > 0 {
            out.push('\n');
        }
        // 先去掉行尾的 `\r`（CRLF 的换行标记），再按「最后一段覆盖」取内容
        let line = raw.trim_end_matches('\r');
        match line.rfind('\r') {
            Some(pos) => out.push_str(&line[pos + 1..]),
            None => out.push_str(line),
        }
    }
    out
}

/// 取尾部 `max_lines` 行；第二返回值表示是否因上限被裁剪。
///
/// `max_lines == 0` 视作不保留任何行（仍然如实报告裁剪事实）。
pub fn tail_lines(text: &str, max_lines: usize) -> (String, bool) {
    if max_lines == 0 {
        return (String::new(), !text.is_empty());
    }
    let lines: Vec<&str> = text.split('\n').collect();
    if lines.len() <= max_lines {
        return (text.to_string(), false);
    }
    let start = lines.len() - max_lines;
    (lines[start..].join("\n"), true)
}

/// 把环窗口字节归一为可归档文本：解码 → 剥控制序列 → 折叠回车 → 裁行数。
///
/// 返回值第二项只表示**行数**被裁；环淘汰导致的缺口由调用方从取数结果另行标记。
#[cfg(any(target_arch = "wasm32", test))]
pub fn build_snapshot(bytes: &[u8], max_lines: usize) -> (String, bool) {
    let raw = String::from_utf8_lossy(&bytes[utf8_start(bytes)..]);
    let text = strip_ansi(&raw);
    let text = normalize_carriage_returns(&text);
    let (tail, line_truncated) = tail_lines(&text, max_lines);
    (tail.trim_end().to_string(), line_truncated)
}

/// 从会话 PTY 环尾部抓取快照（仅在 wasm 运行时可用）
///
/// 返回 `None` 表示取不到（会话不在册 / 无 PTY 句柄 / 环为空 / 宿主读取失败），
/// 调用方跳过归档即可——快照是现场证据，不是收敛的前置条件。
#[cfg(target_arch = "wasm32")]
pub fn capture(host: &WasmHost, session_id: &str) -> Option<Snapshot> {
    let pty_id = crate::session::record_via_host(session_id)
        .ok()
        .flatten()
        .and_then(|r| r.pty_id)?;
    // 宿主没有水位查询，按 fetch 边界探测环生产端累计偏移
    let producer = crate::ws_terminal::probe_producer(&pty_id, 0)?;
    if producer == 0 {
        return None;
    }
    let start = producer.saturating_sub(u64::from(SNAPSHOT_TAIL_BYTES));
    // 单次 fetch 被宿主钳到 16 KiB：只请求一次会拿到窗口**开头**而不是「任务死前
    // 最后一屏」。必须从窗口起点分片续拉到环尾。
    let mut cursor = start;
    let mut data: Vec<u8> = Vec::new();
    let mut ring_truncated = false;
    while data.len() < SNAPSHOT_TAIL_BYTES as usize {
        match host.pty_ring_fetch(&pty_id, cursor, SNAPSHOT_FETCH_BYTES) {
            Ok(Some(fetched)) => {
                ring_truncated |= fetched.truncated;
                if fetched.data.is_empty() {
                    break;
                }
                if fetched.next_offset <= cursor {
                    // 游标没有前进：宿主异常，停止续拉避免死循环
                    break;
                }
                cursor = fetched.next_offset;
                data.extend_from_slice(&fetched.data);
            }
            Ok(None) => break, // 追平产出端
            Err(e) => {
                host.log_debug(&format!(
                    "output snapshot: ring fetch failed (pty_id={pty_id}): {}",
                    e.message
                ));
                break;
            }
        }
    }
    if data.is_empty() {
        return None;
    }
    let (text, line_truncated) = build_snapshot(&data, SNAPSHOT_MAX_LINES);
    if text.is_empty() {
        return None;
    }
    Some(Snapshot {
        text,
        truncated: ring_truncated || line_truncated,
    })
}

/// 非 wasm 运行时没有 PTY 引擎，永远取不到快照
#[cfg(not(target_arch = "wasm32"))]
pub fn capture(_host: &WasmHost, _session_id: &str) -> Option<Snapshot> {
    None
}

/// 把会话终态输出归档到指定任务行（`output_snapshot IS NULL` 的行才写，幂等）
///
/// 同一会话的多条在途任务行共享同一份终态输出：hook 丢失时它们是被同一个兜底
/// 收敛一起终止的，现场本就只有一份。写失败只告警，不影响收敛与广播。
#[cfg(target_arch = "wasm32")]
pub fn archive_for_tasks(host: &WasmHost, session_id: &str, task_ids: &[String]) {
    if task_ids.is_empty() {
        return;
    }
    let Some(snapshot) = capture(host, session_id) else {
        host.log_debug(&format!(
            "output snapshot: 会话无可归档输出（session_id={session_id}）"
        ));
        return;
    };
    for task_id in task_ids {
        if let Err(e) = host.plugin_db_execute_params(
            "UPDATE task_history SET output_snapshot = ?1, output_truncated = ?2 \
             WHERE id = ?3 AND output_snapshot IS NULL",
            &wasmnest_plugin_api::sql_params![
                snapshot.text.as_str(),
                snapshot.truncated,
                task_id.as_str()
            ],
        ) {
            host.log_warn(&format!(
                "output snapshot: 写入失败（task_id={task_id}）：{}",
                e.message
            ));
        }
    }
}

/// 非 wasm 运行时无 PTY 引擎，归档为空操作
#[cfg(not(target_arch = "wasm32"))]
pub fn archive_for_tasks(_host: &WasmHost, _session_id: &str, _task_ids: &[String]) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strip_ansi_removes_colors_and_cursor_moves() {
        let input = "\x1b[31mred\x1b[0m plain \x1b[2K\x1b[1Gdone";
        assert_eq!(strip_ansi(input), "red plain done");
    }

    #[test]
    fn strip_ansi_removes_osc_titles() {
        let input = "\x1b]0;窗口标题\x07正在编译";
        assert_eq!(strip_ansi(input), "正在编译");
        let terminated = "\x1b]8;;http://example.com\x1b\\链接";
        assert_eq!(strip_ansi(terminated), "链接");
    }

    #[test]
    fn strip_ansi_keeps_plain_text_without_escape() {
        assert_eq!(strip_ansi("普通输出\n第二行"), "普通输出\n第二行");
    }

    #[test]
    fn carriage_return_keeps_the_last_overwrite() {
        let input = "进度 10%\r进度 50%\r进度 100%\n完成";
        assert_eq!(normalize_carriage_returns(input), "进度 100%\n完成");
    }

    #[test]
    fn carriage_return_preserves_crlf_line_endings() {
        let input = "第一行\r\n第二行\r\n";
        assert_eq!(normalize_carriage_returns(input), "第一行\n第二行\n");
    }

    #[test]
    fn tail_lines_reports_truncation_only_when_needed() {
        assert_eq!(tail_lines("a\nb\nc", 3), ("a\nb\nc".to_string(), false));
        assert_eq!(tail_lines("a\nb\nc", 2), ("b\nc".to_string(), true));
        assert_eq!(tail_lines("a\nb", 0), (String::new(), true));
        assert_eq!(tail_lines("", 0), (String::new(), false));
    }

    #[test]
    fn build_snapshot_drops_leading_partial_character() {
        // 0xE4 0xBD 0xA0 是「你」的三字节；窗口从第二个字节起
        let mut bytes = vec![0xBD, 0xA0];
        bytes.extend_from_slice("好".as_bytes());
        let (text, truncated) = build_snapshot(&bytes, 2000);
        assert_eq!(text, "好");
        assert!(!truncated);
    }

    #[test]
    fn build_snapshot_combines_ansi_and_overwrite_and_trims_tail() {
        let input = b"\x1b[32mverifying\x1b[0m\r\nstep 1\rstep 2\n\n";
        let (text, truncated) = build_snapshot(input, 2000);
        assert_eq!(text, "verifying\nstep 2");
        assert!(!truncated);
    }

    #[test]
    fn build_snapshot_marks_line_truncation() {
        let input = b"line1\nline2\nline3";
        let (text, truncated) = build_snapshot(input, 2);
        assert_eq!(text, "line2\nline3");
        assert!(truncated);
    }

    #[test]
    fn build_snapshot_of_control_output_only_is_empty() {
        let (text, truncated) = build_snapshot(b"\x1b[2J\x1b[H", 2000);
        assert_eq!(text, "");
        assert!(!truncated);
    }
}
