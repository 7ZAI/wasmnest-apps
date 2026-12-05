//! 代码智能域命令分派（臂体只做路由，业务在 `domains/code`）。

use crate::code;

pub(crate) fn dispatch(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match name {
        crate::command_surface::code::CODE_OUTLINE => {
            let project_id = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("projectId required"))?;
            let file_path = args
                .get("filePath")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("filePath required"))?;
            code::outline_via_host(project_id, file_path).map_err(anyhow::Error::msg)
        }
        other => Err(anyhow::anyhow!("Unknown command: {other}")),
    }
}
