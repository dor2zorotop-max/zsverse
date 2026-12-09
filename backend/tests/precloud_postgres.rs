//! Real PostgreSQL sandbox verification. Must be invoked explicitly with isolated credentials.
use serde_json::json;
use uuid::Uuid;
use xianyu_commercial_backend::{
    config::Config,
    db::{json_digest, Db},
    domain::{CreateTaskRequest, Operation},
    payments::{sandbox, PaymentAdapter, PaymentEvent},
    provider::MockProvider,
    worker,
};
#[tokio::test]
#[ignore = "requires explicitly marked local PostgreSQL test database; run --ignored"]
async fn signed_payment_refund_and_workbench_original_bytes() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated database required");
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    db.seed_test_rules().await.unwrap();
    db.seed_test_commerce().await.unwrap();
    let user = db
        .register(
            &format!("precloud-{}@example.test", Uuid::new_v4()),
            "synthetic-test-password-v113",
        )
        .await
        .unwrap();
    let other = db
        .register(
            &format!("precloud-{}@example.test", Uuid::new_v4()),
            "synthetic-test-password-v113",
        )
        .await
        .unwrap();
    let order = db
        .create_order(user.id, "test-pack-100", "signed-order")
        .await
        .unwrap();
    let id: Uuid = serde_json::from_value(order["id"].clone()).unwrap();
    let event = PaymentEvent {
        event_id: format!("signed-{id}"),
        user_id: user.id,
        order_id: id,
        amount_minor: order["amountMinor"].as_i64().unwrap(),
        currency: "CNY".into(),
        success: true,
        expires_at: chrono::Utc::now().timestamp() + 300,
    };
    let signature = sandbox().sign(&event).unwrap();
    assert!(db
        .apply_sandbox_payment(user.id, event.clone(), "forged")
        .await
        .is_err());
    assert!(db
        .apply_sandbox_payment(other.id, event.clone(), &signature)
        .await
        .is_err());
    let mut wrong = event.clone();
    wrong.amount_minor += 1;
    assert!(db
        .apply_sandbox_payment(user.id, wrong.clone(), &sandbox().sign(&wrong).unwrap())
        .await
        .is_err());
    assert_eq!(db.balance(user.id).await.unwrap().available, 0);
    let (a, b) = tokio::join!(
        db.apply_sandbox_payment(user.id, event.clone(), &signature),
        db.apply_sandbox_payment(user.id, event.clone(), &signature)
    );
    assert_eq!(a.unwrap()["status"], "paid");
    assert_eq!(b.unwrap()["status"], "paid");
    assert_eq!(db.balance(user.id).await.unwrap().available, 120);
    let refund = db.sandbox_refund(user.id, id).await.unwrap();
    assert_eq!(refund["state"], "refunded");
    assert_eq!(db.sandbox_refund(user.id, id).await.unwrap(), refund);
    assert_eq!(db.balance(user.id).await.unwrap().available, 0);
    assert!(db.sandbox_refund(other.id, id).await.is_err());
    let spent = db
        .create_order(user.id, "test-pack-100", "spent-order")
        .await
        .unwrap();
    let spent_id = serde_json::from_value(spent["id"].clone()).unwrap();
    db.mock_pay_order(user.id, spent_id).await.unwrap();
    let payload = json!({"origin":"workbench","prompt":"模拟商品图","n":1,"size":"1152x1536","quality":"high"});
    let input = CreateTaskRequest {
        operation: Operation::ImageGeneration,
        idempotency_key: "workbench-test".into(),
        payload_sha256: json_digest(&payload),
        payload,
    };
    let task = db.create_task(user.id, &input).await.unwrap();
    let config = Config {
        environment: "test".into(),
        host: "127.0.0.1".into(),
        port: 8787,
        database_url: url,
        session_ttl_hours: 1,
        mock_provider_enabled: true,
        mock_commerce_enabled: true,
        allow_test_auth: false,
    };
    let provider = MockProvider::from_config(&config).unwrap();
    // Drain only previously reserved sandbox tasks; all dispatch remains Mock.
    for _ in 0..100 {
        if db.get_task(user.id, task.id).await.unwrap().status.as_str() == "succeeded" {
            break;
        }
        worker::run_once(&db, &provider).await.unwrap();
    }
    let done = db.get_task(user.id, task.id).await.unwrap();
    assert_eq!(done.status.as_str(), "succeeded");
    assert_eq!(done.settled, 10);
    let result = done.result.unwrap();
    assert_eq!(result["simulated"], true);
    assert_eq!(result["images"][0]["width"], 1152);
    assert_eq!(result["images"][0]["height"], 1536);
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(result["images"][0]["base64"].as_str().unwrap())
        .unwrap();
    assert_eq!(
        xianyu_commercial_backend::db::digest_bytes(&bytes),
        result["images"][0]["sha256"]
    );
    assert_eq!(db.create_task(user.id, &input).await.unwrap().id, task.id);
    assert_eq!(db.balance(user.id).await.unwrap().consumed, 10);
    let pending = db.sandbox_refund(user.id, spent_id).await.unwrap();
    assert_eq!(pending["state"], "pending_reconciliation");
    assert_eq!(db.balance(user.id).await.unwrap().available, 110);
    let records = db.ledger(user.id, 100).await.unwrap();
    assert_eq!(
        records
            .iter()
            .map(|e| e["deltaAvailable"].as_i64().unwrap())
            .sum::<i64>(),
        110
    );
}

#[tokio::test]
#[ignore = "requires explicitly marked local PostgreSQL test database; run --ignored"]
async fn expired_order_refund_requires_reconciliation_before_expiry_sweep() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated database required");
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    db.seed_test_commerce().await.unwrap();
    let user = db
        .register(
            &format!("expiry-{}@example.test", Uuid::new_v4()),
            "synthetic-test-password-v113",
        )
        .await
        .unwrap();
    let order = db
        .create_order(user.id, "test-pack-100", "expired-order")
        .await
        .unwrap();
    let id: Uuid = serde_json::from_value(order["id"].clone()).unwrap();
    db.mock_pay_order(user.id, id).await.unwrap();
    let (client, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(async move {
        connection.await.unwrap();
    });
    client.execute("UPDATE credit_lots SET expires_at=now()-interval '1 second' WHERE user_id=$1 AND business_ref=$2", &[&user.id, &id.to_string()]).await.unwrap();
    let refund = db.sandbox_refund(user.id, id).await.unwrap();
    assert_eq!(refund["state"], "pending_reconciliation");
    assert_eq!(db.sandbox_refund(user.id, id).await.unwrap(), refund);
    let rows = db.ledger(user.id, 100).await.unwrap();
    assert!(!rows.iter().any(|r| r["kind"] == "refund"));
}

#[tokio::test]
#[ignore = "requires explicitly marked local PostgreSQL test database; run --ignored"]
async fn dedicated_connection_loss_reconnects_without_replaying_ledger() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated database required");
    let checked = Db::connect(&url).await.unwrap();
    // A fresh isolated database must not depend on another test running first.
    checked.migrate().await.unwrap();
    let tag = format!("v113_reconnect_{}", Uuid::new_v4());
    let tagged = format!(
        "{}{}application_name={}",
        url,
        if url.contains('?') { "&" } else { "?" },
        tag
    );
    let db = Db::connect_pool(
        &tagged,
        xianyu_commercial_backend::db::PoolSettings {
            max_size: 1,
            ..Default::default()
        },
        false,
    )
    .await
    .unwrap();
    let user = checked
        .register(
            &format!("reconnect-{}@example.test", Uuid::new_v4()),
            "synthetic-test-password-v113",
        )
        .await
        .unwrap();
    let before = db.balance(user.id).await.unwrap();
    let (raw, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(async move {
        connection.await.unwrap();
    });
    let rows=raw.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name=$1 AND usename=current_user", &[&tag]).await.unwrap();
    assert_eq!(rows.len(), 1);
    assert!(rows[0].get::<_, bool>(0));
    tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    let after = db.balance(user.id).await.unwrap();
    assert_eq!(after.available, before.available);
    assert_eq!(after.frozen, before.frozen);
    assert_eq!(after.consumed, before.consumed);
    assert!(db.ledger(user.id, 100).await.unwrap().is_empty());
}
