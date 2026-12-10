//! `ws_terminal` 单测：水位 / drain / 帧 / 结构锁。

mod drain;
mod frames;
mod pump;
mod structure;
mod watermark;

fn fn_body(src: &str, signature: &str) -> String {
    let start = src
        .find(signature)
        .unwrap_or_else(|| panic!("source must contain {signature}"));
    let bytes = src.as_bytes();
    let mut depth = 0usize;
    let mut in_str = false;
    let mut i = start;
    while i < bytes.len() {
        match bytes[i] {
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return src[start..=i].to_string();
                }
            }
            // 跳过字符串字面量里的花括号（错误文案里带 `{client_id}`）
            b'"' if !in_str => in_str = true,
            b'"' if in_str => in_str = false,
            _ => {}
        }
        i += 1;
    }
    panic!("unbalanced braces after {signature}");
}

fn ws_terminal_sources() -> Vec<(String, String)> {
    let dir = format!(
        "{}/src/domains/terminal/ws_terminal",
        env!("CARGO_MANIFEST_DIR")
    );
    let mut paths: Vec<_> = std::fs::read_dir(&dir)
        .expect("read ws_terminal dir")
        .map(|entry| entry.expect("dir entry").path())
        .filter(|path| path.is_file())
        .filter(|path| {
            path.extension().is_some_and(|ext| ext == "rs")
                && path
                    .file_name()
                    .is_some_and(|name| name.to_string_lossy() != "tests.rs")
        })
        .collect();
    paths.sort();
    paths
        .into_iter()
        .map(|path| {
            let name = path
                .file_name()
                .expect("source file name")
                .to_string_lossy()
                .to_string();
            let source = std::fs::read_to_string(&path)
                .unwrap_or_else(|e| panic!("read {}: {e}", path.display()));
            (name, source)
        })
        .collect()
}

fn source() -> String {
    ws_terminal_sources()
        .into_iter()
        .map(|(_, source)| source)
        .collect::<Vec<_>>()
        .join("\n")
}
