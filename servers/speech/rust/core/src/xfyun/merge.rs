//! 讯飞实时语音转写（RTASR）的结果合并
//!
//! 以 `seg_id` 为键维护有序表；同 `seg_id` 后到覆盖先到（最终态帧按正常序列
//! 后于中间态到达，天然完成覆盖）。整体文本按 `seg_id` 升序拼接，前端只在
//! `seq` 增长时整体替换，避免中间态重复导致的重复。

use std::collections::BTreeMap;

/// 一次合并的可观察结果
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergeOutcome {
    /// 当前完整文本（seg_id 升序拼接）
    pub text: String,
    /// 文本版本号（变化即 +1）
    pub seq: u64,
    /// 可容忍的告警（如结果帧不带任何句子）
    pub warning: Option<String>,
}

/// 按 `seg_id` 维护的文本合并器
#[derive(Debug, Clone, Default)]
pub struct RtasrMerge {
    segments: BTreeMap<u32, String>,
    seq: u64,
}

impl RtasrMerge {
    /// 新建空合并器
    pub fn new() -> Self {
        Self::default()
    }

    /// 应用一次从 `data` 提取的句子序列；文本变化时 `seq` +1
    pub fn apply_sentences(&mut self, sentences: &[(u32, u8, String)]) -> MergeOutcome {
        let previous = self.text();
        let mut warning = None;
        if sentences.is_empty() {
            warning = Some("rtasr result carried no sentences".to_string());
        }
        for (seg_id, _sentence_type, text) in sentences {
            self.segments.insert(*seg_id, text.clone());
        }
        if self.text() != previous {
            self.seq += 1;
        }
        MergeOutcome {
            text: self.text(),
            seq: self.seq,
            warning,
        }
    }

    /// 当前完整文本
    pub fn text(&self) -> String {
        self.segments.values().cloned().collect()
    }

    /// 文本版本号
    pub fn seq(&self) -> u64 {
        self.seq
    }

    /// 清空全部状态（终态回收时调用）
    pub fn reset(&mut self) {
        self.segments.clear();
        self.seq = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sentences_join_in_seg_id_order() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[(1, 1, "天气".to_string())]);
        let outcome = merge.apply_sentences(&[(0, 1, "今天".to_string())]);
        assert_eq!(outcome.text, "今天天气");
    }

    #[test]
    fn final_type_overrides_intermediate_on_same_seg_id() {
        let mut merge = RtasrMerge::new();
        let first = merge.apply_sentences(&[(0, 1, "今天天汽".to_string())]);
        assert_eq!(first.text, "今天天汽");
        let second = merge.apply_sentences(&[(0, 0, "今天天气".to_string())]);
        assert_eq!(second.text, "今天天气");
        assert_eq!(second.seq, 2);
    }

    #[test]
    fn later_frame_overrides_earlier_on_same_seg_id() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[(0, 1, "你".to_string())]);
        let outcome = merge.apply_sentences(&[(0, 1, "你好".to_string())]);
        assert_eq!(outcome.text, "你好");
        assert_eq!(outcome.seq, 2);
    }

    #[test]
    fn spec_acceptance_sequence_keeps_every_character() {
        let mut merge = RtasrMerge::new();
        let step1 = merge.apply_sentences(&[(0, 1, "今天天".to_string())]);
        assert_eq!(step1.text, "今天天");
        let step2 = merge.apply_sentences(&[(0, 0, "今天天气".to_string())]);
        assert_eq!(step2.text, "今天天气");
        let step3 =
            merge.apply_sentences(&[(0, 0, "今天天气".to_string()), (1, 1, "不错".to_string())]);
        assert_eq!(step3.text, "今天天气不错");
        assert_eq!(step3.seq, 3);
    }

    #[test]
    fn unchanged_text_does_not_bump_seq() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[(0, 1, "你好".to_string())]);
        let outcome = merge.apply_sentences(&[(0, 1, "你好".to_string())]);
        assert_eq!(outcome.text, "你好");
        assert_eq!(outcome.seq, 1);
    }

    #[test]
    fn empty_sentences_are_warned_not_panicking() {
        let mut merge = RtasrMerge::new();
        let outcome = merge.apply_sentences(&[]);
        assert!(outcome.warning.is_some());
        assert_eq!(outcome.text, "");
        assert_eq!(outcome.seq, 0);
    }

    #[test]
    fn reset_clears_everything() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[(0, 1, "你好".to_string())]);
        merge.reset();
        assert_eq!(merge.text(), "");
        assert_eq!(merge.seq(), 0);
    }
}
