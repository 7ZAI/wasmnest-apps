//! 活跃讯飞会话表与最近失败记录
//!
//! 会话住 wasm 内存：停用即回收。`job_id` 将互调任务与流式会话关联；
//! 诊断录音在 stop 前没有 job。

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use wasmnest_speech_core::xfyun::session::{SessionEngine, Transport};

use super::transport::HostTransport;

/// 一条活跃会话
pub struct ActiveSession {
    /// 关联任务（诊断录音在 stop 前为 `None`）
    pub job_id: Option<String>,
    /// 会话编排器
    pub engine: SessionEngine,
    /// 起始时间
    pub started_ms: u64,
}

static SESSIONS: OnceLock<Mutex<HashMap<u64, ActiveSession>>> = OnceLock::new();
static NEXT_ID: AtomicU64 = AtomicU64::new(1);
static LAST_ERROR: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn sessions() -> &'static Mutex<HashMap<u64, ActiveSession>> {
    SESSIONS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn lock() -> std::sync::MutexGuard<'static, HashMap<u64, ActiveSession>> {
    sessions().lock().unwrap_or_else(|error| error.into_inner())
}

fn last_error_slot() -> &'static Mutex<Option<String>> {
    LAST_ERROR.get_or_init(|| Mutex::new(None))
}

/// 登记一条会话，返回会话 id
pub fn begin(job_id: Option<String>, engine: SessionEngine, started_ms: u64) -> u64 {
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    lock().insert(
        id,
        ActiveSession {
            job_id,
            engine,
            started_ms,
        },
    );
    id
}

/// 会话是否仍在活跃表中
pub fn exists(id: u64) -> bool {
    lock().contains_key(&id)
}

/// 在会话上执行一段同步操作
pub fn with<R>(id: u64, action: impl FnOnce(&mut ActiveSession) -> R) -> Option<R> {
    let mut sessions = lock();
    sessions.get_mut(&id).map(action)
}

/// 移除会话
pub fn finish(id: u64) -> Option<ActiveSession> {
    lock().remove(&id)
}

/// 移除并关闭会话，终态也必须执行以释放宿主连接
pub fn finish_and_close(id: u64, transport: &mut dyn Transport) -> Option<ActiveSession> {
    let mut session = lock().remove(&id)?;
    session.engine.abort(transport);
    Some(session)
}

/// 移除全部会话并逐个放弃连接
pub fn finish_all() -> usize {
    let sessions = {
        let mut guard = lock();
        std::mem::take(&mut *guard)
    };
    let count = sessions.len();
    for (_, mut session) in sessions {
        let mut transport = HostTransport;
        session.engine.abort(&mut transport);
    }
    count
}

/// 按连接句柄查找会话
pub fn find_by_handle(handle: &str) -> Option<u64> {
    let sessions = lock();
    sessions
        .iter()
        .find(|(_, session)| session.engine.handle() == Some(handle))
        .map(|(id, _)| *id)
}

/// 把任务 id 绑定到会话
pub fn bind_job(id: u64, job_id: &str) {
    if let Some(session) = lock().get_mut(&id) {
        session.job_id = Some(job_id.to_string());
    }
}

/// 记录最近一次会话失败分类
pub fn set_last_error(kind: &str) {
    *last_error_slot()
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = Some(kind.to_string());
}

/// 最近一次会话失败分类
pub fn last_error() -> Option<String> {
    last_error_slot()
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone()
}

/// 清空最近失败记录
pub fn clear_last_error() {
    *last_error_slot()
        .lock()
        .unwrap_or_else(|error| error.into_inner()) = None;
}

#[cfg(test)]
mod tests {
    use std::collections::HashSet;

    use wasmnest_speech_core::xfyun::session::{SessionConfig, Transport};
    use wasmnest_speech_core::SpeechError;

    use super::{begin, finish_and_close};
    use crate::xfyun::registry;

    struct RecordingTransport {
        connected: HashSet<String>,
        closed: Vec<String>,
        sent: Vec<Vec<u8>>,
    }

    impl RecordingTransport {
        fn new() -> Self {
            Self {
                connected: HashSet::new(),
                closed: Vec::new(),
                sent: Vec::new(),
            }
        }
    }

    impl Transport for RecordingTransport {
        fn connect(
            &mut self,
            _url: &str,
            _timeout_secs: Option<u64>,
        ) -> Result<String, SpeechError> {
            let handle = "wss-test".to_string();
            self.connected.insert(handle.clone());
            Ok(handle)
        }

        fn send_binary(&mut self, _handle: &str, payload: &[u8]) -> Result<(), SpeechError> {
            self.sent.push(payload.to_vec());
            Ok(())
        }

        fn close(&mut self, handle: &str) {
            self.closed.push(handle.to_string());
            self.connected.remove(handle);
        }

        fn is_connected(&self, handle: &str) -> bool {
            self.connected.contains(handle)
        }
    }

    fn started_session() -> (u64, RecordingTransport) {
        let mut transport = RecordingTransport::new();
        let mut engine =
            wasmnest_speech_core::xfyun::session::SessionEngine::new(SessionConfig::new(
                "wss://rtasr.example.test/v1/ws",
                "appid123",
                "abcdefghijklmnopqrstuvwxyz012345",
                "zh",
            ));
        engine.start(&mut transport, 1_700_000_000_000).unwrap();
        let id = begin(None, engine, 1_700_000_000_000);
        (id, transport)
    }

    #[test]
    fn removing_active_session_closes_host_socket() {
        let (id, mut transport) = started_session();
        assert!(finish_and_close(id, &mut transport).is_some());
        assert_eq!(transport.closed, ["wss-test"]);
        assert!(!transport.is_connected("wss-test"));
        assert!(registry::finish_and_close(id, &mut transport).is_none());
        assert_eq!(transport.closed, ["wss-test"]);
    }

    #[test]
    fn registered_session_buffers_audio_and_finishes_after_started() {
        let mut transport = RecordingTransport::new();
        let mut engine =
            wasmnest_speech_core::xfyun::session::SessionEngine::new(SessionConfig::new(
                "wss://rtasr.example.test/v1/ws",
                "appid123",
                "abcdefghijklmnopqrstuvwxyz012345",
                "zh",
            ));
        engine.start(&mut transport, 1_700_000_000_000).unwrap();
        let id = begin(None, engine, 1_700_000_000_000);
        let pcm = vec![0u8; 1_280];

        let queued = registry::with(id, |session| {
            session
                .engine
                .feed_audio(&pcm, &mut transport, 1_700_000_000_100)
        })
        .unwrap();
        assert_eq!(queued.queued, 1_280);
        assert!(transport.sent.is_empty());

        registry::with(id, |session| {
            session
                .engine
                .on_frame(br#"{"action":"started","code":"0"}"#);
            session
                .engine
                .feed_audio(&[], &mut transport, 1_700_000_000_200)
        })
        .unwrap();
        assert_eq!(transport.sent, [pcm]);

        let finish = registry::with(id, |session| {
            session.engine.finish(&mut transport, 1_700_000_000_300)
        })
        .unwrap();
        assert_eq!(finish.phase.as_str(), "finalizing");
        let audio_bytes =
            registry::with(id, |session| session.engine.report().audio_bytes).unwrap();
        assert_eq!(audio_bytes, 1_280);
        assert_eq!(
            transport.sent.last(),
            Some(&wasmnest_speech_core::xfyun::frames::RTASR_END_FRAME_PAYLOAD.to_vec())
        );
        assert!(finish_and_close(id, &mut transport).is_some());
        assert_eq!(transport.closed, ["wss-test"]);
    }

    #[test]
    fn last_failure_is_replaced_only_by_the_next_terminal_outcome() {
        registry::clear_last_error();
        registry::set_last_error("network");
        assert_eq!(registry::last_error().as_deref(), Some("network"));
        registry::set_last_error("protocol");
        assert_eq!(registry::last_error().as_deref(), Some("protocol"));
        registry::clear_last_error();
        assert_eq!(registry::last_error(), None);
    }
}
