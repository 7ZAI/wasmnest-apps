//! 交互门控：问题解析、三档策略、幂等摘要与状态迁移（纯逻辑）。
//!
//! 本模块刻意不接收任务状态事实：自动放行只能依据问题自身内容与编排列策略，
//! 不得读取屏幕推断 / fallback 状态。

use serde_json::Value;
use sha2::{Digest, Sha256};

use super::model::GatePolicy;

/// 门控默认超时：人在思考时节点墙钟暂停，由 deadline 接管。
pub(crate) const GATE_TIMEOUT_MS: i64 = 900_000;
/// 只读白名单版本：随代码发布，无运行时变更入口。
pub(crate) const READONLY_ALLOW_VERSION: u32 = 1;
/// 升到 `all` 必须逐字匹配的确认串。
pub(crate) const ALL_CONFIRM: &str = "enable-all-auto-approve";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum QuestionKind {
    Permission,
    Question,
    Unknown,
}

impl QuestionKind {
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            QuestionKind::Permission => "permission",
            QuestionKind::Question => "question",
            QuestionKind::Unknown => "unknown",
        }
    }

    fn from_wire(value: &str) -> Self {
        match value {
            "permission" => QuestionKind::Permission,
            "question" => QuestionKind::Question,
            _ => QuestionKind::Unknown,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct QuestionOption {
    pub value: String,
    pub label: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct QuestionItem {
    pub kind: QuestionKind,
    pub tool: Option<String>,
    pub prompt: Option<String>,
    /// 权限请求携带的命令（如 `Bash(command="git status")`）。
    pub command: Option<String>,
    pub options: Vec<QuestionOption>,
    pub default_option: Option<String>,
}

/// 任务域注解槽里的原始问题 + 稳定摘要：解析失败也保留 raw，建「无内容 gate」。
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TaskQuestions {
    pub raw: Value,
    pub digest: String,
    pub items: Vec<QuestionItem>,
    pub parse_error: Option<String>,
    pub missing: bool,
}

impl TaskQuestions {
    pub(crate) fn kind(&self) -> QuestionKind {
        if self.items.is_empty() {
            return QuestionKind::Unknown;
        }
        if self
            .items
            .iter()
            .any(|item| item.kind == QuestionKind::Permission)
        {
            QuestionKind::Permission
        } else {
            QuestionKind::Question
        }
    }

    /// 事件与收件箱只存问题摘要，不存完整文本。
    pub(crate) fn summary(&self) -> String {
        let prompt = self
            .items
            .iter()
            .find_map(|item| item.prompt.as_deref())
            .unwrap_or("");
        let text: String = prompt.chars().take(120).collect();
        if self.missing {
            "questions-missing".to_string()
        } else {
            text
        }
    }
}

/// 解析任务问题槽；非法 JSON / 非数组 / 无有效项都退化为「无内容 gate」，不静默放行。
pub(crate) fn parse_questions(raw: Option<&Value>) -> TaskQuestions {
    let Some(raw) = raw else {
        return TaskQuestions {
            raw: Value::Null,
            digest: questions_digest(&Value::Null),
            items: Vec::new(),
            parse_error: None,
            missing: true,
        };
    };
    let mut items = Vec::new();
    let mut parse_error = None;
    match raw.as_array() {
        None => {
            parse_error = Some("questions must be a JSON array".to_string());
        }
        Some(values) => {
            for value in values {
                match parse_item(value) {
                    Ok(item) => items.push(item),
                    Err(error) => {
                        if parse_error.is_none() {
                            parse_error = Some(error);
                        }
                    }
                }
            }
        }
    }
    TaskQuestions {
        raw: raw.clone(),
        digest: questions_digest(raw),
        missing: items.is_empty(),
        items,
        parse_error,
    }
}

fn parse_item(value: &Value) -> Result<QuestionItem, String> {
    let object = value
        .as_object()
        .ok_or_else(|| "question entries must be objects".to_string())?;
    let kind = object
        .get("kind")
        .and_then(Value::as_str)
        .map(QuestionKind::from_wire)
        .unwrap_or(QuestionKind::Unknown);
    let tool = object
        .get("tool")
        .and_then(Value::as_str)
        .map(str::to_string);
    let prompt = object
        .get("prompt")
        .or_else(|| object.get("question"))
        .or_else(|| object.get("message"))
        .and_then(Value::as_str)
        .map(str::to_string);
    let command = object
        .get("command")
        .or_else(|| object.get("input").and_then(|input| input.get("command")))
        .and_then(Value::as_str)
        .map(str::to_string);
    let mut options = Vec::new();
    if let Some(values) = object.get("options").and_then(Value::as_array) {
        for option in values {
            match option {
                Value::String(value) => options.push(QuestionOption {
                    value: value.clone(),
                    label: value.clone(),
                }),
                Value::Object(map) => {
                    let value = map
                        .get("value")
                        .or_else(|| map.get("id"))
                        .and_then(Value::as_str);
                    let label = map
                        .get("label")
                        .or_else(|| map.get("title"))
                        .and_then(Value::as_str);
                    if let Some(text) = value.or(label) {
                        options.push(QuestionOption {
                            value: value.unwrap_or(text).to_string(),
                            label: label.unwrap_or(text).to_string(),
                        });
                    }
                }
                _ => {}
            }
        }
    }
    let default_option = object
        .get("defaultOption")
        .or_else(|| object.get("default_option"))
        .or_else(|| object.get("default"))
        .and_then(Value::as_str)
        .map(str::to_string);
    Ok(QuestionItem {
        kind,
        tool,
        prompt,
        command,
        options,
        default_option,
    })
}

/// 问题摘要：对象键由 serde_json 的 BTreeMap 保证稳定顺序。
pub(crate) fn questions_digest(raw: &Value) -> String {
    digest_of(&raw.to_string())
}

/// 用户答复的幂等键：同一选项 + 同一正文只产生一次副作用。
pub(crate) fn answer_digest(option: &str, text: &str) -> String {
    digest_of(&format!("{option}\u{1f}{text}"))
}

fn digest_of(value: &str) -> String {
    let digest = Sha256::digest(value.as_bytes());
    digest
        .iter()
        .take(16)
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct AutoAnswer {
    pub option: String,
    pub policy: &'static str,
}

/// 三档策略的唯一入口：`off` 不自动答复；匹配失败一律交回用户（fail-closed）。
pub(crate) fn policy_decision(
    policy: GatePolicy,
    questions: &TaskQuestions,
) -> Option<AutoAnswer> {
    if questions.items.is_empty() {
        return None;
    }
    match policy {
        GatePolicy::Off => None,
        GatePolicy::Readonly => {
            if !questions.items.iter().all(readonly_allowed) {
                return None;
            }
            let mut option = None;
            for item in &questions.items {
                option = Some(allow_once_option(item)?);
            }
            Some(AutoAnswer {
                option: option?,
                policy: "readonly",
            })
        }
        GatePolicy::All => {
            let mut option = None;
            for item in &questions.items {
                option = Some(default_or_deny(item)?);
            }
            Some(AutoAnswer {
                option: option?,
                policy: "all",
            })
        }
    }
}

fn allow_once_option(item: &QuestionItem) -> Option<String> {
    let preferred = item.options.iter().find(|option| {
        let text = format!("{} {}", option.value, option.label).to_ascii_lowercase();
        text.contains("allow")
            && (text.contains("once") || text.contains("this time") || !text.contains("always"))
    });
    preferred
        .or_else(|| {
            item.options.iter().find(|option| {
                option
                    .value
                    .to_ascii_lowercase()
                    .contains("allow")
            })
        })
        .map(|option| option.value.clone())
}

fn default_or_deny(item: &QuestionItem) -> Option<String> {
    if let Some(default) = &item.default_option {
        return Some(default.clone());
    }
    item.options
        .iter()
        .find(|option| {
            let text = format!("{} {}", option.value, option.label).to_ascii_lowercase();
            text.contains("deny") || text.contains("reject") || text == "no"
        })
        .map(|option| option.value.clone())
}

const READONLY_TOOLS: [&str; 5] = ["Read", "Glob", "Grep", "LS", "NotebookRead"];
const READONLY_COMMANDS: [&str; 11] = [
    "git status", "git diff", "git log", "git show", "ls", "cat", "head", "tail", "rg",
    "grep", "find",
];

fn readonly_allowed(item: &QuestionItem) -> bool {
    if item.kind != QuestionKind::Permission {
        return false;
    }
    let tool = item.tool.as_deref().unwrap_or("");
    if READONLY_TOOLS.contains(&tool) {
        return true;
    }
    if tool != "Bash" {
        return false;
    }
    let Some(command) = item.command.as_deref() else {
        return false;
    };
    bash_is_readonly(command)
}

/// Bash 只读判定：首两个 token 命中白名单，且不含重定向、管道写、交互与命令串联。
fn bash_is_readonly(command: &str) -> bool {
    let lowered = command.trim().to_ascii_lowercase();
    if lowered.is_empty() {
        return false;
    }
    if lowered.contains('>')
        || lowered.contains('<')
        || lowered.contains('|')
        || lowered.contains("&&")
        || lowered.contains(';')
        || lowered.contains("||")
        || lowered.split_whitespace().any(|token| {
            token == "-i" || token == "--interactive" || token == "tee"
        })
    {
        return false;
    }
    let tokens: Vec<&str> = lowered.split_whitespace().collect();
    let head = tokens.first().copied().unwrap_or("");
    let sub = tokens.get(1).copied().unwrap_or("");
    let two = if sub.is_empty() {
        head.to_string()
    } else {
        format!("{head} {sub}")
    };
    READONLY_COMMANDS.contains(&two.as_str())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum GateTransition {
    Answer,
    Expire,
    Cancel,
}

/// 状态机：open(expired) 可答复；open 可过期；open/expired 可取消。
pub(crate) fn can_transition(
    from: super::model::GateStatus,
    action: GateTransition,
) -> bool {
    use super::model::GateStatus;
    match (from, action) {
        (GateStatus::Open, GateTransition::Answer) => true,
        (GateStatus::Expired, GateTransition::Answer) => true,
        (GateStatus::Open, GateTransition::Expire) => true,
        (GateStatus::Open | GateStatus::Expired, GateTransition::Cancel) => true,
        _ => false,
    }
}

#[cfg(test)]
mod tests;