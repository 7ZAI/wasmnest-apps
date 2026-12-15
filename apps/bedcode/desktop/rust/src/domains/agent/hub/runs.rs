//! run 产物（`runs/*.log`）回灌：**经 shell 读取，不走 `host-fs`**。
//!
//! 这些日志写在本插件自己的数据根（`{HomeDir}/.wasmnest/bedcode/hub/runs`）。
//! 「哪些目录免询问」是宿主侧的产品数据（第一方目录清单），随宿主运行时版本发布；
//! 应用钉住的宿主若早于该清单条目，读自己的日志会落进目录授权弹窗——干净机器上
//! 没有历史授权记录，弹窗无人应答即按 fail-safe 拒绝，`handle_process_done` 只能
//! 把每一项探测落成 `unavailable`（表现为「全部检查失败、看不到未安装状态」）。
//!
//! 与目录清点 / 缓存探活同口径（`env/platform.rs`）：自家产物用 shell 取回，
//! 既不消耗用户的授权注意力，也不依赖宿主清单的版本。读的是插件自己刚让宿主
//! 写下的日志，无用户内容，`process:run` 权限本已声明。
//!
//! 单次读取 = 一条短命令（`/bin/sh -c cat` / `cmd /C type`），与宿主的
//! `process_run_sync` 同步面同构（毫秒级）；宿主对同步命令的重入已由
//! `block_on_async` 的桥上下文检测兜住。

use super::util::{is_windows, path_rejected_for_script, sh_quote, shell_invocation};
use serde_json::json;
use wasmnest_plugin_api::host::{HostProcess, ProcessSyncResult};
use wasmnest_plugin_api::wasm_host::WasmHost;

/// 文件不存在时脚本回显的标记（日志内容不会出现该字面量）
const MISSING: &str = "__bedcode_run_log_missing__";
/// 读一条日志的时限：留足慢盘 / 大日志余量，超时按读取失败处理
const IO_TIMEOUT_MS: u64 = 30_000;

/// 读取 run 产物（读后不删，供在途轮询 / 需保留原文的失败排障）。
///
/// `Ok(None)` = 文件不存在（未落盘 / 已被清理），`Err` = 读取本身失败
/// （进程起不来 / 超时 / 路径不可安全进脚本）——两种「没读到」对调用方语义不同。
pub(crate) fn read(h: &WasmHost, path: &str) -> Result<Option<String>, String> {
    io(h, path, Keep::Artifact)
}

/// 读 + 清（回灌后不再需要原文的调用方用这个，一次进程取完即清）
pub(crate) fn take(h: &WasmHost, path: &str) -> Result<Option<String>, String> {
    io(h, path, Keep::Remove)
}

/// 读取后是否清掉产物（`bool` 参数会读不出含义，用两态枚举表达）
#[derive(Clone, Copy)]
enum Keep {
    Artifact,
    Remove,
}

/// 读取本体：`sh -c cat` / `cmd /C type`，可选同命令内删除
fn io(h: &WasmHost, path: &str, keep: Keep) -> Result<Option<String>, String> {
    if path.is_empty() || path_rejected_for_script(path) {
        return Err(format!("unsafe run log path: {path:?}"));
    }
    let script = io_script(path, is_windows(), matches!(keep, Keep::Remove));
    let res = run(h, script)?;
    if res.timed_out {
        return Err("read run log timed out".to_string());
    }
    Ok(parse_output(&res.stdout))
}

/// 只清（成功回灌后清理；尽力而为，失败不阻断主流程）
pub(crate) fn remove(h: &WasmHost, path: &str) {
    if path.is_empty() || path_rejected_for_script(path) {
        return;
    }
    let _ = run(h, remove_script(path, is_windows()));
}

/// 跑一条短命令：unix 走 `sh -c`（不需要登录 shell——PATH 引导对绝对路径的
/// `cat` 毫无作用，而登录 shell 的 rc 会让每条日志多花几百毫秒），
/// Windows 走 `cmd /C` + 词切（与其余脚本同一套引号处理）
fn run(h: &WasmHost, script: String) -> Result<ProcessSyncResult, String> {
    let (program, args) = if is_windows() {
        shell_invocation(script, true)
    } else {
        ("/bin/sh".to_string(), vec!["-c".to_string(), script])
    };
    let request = json!({
        "command": program,
        "args": args,
        "timeout_ms": IO_TIMEOUT_MS,
    });
    h.process_run_sync(&request.to_string())
        .map_err(|e| e.message)
}

/// 读取脚本（纯函数，双平台可测）：存在则输出原文，不存在回显标记
fn io_script(path: &str, windows: bool, remove: bool) -> String {
    if windows {
        // `if exist … (type …) else (echo …)` 一条命令行；`&` 串接删除与收尾。
        // 收尾 `exit 0`：文件不存在 / 删除失败都不是「读取这条命令失败」
        let mut script = format!("if exist \"{path}\" (type \"{path}\") else (echo {MISSING})");
        if remove {
            script.push_str(&format!(" & del /f /q \"{path}\" 2>nul"));
        }
        script.push_str(" & exit 0");
        script
    } else {
        let q = sh_quote(path);
        let mut script = format!("if [ -f {q} ]; then cat {q}; else printf '%s' {MISSING}; fi\n");
        if remove {
            script.push_str(&format!("rm -f {q} 2>/dev/null\n"));
        }
        script.push_str("exit 0\n");
        script
    }
}

/// 只删脚本（纯函数）
fn remove_script(path: &str, windows: bool) -> String {
    if windows {
        format!("del /f /q \"{path}\" 2>nul & exit 0")
    } else {
        format!("rm -f {} 2>/dev/null\nexit 0\n", sh_quote(path))
    }
}

/// 输出解析（纯函数）：标记 → 文件不存在；其余原样返回（含空文件）
fn parse_output(raw: &str) -> Option<String> {
    if raw.trim() == MISSING {
        None
    } else {
        Some(raw.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// unix 读取形态：存在则 cat、不存在回显标记；`remove` 追加删除；恒以 0 退出
    #[test]
    fn unix_read_script_forms() {
        let plain = io_script("/home/u/.wasmnest/bedcode/hub/runs/env-0.log", false, false);
        assert!(plain.contains("[ -f '/home/u/.wasmnest/bedcode/hub/runs/env-0.log' ]"));
        assert!(plain.contains("cat '/home/u/.wasmnest/bedcode/hub/runs/env-0.log'"));
        assert!(plain.contains(MISSING));
        assert!(!plain.contains("rm -f"));
        assert!(plain.ends_with("exit 0\n"));

        let taken = io_script("/d/runs/pi-1.log", false, true);
        assert!(taken.contains("rm -f '/d/runs/pi-1.log'"));
        assert!(taken.ends_with("exit 0\n"));
        // 不得混入 cmd 语法
        assert!(!taken.contains("if exist"));
    }

    /// Windows 读取形态：`if exist … (type …) else (echo …)` + `del`，恒以 0 退出
    #[test]
    fn windows_read_script_forms() {
        let plain = io_script(r"C:\u\.wasmnest\bedcode\hub\runs\env-0.log", true, false);
        assert!(plain.starts_with(
            r#"if exist "C:\u\.wasmnest\bedcode\hub\runs\env-0.log" (type "C:\u\.wasmnest\bedcode\hub\runs\env-0.log") else (echo "#
        ));
        assert!(plain.ends_with("exit 0"));
        assert!(!plain.contains("del "));
        // 不得混入 POSIX 语法
        assert!(!plain.contains("[ -f"));
        assert!(!plain.contains("rm -f"));

        let taken = io_script("C:/runs/pi-1.log", true, true);
        assert!(taken.contains(r#"del /f /q "C:/runs/pi-1.log" 2>nul"#));
        assert!(taken.ends_with("exit 0"));
    }

    /// 删除脚本双平台形态
    #[test]
    fn remove_script_forms() {
        assert_eq!(
            remove_script("/d/runs/x.log", false),
            "rm -f '/d/runs/x.log' 2>/dev/null\nexit 0\n"
        );
        assert_eq!(
            remove_script("C:/runs/x.log", true),
            "del /f /q \"C:/runs/x.log\" 2>nul & exit 0"
        );
    }

    /// 单引号路径转义：带空格 / 引号的路径不逃出脚本
    #[test]
    fn unix_script_quotes_path() {
        let s = io_script("/home/a b/it's.log", false, true);
        assert!(s.contains("cat '/home/a b/it'\\''s.log'"), "got: {s}");
    }

    /// 标记识别：标记（带 CRLF / 空格）→ 不存在；空文件仍是「存在但为空」
    #[test]
    fn parse_output_marks_missing() {
        assert_eq!(parse_output(MISSING), None);
        assert_eq!(parse_output(&format!("{MISSING}\r\n")), None);
        assert_eq!(parse_output(&format!("  {MISSING}  ")), None);
        assert_eq!(parse_output(""), Some(String::new()));
        assert_eq!(
            parse_output("== paths ==\n/bin/pi\n"),
            Some("== paths ==\n/bin/pi\n".to_string())
        );
        // 日志里出现标记但不是整份内容 → 仍按原文返回
        assert_eq!(
            parse_output(&format!("log line\n{MISSING}\nmore")),
            Some(format!("log line\n{MISSING}\nmore"))
        );
    }

    /// 路径拒绝集：带 `"` / `%` / 控制字符的路径不得拼进脚本（与 entry 侧同口径）
    #[test]
    fn unsafe_paths_rejected() {
        assert!(path_rejected_for_script("/d/runs/a\"b.log"));
        assert!(path_rejected_for_script("C:/runs/100%/x.log"));
        assert!(!path_rejected_for_script(
            "/home/u/.wasmnest/bedcode/hub/runs/env-0.log"
        ));
    }
}
