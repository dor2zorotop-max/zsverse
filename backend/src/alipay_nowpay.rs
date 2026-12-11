//! Official Now Pay protocol and a PostgreSQL journal for server-owned operations.
//! Payment observations here never modify the ZSVerse ledger.
use crate::{
    alipay_oauth::signed_call,
    db::Db,
    error::BackendError,
    gateway::GatewayKeys,
    gateway_transport::{alipay_fields, alipay_nowpay_purchase, AlipayNowpayPurchase},
};
use serde_json::{json, Value};
use tokio_postgres::Transaction;
use uuid::Uuid;

pub const APP: &str = "2021000000000000";
pub const PRODUCT: &str = "DIRECT_00000000000000000000000000000000";

pub struct Beneficiary<'a> {
    pub product: &'a str,
    pub user: Uuid,
}

impl Beneficiary<'_> {
    pub fn fields(&self) -> Result<Value, BackendError> {
        if self.user.is_nil() || !identifier(self.product, 128) {
            return Err(BackendError::Invalid("invalid Now Pay identity".into()));
        }
        Ok(
            json!({"out_product_id":self.product,"external_buyer_id":self.user.simple().to_string()}),
        )
    }
}

fn identifier(value: &str, max: usize) -> bool {
    !value.is_empty()
        && value.len() <= max
        && value.trim() == value
        && !value.chars().any(char::is_control)
}

pub struct Attempt {
    pub app_id: String,
    pub product: String,
    pub user: Uuid,
    pub purpose: &'static str,
    pub business_id: Uuid,
    pub sku: Option<String>,
    pub amount: Option<i64>,
}

pub struct JournalEntry {
    request_id: Uuid,
    attempt: Attempt,
    callback_url: String,
    consume_reason: String,
}

impl Db {
    pub async fn prepare_nowpay(&self, attempt: Attempt) -> Result<JournalEntry, BackendError> {
        Beneficiary {
            product: &attempt.product,
            user: attempt.user,
        }
        .fields()?;
        if attempt.business_id.is_nil()
            || !match (attempt.purpose, attempt.sku.as_deref(), attempt.amount) {
                ("purchase", Some(sku), None) => identifier(sku, 32),
                ("consume", None, Some(amount)) => (1..=99_999_999).contains(&amount),
                _ => false,
            }
        {
            return Err(BackendError::Invalid("invalid Now Pay operation".into()));
        }
        let db = self.connection().await?;
        // The unique local business key assigns one durable external request number.
        let row = db.query_opt(
            "INSERT INTO alipay_nowpay_attempts AS a(request_id,app_id,product_id,user_id,purpose,business_id,sku_id,amount)
             SELECT $1,$2,$3,$4,$5,$6,$7,$8
             WHERE $5='consume' OR EXISTS (SELECT 1 FROM alipay_sku_mappings
              WHERE app_id=$2 AND out_product_id=$3 AND alipay_sku_id=$7)
             ON CONFLICT(purpose,business_id) DO UPDATE SET request_id=a.request_id
             WHERE a.app_id=EXCLUDED.app_id AND a.product_id=EXCLUDED.product_id AND a.user_id=EXCLUDED.user_id
               AND a.sku_id IS NOT DISTINCT FROM EXCLUDED.sku_id AND a.amount IS NOT DISTINCT FROM EXCLUDED.amount
             RETURNING request_id,callback_url,consume_reason",
            &[&Uuid::new_v4(),&attempt.app_id,&attempt.product,&attempt.user,&attempt.purpose,
              &attempt.business_id,&attempt.sku,&attempt.amount],
        ).await?.ok_or_else(|| BackendError::Conflict("Now Pay operation differs from original request".into()))?;
        Ok(JournalEntry {
            request_id: row.get(0),
            callback_url: row.get(1),
            consume_reason: row.get(2),
            attempt,
        })
    }
}

async fn call(keys: &GatewayKeys, function: &str, body: Value) -> Result<Value, BackendError> {
    let method = format!("alipay.aipay.nowpaydirect.{function}");
    let response = format!("{}_response", method.replace('.', "_"));
    checked(
        signed_call(
            keys,
            &alipay_fields(keys, &method, Some(body), []),
            &response,
        )
        .await?,
    )
}

fn checked(value: Value) -> Result<Value, BackendError> {
    if value["code"] == "10000" {
        Ok(value)
    } else {
        Err(BackendError::ProviderUnavailable(
            "Now Pay rejected the request".into(),
        ))
    }
}

pub async fn quota_query(keys: &GatewayKeys, buyer: Beneficiary<'_>) -> Result<i64, BackendError> {
    let result = call(keys, "quota.query", buyer.fields()?).await?;
    if result["quota_unit"] != "POINT" {
        return Err(BackendError::Unavailable);
    }
    result["remaining"]
        .as_i64()
        .filter(|value| *value >= 0)
        .ok_or(BackendError::Unavailable)
}

impl JournalEntry {
    pub fn request_id(&self) -> Uuid {
        self.request_id
    }

    pub async fn purchase_entry(&self, db: &Db) -> Result<Option<Value>, BackendError> {
        Ok(db
            .connection()
            .await?
            .query_one(
                "SELECT purchase_entry FROM alipay_nowpay_attempts WHERE request_id=$1",
                &[&self.request_id],
            )
            .await?
            .get(0))
    }

    pub async fn purchase_status(&self, db: &Db) -> Result<String, BackendError> {
        Ok(db
            .connection()
            .await?
            .query_one(
                "SELECT status FROM alipay_nowpay_attempts WHERE request_id=$1",
                &[&self.request_id],
            )
            .await?
            .get(0))
    }

    fn query_body(&self) -> Result<Value, BackendError> {
        let mut body = Beneficiary {
            product: &self.attempt.product,
            user: self.attempt.user,
        }
        .fields()?;
        body["out_request_no"] = json!(self.request_id.simple().to_string());
        if let Some(sku) = &self.attempt.sku {
            body["sku_id"] = json!(sku);
        }
        Ok(body)
    }

    pub async fn dispatch(&self, db: &Db, keys: &GatewayKeys) -> Result<(), BackendError> {
        if std::env::var("ALIPAY_NOWPAY_DISPATCH_ENABLED").as_deref() != Ok("true") {
            return Err(BackendError::Unavailable);
        }
        self.check_app(keys)?;
        let conn = db.connection().await?;
        let started = conn.execute(
            "UPDATE alipay_nowpay_attempts SET status='unknown',dispatch_started_at=now(),updated_at=now()
             WHERE request_id=$1 AND (status='prepared' OR (purpose='purchase' AND status='unknown'
                 AND purchase_entry IS NULL AND coalesce(dispatch_started_at,updated_at) < now()-interval '30 seconds'))",
            &[&self.request_id],
        ).await?;
        drop(conn);
        if started == 0 {
            return Err(BackendError::Conflict(
                "query the original Now Pay request".into(),
            ));
        }
        if let Some(sku) = &self.attempt.sku {
            let signed = alipay_nowpay_purchase(
                keys,
                AlipayNowpayPurchase {
                    request_id: self.request_id,
                    buyer_id: self.attempt.user,
                    out_product_id: &self.attempt.product,
                    sku_id: sku,
                    callback_url: &self.callback_url,
                },
            )?;
            let result = checked(
                signed_call(
                    keys,
                    &signed,
                    "alipay_aipay_nowpaydirect_purchase_create_response",
                )
                .await?,
            )?;
            let link = result["purchase_link_id"]
                .as_str()
                .filter(|s| identifier(s, 128));
            let entry = purchase_entry(&result)?;
            db.connection().await?.execute(
                "UPDATE alipay_nowpay_attempts SET purchase_link_id=$2,purchase_entry=$3,updated_at=now()
                 WHERE request_id=$1",
                &[&self.request_id,&link,&entry],
            ).await?;
            self.record(db, "waiting", None).await?;
        } else {
            let mut body = self.query_body()?;
            body["amount"] = json!(self.attempt.amount);
            body["consume_reason"] = json!(self.consume_reason);
            let result = call(keys, "quota.verify", body).await?;
            self.record_consumption(db, &result).await?;
        }
        Ok(())
    }

    pub async fn reconcile(&self, db: &Db, keys: &GatewayKeys) -> Result<(), BackendError> {
        self.check_app(keys)?;
        let current = db
            .connection()
            .await?
            .query_one(
                "SELECT status,purchase_link_id FROM alipay_nowpay_attempts WHERE request_id=$1",
                &[&self.request_id],
            )
            .await?;
        let status: String = current.get(0);
        if status == "prepared"
            || matches!(status.as_str(), "payment_observed" | "consumed" | "failed")
        {
            return Ok(());
        }
        let mut body = self.query_body()?;
        if self.attempt.purpose == "consume" {
            let result = call(keys, "quota.refresh", body).await?;
            return self.record_consumption(db, &result).await;
        }
        if let Some(link) = current.get::<_, Option<String>>(1) {
            body["purchase_link_id"] = json!(link);
        }
        let result = call(keys, "purchase.query", body).await?;
        let trade = result["trade_no"].as_str().filter(|s| identifier(s, 64));
        let status = match result["purchase_status"].as_str() {
            Some("SUCCESS") if trade.is_some() => "payment_observed",
            Some("WAIT_PAY") => "waiting",
            _ => "unknown",
        };
        self.record(db, status, trade.filter(|_| status == "payment_observed"))
            .await
    }

    fn check_app(&self, keys: &GatewayKeys) -> Result<(), BackendError> {
        if self.attempt.app_id != keys.app_id {
            return Err(BackendError::Forbidden);
        }
        Ok(())
    }

    async fn record_consumption(&self, db: &Db, result: &Value) -> Result<(), BackendError> {
        let status = consume_status(result);
        if status == "consumed"
            && (result["consumed"].as_i64() != self.attempt.amount
                || result["remaining"]
                    .as_i64()
                    .is_none_or(|balance| balance < 0))
        {
            return Err(BackendError::Unavailable);
        }
        let observation = json!({"consumeStatus":result["consume_status"],"consumed":result["consumed"],"remaining":result["remaining"]});
        db.connection().await?.execute("UPDATE alipay_nowpay_attempts SET status=$2,consume_observation=$3,updated_at=now()
            WHERE request_id=$1 AND status IN ('unknown','waiting')", &[&self.request_id,&status,&observation]).await?;
        Ok(())
    }

    async fn record(&self, db: &Db, status: &str, trade: Option<&str>) -> Result<(), BackendError> {
        // Late observations cannot move a final state backward.
        db.connection()
            .await?
            .execute(
                "UPDATE alipay_nowpay_attempts SET status=$2,trade_no=coalesce($3,trade_no),
             updated_at=now() WHERE request_id=$1 AND status IN ('unknown','waiting')",
                &[&self.request_id, &status, &trade],
            )
            .await?;
        Ok(())
    }
}

fn purchase_entry(result: &Value) -> Result<Value, BackendError> {
    let field = |name, max| {
        result[name]
            .as_str()
            .filter(|s| identifier(s, max))
            .ok_or(BackendError::Unavailable)
    };
    let link = field("purchase_url", 512)?;
    let qr = field("purchase_qr_code", 512)?;
    let expires = field("expire_time", 32)?;
    if !link.starts_with("alipays://platformapi/startapp?")
        || !reqwest::Url::parse(qr).is_ok_and(|url| {
            url.scheme() == "https"
                && url.host_str() == Some("mobilecodec.alipay.com")
                && url.port().is_none()
                && url.username().is_empty()
                && url.password().is_none()
        })
        || chrono::NaiveDateTime::parse_from_str(expires, "%Y-%m-%d %H:%M:%S").is_err()
    {
        return Err(BackendError::Unavailable);
    }
    Ok(json!({"url":link,"qr":qr,"expiresAtBeijing":expires}))
}

fn consume_status(result: &Value) -> &'static str {
    match result["consume_status"].as_str() {
        Some("SUCCEEDED") => "consumed",
        Some("FAILED") => "failed",
        _ => "unknown",
    }
}

pub(crate) async fn stage_ai_result(
    tx: &Transaction<'_>,
    id: Uuid,
    version: &str,
    internal: i64,
    reserved: i64,
    provider: &str,
    outcome: &str,
    mut result: Option<Value>,
    error: Option<&str>,
) -> Result<(), BackendError> {
    let (status, amount, error) = match outcome {
        "success" => {
            let cost_confirmed = tx
                .query_opt(
                    "SELECT 1 FROM provider_costs WHERE task_id=$1
                AND state='confirmed' AND NOT simulated AND actual IS NOT NULL",
                    &[&id],
                )
                .await?
                .is_some();
            let rule = tx
                .query_one(
                    "SELECT success_charge,usage_pricing FROM pricing_rules WHERE version=$1",
                    &[&version],
                )
                .await?;
            let usage_rule: Option<Value> = rule.get(1);
            let amount = crate::usage_pricing::charge(
                usage_rule.as_ref(),
                result.as_ref(),
                rule.get(0),
                internal + reserved,
            )
            .filter(|amount| cost_confirmed && (*amount > 0 || internal > 0));
            if let Some(charge) = amount.filter(|charge| *charge <= internal) {
                finish_internal_reservation(tx, id, charge).await?;
                tx.execute(
                    "UPDATE ai_tasks SET settled=$2 WHERE id=$1", &[&id,&charge],
                ).await?;
                ("succeeded", None, None)
            } else {
                let amount = amount.map(|charge| charge - internal);
                (
                    "pending_reconciliation",
                    amount,
                    Some(if amount.is_some() {
                        "alipay_settlement_pending"
                    } else {
                        "alipay_cost_or_usage_unconfirmed"
                    }),
                )
            }
        }
        "failure" | "cancelled" => {
            finish_internal_reservation(tx, id, 0).await?;
            result = None;
            ("failed", None, error)
        }
        _ => {
            result = None;
            ("pending_reconciliation", None, error)
        }
    };
    tx.execute(
        "UPDATE ai_tasks SET status=$2,nowpay_charge=$3,result_json=$4,safe_error_code=$5,
        nowpay_check_after=CASE WHEN $3::bigint IS NULL THEN NULL ELSE now() END,
        ended_at=CASE WHEN $2 IN ('failed','succeeded') THEN now() ELSE NULL END WHERE id=$1",
        &[&id, &status, &amount, &result, &error],
    )
    .await?;
    tx.execute("INSERT INTO task_attempts(id,task_id,attempt_no,provider_name,outcome,safe_error_code)
        SELECT $1,id,attempts,$2,$3,$4 FROM ai_tasks WHERE id=$5 ON CONFLICT(task_id,attempt_no) DO NOTHING",
        &[&Uuid::new_v4(),&provider,&outcome,&error,&id]).await?;
    Ok(())
}

async fn finish_internal_reservation(tx: &Transaction<'_>, id: Uuid, charge: i64) -> Result<(), BackendError> {
    let row = tx.query_one("SELECT user_id,reserved,rule_version FROM ai_tasks WHERE id=$1", &[&id]).await?;
    let user: Uuid = row.get(0);
    let reserved: i64 = row.get(1);
    let version: String = row.get(2);
    if reserved == 0 { return Ok(()); }
    crate::commerce::finish_lots(tx, id, charge).await?;
    let release = reserved - charge;
    tx.execute("UPDATE credit_accounts SET available=available+$2,frozen=frozen-$3,consumed=consumed+$4,updated_at=now() WHERE user_id=$1",
        &[&user,&release,&reserved,&charge]).await?;
    let kind = if charge == 0 {"failure_refund"} else {"settle"};
    crate::db::insert_ledger(tx, user, Some(id), &format!("nowpay-internal:{id}"),
        kind, release, -reserved, charge, Some(&version), None).await
}

pub(crate) async fn settle_ai_once(db: &Db) -> Result<(), BackendError> {
    if !crate::nowpay_api::ai_enabled() {
        return Ok(());
    }
    let keys = crate::nowpay_api::keys()?;
    let conn = db.connection().await?;
    let row = conn
        .query_opt(
            "WITH candidate AS (
        SELECT id FROM ai_tasks WHERE status='pending_reconciliation' AND nowpay_charge IS NOT NULL
        AND nowpay_check_after<=now() ORDER BY nowpay_check_after FOR UPDATE SKIP LOCKED LIMIT 1)
        UPDATE ai_tasks t SET nowpay_check_after=now()+interval '30 seconds'
        FROM candidate WHERE t.id=candidate.id RETURNING t.id,t.user_id,t.nowpay_charge",
            &[],
        )
        .await?;
    drop(conn);
    let Some(row) = row else {
        return Ok(());
    };
    let id: Uuid = row.get(0);
    let user: Uuid = row.get(1);
    let amount: i64 = row.get(2);
    if !crate::nowpay_api::pilot_account(user) {
        return Ok(());
    }
    let entry = db
        .prepare_nowpay(Attempt {
            app_id: APP.into(),
            product: PRODUCT.into(),
            user,
            purpose: "consume",
            business_id: id,
            sku: None,
            amount: Some(amount),
        })
        .await?;
    match entry.purchase_status(db).await?.as_str() {
        "prepared" => entry.dispatch(db, &keys).await?,
        "unknown" | "waiting" => entry.reconcile(db, &keys).await?,
        _ => {}
    }
    finish_channel_settlement(db, &entry).await
}

async fn finish_channel_settlement(db: &Db, entry: &JournalEntry) -> Result<(), BackendError> {
    let id = entry.attempt.business_id;
    let user = entry.attempt.user;
    let channel_status = entry.purchase_status(db).await?;
    if !matches!(channel_status.as_str(), "consumed" | "failed") { return Ok(()); }
    let mut client = db.connection().await?;
    let tx = client.transaction().await?;
    crate::commerce::lock_account(&tx, user).await?;
    let Some(current) = tx.query_opt("SELECT reserved FROM ai_tasks WHERE id=$1 AND user_id=$2 AND nowpay_charge=$3 AND status='pending_reconciliation' FOR UPDATE", &[&id,&user,&entry.attempt.amount]).await? else {
        return Ok(());
    };
    if channel_status == "consumed" {
        let internal: i64 = current.get(0);
        finish_internal_reservation(&tx, id, internal).await?;
            tx.execute(
                    "UPDATE ai_tasks SET status='succeeded', settled=nowpay_charge+reserved,
                ended_at=now(),safe_error_code=NULL,nowpay_check_after=NULL
                WHERE id=$1 AND status='pending_reconciliation'",
                    &[&id],
                )
                .await?;
    } else {
        finish_internal_reservation(&tx, id, 0).await?;
            tx.execute(
                    "UPDATE ai_tasks SET status='failed',result_json=NULL,
                ended_at=now(),safe_error_code='alipay_consumption_failed',nowpay_check_after=NULL
                WHERE id=$1 AND status='pending_reconciliation'",
                    &[&id],
                )
                .await?;
    }
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    #[ignore = "requires marked local PostgreSQL test database"]
    async fn mixed_settlement_waits_for_evidence_and_posts_once() {
        let db = Db::connect(&std::env::var("TEST_DATABASE_URL").unwrap()).await.unwrap();
        db.migrate().await.unwrap();
        db.seed_test_rules().await.unwrap();
        let mut c = db.connection().await.unwrap();
        for successful in [false,true] {
            let user = db.register(&format!("split-{}@example.test",Uuid::new_v4().simple()),
                "isolated-settlement-password").await.unwrap().id;
            let task = Uuid::new_v4();
            let lot = Uuid::new_v4();
            let tx = c.transaction().await.unwrap();
            tx.execute("INSERT INTO credit_lots(id,user_id,source,amount,available,rule_version,business_ref)
                VALUES($1,$2,'promotion',50,50,$3,$4)", &[&lot,&user,&crate::welcome::CAMPAIGN,&lot.to_string()]).await.unwrap();
            tx.execute("UPDATE credit_accounts SET available=48,frozen=2 WHERE user_id=$1",&[&user]).await.unwrap();
            tx.execute("INSERT INTO ai_tasks(id,user_id,operation,idempotency_key,payload_sha256,payload_json,rule_version,
                reserved,nowpay_reserve,nowpay_charge,status,result_json)
                SELECT $1,$2,operation,$3,repeat('0',64),'{}',version,2,3,3,'pending_reconciliation','{\"text\":\"ok\"}'
                FROM pricing_rules WHERE operation='text_chat' AND active", &[&task,&user,&task.to_string()]).await.unwrap();
            crate::commerce::reserve_lots(&tx,user,task,2,true).await.unwrap();
            tx.commit().await.unwrap();
            let entry = db.prepare_nowpay(Attempt {app_id:APP.into(),product:PRODUCT.into(),user,
                purpose:"consume",business_id:task,sku:None,amount:Some(3)}).await.unwrap();
            c.execute("UPDATE alipay_nowpay_attempts SET status='unknown' WHERE request_id=$1",&[&entry.request_id()]).await.unwrap();
            entry.record_consumption(&db,&json!({"consume_status":"PROCESSING"})).await.unwrap();
            finish_channel_settlement(&db,&entry).await.unwrap();
            assert!(db.get_task(user,task).await.unwrap().result.is_none());
            assert_eq!(db.balance(user).await.unwrap().frozen,2);
            let result = if successful {json!({"consume_status":"SUCCEEDED","consumed":3,"remaining":97})}
                else {json!({"consume_status":"FAILED"})};
            entry.record_consumption(&db,&result).await.unwrap();
            let (a,b) = tokio::join!(finish_channel_settlement(&db,&entry),finish_channel_settlement(&db,&entry));
            a.unwrap(); b.unwrap();
            let balance = db.balance(user).await.unwrap();
            assert_eq!((balance.available,balance.frozen,balance.consumed),if successful {(48,0,2)} else {(50,0,0)});
            let result = db.get_task(user,task).await.unwrap();
            assert_eq!(result.result.is_some(),successful);
            assert_eq!(result.settled,if successful {5} else {0});
        }
    }

    #[tokio::test]
    #[ignore = "requires marked local PostgreSQL test database"]
    async fn journal_keeps_one_request_and_rejects_unreviewed_purchase() {
        let url = std::env::var("TEST_DATABASE_URL").expect("isolated database required");
        let db = Db::connect(&url).await.unwrap();
        db.migrate().await.unwrap();
        let catalog = db.launch_catalog().await.unwrap();
        assert_eq!(catalog["products"].as_array().unwrap().len(), 5);
        let count: i64 = db.connection().await.unwrap().query_one(
            "SELECT count(*) FROM billing_products WHERE metadata_json->>'channelCatalogVersion'='zsverse-nowpay-v1' AND NOT active", &[],
        ).await.unwrap().get(0);
        assert_eq!(count, 5);
        let user = db
            .register(
                &format!("nowpay-{}@example.test", Uuid::new_v4().simple()),
                "isolated-nowpay-test-password",
            )
            .await
            .unwrap();
        let business = Uuid::new_v4();
        let consume = |amount| Attempt {
            app_id: "2021000000000000".into(),
            product: "fixture-product".into(),
            user: user.id,
            purpose: "consume",
            business_id: business,
            sku: None,
            amount: Some(amount),
        };
        let (a, b) = tokio::join!(db.prepare_nowpay(consume(3)), db.prepare_nowpay(consume(3)));
        let entry = a.unwrap();
        assert_eq!(entry.request_id(), b.unwrap().request_id());
        assert_eq!(
            entry.query_body().unwrap()["external_buyer_id"],
            user.id.simple().to_string()
        );
        assert!(reqwest::Url::parse(&entry.callback_url)
            .unwrap()
            .fragment()
            .is_none());
        assert!(matches!(
            db.prepare_nowpay(consume(4)).await,
            Err(BackendError::Conflict(_))
        ));
        let purchase = Attempt {
            purpose: "purchase",
            sku: Some("unreviewed".into()),
            amount: None,
            ..consume(3)
        };
        assert!(matches!(
            db.prepare_nowpay(purchase).await,
            Err(BackendError::Conflict(_))
        ));
        let client = db.connection().await.unwrap();
        client
            .execute(
                "UPDATE alipay_nowpay_attempts SET status='unknown' WHERE request_id=$1",
                &[&entry.request_id()],
            )
            .await
            .unwrap();
        entry
            .record_consumption(
                &db,
                &json!({"consume_status":"SUCCEEDED","consumed":3,"remaining":97}),
            )
            .await
            .unwrap();
        entry
            .record_consumption(&db, &json!({"consume_status":"PROCESSING"}))
            .await
            .unwrap();
        let row = client
            .query_one(
                "SELECT status FROM alipay_nowpay_attempts WHERE request_id=$1",
                &[&entry.request_id()],
            )
            .await
            .unwrap();
        assert_eq!(row.get::<_, String>(0), "consumed");
        assert_eq!(db.balance(user.id).await.unwrap().available, 0);
        client
            .execute("UPDATE users SET status='closed' WHERE id=$1", &[&user.id])
            .await
            .unwrap();
    }
}
