use crate::{
    budget::measured_cost,
    db::Db,
    domain::Operation,
    error::BackendError,
    hosted_provider::HostedProvider,
    provider::{AiProvider, ProviderOutcome},
};
use serde_json::{json, Value};
use std::{future::Future, pin::Pin, sync::Arc};
use tokio::sync::Semaphore;
use uuid::Uuid;
/// Runtime secrets never implement Debug/Serialize and are never exposed by operations API.
pub struct RuntimeProvider {
    db: Db,
    origin: String,
    secret: String,
    profile: String,
    allowed: bool,
    permits: Arc<Semaphore>,
}
impl RuntimeProvider {
    pub fn new(
        db: Db,
        profile: String,
        origin: String,
        secret: String,
        allowed: bool,
        concurrency: usize,
    ) -> Result<Self, BackendError> {
        if !matches!(profile.as_str(), "fixture" | "hosted")
            || concurrency == 0
            || concurrency > 8
            || secret.is_empty()
        {
            return Err(BackendError::Config(
                "invalid provider runtime settings".into(),
            ));
        }
        if profile == "fixture" {
            HostedProvider::fixture(&origin, secret.clone(), "probe".into())?;
        } else {
            HostedProvider::new(&origin, secret.clone(), "probe".into())?;
            if !allowed {
                return Err(BackendError::Config(
                    "paid dispatch requires explicit server authorization".into(),
                ));
            }
        }
        Ok(Self {
            db,
            origin,
            secret,
            profile,
            allowed,
            permits: Arc::new(Semaphore::new(concurrency)),
        })
    }
    pub async fn model(&self, op: Operation) -> Result<Value, BackendError> {
        let c = self.db.connection().await?;
        let row = c
            .query_opt(
                "SELECT to_jsonb(m) FROM provider_models m WHERE operation=$1 AND enabled",
                &[&op.as_str()],
            )
            .await?
            .ok_or_else(|| BackendError::ProviderUnavailable("capability disabled".into()))?;
        let model: Value = row.get(0);
        if model["profile"] != self.profile
            || model["evidence"]
                .as_str()
                .is_none_or(|v| v.trim().is_empty())
            || !model["capabilities"]
                .as_array()
                .is_some_and(|v| v.contains(&json!(op.as_str())))
        {
            return Err(BackendError::ProviderUnavailable(
                "capability/evidence profile mismatch".into(),
            ));
        }
        if matches!(op, Operation::ImageGeneration | Operation::ImageEdit)
            && model["model"] != "gpt-image-2"
        {
            return Err(BackendError::ProviderUnavailable(
                "configured image adapter model mismatch".into(),
            ));
        }
        Ok(model)
    }
}
impl AiProvider for RuntimeProvider {
    fn name(&self) -> &'static str {
        "configured-runtime"
    }
    fn readiness(&self) -> Pin<Box<dyn Future<Output = Result<Value, BackendError>> + Send + '_>> {
        Box::pin(async move {
            let mut capabilities = Vec::new();
            for op in [
                Operation::TextChat,
                Operation::Copywriting,
                Operation::ImageGeneration,
                Operation::ImageEdit,
                Operation::Vision,
            ] {
                capabilities.push(
                    json!({"operation":op.as_str(),"configured":self.model(op).await.is_ok()}),
                );
            }
            if !capabilities.iter().any(|c| c["configured"] == true) {
                return Err(BackendError::Unavailable);
            }
            Ok(
                json!({"profile":self.profile,"capabilities":capabilities,"probe":"configuration_only_no_dispatch","upstreamAvailability":"UNKNOWN"}),
            )
        })
    }
    fn execute<'a>(
        &'a self,
        op: Operation,
        mut payload: Value,
    ) -> Pin<Box<dyn Future<Output = Result<ProviderOutcome, BackendError>> + Send + 'a>> {
        Box::pin(async move {
            let task = payload["__serverTaskId"]
                .as_str()
                .and_then(|s| Uuid::parse_str(s).ok())
                .ok_or(BackendError::Internal)?;
            payload
                .as_object_mut()
                .ok_or(BackendError::Internal)?
                .remove("__serverTaskId");
            let model = match self.model(op).await {
                Ok(m) => m,
                Err(_) => {
                    return Ok(ProviderOutcome::Failure {
                        code: "capability_not_configured_no_dispatch".into(),
                    })
                }
            };
            let adapter = if self.profile == "fixture" {
                HostedProvider::fixture(
                    &self.origin,
                    self.secret.clone(),
                    model["model"].as_str().unwrap().into(),
                )?
            } else {
                if !self.allowed {
                    return Err(BackendError::Forbidden);
                }
                HostedProvider::new(
                    &self.origin,
                    self.secret.clone(),
                    model["model"].as_str().unwrap().into(),
                )?
            };
            let adapter = adapter.with_endpoint(model["endpoint_path"].as_str())?;
            if adapter.request_body(op, &payload).is_err() {
                return Ok(ProviderOutcome::Failure {
                    code: "invalid_provider_payload_no_dispatch".into(),
                });
            }
            let _permit = match tokio::time::timeout(
                std::time::Duration::from_secs(5),
                self.permits.acquire(),
            )
            .await
            {
                Ok(Ok(permit)) => permit,
                _ => {
                    return Ok(ProviderOutcome::Failure {
                        code: "provider_capacity_no_dispatch".into(),
                    })
                }
            };
            let count_authorized =
                self.profile == "hosted" && !model["call_authorization"].is_null();
            if !count_authorized && self.db.connection().await?.query_opt(
                "SELECT 1 FROM ai_tasks WHERE id=$1 AND rule_version LIKE 'manual-acceptance:%'",
                &[&task],
            ).await?.is_some() {
                return Err(BackendError::Forbidden);
            }
            let reservation = if count_authorized {
                self.db.live_call_claim(task, &model, op, &payload).await
            } else {
                self.db.cost_reserve(task, &model, chrono::Utc::now()).await
            };
            match reservation {
                Ok(true) => {}
                Ok(false) => {
                    return Ok(ProviderOutcome::Unknown {
                        code: "provider_dispatch_already_recorded".into(),
                    })
                }
                Err(BackendError::BudgetExceeded) => {
                    return Ok(ProviderOutcome::Failure {
                        code: "provider_budget_exceeded_no_dispatch".into(),
                    })
                }
                Err(e) => return Err(e),
            }
            if !count_authorized && !self.db.cost_submitted(task).await? {
                return Ok(ProviderOutcome::Unknown {
                    code: "provider_dispatch_fenced".into(),
                });
            }
            // A lost acknowledgement is never a reason to repeat a billable POST. Maximum POST attempts=1.
            let outcome = adapter.execute(op, payload).await;
            match outcome {
                Ok(ProviderOutcome::Success { mut result }) => {
                    let cost = if count_authorized {
                        None
                    } else {
                        measured_cost(&model, &result)
                    };
                    if count_authorized {
                        self.db.live_call_finish(task, Some(&result)).await?;
                    } else {
                        self.db
                            .cost_finish(
                                task,
                                cost,
                                result["requestId"].as_str(),
                                result.get("usage").cloned(),
                                false,
                            )
                            .await?;
                    }
                    result["simulated"] = json!(self.profile == "fixture");
                    result["supplierCost"] = Value::Null;
                    result["costStatus"] = json!(if cost.is_some() {
                        "calculated_from_configured_rates_not_invoice"
                    } else {
                        "pending_reconciliation"
                    });
                    if self.profile == "fixture" {
                        result["provider"] = json!("local-fixture");
                        if let Some(s) = result["text"].as_str() {
                            result["text"] = json!(format!("【模拟上游，非真实 AI】{s}"));
                        }
                    }
                    Ok(ProviderOutcome::Success { result })
                }
                other => {
                    let code = match other {
                        Ok(ProviderOutcome::Unknown { code })
                        | Ok(ProviderOutcome::Failure { code }) => code,
                        _ => "upstream_transport_or_response_uncertain".into(),
                    };
                    if count_authorized {
                        self.db.live_call_finish(task, None).await?;
                        self.db.connection().await?.execute("UPDATE live_provider_calls SET safe_error_code=$2 WHERE task_id=$1",&[&task,&code]).await?;
                    } else {
                        self.db.cost_finish(task, None, None, None, false).await?;
                    }
                    Ok(ProviderOutcome::Unknown { code })
                }
            }
        })
    }
}
