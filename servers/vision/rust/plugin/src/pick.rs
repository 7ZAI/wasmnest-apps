//! 选图命令（`vision.pick-image`）的宿主适配与门禁
//!
//! 流程：宿主系统选择器（`platform_pick_files`，需 `fs:pick` 权限）→ `fs_stat`
//! 检查大小 / 文件类型（需 `fs:read` 权限）→ `fs_read` 读入 → 校验图片字节并
//! 编码成 `{ mime, dataBase64, bytes }`。用户取消返回 `{ cancelled: true }`；
//! 其余失败带稳定错误码（`pick-unavailable` / `image-invalid` / `image-too-large`
//! / `image-read-failed`）。
//!
//! 已知平台限制：发布版 SDK `0.0.5` 的 `HostFs::fs_read` 只返回 UTF-8 文本
//! （宿主侧 `read_to_string`），二进制图片会被宿主拒绝并映射为 `image-read-failed`。
//! 宿主提供二进制读取原语后，只需替换 [`WasmPickHost::read_bytes`] 的实现，
//! 本文件的校验与回执形状不变。

use serde_json::{json, Value};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::host::{HostFs, HostPlatform};
#[cfg(target_arch = "wasm32")]
use wasmnest_plugin_api::WasmHost;

use wasmnest_vision_core::pick::picked_from_bytes;
use wasmnest_vision_core::{mime_for_path, redact_secrets_in_text, VisionError, MAX_IMAGE_BYTES};

/// 文件元数据的最小投影（与 `fs_stat` 对齐）
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PickStat {
    pub size: u64,
    pub is_file: bool,
}

/// 宿主选择器 / 文件读取抽象（native 单测用替身）
pub trait PickHost {
    /// 弹出系统选择器；用户取消返回空数组
    fn pick_files(&self) -> Result<Vec<String>, String>;
    /// 文件元数据；不存在返回 `Ok(None)`
    fn stat(&self, path: &str) -> Result<Option<PickStat>, String>;
    /// 读取文件字节；不存在返回 `Ok(None)`
    fn read_bytes(&self, path: &str) -> Result<Option<Vec<u8>>, String>;
}

/// 生产实现：桌面宿主 SDK
#[derive(Debug, Clone, Copy, Default)]
pub struct WasmPickHost;

#[cfg(target_arch = "wasm32")]
impl PickHost for WasmPickHost {
    fn pick_files(&self) -> Result<Vec<String>, String> {
        WasmHost
            .platform_pick_files()
            .map_err(|error| error.message)
    }

    fn stat(&self, path: &str) -> Result<Option<PickStat>, String> {
        WasmHost
            .fs_stat(path)
            .map(|value| value.map(|stat| PickStat {
                size: stat.size,
                is_file: stat.is_file,
            }))
            .map_err(|error| error.message)
    }

    fn read_bytes(&self, path: &str) -> Result<Option<Vec<u8>>, String> {
        // `fs_read` 的契约是文本（UTF-8）；二进制图片会以宿主错误返回，由上层
        // 映射为 `image-read-failed`。见模块头注释。
        WasmHost
            .fs_read(path)
            .map(|value| value.map(String::into_bytes))
            .map_err(|error| error.message)
    }
}

#[cfg(not(target_arch = "wasm32"))]
impl PickHost for WasmPickHost {
    fn pick_files(&self) -> Result<Vec<String>, String> {
        Err("image picker is unavailable outside the wasm runtime".to_string())
    }

    fn stat(&self, _path: &str) -> Result<Option<PickStat>, String> {
        Err("image picker is unavailable outside the wasm runtime".to_string())
    }

    fn read_bytes(&self, _path: &str) -> Result<Option<Vec<u8>>, String> {
        Err("image picker is unavailable outside the wasm runtime".to_string())
    }
}

fn error_result(error: VisionError) -> String {
    format!(
        "{}: {}",
        error.kind(),
        redact_secrets_in_text(&error.to_string())
    )
}

/// `vision.pick-image` 的业务实现
pub fn pick_image(host: &impl PickHost) -> Result<Value, String> {
    let paths = host
        .pick_files()
        .map_err(|error| error_result(VisionError::PickUnavailable(error)))?;
    let Some(path) = paths.first() else {
        return Ok(json!({ "cancelled": true }));
    };
    let stat = host
        .stat(path)
        .map_err(|error| error_result(VisionError::ImageReadFailed(error)))?;
    let Some(stat) = stat else {
        return Err(error_result(VisionError::ImageInvalid(
            "selected file does not exist".to_string(),
        )));
    };
    if !stat.is_file {
        return Err(error_result(VisionError::ImageInvalid(
            "selected path is not a regular file".to_string(),
        )));
    }
    if stat.size > MAX_IMAGE_BYTES as u64 {
        return Err(error_result(VisionError::ImageTooLarge {
            bytes: usize::try_from(stat.size).unwrap_or(usize::MAX),
            limit: MAX_IMAGE_BYTES,
        }));
    }
    let Some(mime) = mime_for_path(path) else {
        return Err(error_result(VisionError::ImageInvalid(
            "unsupported image file extension".to_string(),
        )));
    };
    let bytes = host
        .read_bytes(path)
        .map_err(|error| error_result(VisionError::ImageReadFailed(error)))?
        .ok_or_else(|| {
            error_result(VisionError::ImageInvalid(
                "selected file does not exist".to_string(),
            ))
        })?;
    let picked = picked_from_bytes(mime, &bytes).map_err(error_result)?;
    Ok(json!({
        "mime": picked.mime,
        "dataBase64": picked.data_base64,
        "bytes": picked.bytes,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    const PNG: &[u8] = &[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a, 0x01];

    struct FakeHost {
        pick: Result<Vec<String>, String>,
        stat: Result<Option<PickStat>, String>,
        read: Result<Option<Vec<u8>>, String>,
        stats: RefCell<Vec<String>>,
        reads: RefCell<Vec<String>>,
    }

    impl FakeHost {
        fn ok(path: &str, size: u64, bytes: Vec<u8>) -> Self {
            Self {
                pick: Ok(vec![path.to_string()]),
                stat: Ok(Some(PickStat {
                    size,
                    is_file: true,
                })),
                read: Ok(Some(bytes)),
                stats: RefCell::new(Vec::new()),
                reads: RefCell::new(Vec::new()),
            }
        }
    }

    impl PickHost for FakeHost {
        fn pick_files(&self) -> Result<Vec<String>, String> {
            self.pick.clone()
        }
        fn stat(&self, path: &str) -> Result<Option<PickStat>, String> {
            self.stats.borrow_mut().push(path.to_string());
            self.stat.clone()
        }
        fn read_bytes(&self, path: &str) -> Result<Option<Vec<u8>>, String> {
            self.reads.borrow_mut().push(path.to_string());
            self.read.clone()
        }
    }

    #[test]
    fn picker_failure_maps_to_pick_unavailable() {
        let host = FakeHost {
            pick: Err("platform picker unavailable".to_string()),
            stat: Ok(None),
            read: Ok(None),
            stats: RefCell::new(Vec::new()),
            reads: RefCell::new(Vec::new()),
        };
        let error = pick_image(&host).unwrap_err();
        assert!(error.starts_with("pick-unavailable: "), "{error}");
    }

    #[test]
    fn user_cancel_returns_cancelled_without_reading() {
        let host = FakeHost {
            pick: Ok(Vec::new()),
            stat: Ok(None),
            read: Ok(None),
            stats: RefCell::new(Vec::new()),
            reads: RefCell::new(Vec::new()),
        };
        assert_eq!(pick_image(&host).unwrap(), json!({ "cancelled": true }));
        assert!(host.stats.borrow().is_empty());
        assert!(host.reads.borrow().is_empty());
    }

    #[test]
    fn missing_or_non_file_or_unknown_extension_is_rejected() {
        let missing = FakeHost {
            pick: Ok(vec!["/tmp/a.png".to_string()]),
            stat: Ok(None),
            read: Ok(None),
            stats: RefCell::new(Vec::new()),
            reads: RefCell::new(Vec::new()),
        };
        assert!(pick_image(&missing)
            .unwrap_err()
            .starts_with("image-invalid: "));

        let directory = FakeHost {
            pick: Ok(vec!["/tmp/a.png".to_string()]),
            stat: Ok(Some(PickStat {
                size: 0,
                is_file: false,
            })),
            read: Ok(None),
            stats: RefCell::new(Vec::new()),
            reads: RefCell::new(Vec::new()),
        };
        assert!(pick_image(&directory)
            .unwrap_err()
            .starts_with("image-invalid: "));

        let unknown = FakeHost::ok("/tmp/a.txt", 10, PNG.to_vec());
        assert!(pick_image(&unknown)
            .unwrap_err()
            .starts_with("image-invalid: "));
    }

    #[test]
    fn oversized_file_is_rejected_before_reading() {
        let host = FakeHost::ok(
            "/tmp/a.png",
            MAX_IMAGE_BYTES as u64 + 1,
            Vec::new(),
        );
        assert!(pick_image(&host)
            .unwrap_err()
            .starts_with("image-too-large: "));
        assert!(host.reads.borrow().is_empty());
    }

    #[test]
    fn read_failure_maps_to_image_read_failed() {
        let host = FakeHost {
            pick: Ok(vec!["/tmp/a.png".to_string()]),
            stat: Ok(Some(PickStat {
                size: 10,
                is_file: true,
            })),
            read: Err("stream did not contain valid UTF-8".to_string()),
            stats: RefCell::new(Vec::new()),
            reads: RefCell::new(Vec::new()),
        };
        let error = pick_image(&host).unwrap_err();
        assert!(error.starts_with("image-read-failed: "), "{error}");
    }

    #[test]
    fn valid_png_returns_mime_base64_and_bytes() {
        let host = FakeHost::ok("/tmp/a.png", PNG.len() as u64, PNG.to_vec());
        let value = pick_image(&host).unwrap();
        assert_eq!(value["mime"], "image/png");
        assert_eq!(value["bytes"], PNG.len());
        assert_eq!(
            value["dataBase64"],
            base64_encode(PNG)
        );
    }

    fn base64_encode(bytes: &[u8]) -> String {
        let picked = picked_from_bytes("image/png", bytes).unwrap();
        picked.data_base64
    }
}
