//! 讯飞实时语音转写（RTASR）的结果合并
//!
//! 以 `seg_id` 为键维护有序表，并记录每个句子的定稿状态：协议给出的句子类型
//! （`0` = 最终、`1` = 中间）决定能否被后续帧改写。已定稿的句子不再被任何帧
//! 覆盖；未定稿的尾串允许被新的中间帧整体替换。整体文本按 `seg_id` 升序拼接，
//! 并同时给出「已定稿段」与「未定稿尾串」两个视图，调用方据此判断哪部分可安全
//! 落地。

use std::collections::BTreeMap;

const SENTENCE_TYPE_FINAL: u8 = 0;
const SENTENCE_TYPE_INTERIM: u8 = 1;

/// 一次合并的可观察结果
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MergeOutcome {
    /// 当前完整文本（`seg_id` 升序拼接）
    pub text: String,
    /// 已定稿段拼接（只增不改）
    pub committed_text: String,
    /// 未定稿尾串拼接（可整体被下一次快照替换）
    pub tentative_text: String,
    /// 文本版本号（变化即 +1）
    pub seq: u64,
    /// 本帧因更大序号定稿而被清理的未定稿段数量
    pub dropped_interim_segments: u32,
    /// 可容忍的告警（空结果、迟到帧、重复最终态等）
    pub warning: Option<String>,
}

/// 单个句子的合并状态
#[derive(Debug, Clone, PartialEq, Eq)]
struct Segment {
    text: String,
    finalized: bool,
}

/// 按 `seg_id` 维护的文本合并器
#[derive(Debug, Clone, Default)]
pub struct RtasrMerge {
    segments: BTreeMap<u32, Segment>,
    seq: u64,
    /// 已采纳最终态的最大 `seg_id`；小于它的中间态视为迟到帧
    max_committed: Option<u32>,
    /// 因更大序号定稿而清理掉的未定稿段累计数量
    dropped_interim_segments: u32,
}

impl RtasrMerge {
    /// 新建空合并器
    pub fn new() -> Self {
        Self::default()
    }

    /// 应用一次从 `data` 提取的句子序列；文本变化时 `seq` +1
    pub fn apply_sentences(&mut self, sentences: &[(u32, u8, String)]) -> MergeOutcome {
        let previous = self.text();
        let dropped_before = self.dropped_interim_segments;
        let mut warnings = Vec::new();
        if sentences.is_empty() {
            warnings.push("rtasr result carried no sentences".to_string());
        }
        for (seg_id, sentence_type, text) in sentences {
            self.apply_sentence(*seg_id, *sentence_type, text, &mut warnings);
        }
        if self.text() != previous {
            self.seq += 1;
        }
        MergeOutcome {
            text: self.text(),
            committed_text: self.committed_text(),
            tentative_text: self.tentative_text(),
            seq: self.seq,
            dropped_interim_segments: self.dropped_interim_segments.saturating_sub(dropped_before),
            warning: (!warnings.is_empty()).then(|| warnings.join("; ")),
        }
    }

    fn apply_sentence(
        &mut self,
        seg_id: u32,
        sentence_type: u8,
        text: &str,
        warnings: &mut Vec<String>,
    ) {
        if sentence_type != SENTENCE_TYPE_FINAL && sentence_type != SENTENCE_TYPE_INTERIM {
            warnings.push(format!(
                "unexpected sentence type {sentence_type} for seg {seg_id}; treated as interim"
            ));
        }
        let final_state = sentence_type == SENTENCE_TYPE_FINAL;

        if let Some(existing) = self.segments.get(&seg_id) {
            if existing.finalized {
                if final_state {
                    warnings.push(format!(
                        "duplicate final frame for committed seg {seg_id}; keeping first"
                    ));
                } else {
                    warnings.push(format!(
                        "late interim frame for committed seg {seg_id}; discarded"
                    ));
                }
                return;
            }
        }

        if !final_state {
            if let Some(max_committed) = self.max_committed {
                if seg_id < max_committed {
                    warnings.push(format!(
                        "late interim frame for seg {seg_id} below committed seg {max_committed}; discarded"
                    ));
                    return;
                }
            }
        }

        if final_state {
            self.segments.insert(
                seg_id,
                Segment {
                    text: text.to_string(),
                    finalized: true,
                },
            );
            self.max_committed = Some(self.max_committed.map_or(seg_id, |max| max.max(seg_id)));
            // 更大序号的句子定稿后，更早的未定稿句子已不可能再被协议补齐；
            // 丢弃它们，避免已定稿段与尾串在展示顺序上颠倒。
            let stale: Vec<u32> = self
                .segments
                .range(..seg_id)
                .filter(|(_, segment)| !segment.finalized)
                .map(|(id, _)| *id)
                .collect();
            for id in stale {
                self.segments.remove(&id);
                self.dropped_interim_segments = self.dropped_interim_segments.saturating_add(1);
                warnings.push(format!(
                    "interim seg {id} superseded by committed seg {seg_id}; discarded"
                ));
            }
        } else {
            self.segments.insert(
                seg_id,
                Segment {
                    text: text.to_string(),
                    finalized: false,
                },
            );
        }
    }

    /// 当前完整文本
    pub fn text(&self) -> String {
        self.segments.values().map(|s| s.text.as_str()).collect()
    }

    /// 已定稿段拼接
    pub fn committed_text(&self) -> String {
        self.segments
            .values()
            .filter(|s| s.finalized)
            .map(|s| s.text.as_str())
            .collect()
    }

    /// 未定稿尾串拼接
    pub fn tentative_text(&self) -> String {
        self.segments
            .values()
            .filter(|s| !s.finalized)
            .map(|s| s.text.as_str())
            .collect()
    }

    /// 文本版本号
    pub fn seq(&self) -> u64 {
        self.seq
    }

    /// 因更大序号定稿而清理的未定稿段累计数量
    pub fn dropped_interim_segments(&self) -> u32 {
        self.dropped_interim_segments
    }

    /// 清空全部状态（终态回收时调用）
    pub fn reset(&mut self) {
        self.segments.clear();
        self.seq = 0;
        self.max_committed = None;
        self.dropped_interim_segments = 0;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn final_seg(seg_id: u32, text: &str) -> (u32, u8, String) {
        (seg_id, SENTENCE_TYPE_FINAL, text.to_string())
    }

    fn interim_seg(seg_id: u32, text: &str) -> (u32, u8, String) {
        (seg_id, SENTENCE_TYPE_INTERIM, text.to_string())
    }

    #[test]
    fn sentences_join_in_seg_id_order() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[interim_seg(1, "天气")]);
        let outcome = merge.apply_sentences(&[interim_seg(0, "今天")]);
        assert_eq!(outcome.text, "今天天气");
    }

    #[test]
    fn final_type_overrides_intermediate_on_same_seg_id() {
        let mut merge = RtasrMerge::new();
        let first = merge.apply_sentences(&[interim_seg(0, "今天天汽")]);
        assert_eq!(first.text, "今天天汽");
        assert_eq!(first.committed_text, "");
        assert_eq!(first.tentative_text, "今天天汽");
        let second = merge.apply_sentences(&[final_seg(0, "今天天气")]);
        assert_eq!(second.text, "今天天气");
        assert_eq!(second.committed_text, "今天天气");
        assert_eq!(second.tentative_text, "");
        assert_eq!(second.seq, 2);
    }

    #[test]
    fn later_frame_overrides_earlier_on_same_seg_id() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[interim_seg(0, "你")]);
        let outcome = merge.apply_sentences(&[interim_seg(0, "你好")]);
        assert_eq!(outcome.text, "你好");
        assert_eq!(outcome.seq, 2);
    }

    #[test]
    fn committed_segment_cannot_be_rewritten_by_late_interim() {
        let mut merge = RtasrMerge::new();
        let committed = merge.apply_sentences(&[final_seg(0, "今天天气")]);
        assert_eq!(committed.committed_text, "今天天气");
        let late = merge.apply_sentences(&[interim_seg(0, "今天天汽")]);
        assert_eq!(late.text, "今天天气");
        assert_eq!(late.committed_text, "今天天气");
        assert_eq!(late.tentative_text, "");
        assert_eq!(late.seq, committed.seq);
        assert!(late.warning.unwrap().contains("late interim frame"));
    }

    #[test]
    fn duplicate_final_frame_keeps_first_and_warns() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[final_seg(0, "今天天气")]);
        let duplicate = merge.apply_sentences(&[final_seg(0, "今天天汽")]);
        assert_eq!(duplicate.text, "今天天气");
        assert_eq!(duplicate.seq, 1);
        assert!(duplicate.warning.unwrap().contains("duplicate final frame"));
    }

    #[test]
    fn interim_below_committed_seg_id_is_discarded() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[final_seg(0, "今天")]);
        merge.apply_sentences(&[interim_seg(1, "不错")]);
        let late = merge.apply_sentences(&[interim_seg(0, "旧")]);
        assert_eq!(late.text, "今天不错");
        assert_eq!(late.committed_text, "今天");
        assert_eq!(late.tentative_text, "不错");
        assert!(late.warning.unwrap().contains("discarded"));
    }

    #[test]
    fn stale_interim_is_dropped_when_later_segment_is_committed() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[interim_seg(0, "今天")]);
        let outcome = merge.apply_sentences(&[final_seg(1, "不错")]);
        assert_eq!(outcome.text, "不错");
        assert_eq!(outcome.committed_text, "不错");
        assert_eq!(outcome.tentative_text, "");
        assert_eq!(outcome.dropped_interim_segments, 1);
        assert_eq!(merge.dropped_interim_segments(), 1);
        assert_eq!(
            outcome.text,
            format!("{}{}", outcome.committed_text, outcome.tentative_text)
        );
    }

    #[test]
    fn committed_and_tentative_split_keeps_partial_text_consistent() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[final_seg(0, "今天天气")]);
        let outcome = merge.apply_sentences(&[interim_seg(1, "不错")]);
        assert_eq!(outcome.committed_text, "今天天气");
        assert_eq!(outcome.tentative_text, "不错");
        assert_eq!(
            outcome.text,
            format!("{}{}", outcome.committed_text, outcome.tentative_text)
        );
        assert_eq!(outcome.seq, 2);
    }

    #[test]
    fn spec_acceptance_sequence_keeps_every_character() {
        let mut merge = RtasrMerge::new();
        let step1 = merge.apply_sentences(&[interim_seg(0, "今天天")]);
        assert_eq!(step1.text, "今天天");
        let step2 = merge.apply_sentences(&[final_seg(0, "今天天气")]);
        assert_eq!(step2.text, "今天天气");
        let step3 = merge.apply_sentences(&[final_seg(0, "今天天气"), interim_seg(1, "不错")]);
        assert_eq!(step3.text, "今天天气不错");
        assert_eq!(step3.seq, 3);
    }

    #[test]
    fn unchanged_text_does_not_bump_seq() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[interim_seg(0, "你好")]);
        let outcome = merge.apply_sentences(&[interim_seg(0, "你好")]);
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
    fn unexpected_sentence_type_is_treated_as_interim() {
        let mut merge = RtasrMerge::new();
        let outcome = merge.apply_sentences(&[(0, 7, "你好".to_string())]);
        assert_eq!(outcome.text, "你好");
        assert_eq!(outcome.committed_text, "");
        assert_eq!(outcome.tentative_text, "你好");
        assert!(outcome
            .warning
            .unwrap()
            .contains("unexpected sentence type"));
    }

    #[test]
    fn reset_clears_everything() {
        let mut merge = RtasrMerge::new();
        merge.apply_sentences(&[final_seg(0, "你好")]);
        merge.apply_sentences(&[interim_seg(1, "世界")]);
        merge.apply_sentences(&[final_seg(2, "结束")]);
        assert_eq!(merge.dropped_interim_segments(), 1);
        merge.reset();
        assert_eq!(merge.text(), "");
        assert_eq!(merge.committed_text(), "");
        assert_eq!(merge.tentative_text(), "");
        assert_eq!(merge.seq(), 0);
        assert_eq!(merge.dropped_interim_segments(), 0);
    }

    #[test]
    fn dropped_interim_count_only_grows_for_superseded_interim_segments() {
        let mut merge = RtasrMerge::new();
        let interim = merge.apply_sentences(&[interim_seg(0, "今天")]);
        assert_eq!(interim.dropped_interim_segments, 0);
        let late = merge.apply_sentences(&[interim_seg(0, "今天天")]);
        assert_eq!(late.dropped_interim_segments, 0);
        let committed = merge.apply_sentences(&[final_seg(1, "不错")]);
        assert_eq!(committed.dropped_interim_segments, 1);
        assert_eq!(merge.dropped_interim_segments(), 1);
        let duplicate = merge.apply_sentences(&[final_seg(1, "不错")]);
        assert_eq!(duplicate.dropped_interim_segments, 0);
        let late_interim = merge.apply_sentences(&[interim_seg(0, "旧")]);
        assert_eq!(late_interim.dropped_interim_segments, 0);
        assert_eq!(merge.dropped_interim_segments(), 1);
    }
}
