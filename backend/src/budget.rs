//! Persistent upstream cost reservations. Never interchangeable with customer Credits.
use crate::{db::Db, error::BackendError};
use serde_json::{json, Value};
use uuid::Uuid;
impl Db {
    pub async fn seed_p0_test(&self) -> Result<(), BackendError> {
        let c = self.connection().await?;
        for op in [
            "copywriting",
            "text_chat",
            "image_generation",
            "image_edit",
            "vision",
        ] {
            c.execute("INSERT INTO provider_models(operation,provider,model,enabled,profile,estimate_micros,task_max_micros,input_micros,output_micros,image_micros,price_version,evidence,capabilities) VALUES($1,'local-fixture',CASE WHEN $1 IN ('image_generation','image_edit') THEN 'gpt-image-2' ELSE 'fixture-text' END,true,'fixture',10000,40000,1,2,2000,'fixture-v1','isolated synthetic cost; not supplier bill',$2) ON CONFLICT(operation) DO NOTHING",&[&op,&json!([op])]).await?;
        }
        for scope in [
            "global",
            "provider:local-fixture",
            "model:gpt-image-2",
            "model:fixture-text",
        ] {
            for period in ["day", "month"] {
                c.execute("INSERT INTO budget_limits(scope,period,limit_micros) VALUES($1,$2,100000000) ON CONFLICT DO NOTHING",&[&scope,&period]).await?;
            }
        }
        Ok(())
    }
    pub async fn cost_reserve(
        &self,
        task: Uuid,
        model: &Value,
        now: chrono::DateTime<chrono::Utc>,
    ) -> Result<bool, BackendError> {
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        // One lock order across all scopes and administrative reconciliations prevents write skew.
        tx.query_one("SELECT pg_advisory_xact_lock(114001)", &[])
            .await?;
        if tx
            .query_opt(
                "SELECT task_id FROM provider_costs WHERE task_id=$1",
                &[&task],
            )
            .await?
            .is_some()
        {
            return Ok(false);
        }
        let estimate = model["estimate_micros"]
            .as_i64()
            .filter(|x| *x > 0)
            .ok_or(BackendError::BudgetExceeded)?;
        let reservation = model["task_max_micros"]
            .as_i64()
            .filter(|maximum| *maximum >= estimate)
            .ok_or(BackendError::BudgetExceeded)?;
        if model["profile"] == "hosted" {
            let operation = model["operation"].as_str().ok_or(BackendError::Internal)?;
            if tx.query_opt("SELECT operation FROM provider_models m WHERE operation=$1 AND enabled AND to_jsonb(m)=$2", &[&operation, model]).await?.is_none() {
                return Err(BackendError::BudgetExceeded);
            }
        }
        let provider = model["provider"].as_str().ok_or(BackendError::Internal)?;
        let name = model["model"].as_str().ok_or(BackendError::Internal)?;
        let mut refs = Vec::new();
        use chrono::Datelike;
        for scope in [
            "global".into(),
            format!("provider:{provider}"),
            format!("model:{name}"),
        ] {
            for period in ["day", "month"] {
                let date = if period == "day" {
                    now.date_naive()
                } else {
                    chrono::NaiveDate::from_ymd_opt(now.year(), now.month(), 1).unwrap()
                };
                let limit: i64 = tx
                    .query_opt(
                        "SELECT limit_micros FROM budget_limits WHERE scope=$1 AND period=$2",
                        &[&scope, &period],
                    )
                    .await?
                    .ok_or(BackendError::BudgetExceeded)?
                    .get(0);
                tx.execute("INSERT INTO budget_buckets(scope,period,starts_on) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",&[&scope,&period,&date]).await?;
                let n=tx.execute("UPDATE budget_buckets SET reserved=reserved+$4 WHERE scope=$1 AND period=$2 AND starts_on=$3 AND reserved+spent+$4<=$5",&[&scope,&period,&date,&reservation,&limit]).await?;
                if n != 1 {
                    return Err(BackendError::BudgetExceeded);
                }
                refs.push(json!({"scope":scope,"period":period,"date":date}));
            }
        }
        let version = model["price_version"]
            .as_str()
            .ok_or(BackendError::Internal)?;
        let simulated = model["profile"] != "hosted";
        // estimated stores the amount actually held, including for older tasks.
        tx.execute("INSERT INTO provider_costs(task_id,provider,model,price_version,price_snapshot,estimated,state,simulated,bucket_refs) VALUES($1,$2,$3,$4,$5,$6,'reserved',$7,$8)",&[&task,&provider,&name,&version,&model,&reservation,&simulated,&json!(refs)]).await?;
        tx.execute("INSERT INTO cost_events(id,task_id,event_key,kind,amount,reason) VALUES($1,$2,$3,'reserve',$4,'server pricing snapshot')",&[&Uuid::new_v4(),&task,&format!("reserve:{task}"),&reservation]).await?;
        tx.commit().await?;
        Ok(true)
    }
    pub async fn cost_submitted(&self, task: Uuid) -> Result<bool, BackendError> {
        let c = self.connection().await?;
        Ok(c.execute("UPDATE provider_costs SET state='submitted',updated_at=now() WHERE task_id=$1 AND state='reserved'",&[&task]).await?==1)
    }
    pub async fn cost_finish(
        &self,
        task: Uuid,
        actual: Option<i64>,
        request: Option<&str>,
        usage: Option<Value>,
        no_charge: bool,
    ) -> Result<(), BackendError> {
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        tx.query_one("SELECT pg_advisory_xact_lock(114001)", &[])
            .await?;
        let row=tx.query_one("SELECT state,estimated,bucket_refs FROM provider_costs WHERE task_id=$1 FOR UPDATE",&[&task]).await?;
        let state: String = row.get(0);
        if matches!(state.as_str(), "confirmed" | "released" | "reconciled") {
            return Ok(());
        }
        let reserve: i64 = row.get(1);
        let cost = if no_charge {
            Some(0)
        } else {
            actual.filter(|x| *x >= 0 && *x <= reserve)
        };
        let next = if no_charge {
            "released"
        } else if cost.is_some() {
            "confirmed"
        } else {
            "pending_reconciliation"
        };
        if let Some(cost) = cost {
            adjust_buckets(&tx, &row.get::<_, Value>(2), reserve, cost).await?;
        }
        tx.execute("UPDATE provider_costs SET state=$2,actual=$3,request_id=$4,usage_json=$5,updated_at=now() WHERE task_id=$1",&[&task,&next,&cost,&request,&usage]).await?;
        tx.execute("INSERT INTO cost_events(id,task_id,event_key,kind,amount,reason) VALUES($1,$2,$3,$4,$5,'provider result; unknown costs retain reserve') ON CONFLICT(event_key) DO NOTHING",&[&Uuid::new_v4(),&task,&format!("finish:{task}"),&next,&cost.unwrap_or(0)]).await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn cost_reconcile(
        &self,
        task: Uuid,
        cost: i64,
        actor: Uuid,
        reason: &str,
    ) -> Result<(), BackendError> {
        if reason.trim().len() < 5 || reason.len() > 500 || !(0..=1_000_000_000_000).contains(&cost)
        {
            return Err(BackendError::Invalid(
                "cost and billing evidence required".into(),
            ));
        }
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        tx.query_one("SELECT pg_advisory_xact_lock(114001)", &[])
            .await?;
        if tx
            .query_opt(
                "SELECT id FROM users WHERE id=$1 AND role='admin' AND status='active' FOR SHARE",
                &[&actor],
            )
            .await?
            .is_none()
        {
            return Err(BackendError::Forbidden);
        }
        let row=tx.query_one("SELECT state,estimated,bucket_refs,actual FROM provider_costs WHERE task_id=$1 FOR UPDATE",&[&task]).await?;
        let state: String = row.get(0);
        if state == "reconciled" {
            if row.get::<_, Option<i64>>(3) == Some(cost) {
                return Ok(());
            }
            return Err(BackendError::Conflict(
                "reconciliation already posted".into(),
            ));
        }
        if !matches!(
            state.as_str(),
            "pending_reconciliation" | "submitted" | "reserved" | "confirmed"
        ) {
            return Err(BackendError::Conflict(
                "only unresolved costs can be reconciled".into(),
            ));
        }
        let reserve: i64 = row.get(1);
        // Active task cannot be reconciled while a provider may still complete.
        let status: String = tx
            .query_one("SELECT status FROM ai_tasks WHERE id=$1", &[&task])
            .await?
            .get(0);
        if matches!(
            status.as_str(),
            "reserved" | "submitted" | "cancel_requested"
        ) {
            return Err(BackendError::Conflict(
                "wait for task terminal/reconciliation state".into(),
            ));
        }
        if state == "confirmed" {
            // Measured costs already released their reservation; post only the invoice delta.
            // Truthful invoice costs can exhaust the budget, blocking subsequent dispatches.
            let previous = row.get::<_, Option<i64>>(3).ok_or(BackendError::Internal)?;
            adjust_buckets(&tx, &row.get::<_, Value>(2), 0, cost - previous).await?;
        } else {
            adjust_buckets(&tx, &row.get::<_, Value>(2), reserve, cost).await?;
        }
        tx.execute("UPDATE provider_costs SET state='reconciled',actual=$2,updated_at=now() WHERE task_id=$1",&[&task,&cost]).await?;
        tx.execute("INSERT INTO cost_events(id,task_id,event_key,kind,amount,reason,actor) VALUES($1,$2,$3,'reconcile',$4,$5,$6)",&[&Uuid::new_v4(),&task,&format!("reconcile:{task}"),&cost,&reason,&actor]).await?;
        tx.execute("INSERT INTO operation_audit(id,actor,action,entity,after_json,reason) VALUES($1,$2,'cost_reconcile',$3,$4,$5)",&[&Uuid::new_v4(),&actor,&task.to_string(),&json!({"actualMicros":cost}),&reason]).await?;
        tx.commit().await?;
        Ok(())
    }
}
async fn adjust_buckets(
    tx: &tokio_postgres::Transaction<'_>,
    refs: &Value,
    reserve: i64,
    cost: i64,
) -> Result<(), BackendError> {
    for r in refs.as_array().ok_or(BackendError::Internal)? {
        let date: chrono::NaiveDate =
            serde_json::from_value(r["date"].clone()).map_err(|_| BackendError::Internal)?;
        let scope = r["scope"].as_str().ok_or(BackendError::Internal)?;
        let period = r["period"].as_str().ok_or(BackendError::Internal)?;
        let rows = tx.execute("UPDATE budget_buckets SET reserved=reserved-$4,spent=spent+$5 WHERE scope=$1 AND period=$2 AND starts_on=$3",&[&scope,&period,&date,&reserve,&cost]).await?;
        if rows != 1 {
            return Err(BackendError::Internal);
        }
    }
    Ok(())
}
pub fn measured_cost(model: &Value, result: &Value) -> Option<i64> {
    let input = result["usage"]["input_tokens"].as_i64()?;
    let output = result["usage"]["output_tokens"].as_i64()?;
    if input < 0 || output < 0 {
        return None;
    }
    input
        .checked_mul(model["input_micros"].as_i64()?)?
        .checked_add(output.checked_mul(model["output_micros"].as_i64()?)?)?
        .checked_add(
            (result["images"].as_array().map_or(0, |v| v.len()) as i64)
                .checked_mul(model["image_micros"].as_i64()?)?,
        )
}
