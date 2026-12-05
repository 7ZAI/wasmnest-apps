//! 平台分派与脚本安全工具（纯函数，无宿主调用）
//!
//! 从 lib.rs 抽出的横切工具：wasm 目标下编译期 `cfg!` 不可用，宿主 OS 由
//! activate 时经 `ConfigKey::OsPlatform` 缓存进 [`OS_PLATFORM`]；shell 脚本
//! 构造与用户可控路径的转义/拒绝规则三端共用（detect / install / skills /
//! usage 的脚本都以 `== 分段 ==` 标记输出，共用同一套安全底线）。

use std::sync::OnceLock;

/// 宿主 OS（activate 时经 `ConfigKey::OsPlatform` 缓存，见模块注释）
pub(crate) static OS_PLATFORM: OnceLock<String> = OnceLock::new();

/// 宿主是否为 Windows（运行时分派依据：wasm 下编译期 cfg 不可用）
pub(crate) fn is_windows() -> bool {
    OS_PLATFORM
        .get()
        .map(|p| p == "windows")
        .unwrap_or_else(|| cfg!(windows))
}

/// 宿主平台名（`std::env::consts::OS` 值域：linux / windows / macos / …）。
/// wasm 目标下取 activate 缓存的 `os.platform`；native 编译（单测）回退编译期。
/// 概览环境条「系统」行的唯一来源——不经 shell 采集。
pub(crate) fn os_platform() -> String {
    OS_PLATFORM
        .get()
        .cloned()
        .unwrap_or_else(|| std::env::consts::OS.to_string())
}

/// POSIX shell 单引号包裹转义：`'` → `'\''`。
///
/// 用户可控路径（add-source 自定义来源 / import 目录）进枚举脚本前必须经此
/// 转义：单引号内 `"` / `$()` / 反引号 / `;` 全部中和，杜绝 shell 注入。
/// 路径为绝对路径（校验于 add_source / import_local），不存在前导 `-` 被
/// find 当作选项解释的面。
pub(crate) fn sh_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "'\\''"))
}

/// 路径进 shell 脚本前的双平台统一兜底校验：拒绝控制字符（含换行——会破坏
/// `== 分段 ==` 标记解析）、双引号与 `%`。
///
/// 双引号会逃出 Windows cmd 的双引号包裹；`%` 在 cmd 命令行上下文无法转义
/// （caret 不覆盖 %，`%%` 折叠是 batch 文件语义）——%VAR% 展开会把枚举根
/// 重定向，故在入口直接拒绝（合法 Windows 路径含 % 的极少，可接受）。
/// POSIX 单引号转义后本可承载这些字符，双平台统一收紧。
pub(crate) fn path_rejected_for_script(path: &str) -> bool {
    path.chars().any(|c| c.is_control() || c == '"' || c == '%')
}

/// cmd 命令行元字符：宿主不给无空格的参数补引号时必须 caret 转义，否则会被
/// cmd 当成命令分隔 / 重定向 / 分组。`%` 无法在命令行上下文转义，由
/// [`path_rejected_for_script`] 在入口拒绝。
const CMD_META_CHARS: [char; 7] = ['&', '|', '<', '>', '^', '(', ')'];

/// Windows 脚本固定前缀：切到 UTF-8 代码页。
///
/// 宿主的 `fs_read` 只接受 UTF-8，而 cmd 的本地化报错（中文系统「不是内部或
/// 外部命令」等）按 OEM 代码页（CP936）落盘——整段输出解码失败，探测全线掉
/// 成「检测失败」。切码页后 cmd 与子进程（where / npm / ver）的输出统一为
/// UTF-8。前缀恒为 `cmd /C` 命令行的首段且不含引号，cmd 因此不会走剥引号
/// 规则（见 [`cmd_tokens`]）。
const WINDOWS_UTF8_PREFIX: [&str; 5] = ["chcp", "65001", ">nul", "2>&1", "&"];

/// 进程启动三要素按平台分派（纯函数，双平台可测）：
/// unix 登录 shell（`-lc`，bashrc/nvm PATH 注入，与宿主 PTY 命令构建同模式）；
/// Windows `cmd /C`（GUI 进程 PATH 来自注册表用户环境，npm shim 经 PATHEXT 解析）。
///
/// Windows 侧按词切参数（[`cmd_tokens`]，让脚本里的引号真正生效）并前置
/// UTF-8 码页切换（[`WINDOWS_UTF8_PREFIX`]，让输出可被宿主的 UTF-8 读取面
/// 解码）。
pub(crate) fn shell_invocation(script: String, windows: bool) -> (String, Vec<String>) {
    if windows {
        let mut args = Vec::with_capacity(WINDOWS_UTF8_PREFIX.len() + 8);
        args.push("/C".to_string());
        args.extend(WINDOWS_UTF8_PREFIX.iter().map(|s| (*s).to_string()));
        args.extend(cmd_tokens(&script));
        ("cmd".to_string(), args)
    } else {
        ("/bin/bash".to_string(), vec!["-lc".to_string(), script])
    }
}

/// 把一段 cmd 脚本文本切成 `cmd /C` 的参数序列（引号只作分组、不进参数）。
///
/// 宿主进程层按 MSVC 规则拼命令行：含空格 / 制表符的参数补 `"`，参数内的
/// `"` 一律转义成 `\"`。而 cmd 只在命令行**首字符是引号**时才剥掉首尾一对
/// 引号——「整段脚本塞进一个参数」恰好命中这条规则，于是脚本里每个引号都变
/// 成 `\"`，`set "PATH=…"` / `if exist "…"` / `rd /S /Q "…"` 全部指向错目标。
/// 按词切开后：宿主为含空格的词补的引号正是 cmd 需要的定界，命令行首字符恒
/// 为 `chcp`，cmd 拿到的是与脚本逐字等价的命令行。
///
/// 引号分组内的内容是数据（路径等）：宿主不给无空格的参数补引号，其中的元
/// 字符必须 caret 转义；含空格的参数由宿主补引号，元字符在引号内本就惰性，
/// 再转义反而把 caret 变成字面量。未加引号的词（`&` / `2>&1` / `(echo` 等
/// 语法）原样透传。
///
/// 闭引号即词边界：分组后紧跟的裸语法（`"{dst}")` 的 `)`）必须独立成词，
/// 否则会随数据一起被宿主补引号而丢掉语法含义。引号**前**的裸前缀不切
/// （`set X="a b"` 要整体成词才等价于 `set "X=a b"`）。
///
/// 换行在 cmd 里是命令分隔符，单独成词保留（丢弃会把两条命令粘成一条）。
fn cmd_tokens(script: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let mut data_word = false;
    for ch in script.chars() {
        match ch {
            '"' => {
                if in_quotes {
                    push_cmd_token(&mut tokens, &mut current, &mut data_word);
                } else {
                    data_word = true;
                }
                in_quotes = !in_quotes;
            }
            ' ' | '\t' if !in_quotes => push_cmd_token(&mut tokens, &mut current, &mut data_word),
            '\n' | '\r' if !in_quotes => {
                push_cmd_token(&mut tokens, &mut current, &mut data_word);
                tokens.push(ch.to_string());
            }
            _ => current.push(ch),
        }
    }
    push_cmd_token(&mut tokens, &mut current, &mut data_word);
    tokens
}

/// 落一个词：空词丢弃（宿主会给空参数补引号，首个空参数即触发 cmd 的剥引号
/// 规则）；引号分组内且无空格的词转义元字符，其余原样。
fn push_cmd_token(tokens: &mut Vec<String>, current: &mut String, data_word: &mut bool) {
    if !current.is_empty() {
        if *data_word && !current.contains([' ', '\t']) {
            let mut escaped = String::with_capacity(current.len());
            for ch in current.chars() {
                if CMD_META_CHARS.contains(&ch) {
                    escaped.push('^');
                }
                escaped.push(ch);
            }
            tokens.push(escaped);
        } else {
            tokens.push(std::mem::take(current));
        }
    }
    current.clear();
    *data_word = false;
}

#[cfg(test)]
mod tests {
    use super::*;

    /// shell 分派纯函数：unix 登录 shell 整段脚本单参数；Windows 按词切参数
    /// 并前置 UTF-8 码页切换（两端形态锁定）
    #[test]
    fn shell_invocation_platforms() {
        let (cmd, args) = shell_invocation("npm install -g pi".to_string(), false);
        assert_eq!(cmd, "/bin/bash");
        assert_eq!(
            args,
            vec!["-lc".to_string(), "npm install -g pi".to_string()]
        );

        let (cmd, args) = shell_invocation("npm install -g pi".to_string(), true);
        assert_eq!(cmd, "cmd");
        assert_eq!(
            args,
            vec!["/C", "chcp", "65001", ">nul", "2>&1", "&", "npm", "install", "-g", "pi"]
        );
    }

    /// 引号分组成词：`set "PATH=…"` 的值（可含空格 / `%PATH%`）整词保留，由
    /// 宿主补引号；无空格的路径去引号后与原语义等价
    #[test]
    fn cmd_tokens_quoted_groups_become_words() {
        assert_eq!(
            cmd_tokens(r#"set "PATH=C:/a b;%PATH%""#),
            vec!["set", "PATH=C:/a b;%PATH%"]
        );
        assert_eq!(
            cmd_tokens(r#"if exist "C:/r" mkdir "C:/r""#),
            vec!["if", "exist", "C:/r", "mkdir", "C:/r"]
        );
        assert_eq!(
            cmd_tokens(r#"powershell -NoProfile -Command "[math]::Floor($x.F / 1GB)""#),
            vec![
                "powershell",
                "-NoProfile",
                "-Command",
                "[math]::Floor($x.F / 1GB)"
            ]
        );
    }

    /// 引号分组内无空格的词转义元字符（宿主不补引号）；语法词原样透传
    #[test]
    fn cmd_tokens_escapes_metachars_only_in_data_words() {
        assert_eq!(
            cmd_tokens(r#"if exist "C:/a&b" del "C:/a&b""#),
            vec!["if", "exist", "C:/a^&b", "del", "C:/a^&b"]
        );
        assert_eq!(
            cmd_tokens(r#"dir /b "C:/a(b)" 2>nul & echo == hit =="#),
            vec![
                "dir",
                "/b",
                "C:/a^(b^)",
                "2>nul",
                "&",
                "echo",
                "==",
                "hit",
                "=="
            ]
        );
        // 含空格的分组词由宿主补引号，元字符在引号内惰性，不再转义
        assert_eq!(cmd_tokens(r#"mkdir "C:/a & b""#), vec!["mkdir", "C:/a & b"]);
    }

    /// 空词丢弃（宿主会给空参数补引号）、换行单独成词（cmd 的命令分隔符）
    #[test]
    fn cmd_tokens_drops_empty_and_keeps_newlines() {
        assert_eq!(cmd_tokens("  a   b  "), vec!["a", "b"]);
        assert_eq!(cmd_tokens(r#""""#), Vec::<String>::new());
        assert_eq!(cmd_tokens("a\nb"), vec!["a", "\n", "b"]);
    }

    /// 闭引号即词边界：分组后紧跟的裸语法独立成词（`"{dst}")` 的 `)` 不能被
    /// 宿主连同路径一起补引号）；引号前的裸前缀不切（等价 `set "X=a b"`）
    #[test]
    fn cmd_tokens_closing_quote_ends_the_word() {
        assert_eq!(
            cmd_tokens(r#"move /Y "C:/t/node" "C:/r/v24")"#),
            vec!["move", "/Y", "C:/t/node", "C:/r/v24", ")"]
        );
        assert_eq!(cmd_tokens(r#"set X="a b""#), vec!["set", "X=a b"]);
    }

    /// 宿主拼出的命令行：参数内不得有引号（会被转义成 `\"`），且 `cmd /C`
    /// 之后首字符不得是引号（否则 cmd 剥掉首尾一对引号）
    #[test]
    fn windows_command_line_survives_host_quoting() {
        let script = r#"set "PATH=C:/a b;%PATH%" & set "npm_config_prefix=C:/a b" & echo == node == & node --version 2>&1"#;
        let (_, args) = shell_invocation(script.to_string(), true);
        let line = args
            .iter()
            .map(|arg| {
                assert!(!arg.contains('"'), "参数内引号会被宿主转义: {arg:?}");
                if arg.contains([' ', '\t']) {
                    format!("\"{arg}\"")
                } else {
                    arg.clone()
                }
            })
            .collect::<Vec<_>>()
            .join(" ");
        assert!(
            !line.strip_prefix("/C ").unwrap().starts_with('"'),
            "cmd /C 首字符为引号时剥首尾引号: {line}"
        );
        assert_eq!(
            line,
            r#"/C chcp 65001 >nul 2>&1 & set "PATH=C:/a b;%PATH%" & set "npm_config_prefix=C:/a b" & echo == node == & node --version 2>&1"#
        );
    }

    /// POSIX 单引号转义：双引号 / $() / 反引号 / 分号均被包裹中和；
    /// 单引号自身经 '\'' 转义不逃逸
    #[test]
    fn sh_quote_neutralizes_shell_metachars() {
        assert_eq!(sh_quote("/tmp/a;$(x)"), "'/tmp/a;$(x)'");
        assert_eq!(sh_quote("/tmp/it's"), "'/tmp/it'\\''s'");
        assert_eq!(sh_quote("plain"), "'plain'");
    }

    /// 脚本入口拒绝集：控制字符（含换行）/ 双引号 / %（双平台统一收紧，
    /// Windows cmd 无法在命令行上下文转义 %，引号会逃出双引号包裹）
    #[test]
    fn path_rejected_for_script_set() {
        assert!(!path_rejected_for_script("/tmp/normal dir/with space"));
        assert!(path_rejected_for_script("/tmp/a\nb"));
        assert!(path_rejected_for_script("/tmp/a\"b"));
        assert!(path_rejected_for_script("/tmp/100%"));
        assert!(path_rejected_for_script("/tmp/\u{1}"));
    }
}
