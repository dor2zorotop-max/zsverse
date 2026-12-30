//! Cancellation is scoped to a request, not a page or a global generating flag.
use super::*;
use std::{
    collections::HashMap,
    future::Future,
    sync::{Arc, LazyLock},
    task::{Poll, Waker},
};

#[derive(Default)]
pub struct Signal(parking_lot::Mutex<(bool, Option<Waker>)>);
impl Signal {
    pub fn cancel(&self) {
        let mut s = self.0.lock();
        s.0 = true;
        if let Some(w) = s.1.take() {
            w.wake();
        }
    }
    pub fn cancelled(&self) -> bool {
        self.0.lock().0
    }
    pub async fn run<F: Future>(&self, future: F) -> Option<F::Output> {
        let mut future = std::pin::pin!(future);
        std::future::poll_fn(|cx| {
            {
                let mut s = self.0.lock();
                if s.0 {
                    return Poll::Ready(None);
                }
                s.1 = Some(cx.waker().clone());
            }
            future.as_mut().poll(cx).map(Some)
        })
        .await
    }
}
struct Task {
    id: String,
    turn: String,
    signal: Arc<Signal>,
    _lock: mvp::GenerationGuard,
}
static TASKS: LazyLock<parking_lot::Mutex<HashMap<String, Task>>> = LazyLock::new(Default::default);
static EARLY: LazyLock<parking_lot::Mutex<Vec<String>>> = LazyLock::new(Default::default);
pub struct Lease {
    key: String,
    pub id: String,
    pub signal: Arc<Signal>,
}
impl Lease {
    pub fn start(key: String, id: String, turn: String) -> Result<Self, AppError> {
        let mut tasks = TASKS.lock();
        if EARLY.lock().contains(&id) {
            return Err(AppError::new("CHAT_CANCELLED", "chat.cancelled", None));
        }
        if tasks.contains_key(&key) {
            return Err(AppError::new("MVP_GENERATION_BUSY", "image.busy", None));
        }
        let lock = mvp::GenerationGuard::acquire(&key)?;
        let signal = Arc::new(Signal::default());
        tasks.insert(
            key.clone(),
            Task {
                id: id.clone(),
                turn,
                signal: signal.clone(),
                _lock: lock,
            },
        );
        Ok(Self { key, id, signal })
    }
}
impl Drop for Lease {
    fn drop(&mut self) {
        let mut tasks = TASKS.lock();
        if tasks.get(&self.key).is_some_and(|t| t.id == self.id) {
            tasks.remove(&self.key);
        }
    }
}
// Caller holds the runtime mutex, the same boundary used to commit answers/images.
pub fn cancel(db: &Connection, key: &str, id: &str) -> Result<(), AppError> {
    let mut tasks = TASKS.lock();
    if tasks.get(key).is_some_and(|t| t.id == id) {
        let task = tasks.get(key).unwrap();
        // Completion may have committed just before this command acquired the runtime
        // mutex. Cancel is idempotent: keep the completed answer and still release.
        let status: String = db.query_row(
            "SELECT json_extract(content,'$.status') FROM chat_messages WHERE id=?1",
            [&task.turn],
            |r| r.get(0),
        )?;
        if status == "running" {
            super::image_chat::finish(db, &task.turn, "cancelled", &[], None)?;
        }
        task.signal.cancel();
        tasks.remove(key); // release immediately; old lease cannot release a new request
    } else {
        let mut early = EARLY.lock();
        early.push(id.into());
        if early.len() > 128 {
            early.remove(0);
        }
    }
    Ok(())
}
#[tauri::command]
pub fn image_chat_cancel(
    session_id: String,
    request_id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    super::image_chat::detail(&c.connection, &session_id)?;
    cancel(
        &c.connection,
        &format!("image-chat:{}:{}", c.paths.root().display(), session_id),
        &request_id,
    )?;
    c.logger.event("INFO",&format!("chat_cancelled {}",serde_json::json!({"requestId":request_id,"sessionId":session_id,"localRequestAborted":true,"upstreamBillingUnknown":true})));
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn three_cancellations_resends_terminal_race_and_failure_release() {
        let paths = AppPaths::new(
            crate::database::test_data_root().join(format!("cancel-series-{}", Uuid::new_v4())),
        );
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let chat = image_chat::create(&db).unwrap();
        let key = format!("series:{}", chat.id);
        let mut old = vec![];
        let mut replaced: Option<String> = None;
        for n in 0..6 {
            let request_id = format!("{}-{n}", chat.id);
            let input: image_chat::SendInput=serde_json::from_value(serde_json::json!({"sessionId":chat.id,"text":format!("修改后问题{n}"),"intent":"chat","requestId":request_id,"replacesMessageId":replaced})).unwrap();
            let (turn, _) = image_chat::prepare(&db, &paths, &input).unwrap();
            let lease = Lease::start(key.clone(), request_id.clone(), turn.clone()).unwrap();
            if n < 3 {
                cancel(&db, &key, &request_id).unwrap();
                cancel(&db, &key, &request_id).unwrap();
                assert!(lease.signal.cancelled());
                assert!(super::super::vision_chat::complete(&db, &turn, "迟到", &[]).is_err());
                old.push(lease);
            } else if n == 3 {
                for old_lease in old.drain(..) {
                    drop(old_lease)
                }
                assert!(TASKS.lock().get(&key).is_some_and(|t| t.id == request_id));
                super::super::vision_chat::complete(&db, &turn, "完成", &[]).unwrap();
                // Completion persisted but Lease not yet dropped: stop must not fail.
                cancel(&db, &key, &request_id).unwrap();
                drop(lease);
            } else {
                image_chat::finish(
                    &db,
                    &turn,
                    "error",
                    &[],
                    Some(
                        serde_json::json!({"code":if n==4{"VISION_TIMEOUT"}else{"VISION_NETWORK"}}),
                    ),
                )
                .unwrap();
                drop(lease);
            }
            assert!(!TASKS.lock().contains_key(&key));
            let history = image_chat::detail(&db, &chat.id).unwrap();
            let pair = &history.messages[history.messages.len() - 2..];
            assert_eq!(pair[1].request_metadata["replyTo"], pair[0].id);
            assert_eq!(pair[0].request_metadata["requestId"], request_id);
            replaced = Some(pair[0].id.clone());
        }
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        image_chat::recover(&db).unwrap();
        let h = image_chat::detail(&db, &chat.id).unwrap();
        assert_eq!(
            h.messages
                .iter()
                .filter(|m| m.status == "cancelled")
                .count(),
            3
        );
        assert_eq!(h.messages[7].text, "完成");
        assert!(!h.messages.iter().any(|m| m.status == "running"));
    }
    #[test]
    fn cancellation_drops_inflight_http_releases_only_its_lock_and_rejects_late_commit() {
        let paths = AppPaths::new(
            crate::database::test_data_root().join(format!("cancel-{}", Uuid::new_v4())),
        );
        paths.create_all().unwrap();
        let db = crate::database::open_database(&paths.database()).unwrap();
        let a = image_chat::create(&db).unwrap();
        let b = image_chat::create(&db).unwrap();
        let i = |sid: &str, text: &str| {
            serde_json::from_value::<image_chat::SendInput>(
                serde_json::json!({"sessionId":sid,"text":text,"intent":"chat"}),
            )
            .unwrap()
        };
        let (old, _) = image_chat::prepare(&db, &paths, &i(&a.id, "旧问题")).unwrap();
        let (other, _) = image_chat::prepare(&db, &paths, &i(&b.id, "其他对话")).unwrap();
        let key = format!("cancel:{}", a.id);
        let lease = Lease::start(key.clone(), "request-old".into(), old.clone()).unwrap();
        let other_key = format!("cancel:{}", b.id);
        let _b = Lease::start(other_key.clone(), "request-b".into(), other.clone()).unwrap();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let (received_rx, server) = {
            let (tx, rx) = std::sync::mpsc::channel();
            let h = std::thread::spawn(move || {
                use std::io::{Read, Write};
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(std::time::Duration::from_secs(4)))
                    .unwrap();
                let mut buf = [0; 4096];
                let n = stream.read(&mut buf).unwrap();
                assert!(n > 0);
                tx.send(()).unwrap();
                let n = stream.read(&mut buf).unwrap_or(0);
                assert_eq!(n, 0, "cancel must drop the HTTP connection");
                let _ = stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\nlate");
            });
            (rx, h)
        };
        let signal = lease.signal.clone();
        let request = tauri::async_runtime::spawn(async move {
            signal
                .run(
                    reqwest::Client::builder()
                        .no_proxy()
                        .build()
                        .unwrap()
                        .get(format!("http://{address}/slow"))
                        .send(),
                )
                .await
        });
        received_rx
            .recv_timeout(std::time::Duration::from_secs(4))
            .unwrap();
        cancel(&db, &key, "request-old").unwrap();
        assert!(tauri::async_runtime::block_on(request).unwrap().is_none());
        server.join().unwrap();
        assert!(super::super::vision_chat::complete(&db, &old, "迟到旧答案", &[]).is_err());
        let (new, _) = image_chat::prepare(&db, &paths, &i(&a.id, "修改后的问题")).unwrap();
        let new_lease = Lease::start(key.clone(), "request-new".into(), new.clone()).unwrap();
        drop(lease);
        assert!(TASKS
            .lock()
            .get(&key)
            .is_some_and(|t| t.id == "request-new"));
        super::super::vision_chat::complete(&db, &new, "新答案", &[]).unwrap();
        assert_eq!(
            image_chat::detail(&db, &b.id)
                .unwrap()
                .messages
                .last()
                .unwrap()
                .status,
            "running"
        );
        drop(new_lease);
        drop(db);
        let db = crate::database::open_database(&paths.database()).unwrap();
        image_chat::recover(&db).unwrap();
        let history = image_chat::detail(&db, &a.id).unwrap();
        assert_eq!(history.messages[1].status, "cancelled");
        assert_eq!(history.messages.last().unwrap().text, "新答案");
    }
}
