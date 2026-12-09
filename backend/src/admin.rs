//! Authenticated operations. Secrets are deliberately absent from all configuration views.
use crate::{
    db::{digest, Db},
    error::BackendError,
    AppState,
};
use axum::{
    extract::{Path, State},
    http::HeaderMap,
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;
impl Db {
    pub async fn bootstrap_admin(&self, email: &str) -> Result<(), BackendError> {
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        tx.query_one("SELECT pg_advisory_xact_lock(114002)", &[])
            .await?;
        if tx
            .query_one("SELECT count(*) FROM users WHERE role='admin'", &[])
            .await?
            .get::<_, i64>(0)
            > 0
        {
            return Err(BackendError::Conflict(
                "administrator already initialized; use audited role management".into(),
            ));
        }
        let row = tx
            .query_opt(
                "UPDATE users SET role='admin' WHERE email=$1 AND status='active' RETURNING id",
                &[&email],
            )
            .await?
            .ok_or(BackendError::NotFound)?;
        let id: Uuid = row.get(0);
        audit(
            &tx,
            Some(id),
            "bootstrap_admin",
            &id.to_string(),
            None,
            Some(json!({"role":"admin"})),
            "local operator bootstrap of pre-registered account",
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
    pub async fn admin_reauth(&self, user: Uuid, password: &str) -> Result<String, BackendError> {
        self.rate_limit(&format!("admin-reauth:{user}"), 5, 300)
            .await?;
        let c = self.connection().await?;
        let row = c
            .query_opt(
                "SELECT password_hash FROM users WHERE id=$1 AND role='admin' AND status='active'",
                &[&user],
            )
            .await?
            .ok_or(BackendError::Forbidden)?;
        use argon2::{Argon2, PasswordHash, PasswordVerifier};
        let hash: String = row.get(0);
        if Argon2::default()
            .verify_password(
                password.as_bytes(),
                &PasswordHash::new(&hash).map_err(|_| BackendError::Internal)?,
            )
            .is_err()
        {
            return Err(BackendError::Unauthorized);
        }
        let token = Uuid::new_v4().to_string();
        c.execute("INSERT INTO admin_reauth(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '5 minutes')",&[&digest(&token),&user]).await?;
        Ok(token)
    }
    pub async fn require_reauth(&self, user: Uuid, token: &str) -> Result<(), BackendError> {
        let c = self.connection().await?;
        if c.query_opt("SELECT user_id FROM admin_reauth WHERE token_hash=$1 AND user_id=$2 AND expires_at>now()",&[&digest(token),&user]).await?.is_none(){return Err(BackendError::Unauthorized)}
        Ok(())
    }
    pub async fn admin_snapshot(&self) -> Result<Value, BackendError> {
        let c = self.connection().await?;
        let mut result = json!({"environment":"server-verified","pool":self.pool_status(),"commercialRules":"test/draft; not published commercial terms"});
        for (name,sql) in [
   ("accounts","SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT a.*,u.email FROM credit_accounts a JOIN users u ON u.id=a.user_id ORDER BY u.created_at DESC LIMIT 100) x"),
   ("liveCalls","SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT * FROM live_provider_calls ORDER BY created_at DESC LIMIT 100) x"),
   ("ledger","SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT * FROM ledger_entries ORDER BY created_at DESC LIMIT 100) x"),
   ("pricing","SELECT COALESCE(jsonb_agg(x),'[]') FROM pricing_rules x"),
   ("users","SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT id,email,role,status,created_at FROM users ORDER BY created_at DESC LIMIT 100) x"),
   ("models","SELECT COALESCE(jsonb_agg(m),'[]') FROM provider_models m"),
   ("limits","SELECT COALESCE(jsonb_agg(m),'[]') FROM budget_limits m"),
   ("budgets","SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT * FROM budget_buckets ORDER BY starts_on DESC LIMIT 100) x"),
   ("costs","SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT task_id,provider,model,price_version,estimated,actual,state,simulated,request_id,usage_json,created_at FROM provider_costs ORDER BY created_at DESC LIMIT 100) x"),
   ("products","SELECT COALESCE(jsonb_agg(p),'[]') FROM billing_products p"),
   ("campaigns","SELECT COALESCE(jsonb_agg(p),'[]') FROM lottery_campaigns p"),
   ("prizes","SELECT COALESCE(jsonb_agg(p),'[]') FROM lottery_prizes p"),
   ("orders","SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT id,user_id,state,amount_minor,currency,credits,created_at FROM recharge_orders ORDER BY created_at DESC LIMIT 100) x"),
   ("tasks","SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT id,user_id,operation,status,reserved,settled,rule_version,safe_error_code,created_at FROM ai_tasks ORDER BY created_at DESC LIMIT 100) x"),
   ("audit","SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT * FROM operation_audit ORDER BY created_at DESC LIMIT 100) x"),
   ("refunds","SELECT COALESCE(jsonb_agg(x),'[]') FROM (SELECT * FROM sandbox_refunds ORDER BY created_at DESC LIMIT 100) x")
  ] {result[name]=c.query_one(sql,&[]).await?.get(0);}
        result["metrics"] = c.query_one("SELECT jsonb_build_object('tasksPendingReconciliation',(SELECT count(*) FROM ai_tasks WHERE status='pending_reconciliation'),'costsPendingReconciliation',(SELECT count(*) FROM provider_costs WHERE state='pending_reconciliation'),'expiredWorkerLeases',(SELECT count(*) FROM ai_tasks WHERE status IN ('submitted','cancel_requested') AND lease_expires_at<now()),'budgetAlerts',(SELECT count(*) FROM budget_buckets b JOIN budget_limits l USING(scope,period) WHERE b.reserved+b.spent>=l.limit_micros),'gatewayRefundsPending',(SELECT count(*) FROM gateway_refunds WHERE state='pending_reconciliation'))", &[]).await?.get(0);
        result["finance"] = c.query_one("SELECT jsonb_build_object('scope','internal_acceptance_not_commercial_revenue','realRevenueMinor',NULL,'grossProfitMinor',NULL,'supplierCostStatus','UNKNOWN','liveCalls',(SELECT count(*) FROM live_provider_calls),'liveCallsWithUnknownCost',(SELECT count(*) FROM live_provider_calls WHERE actual_cost IS NULL),'reportedInputTokens',(SELECT sum(COALESCE((usage_json->>'input_tokens')::bigint,(usage_json->>'prompt_tokens')::bigint)) FROM live_provider_calls),'reportedOutputTokens',(SELECT sum(COALESCE((usage_json->>'output_tokens')::bigint,(usage_json->>'completion_tokens')::bigint)) FROM live_provider_calls),'testOrderAmountMinor',(SELECT COALESCE(sum(amount_minor),0) FROM recharge_orders WHERE state='paid'),'customerCreditsConsumed',(SELECT COALESCE(sum(consumed),0) FROM credit_accounts))", &[]).await?.get(0);
        Ok(result)
    }
    pub async fn admin_change(
        &self,
        actor: Uuid,
        kind: &str,
        id: &str,
        input: Change,
    ) -> Result<(), BackendError> {
        if input.reason.trim().len() < 5 || input.reason.len() > 500 {
            return Err(BackendError::Invalid(
                "audit reason of 5-500 characters required".into(),
            ));
        }
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        tx.query_one("SELECT pg_advisory_xact_lock(114001)", &[])
            .await?;
        // Role must still be valid inside the mutation transaction.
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
        let v = &input.value;
        let before: Value;
        match kind {
            "pricing" => {
                before = tx
                    .query_opt(
                        "SELECT to_jsonb(p) FROM pricing_rules p WHERE version=$1 FOR UPDATE",
                        &[&id],
                    )
                    .await?
                    .ok_or(BackendError::NotFound)?
                    .get(0);
                let version = string(v, "newVersion", 100)?;
                if version == id {
                    return Err(BackendError::Conflict(
                        "pricing changes require a new immutable version".into(),
                    ));
                }
                let reserve = number(v, "reserve", 1, 10000000)?;
                let charge = number(v, "successCharge", 0, reserve)?;
                let operation = before["operation"].as_str().ok_or_else(invalid)?;
                tx.execute(
                    "UPDATE pricing_rules SET active=false WHERE operation=$1 AND active",
                    &[&operation],
                )
                .await?;
                let usage_pricing = before
                    .get("usage_pricing")
                    .filter(|value| !value.is_null())
                    .cloned();
                tx.execute("INSERT INTO pricing_rules(id,operation,version,reserve,success_charge,usage_pricing,active) VALUES($1,$2,$3,$4,$5,$6,true)",&[&Uuid::new_v4(),&operation,&version,&reserve,&charge,&usage_pricing]).await?;
            }
            "model" => {
                before = tx
                    .query_opt(
                        "SELECT to_jsonb(m) FROM provider_models m WHERE operation=$1 FOR UPDATE",
                        &[&id],
                    )
                    .await?
                    .ok_or(BackendError::NotFound)?
                    .get(0);
                let estimate = number(v, "estimateMicros", 1, 100000000)?;
                let max = number(v, "maxMicros", estimate, 100000000)?;
                let enabled = v["enabled"].as_bool().ok_or_else(invalid)?;
                let version = string(v, "priceVersion", 100)?;
                let evidence = string(v, "evidence", 500)?;
                let provider = v
                    .get("provider")
                    .and_then(Value::as_str)
                    .unwrap_or(before["provider"].as_str().unwrap());
                let model = v
                    .get("model")
                    .and_then(Value::as_str)
                    .unwrap_or(before["model"].as_str().unwrap());
                let profile = v
                    .get("profile")
                    .and_then(Value::as_str)
                    .unwrap_or(before["profile"].as_str().unwrap());
                if !matches!(profile, "fixture" | "hosted")
                    || [provider, model].iter().any(|s| {
                        s.is_empty()
                            || s.len() > 100
                            || !s
                                .bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b))
                    })
                {
                    return Err(invalid());
                }
                if matches!(id, "image_generation" | "image_edit") && model != "gpt-image-2" {
                    return Err(invalid());
                }
                let input = v
                    .get("inputMicros")
                    .and_then(Value::as_i64)
                    .or_else(|| before["input_micros"].as_i64())
                    .ok_or_else(invalid)?;
                let output = v
                    .get("outputMicros")
                    .and_then(Value::as_i64)
                    .or_else(|| before["output_micros"].as_i64())
                    .ok_or_else(invalid)?;
                let image = v
                    .get("imageMicros")
                    .and_then(Value::as_i64)
                    .or_else(|| before["image_micros"].as_i64())
                    .ok_or_else(invalid)?;
                if [input, output, image]
                    .iter()
                    .any(|v| *v < 0 || *v > 100000000)
                {
                    return Err(invalid());
                }
                tx.execute("UPDATE provider_models SET estimate_micros=$2,task_max_micros=$3,enabled=$4,price_version=$5,evidence=$6,provider=$7,model=$8,profile=$9,input_micros=$10,output_micros=$11,image_micros=$12,revision=revision+1 WHERE operation=$1",&[&id,&estimate,&max,&enabled,&version,&evidence,&provider,&model,&profile,&input,&output,&image]).await?;
            }
            "budget" => {
                let limit = number(v, "limitMicros", 1, 1000000000000)?;
                let period = string(v, "period", 10)?;
                if !matches!(period, "day" | "month")
                    || !(id == "global" || id.starts_with("provider:") || id.starts_with("model:"))
                    || id.len() > 150
                {
                    return Err(invalid());
                }
                before=tx.query_opt("SELECT to_jsonb(l) FROM budget_limits l WHERE scope=$1 AND period=$2 FOR UPDATE",&[&id,&period]).await?.map(|r|r.get(0)).unwrap_or(Value::Null);
                let occupied:i64=tx.query_one("SELECT COALESCE(max(reserved+spent),0)::bigint FROM budget_buckets WHERE scope=$1 AND period=$2 AND starts_on>=date_trunc($2,now() AT TIME ZONE 'UTC')::date",&[&id,&period]).await?.get(0);
                if limit < occupied {
                    return Err(BackendError::BudgetExceeded);
                }
                tx.execute("INSERT INTO budget_limits(scope,period,limit_micros) VALUES($1,$2,$3) ON CONFLICT(scope,period) DO UPDATE SET limit_micros=$3",&[&id,&period,&limit]).await?;
            }
            "product" => {
                before=tx.query_opt("SELECT to_jsonb(p) FROM billing_products p WHERE sku_version=$1 FOR UPDATE",&[&id]).await?.ok_or(BackendError::NotFound)?.get(0);
                let sku = string(v, "newVersion", 100)?;
                if sku == id {
                    return Err(BackendError::Conflict(
                        "create a new product version; preserve old order snapshots".into(),
                    ));
                }
                let name = string(v, "name", 100)?;
                let amount = number(v, "amountMinor", 1, 10000000)?;
                let credits = number(v, "credits", 1, 10000000)?;
                let bonus = number(v, "bonus", 0, 10000000)?;
                let days = number(v, "days", 1, 3650)? as i32;
                // Local operations can only activate test versions; production publishing needs separate business approval.
                if !sku.starts_with("test-") {
                    return Err(BackendError::Invalid(
                        "only explicit test SKU publishing enabled".into(),
                    ));
                }
                tx.execute(
                    "UPDATE billing_products SET active=false WHERE sku_version=$1",
                    &[&id],
                )
                .await?;
                tx.execute("INSERT INTO billing_products(id,kind,sku_version,name,amount_minor,currency,credits,bonus_credits,validity_days,active,metadata_json) VALUES($1,$2,$3,$4,$5,'CNY',$6,$7,$8,true,$9)",&[&Uuid::new_v4(),&before["kind"].as_str().unwrap(),&sku,&name,&amount,&credits,&bonus,&days,&before["metadata_json"]]).await?;
            }
            "user" => {
                let user = Uuid::parse_str(id).map_err(|_| invalid())?;
                if user == actor {
                    return Err(BackendError::Conflict(
                        "self-demotion/disable forbidden".into(),
                    ));
                }
                before=tx.query_opt("SELECT jsonb_build_object('role',role,'status',status) FROM users WHERE id=$1 FOR UPDATE",&[&user]).await?.ok_or(BackendError::NotFound)?.get(0);
                let role = string(v, "role", 10)?;
                let status = string(v, "status", 15)?;
                if !matches!(role, "user" | "tester" | "admin")
                    || !matches!(status, "active" | "suspended" | "closed")
                {
                    return Err(invalid());
                }
                tx.execute(
                    "UPDATE users SET role=$2,status=$3 WHERE id=$1",
                    &[&user, &role, &status],
                )
                .await?;
                tx.execute(
                    "UPDATE sessions SET revoked_at=now() WHERE user_id=$1",
                    &[&user],
                )
                .await?;
                tx.execute("DELETE FROM admin_reauth WHERE user_id=$1", &[&user])
                    .await?;
            }
            "campaign" => {
                let campaign = Uuid::parse_str(id).map_err(|_| invalid())?;
                before = tx
                    .query_opt(
                        "SELECT to_jsonb(p) FROM lottery_campaigns p WHERE id=$1 FOR UPDATE",
                        &[&campaign],
                    )
                    .await?
                    .ok_or(BackendError::NotFound)?
                    .get(0);
                let status = string(v, "status", 10)?;
                if !matches!(status, "draft" | "active" | "ended") {
                    return Err(invalid());
                }
                if status == "active" {
                    let total:i64=tx.query_one("SELECT COALESCE(sum(weight),0)::bigint FROM lottery_prizes WHERE campaign_id=$1 AND active",&[&campaign]).await?.get(0);
                    if total <= 0 {
                        return Err(invalid());
                    }
                    tx.execute("UPDATE lottery_campaigns SET rules_json=rules_json||jsonb_build_object('weightTotal',$2::bigint) WHERE id=$1",&[&campaign,&total]).await?;
                }
                let ends: chrono::DateTime<chrono::Utc> =
                    serde_json::from_value(v["endsAt"].clone()).map_err(|_| invalid())?;
                tx.execute(
                    "UPDATE lottery_campaigns SET status=$2,ends_at=$3,rules_json=rules_json||jsonb_build_object('revision',COALESCE((rules_json->>'revision')::bigint,1)+1) WHERE id=$1",
                    &[&campaign, &status, &ends],
                )
                .await?;
            }
            "prize" => {
                let prize = Uuid::parse_str(id).map_err(|_| invalid())?;
                let initial: Value = tx
                    .query_opt(
                        "SELECT to_jsonb(p) FROM lottery_prizes p WHERE id=$1",
                        &[&prize],
                    )
                    .await?
                    .ok_or(BackendError::NotFound)?
                    .get(0);
                let campaign: Uuid = serde_json::from_value(initial["campaign_id"].clone())
                    .map_err(|_| invalid())?;
                let status: String = tx
                    .query_one(
                        "SELECT status FROM lottery_campaigns WHERE id=$1 FOR UPDATE",
                        &[&campaign],
                    )
                    .await?
                    .get(0);
                if status == "active" {
                    return Err(BackendError::Conflict(
                        "pause campaign as draft before changing probability or rewards".into(),
                    ));
                }
                // Same lock order as a draw: campaign, then prize.
                before = tx
                    .query_one(
                        "SELECT to_jsonb(p) FROM lottery_prizes p WHERE id=$1 FOR UPDATE",
                        &[&prize],
                    )
                    .await?
                    .get(0);
                let weight = number(v, "weight", 1, 1000000)? as i32;
                let remaining = number(v, "remaining", 0, 1000000)? as i32;
                let credits = number(v, "credits", 0, 1000000)?;
                tx.execute(
                    "UPDATE lottery_prizes SET weight=$2,remaining=$3,credits=$4 WHERE id=$1",
                    &[&prize, &weight, &remaining, &credits],
                )
                .await?;
            }
            _ => return Err(invalid()),
        }
        audit(
            &tx,
            Some(actor),
            kind,
            id,
            Some(before),
            Some(input.value),
            &input.reason,
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
fn invalid() -> BackendError {
    BackendError::Invalid("invalid operations configuration".into())
}
fn number(v: &Value, key: &str, min: i64, max: i64) -> Result<i64, BackendError> {
    v[key]
        .as_i64()
        .filter(|n| *n >= min && *n <= max)
        .ok_or_else(invalid)
}
fn string<'a>(v: &'a Value, key: &str, max: usize) -> Result<&'a str, BackendError> {
    v[key]
        .as_str()
        .filter(|s| !s.trim().is_empty() && s.len() <= max)
        .ok_or_else(invalid)
}
pub(crate) async fn audit(
    tx: &tokio_postgres::Transaction<'_>,
    actor: Option<Uuid>,
    action: &str,
    entity: &str,
    before: Option<Value>,
    after: Option<Value>,
    reason: &str,
) -> Result<(), BackendError> {
    tx.execute("INSERT INTO operation_audit(id,actor,action,entity,before_json,after_json,reason) VALUES($1,$2,$3,$4,$5,$6,$7)",&[&Uuid::new_v4(),&actor,&action,&entity,&before,&after,&reason]).await?;
    Ok(())
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Change {
    pub value: Value,
    pub reason: String,
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reauth {
    password: String,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Grant {
    idempotency_key: String,
    amount: i64,
    days: i64,
    reason: String,
}
pub async fn grant(
    State(s): State<AppState>,
    h: HeaderMap,
    Path(id): Path<Uuid>,
    Json(v): Json<Grant>,
) -> Result<Json<Value>, BackendError> {
    let actor = administrator(&s, &h, true).await?;
    Ok(Json(
        s.db.admin_grant(actor, id, &v.idempotency_key, v.amount, v.days, &v.reason)
            .await?,
    ))
}
async fn administrator(state: &AppState, h: &HeaderMap, write: bool) -> Result<Uuid, BackendError> {
    let u = crate::api::current_user(state, h).await?;
    if u.role != "admin" {
        return Err(BackendError::Forbidden);
    }
    if write {
        let t = h
            .get("x-admin-reauth")
            .and_then(|s| s.to_str().ok())
            .ok_or(BackendError::Unauthorized)?;
        state.db.require_reauth(u.id, t).await?;
    }
    Ok(u.id)
}
pub async fn snapshot(
    State(s): State<AppState>,
    h: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    administrator(&s, &h, false).await?;
    Ok(Json(s.db.admin_snapshot().await?))
}
pub async fn reauth(
    State(s): State<AppState>,
    h: HeaderMap,
    Json(v): Json<Reauth>,
) -> Result<Json<Value>, BackendError> {
    let u = administrator(&s, &h, false).await?;
    Ok(Json(
        json!({"token":s.db.admin_reauth(u,&v.password).await?,"expiresIn":300}),
    ))
}
pub async fn change(
    State(s): State<AppState>,
    h: HeaderMap,
    Path((kind, id)): Path<(String, String)>,
    Json(v): Json<Change>,
) -> Result<Json<Value>, BackendError> {
    let u = administrator(&s, &h, true).await?;
    s.db.admin_change(u, &kind, &id, v).await?;
    Ok(Json(json!({"saved":true})))
}
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Reconcile {
    actual_micros: i64,
    reason: String,
}
pub async fn reconcile(
    State(s): State<AppState>,
    h: HeaderMap,
    Path(id): Path<Uuid>,
    Json(v): Json<Reconcile>,
) -> Result<Json<Value>, BackendError> {
    let u = administrator(&s, &h, true).await?;
    s.db.cost_reconcile(id, v.actual_micros, u, &v.reason)
        .await?;
    Ok(Json(json!({"reconciled":true})))
}
