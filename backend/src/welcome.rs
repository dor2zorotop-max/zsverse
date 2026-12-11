use crate::{commerce::lock_account, error::BackendError};
use chrono::{DateTime, Utc};
use tokio_postgres::{GenericClient, Transaction};
use uuid::Uuid;

pub const CAMPAIGN: &str = "welcome-50-v1";
const AMOUNT: i64 = 50;

pub async fn available(client: &impl GenericClient, user: Uuid) -> Result<i64, BackendError> {
    Ok(client.query_one(
        "SELECT COALESCE(SUM(l.available),0)::bigint FROM welcome_credit_grants g
         JOIN credit_lots l ON l.id=g.lot_id
         WHERE g.user_id=$1 AND g.campaign=$2 AND (l.expires_at IS NULL OR l.expires_at>now())",
        &[&user, &CAMPAIGN],
    ).await?.get(0))
}

fn limits() -> Option<(DateTime<Utc>, i64)> {
    if std::env::var("ZSVERSE_WELCOME_ENABLED").as_deref() != Ok("true") {
        return None;
    }
    let start = std::env::var("ZSVERSE_WELCOME_START").ok()
        .and_then(|value| DateTime::parse_from_rfc3339(&value).ok())
        .map(|date| date.with_timezone(&Utc));
    let limit = std::env::var("ZSVERSE_WELCOME_MAX_GRANTS").ok()
        .and_then(|value| value.parse::<i64>().ok()).filter(|value| *value > 0);
    Some((start?, limit?))
}

pub async fn status(axum::extract::State(state): axum::extract::State<crate::AppState>) -> Result<axum::Json<bool>, BackendError> {
    if std::env::var_os("ZSVERSE_WELCOME_PILOT_EMAIL").is_some() {
        return Ok(axum::Json(false));
    }
    let Some((start, limit)) = limits() else { return Ok(axum::Json(false)) };
    let row = state.db.connection().await?.query_one(
        "SELECT now() >= $1 AND count(*) < $2 FROM welcome_credit_grants WHERE campaign=$3",
        &[&start, &limit, &CAMPAIGN],
    ).await?;
    Ok(axum::Json(row.get(0)))
}

pub async fn grant_after_verification(tx: &Transaction<'_>, user: Uuid) -> Result<(), BackendError> {
    let Some((start, limit)) = limits() else {
        return Ok(());
    };
    if let Some(address) = std::env::var_os("ZSVERSE_WELCOME_PILOT_EMAIL") {
        let address = address.to_str().unwrap_or_default().trim().to_ascii_lowercase();
        if address.is_empty() || tx.query_opt(
            "SELECT id FROM users WHERE id=$1 AND email=$2 AND email_verified_at IS NOT NULL FOR UPDATE",
            &[&user, &address],
        ).await?.is_none() {
            return Ok(());
        }
    }
    grant(tx, user, start, limit).await
}

async fn grant(tx: &Transaction<'_>, user: Uuid, start: DateTime<Utc>, limit: i64) -> Result<(), BackendError> {
    if tx.query_opt(
        "SELECT 1 FROM users u WHERE u.id=$1 AND u.role='user' AND u.status='active'
         AND NOT u.must_change_password AND u.created_at >= $2 AND $2 <= now()
         AND (u.email_verified_at IS NOT NULL OR EXISTS (
            SELECT 1 FROM account_phones WHERE user_id=u.id AND verified_at IS NOT NULL))
         AND NOT EXISTS (SELECT 1 FROM welcome_credit_grants WHERE user_id=u.id AND campaign=$3)",
        &[&user, &start, &CAMPAIGN],
    ).await?.is_none() {
        return Ok(());
    }
    lock_account(tx, user).await?;
    tx.query_one("SELECT pg_advisory_xact_lock(500027)", &[]).await?;
    let count: i64 = tx.query_one(
        "SELECT count(*) FROM welcome_credit_grants WHERE campaign=$1",
        &[&CAMPAIGN],
    ).await?.get(0);
    if count >= limit {
        return Ok(());
    }
    let lot = Uuid::new_v4();
    if tx.execute(
        "INSERT INTO welcome_credit_grants(user_id,campaign,lot_id) VALUES($1,$2,$3)
         ON CONFLICT(user_id,campaign) DO NOTHING",
        &[&user, &CAMPAIGN, &lot],
    ).await? == 0 {
        return Ok(());
    }
    tx.execute(
        "INSERT INTO credit_lots(id,user_id,source,amount,available,rule_version,business_ref)
         VALUES($1,$2,'promotion',$3,$3,$4,$5)",
        &[&lot,&user,&AMOUNT,&CAMPAIGN,&lot.to_string()],
    ).await?;
    tx.execute("UPDATE credit_accounts SET available=available+$2,updated_at=now() WHERE user_id=$1", &[&user,&AMOUNT]).await?;
    tx.execute(
        "INSERT INTO ledger_entries(id,user_id,idempotency_key,kind,delta_available,delta_frozen,delta_consumed,source,rule_version,reason,business_ref)
         VALUES($1,$2,$3,'promotion',$4,0,0,'promotion',$5,'welcome credits',$6)",
        &[&Uuid::new_v4(),&user,&format!("{CAMPAIGN}:{user}"),&AMOUNT,&CAMPAIGN,&lot.to_string()],
    ).await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::Db;
    use crate::domain::{CreateTaskRequest, Operation};
    use chrono::Duration;

    #[tokio::test]
    #[ignore = "requires marked local PostgreSQL test database"]
    async fn welcome_grant_requires_verified_new_account_and_is_idempotent() {
        let url = std::env::var("TEST_DATABASE_URL").expect("isolated database required");
        let db = Db::connect(&url).await.unwrap();
        db.migrate().await.unwrap();
        db.seed_test_rules().await.unwrap();
        let user = db.register(&format!("welcome-{}@example.test",Uuid::new_v4().simple()),"isolated-verification-test-password").await.unwrap();
        let start = Utc::now()-Duration::minutes(1);
        let mut c = db.connection().await.unwrap();
        let tx = c.transaction().await.unwrap();
        grant(&tx,user.id,start,i64::MAX).await.unwrap();
        tx.commit().await.unwrap();
        assert_eq!(db.balance(user.id).await.unwrap().available,0);
        c.execute("UPDATE users SET email_verified_at=now() WHERE id=$1",&[&user.id]).await.unwrap();
        let tx = c.transaction().await.unwrap();
        grant(&tx,user.id,Utc::now(),i64::MAX).await.unwrap();
        tx.commit().await.unwrap();
        assert_eq!(db.balance(user.id).await.unwrap().available,0);
        drop(c);
        let claim = || async {
            let mut c = db.connection().await.unwrap();
            let tx = c.transaction().await.unwrap();
            grant(&tx,user.id,start,i64::MAX).await.unwrap();
            tx.commit().await.unwrap();
        };
        tokio::join!(claim(),claim());
        assert_eq!(db.balance(user.id).await.unwrap().available,50);
        let c = db.connection().await.unwrap();
        let row = c.query_one(
            "SELECT count(*) FROM credit_lots WHERE user_id=$1 AND source='promotion'
             AND rule_version=$2 AND amount=50 AND expires_at IS NULL",&[&user.id,&CAMPAIGN],
        ).await.unwrap();
        assert_eq!(row.get::<_,i64>(0),1);
        let rule = db.pricing().await.unwrap().into_iter()
            .find(|rule| rule.operation == "text_chat").unwrap();
        assert!(rule.reserve > 0 && rule.reserve <= 50 && rule.usage_pricing.is_none());
        let payload = serde_json::json!({"prompt":"Isolated welcome-credit test"});
        let request = CreateTaskRequest {
            operation: Operation::TextChat,
            idempotency_key: Uuid::new_v4().to_string(),
            payload_sha256: crate::db::json_digest(&payload),
            payload,
        };
        let (first, retry) = tokio::join!(
            db.create_task_with_nowpay(user.id, &request, true, None),
            db.create_task_with_nowpay(user.id, &request, true, None),
        );
        let task = first.unwrap();
        assert_eq!(task.id, retry.unwrap().id);
        assert_eq!(available(&*c, user.id).await.unwrap(), 50 - rule.reserve);
        let split = c.query_one("SELECT nowpay_reserve FROM ai_tasks WHERE id=$1", &[&task.id]).await.unwrap();
        assert_eq!(split.get::<_,Option<i64>>(0), None);
        c.execute("UPDATE ai_tasks SET status='submitted',attempts=1,lease_expires_at=now()+interval '1 minute' WHERE id=$1",
            &[&task.id]).await.unwrap();
        db.complete_task(task.id, "isolated-test", "success", Some(serde_json::json!({"text":"ok"})), None).await.unwrap();
        db.complete_task(task.id, "isolated-test", "success", Some(serde_json::json!({"text":"ok"})), None).await.unwrap();
        let balance = db.balance(user.id).await.unwrap();
        assert_eq!(balance.consumed, rule.success_charge);
        assert_eq!(balance.frozen, 0);
        assert_eq!(available(&*c, user.id).await.unwrap(), 50 - rule.success_charge);
        let failure = CreateTaskRequest { idempotency_key: Uuid::new_v4().to_string(), ..request };
        let failed = db.create_task_with_nowpay(user.id, &failure, true, None).await.unwrap();
        c.execute("UPDATE ai_tasks SET status='submitted',attempts=1,lease_expires_at=now()+interval '1 minute' WHERE id=$1",
            &[&failed.id]).await.unwrap();
        db.complete_task(failed.id, "isolated-test", "failure", None, Some("isolated_failure")).await.unwrap();
        assert_eq!(available(&*c, user.id).await.unwrap(), 50 - rule.success_charge);
        assert_eq!(db.balance(user.id).await.unwrap().frozen, 0);
    }
}
