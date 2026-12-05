//! 编排事件增量查询。

use super::*;

pub(crate) fn events(
    store: &impl OrchStore,
    id: &str,
    after_seq: i64,
    limit: Option<usize>,
) -> Result<Value, String> {
    let limit = limit.unwrap_or(EVENTS_LIMIT).min(EVENTS_MAX_LIMIT);
    let events = store.events(id, after_seq, limit)?;
    let next_seq = events.last().map(|event| event.seq).unwrap_or(after_seq);
    Ok(json!({
        "events": events.iter().map(|event| json!({
            "seq": event.seq,
            "kind": event.kind.as_str(),
            "nodeKey": event.node_key,
            "attempt": event.attempt,
            "payload": event.payload,
            "at": event.at,
        })).collect::<Vec<_>>(),
        "nextSeq": next_seq,
    }))
}
