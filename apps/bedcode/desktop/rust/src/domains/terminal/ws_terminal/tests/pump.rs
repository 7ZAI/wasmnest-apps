//! `ws_terminal` 的搬运策略单测（宿主搬运，插件只做策略）。

use super::super::*;

/// attach 参数必须是宿主认识的 camelCase 键，且窗口/节奏取自插件侧常量
#[test]
fn attach_config_serializes_camel_case_and_policy_window() {
    let config = AttachConfig::new(4096);
    let json: serde_json::Value =
        serde_json::from_str(&config.to_json()).expect("attach config must be valid json");
    assert_eq!(json["fromOffset"], 4096, "起点 = 插件算好的重放对齐位置");
    assert_eq!(json["chunkBytes"], STREAM_CHUNK_BYTES);
    assert_eq!(json["highWaterBytes"], HIGH_WATER_BYTES);
    assert_eq!(json["lowWaterBytes"], LOW_WATER_BYTES);
    assert_eq!(json["parkMaxCycles"], PARK_MAX_CYCLES);
    assert_eq!(json["pollMs"], STREAM_POLL_MS);
    for snake in [
        "from_offset",
        "chunk_bytes",
        "high_water_bytes",
        "low_water_bytes",
        "park_max_cycles",
        "poll_ms",
    ] {
        assert!(
            json.get(snake).is_none(),
            "宿主读不到 snake_case 键：{snake}"
        );
    }
}

/// ack 换算：客户端本地计数 + 重锚基准；基准极大时不得溢出
#[test]
fn ack_offset_adds_reanchor_base_with_saturation() {
    assert_eq!(acked_offset(10_000, 64), 10_064);
    assert_eq!(acked_offset(0, 0), 0);
    assert_eq!(
        acked_offset(u64::MAX - 1, 10),
        u64::MAX,
        "溢出时必须饱和，不得 panic（wasm trap 比少抑制严重得多）"
    );
}

/// 稳态轮次必须把宿主已推送游标合并回插件态（退出尾帧 / 重建的续拉点）
#[test]
fn merge_status_advances_cursor_and_watermarks() {
    let mut cursor = 100;
    let mut watermark = Watermark::default();
    watermark.pushed = 100;
    watermark.acked = 80;
    let status = PumpStatus {
        stream_id: "ptys-x".to_string(),
        cursor: 180,
        pushed: 180,
        acked: 140,
        parked: true,
        park_count: 3,
        unpark_count: 1,
        throttled_cycles: 9,
        forced_drains: 2,
        truncated: false,
        gap_from: None,
        block_start: None,
        sent_bytes: 80,
        chunks: 5,
        send_failures: 0,
        dead: None,
    };

    merge_status(&mut cursor, &mut watermark, &status);

    assert_eq!(cursor, 180, "退出尾帧必须从宿主已推送位置续拉");
    assert_eq!(watermark.pushed, 180);
    assert_eq!(watermark.acked, 140);
    assert!(watermark.parked);
    assert_eq!(watermark.park_count, 3);
    assert_eq!(watermark.unpark_count, 1);
    assert_eq!(watermark.throttled_cycles, 9);
    assert_eq!(watermark.forced_drains, 2);
}

/// 只有 truncated 才需要重锚；缺口字段缺失时回落到当前游标（不伪造缺口）
#[test]
fn recovery_requires_truncation_and_falls_back_to_cursor() {
    let status = PumpStatus {
        stream_id: "ptys-x".to_string(),
        cursor: 7,
        pushed: 7,
        acked: 0,
        parked: false,
        park_count: 0,
        unpark_count: 0,
        throttled_cycles: 0,
        forced_drains: 0,
        truncated: false,
        gap_from: None,
        block_start: None,
        sent_bytes: 0,
        chunks: 0,
        send_failures: 0,
        dead: None,
    };
    assert_eq!(decide_recovery(&status), Recovery::None);

    let truncated = PumpStatus {
        truncated: true,
        gap_from: Some(1024),
        block_start: Some(2048),
        ..status
    };
    assert_eq!(
        decide_recovery(&truncated),
        Recovery::Resync {
            gap_from: 1024,
            block_start: 2048
        }
    );

    let missing = PumpStatus {
        truncated: true,
        gap_from: None,
        block_start: None,
        cursor: 99,
        ..truncated
    };
    assert_eq!(
        decide_recovery(&missing),
        Recovery::Resync {
            gap_from: 99,
            block_start: 99
        },
        "缺口字段缺失时按当前游标重锚（宁可重复也不静默丢整段）"
    );
}
