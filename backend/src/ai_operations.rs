use crate::{admin::audit, db::Db, domain::Operation, error::BackendError};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashSet};
use uuid::Uuid;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AiPlan {
    actor: Uuid,
    approval_reference: String,
    supplier_price_reference: String,
    models: Vec<Model>,
    budgets: BTreeMap<String, Limits>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Model {
    operation: Operation,
    expected_revision: i64,
    price_version: String,
    estimate_micros: i64,
    task_max_micros: i64,
    input_micros: i64,
    output_micros: i64,
    image_micros: i64,
    credits_version: String,
    reserve_credits: i64,
    credits_rule: CreditRule,
}

#[derive(Deserialize, Serialize)]
#[serde(
    tag = "mode",
    rename_all = "snake_case",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
enum CreditRule {
    Tokens {
        tokens_per_unit: i64,
        input_credits: i64,
        output_credits: i64,
        minimum_credits: i64,
    },
    Images {
        credits_per_image: i64,
    },
}

impl CreditRule {
    fn checked_json(&self, operation: Operation, reserve: i64) -> Option<Value> {
        match *self {
            Self::Tokens {
                tokens_per_unit,
                input_credits,
                output_credits,
                minimum_credits,
            } if !is_image(operation)
                && (1..=1_000_000).contains(&tokens_per_unit)
                && (0..=reserve).contains(&input_credits)
                && (0..=reserve).contains(&output_credits)
                && input_credits + output_credits > 0
                && (1..=reserve).contains(&minimum_credits) =>
            {
                Some(json!({"mode":"tokens","tokensPerUnit":tokens_per_unit,
                    "inputCredits":input_credits,"outputCredits":output_credits,"minimumCredits":minimum_credits}))
            }
            Self::Images { credits_per_image }
                if is_image(operation)
                    && credits_per_image > 0
                    && credits_per_image
                        <= reserve
                            / if matches!(operation, Operation::ImageEdit) {
                                1
                            } else {
                                4
                            } =>
            {
                Some(json!({"mode":"images","creditsPerImage":credits_per_image}))
            }
            _ => None,
        }
    }
}

fn is_image(op: Operation) -> bool {
    matches!(op, Operation::ImageGeneration | Operation::ImageEdit)
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Limits {
    day_micros: i64,
    month_micros: i64,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct InvoiceBatch {
    actor: Uuid,
    invoice_reference: String,
    lines: Vec<InvoiceLine>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct InvoiceLine {
    task_id: Uuid,
    request_id: String,
    amount_micros: i64,
    currency: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreditResolution {
    actor: Uuid,
    task_id: Uuid,
    charge_credits: i64,
    evidence_reference: String,
}

fn text(value: &str, max: usize) -> bool {
    !value.trim().is_empty() && value.len() <= max && !value.chars().any(char::is_control)
}

fn invalid() -> BackendError {
    BackendError::Invalid("invalid AI approval or invoice".into())
}

async fn require_operator(
    tx: &tokio_postgres::Transaction<'_>,
    actor: Uuid,
) -> Result<(), BackendError> {
    if tx.query_opt("SELECT id FROM users WHERE id=$1 AND role='admin' AND status='active' AND NOT must_change_password FOR SHARE", &[&actor]).await?.is_none() {
        return Err(BackendError::Forbidden);
    }
    Ok(())
}

impl Db {
    pub async fn resolve_pending_credits(
        &self,
        resolution: &CreditResolution,
    ) -> Result<usize, BackendError> {
        if !text(&resolution.evidence_reference, 200) || resolution.charge_credits < 0 {
            return Err(invalid());
        }
        let task = resolution.task_id;
        let charge = resolution.charge_credits;
        let mut conn = self.connection().await?;
        let tx = conn.transaction().await?;
        require_operator(&tx, resolution.actor).await?;
        let user: Uuid = tx
            .query_opt("SELECT user_id FROM ai_tasks WHERE id=$1", &[&task])
            .await?
            .ok_or(BackendError::NotFound)?
            .get(0);
        crate::commerce::lock_account(&tx, user).await?;
        let row = tx.query_one(
            "SELECT status,reserved,rule_version,result_json IS NOT NULL FROM ai_tasks WHERE id=$1 AND nowpay_reserve IS NULL FOR UPDATE",
            &[&task],
        ).await?;
        let status: String = row.get(0);
        let reserved: i64 = row.get(1);
        let version: String = row.get(2);
        let entity = task.to_string();
        let evidence = &resolution.evidence_reference;
        let details = json!({"chargeCredits":charge,"evidenceReference":evidence});
        if status != "pending_reconciliation" {
            let prior = tx.query_opt("SELECT after_json FROM operation_audit WHERE action='ai_credits_reconcile' AND entity=$1", &[&entity]).await?;
            if prior.and_then(|row| row.get::<_, Option<Value>>(0)) == Some(details) {
                return Ok(1);
            }
            return Err(BackendError::Conflict(
                "task is not pending reconciliation".into(),
            ));
        }
        if charge > reserved || (charge > 0 && !row.get::<_, bool>(3)) {
            return Err(invalid());
        }
        let held: i64 = tx
            .query_one(
                "SELECT coalesce(sum(amount),0)::bigint FROM task_lot_holds WHERE task_id=$1",
                &[&task],
            )
            .await?
            .get(0);
        if held != reserved {
            return Err(BackendError::Conflict(
                "credit lots do not match the original reservation".into(),
            ));
        }
        crate::commerce::finish_lots(&tx, task, charge).await?;
        let release = reserved - charge;
        let count = tx.execute("UPDATE credit_accounts SET available=available+$2,frozen=frozen-$3,consumed=consumed+$4,updated_at=now() WHERE user_id=$1 AND frozen>=$3",
            &[&user,&release,&reserved,&charge]).await?;
        if count != 1 {
            return Err(BackendError::Conflict(
                "wallet reservation is inconsistent".into(),
            ));
        }
        let next = if charge == 0 { "refunded" } else { "settled" };
        let kind = if charge == 0 {
            "failure_refund"
        } else {
            "settle"
        };
        tx.execute(
            "UPDATE ai_tasks SET status=$2,settled=$3,ended_at=now() WHERE id=$1",
            &[&task, &next, &charge],
        )
        .await?;
        crate::db::insert_ledger(
            &tx,
            user,
            Some(task),
            &format!("reconcile:{task}"),
            kind,
            release,
            -reserved,
            charge,
            Some(&version),
            Some(evidence),
        )
        .await?;
        audit(
            &tx,
            Some(resolution.actor),
            "ai_credits_reconcile",
            &entity,
            None,
            Some(details),
            evidence,
        )
        .await?;
        tx.commit().await?;
        Ok(1)
    }

    pub async fn review_ai_plan(&self, plan: &AiPlan, apply: bool) -> Result<usize, BackendError> {
        if plan.models.len() != 5
            || !text(&plan.approval_reference, 200)
            || !text(&plan.supplier_price_reference, 200)
        {
            return Err(invalid());
        }
        let mut operations = HashSet::new();
        let mut versions = HashSet::new();
        let mut conn = self.connection().await?;
        let tx = conn.transaction().await?;
        require_operator(&tx, plan.actor).await?;
        tx.query_one("SELECT pg_advisory_xact_lock(114001)", &[])
            .await?;
        let mut required: BTreeMap<String, i64> = BTreeMap::new();
        let mut rules = Vec::with_capacity(plan.models.len());
        for model in &plan.models {
            let operation = model.operation.as_str();
            if !operations.insert(operation)
                || model.expected_revision < 1
                || !text(&model.price_version, 80)
                || model.price_version.eq_ignore_ascii_case("unknown")
                || !text(&model.credits_version, 120)
                || !versions.insert(&model.credits_version)
                || !(1..=100_000_000).contains(&model.task_max_micros)
                || !(1..=model.task_max_micros).contains(&model.estimate_micros)
                || [model.input_micros, model.output_micros, model.image_micros]
                    .into_iter()
                    .any(|rate| !(0..=model.task_max_micros).contains(&rate))
                || model.input_micros + model.output_micros + model.image_micros == 0
                || !(1..=1_000_000).contains(&model.reserve_credits)
            {
                return Err(invalid());
            }
            let rule = model
                .credits_rule
                .checked_json(model.operation, model.reserve_credits)
                .ok_or_else(invalid)?;
            let row = tx.query_opt("SELECT model,revision,enabled,endpoint_path FROM provider_models WHERE operation=$1 AND provider='daseinai' AND profile='hosted' FOR UPDATE", &[&operation]).await?.ok_or(BackendError::NotFound)?;
            let name: String = row.get(0);
            let endpoint: Option<String> = row.get(3);
            let expected = match model.operation {
                Operation::ImageGeneration => ("gpt-image-2", "/images/generations"),
                Operation::ImageEdit => ("gpt-image-2", "/images/edits"),
                _ => ("gpt-5.6-terra", "/v1/responses"),
            };
            if row.get::<_, i64>(1) != model.expected_revision
                || row.get::<_, bool>(2)
                || (name.as_str(), endpoint.as_deref()) != (expected.0, Some(expected.1))
                || tx
                    .query_opt(
                        "SELECT id FROM pricing_rules WHERE version=$1",
                        &[&model.credits_version],
                    )
                    .await?
                    .is_some()
            {
                return Err(BackendError::Conflict(
                    "model baseline or Credits version changed".into(),
                ));
            }
            for scope in [
                "global".into(),
                "provider:daseinai".into(),
                format!("model:{name}"),
            ] {
                required
                    .entry(scope)
                    .and_modify(|maximum| *maximum = (*maximum).max(model.task_max_micros))
                    .or_insert(model.task_max_micros);
            }
            rules.push(rule);
        }
        if required.len() != plan.budgets.len()
            || required.iter().any(|(scope, minimum)| {
                plan.budgets.get(scope).is_none_or(|limits| {
                    !(*minimum..=limits.month_micros).contains(&limits.day_micros)
                        || limits.month_micros > 1_000_000_000_000
                })
            })
        {
            return Err(invalid());
        }
        if apply {
            for (scope, limits) in &plan.budgets {
                for (period, limit) in [("day", limits.day_micros), ("month", limits.month_micros)]
                {
                    tx.execute("INSERT INTO budget_limits(scope,period,limit_micros) VALUES($1,$2,$3) ON CONFLICT(scope,period) DO UPDATE SET limit_micros=EXCLUDED.limit_micros", &[&scope,&period,&limit]).await?;
                }
            }
            for (model, rule) in plan.models.iter().zip(rules) {
                let operation = model.operation.as_str();
                tx.execute(
                    "UPDATE pricing_rules SET active=false WHERE operation=$1 AND active",
                    &[&operation],
                )
                .await?;
                tx.execute("INSERT INTO pricing_rules(id,operation,version,reserve,success_charge,usage_pricing,active) VALUES($1,$2,$3,$4,$4,$5,true)", &[&Uuid::new_v4(),&operation,&model.credits_version,&model.reserve_credits,&rule]).await?;
                tx.execute("UPDATE provider_models SET enabled=true,revision=revision+1,call_authorization=NULL,price_version=$2,evidence=$3,estimate_micros=$4,task_max_micros=$5,input_micros=$6,output_micros=$7,image_micros=$8 WHERE operation=$1",
                    &[&operation,&model.price_version,&plan.supplier_price_reference,&model.estimate_micros,&model.task_max_micros,&model.input_micros,&model.output_micros,&model.image_micros]).await?;
            }
            let receipt = serde_json::to_value(plan).map_err(|_| BackendError::Internal)?;
            audit(
                &tx,
                Some(plan.actor),
                "production_ai_enable",
                "daseinai",
                None,
                Some(receipt),
                &plan.approval_reference,
            )
            .await?;
            tx.commit().await?;
        }
        Ok(plan.models.len())
    }

    pub async fn review_live_invoice(
        &self,
        batch: &InvoiceBatch,
        apply: bool,
    ) -> Result<usize, BackendError> {
        if batch.lines.is_empty() || batch.lines.len() > 100 || !text(&batch.invoice_reference, 200)
        {
            return Err(invalid());
        }
        let mut seen = HashSet::new();
        let mut conn = self.connection().await?;
        let tx = conn.transaction().await?;
        require_operator(&tx, batch.actor).await?;
        tx.query_one("SELECT pg_advisory_xact_lock(114001)", &[])
            .await?;
        for line in &batch.lines {
            if !seen.insert(line.task_id)
                || !text(&line.request_id, 256)
                || !(0..=1_000_000_000_000).contains(&line.amount_micros)
                || !matches!(line.currency.as_str(), "USD" | "CNY")
            {
                return Err(invalid());
            }
            let row = tx.query_opt("SELECT l.actual_cost,l.cost_currency FROM live_provider_calls l JOIN ai_tasks t ON t.id=l.task_id WHERE l.task_id=$1 AND l.request_id=$2 AND NOT l.simulated AND l.state IN ('succeeded','unknown') AND t.status IN ('succeeded','settled','refunded','pending_reconciliation','failed') FOR UPDATE OF l", &[&line.task_id,&line.request_id]).await?.ok_or(BackendError::NotFound)?;
            if let Some(actual) = row.get::<_, Option<i64>>(0) {
                if actual != line.amount_micros
                    || row.get::<_, Option<String>>(1).as_deref() != Some(line.currency.as_str())
                {
                    return Err(BackendError::Conflict(
                        "supplier receipt already reconciled with different values".into(),
                    ));
                }
                continue;
            }
            if apply {
                tx.execute("UPDATE live_provider_calls SET actual_cost=$2,cost_currency=$3 WHERE task_id=$1", &[&line.task_id,&line.amount_micros,&line.currency]).await?;
                audit(&tx,Some(batch.actor),"live_invoice_reconcile",&line.task_id.to_string(),None,
                    Some(json!({"amountMicros":line.amount_micros,"currency":line.currency,"requestId":line.request_id})),&batch.invoice_reference).await?;
            }
        }
        if apply {
            tx.commit().await?;
        }
        Ok(batch.lines.len())
    }
}
