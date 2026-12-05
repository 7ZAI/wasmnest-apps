//! 项目域命令分派。
//!
//! 臂体只做路由与编排，业务实现在各自域模块。

use crate::project;

pub(crate) fn dispatch(name: &str, args: serde_json::Value) -> anyhow::Result<serde_json::Value> {
    match name {
        crate::command_surface::project::PROJECT_LIST => {
            project::list_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_CREATE => {
            let draft: project::model::ProjectDraft = serde_json::from_value(args)
                .map_err(|e| anyhow::anyhow!("invalid project draft: {}", e))?;
            project::create_via_host(&draft).map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_OPEN => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("id required"))?;
            project::open_via_host(id).map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_GET => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("id required"))?;
            project::get_via_host(id)
                .map(|found| found.unwrap_or(serde_json::Value::Null))
                .map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_RENAME => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("id required"))?;
            let name = args
                .get("name")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("name required"))?;
            project::rename_via_host(id, name).map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_REMOVE => {
            let id = args
                .get("id")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("id required"))?;
            project::remove_via_host(id).map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_PICK_DIR => {
            project::pick_dir_via_host().map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_FILE_TREE => {
            let project_id = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("projectId required"))?;
            let dir_path = args.get("dirPath").and_then(|v| v.as_str()).unwrap_or("");
            let exclude_dirs: Option<Vec<String>> = args
                .get("excludeDirs")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                });
            project::files::tree_via_host(project_id, dir_path, exclude_dirs.as_deref())
                .map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_FILE_CONTENT => {
            let project_id = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("projectId required"))?;
            let file_path = args
                .get("filePath")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("filePath required"))?;
            project::files::content_via_host(project_id, file_path).map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_GIT_LOG => {
            let project_id = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("projectId required"))?;
            let limit = args
                .get("limit")
                .and_then(|v| v.as_u64())
                .map(|value| value as usize);
            project::git::graph_via_host(project_id, limit).map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_FILE_STAT => {
            let project_id = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("projectId required"))?;
            let paths: Vec<String> = args
                .get("paths")
                .and_then(|v| v.as_array())
                .ok_or_else(|| anyhow::anyhow!("paths required"))?
                .iter()
                .map(|value| {
                    value
                        .as_str()
                        .map(str::to_string)
                        .ok_or_else(|| anyhow::anyhow!("paths must be strings"))
                })
                .collect::<anyhow::Result<Vec<String>>>()?;
            project::files::stat_via_host(project_id, &paths).map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_FILE_DIFF => {
            let project_id = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("projectId required"))?;
            let file_path = args
                .get("filePath")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("filePath required"))?;
            project::git::diff_via_host(project_id, file_path).map_err(anyhow::Error::msg)
        }
        crate::command_surface::project::PROJECT_GIT_STATUS => {
            let project_id = args
                .get("projectId")
                .and_then(|v| v.as_str())
                .ok_or_else(|| anyhow::anyhow!("projectId required"))?;
            project::git::changes_via_host(project_id).map_err(anyhow::Error::msg)
        }
        other => Err(anyhow::anyhow!("Unknown command: {other}")),
    }
}
