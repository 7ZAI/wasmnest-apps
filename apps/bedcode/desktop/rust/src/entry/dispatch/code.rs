//! 代码智能域命令分派（臂体只做路由，业务在 `domains/code`）。

use crate::code;

pub(crate) fn dispatch(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match name {
        crate::command_surface::code::CODE_OUTLINE => {
            let project_id = required_str(&args, "projectId")?;
            let file_path = required_str(&args, "filePath")?;
            code::outline_via_host(project_id, file_path).map_err(anyhow::Error::msg)
        }
        crate::command_surface::code::CODE_DEFINITION => {
            let project_id = required_str(&args, "projectId")?;
            let file_path = required_str(&args, "filePath")?;
            let line = required_u32(&args, "line")?;
            let column = required_u32(&args, "column")?;
            code::definition_via_host(project_id, file_path, line, column)
                .map_err(anyhow::Error::msg)
        }
        other => Err(anyhow::anyhow!("Unknown command: {other}")),
    }
}

fn required_str<'a>(args: &'a serde_json::Value, key: &str) -> anyhow::Result<&'a str> {
    args.get(key)
        .and_then(|value| value.as_str())
        .ok_or_else(|| anyhow::anyhow!("{key} required"))
}

fn required_u32(args: &serde_json::Value, key: &str) -> anyhow::Result<u32> {
    let value = args
        .get(key)
        .and_then(|value| value.as_u64())
        .ok_or_else(|| anyhow::anyhow!("{key} required"))?;
    u32::try_from(value).map_err(|_| anyhow::anyhow!("{key} out of range"))
}
