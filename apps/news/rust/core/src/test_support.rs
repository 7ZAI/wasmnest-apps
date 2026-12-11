//! Native 测试替身：真实 SQLite、可编排出网、显式时钟与日志捕获。
//!
//! 只在 `cfg(test)` 下编译；`rusqlite` 是 dev-dependency，不进入 wasm 产物。

use std::cell::{Cell, RefCell};
use std::collections::VecDeque;
use std::rc::Rc;

use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params_from_iter, Connection};
use serde_json::{json, Map, Value};

use crate::domain::error_kind;
use crate::ports::{
    AssistantBridge, BrowserPort, ClockPort, DbPort, EventPort, FetchPort, FetchRequest,
    FetchResponse, LifecyclePort, LogPort, NoopQuotaSection, PortError, Ports, SchedulePort,
    SnapshotPage, SnapshotRequest,
};

fn storage_error(error: rusqlite::Error) -> PortError {
    PortError::with_detail(error_kind::STORAGE_FAILED, error.to_string())
}

fn to_sql_value(value: &Value) -> SqlValue {
    match value {
        Value::Null => SqlValue::Null,
        Value::Bool(flag) => SqlValue::Integer(if *flag { 1 } else { 0 }),
        Value::Number(number) => match number.as_i64() {
            Some(integer) => SqlValue::Integer(integer),
            None => SqlValue::Real(number.as_f64().unwrap_or_default()),
        },
        Value::String(text) => SqlValue::Text(text.clone()),
        Value::Array(_) | Value::Object(_) => SqlValue::Text(value.to_string()),
    }
}

fn row_to_json(row: &rusqlite::Row<'_>) -> Result<Value, PortError> {
    let mut object = Map::new();
    let statement = row.as_ref();
    for index in 0..statement.column_count() {
        let name = statement
            .column_name(index)
            .map_err(storage_error)?
            .to_string();
        let value = match row.get_ref(index).map_err(storage_error)? {
            ValueRef::Null => Value::Null,
            ValueRef::Integer(integer) => json!(integer),
            ValueRef::Real(real) => json!(real),
            ValueRef::Text(bytes) => Value::String(String::from_utf8_lossy(bytes).into_owned()),
            ValueRef::Blob(bytes) => Value::String(format!("<blob {} bytes>", bytes.len())),
        };
        object.insert(name, value);
    }
    Ok(Value::Object(object))
}

/// 内存 SQLite 的 `DbPort` 实现：跑真实 SQL，而不是匹配 SQL 文本。
pub struct TestDb {
    connection: RefCell<Connection>,
    fail_fragment: RefCell<Option<String>>,
}

impl TestDb {
    /// 建一个空的内存库。
    pub fn new() -> Self {
        let connection = Connection::open_in_memory().expect("in-memory sqlite opens");
        Self {
            connection: RefCell::new(connection),
            fail_fragment: RefCell::new(None),
        }
    }

    /// 让包含指定片段的语句返回存储错误，用于验证写入顺序与中间失败。
    pub fn fail_on(&self, fragment: &str) {
        *self.fail_fragment.borrow_mut() = Some(fragment.to_string());
    }

    fn should_fail(&self, sql: &str) -> bool {
        self.fail_fragment
            .borrow()
            .as_deref()
            .map(|fragment| sql.contains(fragment))
            .unwrap_or(false)
    }
}

impl Default for TestDb {
    fn default() -> Self {
        Self::new()
    }
}

impl DbPort for TestDb {
    fn execute(&self, sql: &str) -> Result<i32, PortError> {
        if self.should_fail(sql) {
            return Err(PortError::with_detail(
                error_kind::STORAGE_FAILED,
                format!("injected failure for: {sql}"),
            ));
        }
        let connection = self.connection.borrow();
        connection
            .execute(sql, [])
            .map(|rows| rows as i32)
            .map_err(storage_error)
    }

    fn execute_params(&self, sql: &str, params: &[Value]) -> Result<i32, PortError> {
        if self.should_fail(sql) {
            return Err(PortError::with_detail(
                error_kind::STORAGE_FAILED,
                format!("injected failure for: {sql}"),
            ));
        }
        let connection = self.connection.borrow();
        let values: Vec<SqlValue> = params.iter().map(to_sql_value).collect();
        connection
            .execute(sql, params_from_iter(values))
            .map(|rows| rows as i32)
            .map_err(storage_error)
    }

    fn execute_batch(&self, sqls: &[String]) -> Result<i32, PortError> {
        let mut connection = self.connection.borrow_mut();
        let transaction = connection.transaction().map_err(storage_error)?;
        for sql in sqls {
            transaction.execute(sql, []).map_err(storage_error)?;
        }
        transaction.commit().map_err(storage_error)?;
        Ok(sqls.len() as i32)
    }

    fn query(&self, sql: &str) -> Result<Vec<Value>, PortError> {
        if self.should_fail(sql) {
            return Err(PortError::with_detail(
                error_kind::STORAGE_FAILED,
                format!("injected failure for: {sql}"),
            ));
        }
        let connection = self.connection.borrow();
        let mut statement = connection.prepare(sql).map_err(storage_error)?;
        let mut rows = statement.query([]).map_err(storage_error)?;
        let mut output = Vec::new();
        while let Some(row) = rows.next().map_err(storage_error)? {
            output.push(row_to_json(row)?);
        }
        Ok(output)
    }

    fn query_params(&self, sql: &str, params: &[Value]) -> Result<Vec<Value>, PortError> {
        if self.should_fail(sql) {
            return Err(PortError::with_detail(
                error_kind::STORAGE_FAILED,
                format!("injected failure for: {sql}"),
            ));
        }
        let connection = self.connection.borrow();
        let mut statement = connection.prepare(sql).map_err(storage_error)?;
        let values: Vec<SqlValue> = params.iter().map(to_sql_value).collect();
        let mut rows = statement
            .query(params_from_iter(values))
            .map_err(storage_error)?;
        let mut output = Vec::new();
        while let Some(row) = rows.next().map_err(storage_error)? {
            output.push(row_to_json(row)?);
        }
        Ok(output)
    }
}

/// 可编排响应并记录请求的出网替身。
pub struct FakeFetch {
    requests: RefCell<Vec<FetchRequest>>,
    responses: RefCell<VecDeque<Result<FetchResponse, PortError>>>,
    /// 可选：每次请求返回时推进共享时钟，模拟请求耗时。
    tick: RefCell<Option<(FakeClock, i64)>>,
}

impl FakeFetch {
    /// 空队列：未编排的请求显性失败。
    pub fn new() -> Self {
        Self {
            requests: RefCell::new(Vec::new()),
            responses: RefCell::new(VecDeque::new()),
            tick: RefCell::new(None),
        }
    }

    /// 每次请求返回后把共享时钟推进 `step_ms`（`0` = 只共享不推进）。
    pub fn with_clock(clock: FakeClock, step_ms: i64) -> Self {
        let fetch = Self::new();
        *fetch.tick.borrow_mut() = Some((clock, step_ms));
        fetch
    }

    /// 追加一个成功响应。
    pub fn enqueue_ok(&self, response: FetchResponse) {
        self.responses.borrow_mut().push_back(Ok(response));
    }

    /// 追加一个失败响应。
    pub fn enqueue_err(&self, error: PortError) {
        self.responses.borrow_mut().push_back(Err(error));
    }

    /// 已发出的请求数量。
    pub fn calls(&self) -> usize {
        self.requests.borrow().len()
    }

    /// 已发出的请求快照。
    pub fn requests(&self) -> Vec<FetchRequest> {
        self.requests.borrow().clone()
    }
}

impl Default for FakeFetch {
    fn default() -> Self {
        Self::new()
    }
}

impl FetchPort for FakeFetch {
    fn fetch(&self, request: FetchRequest) -> Result<FetchResponse, PortError> {
        self.requests.borrow_mut().push(request);
        let response = self.responses.borrow_mut().pop_front().unwrap_or_else(|| {
            Err(PortError::with_detail(
                error_kind::NET_FAILED,
                "no fake response queued",
            ))
        });
        // 请求返回后再推进：模拟「本次请求耗时」，让下一个检查点看到时间预算已消耗。
        if let Some((clock, step_ms)) = self.tick.borrow().as_ref() {
            clock.advance(*step_ms);
        }
        response
    }
}

/// 可编排快照结果的浏览器替身。
pub struct FakeBrowser {
    requests: RefCell<Vec<SnapshotRequest>>,
    responses: RefCell<VecDeque<Result<SnapshotPage, PortError>>>,
}

impl FakeBrowser {
    /// 空队列：未编排的请求显性失败。
    pub fn new() -> Self {
        Self {
            requests: RefCell::new(Vec::new()),
            responses: RefCell::new(VecDeque::new()),
        }
    }

    /// 追加一个成功快照。
    pub fn enqueue_ok(&self, page: SnapshotPage) {
        self.responses.borrow_mut().push_back(Ok(page));
    }

    /// 追加一个失败结果。
    pub fn enqueue_err(&self, error: PortError) {
        self.responses.borrow_mut().push_back(Err(error));
    }

    /// 已发出的请求数量。
    pub fn calls(&self) -> usize {
        self.requests.borrow().len()
    }

    /// 已发出的请求快照。
    pub fn requests(&self) -> Vec<SnapshotRequest> {
        self.requests.borrow().clone()
    }
}

impl Default for FakeBrowser {
    fn default() -> Self {
        Self::new()
    }
}

impl BrowserPort for FakeBrowser {
    fn capture_page(&self, request: SnapshotRequest) -> Result<SnapshotPage, PortError> {
        self.requests.borrow_mut().push(request);
        self.responses.borrow_mut().pop_front().unwrap_or_else(|| {
            Err(PortError::with_detail(
                error_kind::READER_SNAPSHOT_FAILED,
                "no fake snapshot queued",
            ))
        })
    }
}

/// 可设置的显式时钟。
///
/// 内部用 `Rc<Cell<_>>` 共享：`FakeFetch` 可以持有同一个时钟的克隆，用于模拟
/// 请求耗时，而调用方仍然可以通过 `TestPorts::clock` 读写同一份时间。
#[derive(Clone)]
pub struct FakeClock {
    now_ms: Rc<Cell<i64>>,
}

impl FakeClock {
    /// 以指定时间初始化。
    pub fn new(now_ms: i64) -> Self {
        Self {
            now_ms: Rc::new(Cell::new(now_ms)),
        }
    }

    /// 推进时钟。
    pub fn set(&self, now_ms: i64) {
        self.now_ms.set(now_ms);
    }

    /// 前进 `delta_ms`（负值按 0 处理）。
    pub fn advance(&self, delta_ms: i64) {
        self.now_ms
            .set(self.now_ms.get().saturating_add(delta_ms.max(0)));
    }
}

impl ClockPort for FakeClock {
    fn now_ms(&self) -> Result<i64, PortError> {
        Ok(self.now_ms.get())
    }
}

/// 可切换的关闭信号替身。
#[derive(Default)]
pub struct TestLifecycle {
    requested: Cell<bool>,
}

impl TestLifecycle {
    /// 初始为「未请求关闭」。
    pub fn new() -> Self {
        Self::default()
    }

    /// 置位 / 复位关闭信号。
    pub fn set(&self, requested: bool) {
        self.requested.set(requested);
    }
}

impl LifecyclePort for TestLifecycle {
    fn shutdown_requested(&self) -> bool {
        self.requested.get()
    }
}

/// 捕获日志文本的替身。
#[derive(Default)]
pub struct FakeLog {
    infos: RefCell<Vec<String>>,
    warns: RefCell<Vec<String>>,
    errors: RefCell<Vec<String>>,
}

impl FakeLog {
    /// 全部 info 日志。
    pub fn infos(&self) -> Vec<String> {
        self.infos.borrow().clone()
    }

    /// 全部 warn 日志。
    pub fn warns(&self) -> Vec<String> {
        self.warns.borrow().clone()
    }

    /// 全部 error 日志。
    pub fn errors(&self) -> Vec<String> {
        self.errors.borrow().clone()
    }
}

impl LogPort for FakeLog {
    fn log_info(&self, message: &str) {
        self.infos.borrow_mut().push(message.to_string());
    }

    fn log_warn(&self, message: &str) {
        self.warns.borrow_mut().push(message.to_string());
    }

    fn log_error(&self, message: &str) {
        self.errors.borrow_mut().push(message.to_string());
    }
}

/// 捕获事件的替身。
#[derive(Default)]
pub struct FakeEvents {
    emitted: RefCell<Vec<(String, Value)>>,
}

impl FakeEvents {
    /// 已发出的事件快照。
    pub fn emitted(&self) -> Vec<(String, Value)> {
        self.emitted.borrow().clone()
    }
}

impl EventPort for FakeEvents {
    fn emit(&self, name: &str, payload: &Value) {
        self.emitted
            .borrow_mut()
            .push((name.to_string(), payload.clone()));
    }
}

/// 无定时器替身。
pub struct NoopSchedule;

impl SchedulePort for NoopSchedule {}

/// 无剪贴板替身。
pub struct NoopClipboard;

impl crate::ports::ClipboardPort for NoopClipboard {}

/// 助手代抓不可用替身。
pub struct NoAssistant;

impl AssistantBridge for NoAssistant {}

/// 一组完整端口，测试用。
pub struct TestPorts {
    pub db: TestDb,
    pub fetch: FakeFetch,
    pub browser: FakeBrowser,
    pub clock: FakeClock,
    pub log: FakeLog,
    pub events: FakeEvents,
    pub schedule: NoopSchedule,
    pub clipboard: NoopClipboard,
    pub assistant: NoAssistant,
    pub quota: NoopQuotaSection,
    pub lifecycle: TestLifecycle,
}

impl TestPorts {
    /// 以指定「现在」建一套端口。
    pub fn new(now_ms: i64) -> Self {
        Self {
            db: TestDb::new(),
            fetch: FakeFetch::new(),
            browser: FakeBrowser::new(),
            clock: FakeClock::new(now_ms),
            log: FakeLog::default(),
            events: FakeEvents::default(),
            schedule: NoopSchedule,
            clipboard: NoopClipboard,
            assistant: NoAssistant,
            quota: NoopQuotaSection,
            lifecycle: TestLifecycle::new(),
        }
    }

    /// 建一套端口，并让每次请求返回后把共享时钟推进 `step_ms`。
    pub fn with_fetch_step(now_ms: i64, step_ms: i64) -> Self {
        let clock = FakeClock::new(now_ms);
        let fetch = FakeFetch::with_clock(clock.clone(), step_ms);
        Self {
            db: TestDb::new(),
            fetch,
            browser: FakeBrowser::new(),
            clock,
            log: FakeLog::default(),
            events: FakeEvents::default(),
            schedule: NoopSchedule,
            clipboard: NoopClipboard,
            assistant: NoAssistant,
            quota: NoopQuotaSection,
            lifecycle: TestLifecycle::new(),
        }
    }

    /// 借用为核函数需要的端口集合。
    pub fn ports(&self) -> Ports<'_> {
        Ports {
            fetch: &self.fetch,
            browser: &self.browser,
            db: &self.db,
            clock: &self.clock,
            schedule: &self.schedule,
            clipboard: &self.clipboard,
            log: &self.log,
            events: &self.events,
            assistant: &self.assistant,
            quota: &self.quota,
            lifecycle: &self.lifecycle,
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fetch_step_advances_the_shared_clock() {
        let test = TestPorts::with_fetch_step(1_000, 8_000);
        test.fetch.enqueue_ok(FetchResponse::default());
        test.fetch.enqueue_ok(FetchResponse::default());

        let _ = test.fetch.fetch(FetchRequest::default());
        let _ = test.fetch.fetch(FetchRequest::default());

        assert_eq!(test.clock.now_ms().expect("clock reads"), 17_000);
    }

    #[test]
    fn default_fetch_does_not_advance_the_clock() {
        let test = TestPorts::new(1_000);
        test.fetch.enqueue_ok(FetchResponse::default());

        let _ = test.fetch.fetch(FetchRequest::default());

        assert_eq!(test.clock.now_ms().expect("clock reads"), 1_000);
    }

    #[test]
    fn lifecycle_defaults_to_not_requested() {
        let lifecycle = TestLifecycle::new();
        assert!(!lifecycle.shutdown_requested());
        lifecycle.set(true);
        assert!(lifecycle.shutdown_requested());
        lifecycle.set(false);
        assert!(!lifecycle.shutdown_requested());
    }
}
