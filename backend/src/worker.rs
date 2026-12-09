use std::{future::Future, time::Duration};

use crate::{
    db::Db,
    domain::Operation,
    error::BackendError,
    provider::{AiProvider, ProviderOutcome},
    AppState,
};
use serde_json::Value;
use uuid::Uuid;

struct Work {
    id: Uuid,
    operation: Operation,
    payload: Value,
}
// This boundary exercises the actual runner offline. Database invariants still require PostgreSQL.
trait TaskStore {
    fn recover(&self) -> impl Future<Output = Result<(), BackendError>> + Send;
    fn claim(&self) -> impl Future<Output = Result<Option<Work>, BackendError>> + Send;
    fn finish(
        &self,
        id: Uuid,
        provider: &str,
        outcome: ProviderOutcome,
    ) -> impl Future<Output = Result<(), BackendError>> + Send;
}
impl TaskStore for Db {
    async fn recover(&self) -> Result<(), BackendError> {
        self.recover_expired_tasks().await.map(|_| ())
    }
    async fn claim(&self) -> Result<Option<Work>, BackendError> {
        Ok(self
            .claim_next_task()
            .await?
            .map(|(id, _, operation, payload, _, _, _)| Work {
                id,
                operation,
                payload,
            }))
    }
    async fn finish(
        &self,
        id: Uuid,
        provider: &str,
        outcome: ProviderOutcome,
    ) -> Result<(), BackendError> {
        match outcome {
            ProviderOutcome::Success { result } => {
                self.complete_task(id, provider, "success", Some(result), None)
                    .await
            }
            ProviderOutcome::Failure { code } => {
                self.complete_task(id, provider, "failure", None, Some(&code))
                    .await
            }
            ProviderOutcome::Unknown { code } => {
                self.complete_task(id, provider, "unknown", None, Some(&code))
                    .await
            }
        }
    }
}

/// One production iteration; bounded dispatch, no provider retry, no refund on ambiguous failure.
pub async fn run_once(db: &Db, provider: &dyn AiProvider) -> Result<bool, BackendError> {
    iteration(db, provider, Duration::from_secs(610)).await
}
async fn iteration(
    store: &impl TaskStore,
    provider: &dyn AiProvider,
    timeout: Duration,
) -> Result<bool, BackendError> {
    store.recover().await?;
    let Some(work) = store.claim().await? else {
        return Ok(false);
    };
    let mut payload = work.payload;
    if let Some(object) = payload.as_object_mut() {
        object.insert("__serverTaskId".into(), serde_json::json!(work.id));
    }
    let timeout = timeout
        .min(crate::hosted_provider::dispatch_timeout(work.operation) + Duration::from_secs(10));
    let outcome = if payload["contentRemoved"] == true {
        ProviderOutcome::Failure {
            code: "source_content_deleted".into(),
        }
    } else {
        match tokio::time::timeout(timeout, provider.execute(work.operation, payload)).await {
            Ok(Ok(outcome)) => outcome,
            Ok(Err(error)) => ProviderOutcome::Unknown {
                code: provider_error_code(&error).into(),
            },
            Err(_) => ProviderOutcome::Unknown {
                code: "provider_deadline_exceeded".into(),
            },
        }
    };
    // If commit acknowledgement is lost, never call the Provider again. Persisted lease recovery
    // eventually quarantines an uncommitted result; a committed result remains queryable as-is.
    store.finish(work.id, provider.name(), outcome).await?;
    Ok(true)
}
pub async fn run(state: AppState) {
    let (_sender, receiver) = tokio::sync::watch::channel(false);
    run_until(state, receiver).await
}
pub async fn run_until(state: AppState, stop: tokio::sync::watch::Receiver<bool>) {
    while !*stop.borrow() {
        if crate::alipay_nowpay::settle_ai_once(&state.db)
            .await
            .is_err()
        {
            eprintln!("Alipay AI settlement awaiting reconciliation");
        }
        if state.db.platform_work_once().await.is_err() {
            eprintln!("platform worker unavailable");
        }
        match run_once(&state.db, state.provider.as_ref()).await {
            Ok(true) => {}
            Ok(false) => tokio::time::sleep(Duration::from_millis(250)).await,
            Err(_) => {
                // No database text, credentials or provider response is printed.
                eprintln!("worker iteration failed; dispatched tasks will not be replayed");
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        }
    }
}
fn provider_error_code(error: &BackendError) -> &'static str {
    match error {
        BackendError::ProviderUnavailable(_) => "provider_unavailable",
        BackendError::Invalid(_) => "provider_invalid_request",
        _ => "provider_error",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::{
        pin::Pin,
        sync::{
            atomic::{AtomicUsize, Ordering},
            Arc, Mutex,
        },
    };

    #[derive(Default)]
    struct FixtureState {
        claimed: bool,
        recovered: bool,
        fail_claim: bool,
        fail_finish: bool,
        finishes: Vec<ProviderOutcome>,
    }
    #[derive(Default, Clone)]
    struct Store(Arc<Mutex<FixtureState>>);
    impl TaskStore for Store {
        async fn recover(&self) -> Result<(), BackendError> {
            self.0.lock().unwrap().recovered = true;
            Ok(())
        }
        async fn claim(&self) -> Result<Option<Work>, BackendError> {
            let mut s = self.0.lock().unwrap();
            assert!(s.recovered);
            if s.fail_claim {
                return Err(BackendError::Internal);
            }
            if s.claimed {
                return Ok(None);
            }
            s.claimed = true;
            Ok(Some(Work {
                id: Uuid::nil(),
                operation: Operation::ImageGeneration,
                payload: json!({}),
            }))
        }
        async fn finish(
            &self,
            _: Uuid,
            _: &str,
            outcome: ProviderOutcome,
        ) -> Result<(), BackendError> {
            let mut s = self.0.lock().unwrap();
            if s.fail_finish {
                return Err(BackendError::Internal);
            }
            s.finishes.push(outcome);
            Ok(())
        }
    }
    struct Provider {
        calls: AtomicUsize,
        mode: &'static str,
    }
    impl AiProvider for Provider {
        fn name(&self) -> &'static str {
            "offline-fixture"
        }
        fn execute<'a>(
            &'a self,
            _: Operation,
            _: Value,
        ) -> Pin<Box<dyn Future<Output = Result<ProviderOutcome, BackendError>> + Send + 'a>>
        {
            Box::pin(async move {
                self.calls.fetch_add(1, Ordering::SeqCst);
                match self.mode {
                    "hang" => std::future::pending().await,
                    "error" => Err(BackendError::ProviderUnavailable(
                        "fixture secret must not escape".into(),
                    )),
                    "failure" => Ok(ProviderOutcome::Failure {
                        code: "mock_failure".into(),
                    }),
                    "unknown" => Ok(ProviderOutcome::Unknown {
                        code: "mock_unknown".into(),
                    }),
                    _ => Ok(ProviderOutcome::Success {
                        result: json!({"simulated":true}),
                    }),
                }
            })
        }
    }
    fn provider(mode: &'static str) -> Provider {
        Provider {
            calls: AtomicUsize::new(0),
            mode,
        }
    }
    #[tokio::test]
    async fn runner_success_persists_once_and_next_iteration_does_not_redispatch() {
        let s = Store::default();
        let p = provider("success");
        assert!(iteration(&s, &p, Duration::from_secs(1)).await.unwrap());
        assert!(!iteration(&s, &p, Duration::from_secs(1)).await.unwrap());
        assert_eq!(p.calls.load(Ordering::SeqCst), 1);
        assert!(matches!(
            &s.0.lock().unwrap().finishes[..],
            [ProviderOutcome::Success { .. }]
        ));
    }
    #[tokio::test]
    async fn runner_failure_and_unknown_are_distinct() {
        for mode in ["failure", "unknown"] {
            let s = Store::default();
            let p = provider(mode);
            iteration(&s, &p, Duration::from_secs(1)).await.unwrap();
            let state = s.0.lock().unwrap();
            assert_eq!(
                matches!(state.finishes[0], ProviderOutcome::Failure { .. }),
                mode == "failure"
            );
        }
    }
    #[tokio::test]
    async fn runner_timeout_and_provider_error_are_unknown_without_retry() {
        for mode in ["hang", "error"] {
            let s = Store::default();
            let p = provider(mode);
            iteration(&s, &p, Duration::from_millis(5)).await.unwrap();
            assert_eq!(p.calls.load(Ordering::SeqCst), 1);
            let state = s.0.lock().unwrap();
            let ProviderOutcome::Unknown { code } = &state.finishes[0] else {
                panic!("must reconcile")
            };
            assert!(!code.contains("secret"));
        }
    }
    #[tokio::test]
    async fn failed_commit_never_reexecutes_provider_on_next_iteration() {
        let s = Store::default();
        s.0.lock().unwrap().fail_finish = true;
        let p = provider("success");
        assert!(iteration(&s, &p, Duration::from_secs(1)).await.is_err());
        s.0.lock().unwrap().fail_finish = false;
        assert!(!iteration(&s, &p, Duration::from_secs(1)).await.unwrap());
        assert_eq!(p.calls.load(Ordering::SeqCst), 1);
        assert!(s.0.lock().unwrap().finishes.is_empty());
    }
    #[tokio::test]
    async fn database_claim_failure_never_calls_provider_and_can_resume() {
        let s = Store::default();
        s.0.lock().unwrap().fail_claim = true;
        let p = provider("success");
        assert!(iteration(&s, &p, Duration::from_secs(1)).await.is_err());
        assert_eq!(p.calls.load(Ordering::SeqCst), 0);
        s.0.lock().unwrap().fail_claim = false;
        assert!(iteration(&s, &p, Duration::from_secs(1)).await.unwrap());
        assert_eq!(p.calls.load(Ordering::SeqCst), 1);
    }
    #[tokio::test]
    async fn two_runners_dispatch_one_claim_once_in_store_fixture() {
        let s = Store::default();
        let p = provider("success");
        let (a, b) = tokio::join!(
            iteration(&s, &p, Duration::from_secs(1)),
            iteration(&s, &p, Duration::from_secs(1))
        );
        assert_ne!(a.unwrap(), b.unwrap());
        assert_eq!(p.calls.load(Ordering::SeqCst), 1);
    }
    #[tokio::test]
    async fn interrupted_execution_is_not_replayed_by_restarted_runner() {
        let s = Store::default();
        let p = provider("hang");
        assert!(tokio::time::timeout(
            Duration::from_millis(5),
            iteration(&s, &p, Duration::from_secs(60))
        )
        .await
        .is_err());
        assert!(s.0.lock().unwrap().finishes.is_empty());
        assert!(!iteration(&s, &p, Duration::from_secs(1)).await.unwrap());
        assert_eq!(p.calls.load(Ordering::SeqCst), 1);
    }
}
