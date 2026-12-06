//! 从会话启动命令检测执行 agent（CLI 级粒度）。

/// 从会话启动命令检测执行 agent（CLI 级粒度）
///
/// 匹配命令中的 CLI 关键词，如 `claude` / `claude.exe` / 完整路径均识别为 claude。
/// 无法识别返回 "unknown"。
///
/// 注意：识别仅用于选择 profile，未知 agent 不拦截会话（profile 查不到时
/// 按未适配处理，调度与部署自动跳过）。
pub fn detect_agent(command: &str) -> &'static str {
    let lower = command.to_lowercase();
    // 按特异性从高到低匹配，避免 "pi" 等短词误命中
    if lower.contains("claude") {
        return "claude";
    }
    if lower.contains("codex") {
        return "codex";
    }
    if lower.contains("opencode") {
        return "opencode";
    }
    // pi 是短词，仅在命令本体为 pi（含路径/扩展名）时匹配，避免误判
    let first_token = lower.split_whitespace().next().unwrap_or("");
    let basename = first_token
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim_end_matches(".exe");
    if basename == "pi" {
        return "pi";
    }
    "unknown"
}

#[cfg(test)]
mod tests {
    use super::detect_agent;

    #[test]
    fn detect_agent_claude_variants() {
        assert_eq!(detect_agent("claude"), "claude");
        assert_eq!(detect_agent("claude.exe"), "claude");
        assert_eq!(
            detect_agent("C:\\Users\\dev\\AppData\\Roaming\\npm\\claude.cmd"),
            "claude"
        );
        assert_eq!(detect_agent("/usr/local/bin/claude --model opus"), "claude");
        assert_eq!(detect_agent("Claude"), "claude");
    }

    #[test]
    fn detect_agent_other_agents() {
        assert_eq!(detect_agent("codex"), "codex");
        assert_eq!(detect_agent("opencode"), "opencode");
        assert_eq!(detect_agent("/opt/homebrew/bin/pi"), "pi");
        assert_eq!(detect_agent("pi.exe"), "pi");
    }

    #[test]
    fn detect_agent_unknown_and_pi_no_false_positive() {
        assert_eq!(detect_agent("bash"), "unknown");
        assert_eq!(detect_agent("pwsh -NoLogo"), "unknown");
        // "pi" 作为参数出现不应误判（命令本体是 python）
        assert_eq!(detect_agent("python pi_server.py"), "unknown");
    }

    #[test]
    fn detect_agent_claude_wins_over_pi() {
        // claude 优先级高于 pi 短词匹配
        assert_eq!(detect_agent("claude --pi-mode"), "claude");
    }
}
