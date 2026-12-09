//! Explicit, expiring call-count authorization for prepaid internal acceptance.
//! Never infer invoice prices, recharge a supplier account, retry, or release a used permit.
use crate::{db::Db, domain::Operation, error::BackendError};
use serde_json::{json, Value};
use uuid::Uuid;

pub(crate) fn acceptance_enabled() -> bool {
    std::env::var("APP_ENV").as_deref() == Ok("production")
        && std::env::var("ZSVERSE_AI_ACCEPTANCE_ENABLED").as_deref() == Ok("true")
        && !crate::nowpay_api::ai_enabled()
}

pub(crate) fn acceptance_account(user: Uuid) -> bool {
    acceptance_enabled() && crate::nowpay_api::pilot_account(user)
}

pub(crate) fn acceptance_rule(operation: &str) -> String {
    format!("manual-acceptance:{operation}:v1")
}

pub(crate) fn is_acceptance_rule(version: &str) -> bool {
    version.starts_with("manual-acceptance:")
}

pub fn category(op: Operation) -> &'static str {
    match op {
        Operation::Copywriting | Operation::TextChat => "text",
        Operation::Vision => "vision",
        Operation::ImageGeneration | Operation::ImageEdit => "image",
    }
}
impl Db {
    pub async fn live_call_claim(
        &self,
        task: Uuid,
        model: &Value,
        op: Operation,
        payload: &Value,
    ) -> Result<bool, BackendError> {
        let authorization: Uuid = serde_json::from_value(model["call_authorization"].clone())
            .map_err(|_| BackendError::Forbidden)?;
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        let row = tx.query_opt("SELECT category,allowed_calls,used_calls,enabled,expires_at>now(),reason FROM live_call_authorizations WHERE id=$1 FOR UPDATE", &[&authorization]).await?.ok_or(BackendError::Forbidden)?;
        if tx
            .query_opt(
                "SELECT task_id FROM live_provider_calls WHERE task_id=$1",
                &[&task],
            )
            .await?
            .is_some()
        {
            return Ok(false);
        }
        if row.get::<_, String>(0) != category(op)
            || !row.get::<_, bool>(3)
            || !row.get::<_, bool>(4)
            || row.get::<_, i32>(2) >= row.get::<_, i32>(1)
        {
            return Err(BackendError::BudgetExceeded);
        }
        // Only server-injected task identity; reject any mismatched operation/terminal task.
        let submitted = tx
            .query_opt(
                "SELECT user_id,rule_version FROM ai_tasks WHERE id=$1 AND operation=$2 AND status='submitted'",
                &[&task, &op.as_str()],
            )
            .await?;
        let submitted = submitted.ok_or(BackendError::Forbidden)?;
        let owner: Uuid = submitted.get(0);
        let version: String = submitted.get(1);
        if is_acceptance_rule(&version)
            || acceptance_enabled()
            || row
                .get::<_, String>(5)
                .starts_with("ZSVerse manual acceptance:")
        {
            if !acceptance_account(owner) || version != acceptance_rule(op.as_str()) {
                return Err(BackendError::Forbidden);
            }
            let approved = tx.query_opt(
                "SELECT 1 FROM provider_models WHERE operation=$1 AND enabled AND profile='hosted'
                 AND provider='daseinai' AND call_authorization=$2",
                &[&op.as_str(), &authorization],
            ).await?.is_some();
            if !approved {
                return Err(BackendError::Forbidden);
            }
        }
        tx.execute(
            "UPDATE live_call_authorizations SET used_calls=used_calls+1 WHERE id=$1",
            &[&authorization],
        )
        .await?;
        let parameters = json!({"size":payload.get("size"),"n":payload.get("n"),"quality":if op==Operation::ImageGeneration {Some("high")} else {None},"promptBytes":payload["prompt"].as_str().map(str::len)});
        tx.execute("INSERT INTO live_provider_calls(task_id,authorization_id,model,operation,endpoint_path,requested_parameters,state) VALUES($1,$2,$3,$4,$5,$6,'submitted')", &[&task,&authorization,&model["model"].as_str().ok_or(BackendError::Internal)?,&op.as_str(),&model["endpoint_path"].as_str().ok_or(BackendError::Internal)?,&parameters]).await?;
        tx.execute(
            "INSERT INTO live_provider_events(id,task_id,kind) VALUES($1,$2,'submitted')",
            &[&Uuid::new_v4(), &task],
        )
        .await?;
        tx.commit().await?;
        Ok(true)
    }
    pub async fn live_call_finish(
        &self,
        task: Uuid,
        result: Option<&Value>,
    ) -> Result<(), BackendError> {
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        let status = if result.is_some() {
            "succeeded"
        } else {
            "unknown"
        };
        let request = result.and_then(|v| v["requestId"].as_str());
        let usage = result.and_then(|v| v.get("usage")).cloned();
        tx.execute("UPDATE live_provider_calls SET state=$2,request_id=$3,usage_json=$4,ended_at=now() WHERE task_id=$1 AND state='submitted'", &[&task,&status,&request,&usage]).await?;
        tx.execute("INSERT INTO live_provider_events(id,task_id,kind) VALUES($1,$2,'finished') ON CONFLICT DO NOTHING", &[&Uuid::new_v4(),&task]).await?;
        tx.commit().await?;
        Ok(())
    }
}
