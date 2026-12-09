//! Opt-in integration suite. Never silently skip or substitute an in-memory ledger.
use axum::{
    body::Body,
    http::{Request, StatusCode},
    Router,
};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;
use xianyu_commercial_backend::{
    config::{validate_test_database, Config},
    db::{json_digest, Db},
    domain::{CreateTaskRequest, Operation},
    provider::MockProvider,
    router, AppState,
};

async fn http(
    app: &Router,
    method: &str,
    path: &str,
    token: &str,
    body: Value,
) -> (StatusCode, Value) {
    let req = Request::builder()
        .method(method)
        .uri(path)
        .header("Content-Type", "application/json")
        .header("Authorization", format!("Bearer {token}"))
        .body(Body::from(body.to_string()))
        .unwrap();
    let res = app.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}
fn task(key: &str) -> CreateTaskRequest {
    let payload = json!({"mockOutcome":"success"});
    CreateTaskRequest {
        operation: Operation::ImageGeneration,
        idempotency_key: key.into(),
        payload_sha256: json_digest(&payload),
        payload,
    }
}

#[tokio::test]
#[ignore = "BLOCKED until an explicitly marked loopback xianyu_credits_test PostgreSQL database exists"]
async fn wallet_http_transactions_isolation_concurrency_and_rollback() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").expect("dedicated test DB required");
    validate_test_database(&url).unwrap();
    let db = Db::connect(&url)
        .await
        .expect("isolated database marker required");
    db.migrate().await.unwrap();
    db.seed_test_rules().await.unwrap();
    db.seed_test_commerce().await.unwrap();
    let config = Config {
        environment: "test".into(),
        host: "127.0.0.1".into(),
        port: 8787,
        database_url: url.clone(),
        session_ttl_hours: 1,
        mock_provider_enabled: true,
        mock_commerce_enabled: true,
        allow_test_auth: false,
    };
    let state = AppState {
        db: db.clone(),
        config: config.clone(),
        provider: Arc::new(MockProvider::from_config(&config).unwrap()),
    };
    let app = router(state.clone());
    let email = format!("{}@example.test", Uuid::new_v4());
    let other_email = format!("{}@example.test", Uuid::new_v4());
    let password = "isolated-test-password-192";
    let u = db.register(&email, password).await.unwrap();
    let b = db.register(&other_email, password).await.unwrap();
    let ordinary = db.login(&email, password, &config).await.unwrap().token;
    assert_eq!(
        http(
            &app,
            "POST",
            "/v1/orders",
            &ordinary,
            json!({"skuVersion":"test-pack-100","idempotencyKey":"o1"})
        )
        .await
        .0,
        StatusCode::FORBIDDEN
    );
    db.authorize_tester(&email).await.unwrap();
    let token = db.login(&email, password, &config).await.unwrap().token;
    let other = db
        .login(&other_email, password, &config)
        .await
        .unwrap()
        .token;
    assert_eq!(
        http(&app, "GET", "/v1/credits", "invalid", json!({}))
            .await
            .0,
        StatusCode::UNAUTHORIZED
    );
    assert!(db.create_task(u.id, &task("no-balance")).await.is_err());
    for body in [
        json!({"skuVersion":"test-pack-100","idempotencyKey":"k","credits":999}),
        json!({"skuVersion":"test-pack-100","idempotencyKey":"k","paid":true}),
    ] {
        assert_eq!(
            http(&app, "POST", "/v1/orders", &token, body).await.0,
            StatusCode::UNPROCESSABLE_ENTITY
        );
    }
    let d2 = Db::connect(&url).await.unwrap();
    let (o1, o2) = tokio::join!(
        db.create_order(u.id, "test-pack-100", "same"),
        d2.create_order(u.id, "test-pack-100", "same")
    );
    let o = o1.unwrap();
    assert_eq!(o["id"], o2.unwrap()["id"]);
    let oid: Uuid = serde_json::from_value(o["id"].clone()).unwrap();
    assert_eq!(
        http(&app, "GET", &format!("/v1/orders/{oid}"), &other, json!({}))
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        http(
            &app,
            "POST",
            &format!("/v1/orders/{oid}/mock-pay"),
            &token,
            json!({"success":true})
        )
        .await
        .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let (p1, p2) = tokio::join!(db.mock_pay_order(u.id, oid), d2.mock_pay_order(u.id, oid));
    assert_eq!(p1.unwrap()["status"], "paid");
    assert_eq!(p2.unwrap()["status"], "paid");
    assert_eq!(db.balance(u.id).await.unwrap().available, 120);
    assert!(db.mock_pay_order(b.id, oid).await.is_err());
    let failed = db
        .create_order(u.id, "test-payment-failure", "failure")
        .await
        .unwrap();
    let fid: Uuid = serde_json::from_value(failed["id"].clone()).unwrap();
    assert_eq!(
        db.mock_pay_order(u.id, fid).await.unwrap()["status"],
        "closed"
    );
    assert_eq!(db.balance(u.id).await.unwrap().available, 120);
    let sub = db
        .create_order(u.id, "test-sub-monthly", "subscription")
        .await
        .unwrap();
    db.mock_pay_order(u.id, serde_json::from_value(sub["id"].clone()).unwrap())
        .await
        .unwrap();
    assert_eq!(
        db.subscription(u.id).await.unwrap().unwrap()["status"],
        "active"
    );
    // Two database connections, same task key: one reservation and one task.
    let input = task("same-task");
    let (t1, t2) = tokio::join!(db.create_task(u.id, &input), d2.create_task(u.id, &input));
    let t = t1.unwrap();
    assert_eq!(t.id, t2.unwrap().id);
    assert_eq!(db.balance(u.id).await.unwrap().frozen, 10);
    assert_eq!(
        http(
            &app,
            "GET",
            &format!("/v1/tasks/{}", t.id),
            &other,
            json!({})
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let claimed = db.claim_next_task().await.unwrap().unwrap();
    assert_eq!(claimed.0, t.id);
    let (s1, s2) = tokio::join!(
        db.complete_task(
            t.id,
            "mock",
            "success",
            Some(json!({"simulated":true})),
            None
        ),
        d2.complete_task(t.id, "mock", "success", None, None)
    );
    s1.unwrap();
    s2.unwrap();
    assert_eq!(db.balance(u.id).await.unwrap().consumed, 10);
    let cancel = db.create_task(u.id, &task("cancel")).await.unwrap();
    let (c1, c2) = tokio::join!(
        db.cancel_task(u.id, cancel.id),
        d2.cancel_task(u.id, cancel.id)
    );
    assert_eq!(c1.unwrap().status, "refunded");
    assert_eq!(c2.unwrap().status, "refunded");
    let unknown = db.create_task(u.id, &task("unknown")).await.unwrap();
    assert_eq!(db.claim_next_task().await.unwrap().unwrap().0, unknown.id);
    db.complete_task(unknown.id, "mock", "unknown", None, Some("timeout"))
        .await
        .unwrap();
    assert_eq!(
        db.cancel_task(u.id, unknown.id).await.unwrap().status,
        "pending_reconciliation"
    );
    assert_eq!(db.balance(u.id).await.unwrap().frozen, 10);
    let race = db.create_task(u.id, &task("race")).await.unwrap();
    assert_eq!(db.claim_next_task().await.unwrap().unwrap().0, race.id);
    let (cancel, settle) = tokio::join!(
        db.cancel_task(u.id, race.id),
        d2.complete_task(race.id, "mock", "success", None, None)
    );
    cancel.unwrap();
    settle.unwrap();
    assert!(matches!(
        db.get_task(u.id, race.id).await.unwrap().status.as_str(),
        "succeeded" | "pending_reconciliation"
    ));
    assert_eq!(
        http(
            &app,
            "POST",
            "/v1/lottery/draw",
            &token,
            json!({"idempotencyKey":"forged","prize":"big"})
        )
        .await
        .0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    // V1.11: only confirmed recharge orders issue tickets; 108 / 30 = 3.
    assert_eq!(db.lottery(u.id).await.unwrap()["drawsRemaining"], 0);
    assert!(db.draw_lottery(u.id, "no-recharge").await.is_err());
    let qualified = db
        .create_order(u.id, "reference-v111-3000", "qualification")
        .await
        .unwrap();
    let qid = serde_json::from_value(qualified["id"].clone()).unwrap();
    let (pay_a, pay_b) = tokio::join!(db.mock_pay_order(u.id, qid), d2.mock_pay_order(u.id, qid));
    assert_eq!(pay_a.unwrap(), pay_b.unwrap());
    assert_eq!(db.lottery(u.id).await.unwrap()["drawsRemaining"], 3);
    let cancelled = db
        .create_order(u.id, "reference-v111-1000", "cancel-order")
        .await
        .unwrap();
    let cid = serde_json::from_value(cancelled["id"].clone()).unwrap();
    assert_eq!(
        db.cancel_order(u.id, cid).await.unwrap()["status"],
        "cancelled"
    );
    assert_eq!(
        db.cancel_order(u.id, cid).await.unwrap()["status"],
        "cancelled"
    );
    assert!(db.mock_pay_order(u.id, cid).await.is_err());
    assert!(db.cancel_order(b.id, cid).await.is_err());
    assert_eq!(db.lottery(u.id).await.unwrap()["drawsRemaining"], 3);
    let (l1, l2) = tokio::join!(
        db.draw_lottery(u.id, "same-draw"),
        d2.draw_lottery(u.id, "same-draw")
    );
    assert_eq!(l1.unwrap(), l2.unwrap());
    assert_eq!(db.lottery(u.id).await.unwrap()["drawsRemaining"], 2);
    let mut draws = Vec::new();
    for i in 0..8 {
        let d = Db::connect(&url).await.unwrap();
        draws.push(tokio::spawn(async move {
            d.draw_lottery(u.id, &format!("race-{i}")).await.is_ok()
        }));
    }
    let mut successes = 0;
    for h in draws {
        successes += usize::from(h.await.unwrap());
    }
    assert_eq!(successes, 2);
    assert_eq!(db.lottery(u.id).await.unwrap()["drawsRemaining"], 0);
    assert_eq!(db.lottery_history(u.id).await.unwrap().len(), 3);
    assert!(db.lottery_history(b.id).await.unwrap().is_empty());
    // Real separate connections compete for the final 120 fixture Credits.
    let race_user = db
        .register(&format!("{}@example.test", Uuid::new_v4()), password)
        .await
        .unwrap();
    let pack = db
        .create_order(race_user.id, "test-pack-100", "fund")
        .await
        .unwrap();
    db.mock_pay_order(
        race_user.id,
        serde_json::from_value(pack["id"].clone()).unwrap(),
    )
    .await
    .unwrap();
    let mut contenders = Vec::new();
    for i in 0..20 {
        let d = Db::connect(&url).await.unwrap();
        contenders.push(tokio::spawn(async move {
            d.create_task(race_user.id, &task(&format!("last-{i}")))
                .await
        }));
    }
    let mut reserved_ids = Vec::new();
    for h in contenders {
        if let Ok(t) = h.await.unwrap() {
            reserved_ids.push(t.id);
        }
    }
    assert_eq!(reserved_ids.len(), 12);
    assert_eq!(db.balance(race_user.id).await.unwrap().available, 0);
    assert_eq!(db.balance(race_user.id).await.unwrap().frozen, 120);
    for id in reserved_ids {
        db.cancel_task(race_user.id, id).await.unwrap();
    }
    assert_eq!(db.balance(race_user.id).await.unwrap().available, 120);
    let failure = db
        .create_task(race_user.id, &task("provider-failure"))
        .await
        .unwrap();
    assert_eq!(db.claim_next_task().await.unwrap().unwrap().0, failure.id);
    db.complete_task(failure.id, "mock", "failure", None, Some("mock_failure"))
        .await
        .unwrap();
    db.complete_task(failure.id, "mock", "failure", None, Some("mock_failure"))
        .await
        .unwrap();
    assert_eq!(db.balance(race_user.id).await.unwrap().available, 120);
    assert_eq!(db.balance(race_user.id).await.unwrap().frozen, 0);
    // Invariants checked against the persisted append-only ledger, not mock expectations.
    let (raw, conn) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(async move { conn.await.unwrap() });
    // New order expiry/cancellation never grants credits, including competing payment.
    let expiry_user = db
        .register(&format!("{}@example.test", Uuid::new_v4()), password)
        .await
        .unwrap();
    let expired = db
        .create_order(expiry_user.id, "reference-v111-1000", "expired")
        .await
        .unwrap();
    let expired_id: Uuid = serde_json::from_value(expired["id"].clone()).unwrap();
    raw.execute(
        "UPDATE recharge_orders SET expires_at=now()-interval '1 second' WHERE id=$1",
        &[&expired_id],
    )
    .await
    .unwrap();
    assert_eq!(
        db.mock_pay_order(expiry_user.id, expired_id).await.unwrap()["status"],
        "expired"
    );
    assert_eq!(db.balance(expiry_user.id).await.unwrap().available, 0);
    assert_eq!(
        db.lottery(expiry_user.id).await.unwrap()["drawsRemaining"],
        0
    );
    let racing = db
        .create_order(expiry_user.id, "reference-v111-1000", "cancel-pay-race")
        .await
        .unwrap();
    let racing_id = serde_json::from_value(racing["id"].clone()).unwrap();
    let (cancelled, paid) = tokio::join!(
        db.cancel_order(expiry_user.id, racing_id),
        d2.mock_pay_order(expiry_user.id, racing_id)
    );
    assert_ne!(cancelled.is_ok(), paid.is_ok());
    let final_order = db.get_order(expiry_user.id, racing_id).await.unwrap();
    let expected = if final_order["status"] == "paid" {
        1000
    } else {
        0
    };
    assert_eq!(
        db.balance(expiry_user.id).await.unwrap().available,
        expected
    );
    assert_eq!(
        db.subscriptions(u.id).await.unwrap()["entries"][0]["orderId"],
        sub["id"]
    );
    // Actual Worker runner with PostgreSQL, not direct completion only.
    let runner = db
        .create_task(race_user.id, &task("worker-success"))
        .await
        .unwrap();
    let mock = MockProvider::from_config(&config).unwrap();
    assert!(xianyu_commercial_backend::worker::run_once(&db, &mock)
        .await
        .unwrap());
    assert_eq!(
        db.get_task(race_user.id, runner.id).await.unwrap().status,
        "succeeded"
    );
    let restored = Db::connect(&url).await.unwrap();
    assert_eq!(
        restored
            .create_task(race_user.id, &task("worker-success"))
            .await
            .unwrap()
            .id,
        runner.id
    );
    let consumed = db.balance(race_user.id).await.unwrap().consumed;
    restored
        .complete_task(runner.id, "mock", "success", None, None)
        .await
        .unwrap();
    assert_eq!(db.balance(race_user.id).await.unwrap().consumed, consumed);

    let crashed = db
        .create_task(race_user.id, &task("claimed-then-exit"))
        .await
        .unwrap();
    let (claim_a, claim_b) = tokio::join!(db.claim_next_task(), restored.claim_next_task());
    let claims: Vec<_> = [claim_a.unwrap(), claim_b.unwrap()]
        .into_iter()
        .flatten()
        .collect();
    assert_eq!(claims.len(), 1);
    assert_eq!(claims[0].0, crashed.id);
    // Advance only the fixture lease, no OS service/process manipulation.
    raw.execute(
        "UPDATE ai_tasks SET lease_expires_at=now()-interval '1 second' WHERE id=$1",
        &[&crashed.id],
    )
    .await
    .unwrap();
    assert_eq!(restored.recover_expired_tasks().await.unwrap(), 1);
    assert_eq!(restored.recover_expired_tasks().await.unwrap(), 0);
    assert!(
        !xianyu_commercial_backend::worker::run_once(&restored, &mock)
            .await
            .unwrap()
    );
    restored
        .complete_task(crashed.id, "mock", "success", None, None)
        .await
        .unwrap();
    assert_eq!(
        restored
            .get_task(race_user.id, crashed.id)
            .await
            .unwrap()
            .status,
        "pending_reconciliation"
    );
    assert_eq!(restored.balance(race_user.id).await.unwrap().frozen, 10);
    let replay = restored
        .create_task(race_user.id, &task("claimed-then-exit"))
        .await
        .unwrap();
    assert_eq!(replay.id, crashed.id);
    assert_eq!(replay.attempts, 1);

    // Late completion is fenced even before the recovery scanner sees expiry.
    let late = db
        .create_task(race_user.id, &task("late-completion"))
        .await
        .unwrap();
    assert_eq!(db.claim_next_task().await.unwrap().unwrap().0, late.id);
    raw.execute(
        "UPDATE ai_tasks SET lease_expires_at=now()-interval '1 second' WHERE id=$1",
        &[&late.id],
    )
    .await
    .unwrap();
    db.complete_task(late.id, "mock", "success", None, None)
        .await
        .unwrap();
    assert_eq!(
        db.get_task(race_user.id, late.id).await.unwrap().status,
        "pending_reconciliation"
    );
    let lots: i64 = raw
        .query_one(
            "SELECT COALESCE(SUM(available),0)::bigint FROM credit_lots WHERE user_id=$1",
            &[&race_user.id],
        )
        .await
        .unwrap()
        .get(0);
    let held: i64 = raw.query_one("SELECT COALESCE(SUM(h.amount),0)::bigint FROM task_lot_holds h JOIN ai_tasks t ON t.id=h.task_id WHERE t.user_id=$1 AND t.status IN ('reserved','submitted','cancel_requested','pending_reconciliation')", &[&race_user.id]).await.unwrap().get(0);
    let totals = db.balance(race_user.id).await.unwrap();
    assert_eq!((totals.available, totals.frozen), (lots, held));
    let sums=raw.query_one("SELECT COALESCE(SUM(delta_available),0)::bigint,COALESCE(SUM(delta_frozen),0)::bigint,COALESCE(SUM(delta_consumed),0)::bigint FROM ledger_entries WHERE user_id=$1",&[&u.id]).await.unwrap();
    let balance = db.balance(u.id).await.unwrap();
    assert_eq!(
        (balance.available, balance.frozen, balance.consumed),
        (sums.get(0), sums.get(1), sums.get(2))
    );
    assert!(raw
        .execute(
            "UPDATE ledger_entries SET reason='overwrite' WHERE user_id=$1",
            &[&u.id]
        )
        .await
        .is_err());
    assert!(raw
        .execute("DELETE FROM ledger_entries WHERE user_id=$1", &[&u.id])
        .await
        .is_err());
    assert!(raw
        .execute(
            "UPDATE pricing_rules SET success_charge=1 WHERE version='test-image-v1'",
            &[]
        )
        .await
        .is_err());
    // Isolated corrupt fixture forces an error AFTER account/task writes; transaction must roll back.
    raw.execute(
        "UPDATE credit_accounts SET available=10 WHERE user_id=$1",
        &[&b.id],
    )
    .await
    .unwrap();
    assert!(db.create_task(b.id, &task("rollback")).await.is_err());
    assert_eq!(db.balance(b.id).await.unwrap().available, 10);
    assert!(db.tasks(b.id).await.unwrap().is_empty());
    assert!(db.ledger(b.id, 100).await.unwrap().is_empty());
    // Undo only this test's deliberate corruption after proving transaction rollback.
    // This is fixture teardown, never a production accounting correction.
    raw.execute(
        "UPDATE credit_accounts SET available=0 WHERE user_id=$1",
        &[&b.id],
    )
    .await
    .unwrap();
    assert_eq!(db.balance(b.id).await.unwrap().available, 0);
    raw.execute(
        "UPDATE sessions SET expires_at=now()-interval '1 second' WHERE user_id=$1",
        &[&b.id],
    )
    .await
    .unwrap();
    assert_eq!(
        http(&app, "GET", "/v1/credits", &other, json!({})).await.0,
        StatusCode::UNAUTHORIZED
    );
    db.revoke_session(&token).await.unwrap();
    assert_eq!(
        http(&app, "GET", "/v1/credits", &token, json!({})).await.0,
        StatusCode::UNAUTHORIZED
    );
    // A production-configured router also rejects test routes even if a flag is forged.
    let mut production = config.clone();
    production.environment = "production".into();
    let prod = router(AppState {
        db: db.clone(),
        config: production,
        provider: Arc::new(MockProvider::from_config(&config).unwrap()),
    });
    assert_eq!(
        http(
            &prod,
            "POST",
            "/v1/lottery/draw",
            &ordinary,
            json!({"idempotencyKey":"x"})
        )
        .await
        .0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    // V1.12: persisted methods, catalog/inventory and server-side filtered read models.
    let catalog = db.catalog().await.unwrap();
    assert_eq!(
        catalog["products"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|p| p["skuVersion"]
                .as_str()
                .unwrap_or("")
                .starts_with("test-sub-monthly-"))
            .count(),
        3
    );
    let pool = db.lottery(u.id).await.unwrap();
    assert_eq!(pool["prizes"].as_array().unwrap().len(), 10);
    assert!(pool["prizes"]
        .as_array()
        .unwrap()
        .iter()
        .any(|p| p["credits"] == 0));
    assert!(pool["prizes"]
        .as_array()
        .unwrap()
        .iter()
        .all(|p| p["remaining"].as_i64().unwrap() >= 0));
    let method_order = db
        .create_order_with_method(u.id, "test-trial-20", "v112-method", "mock_alipay")
        .await
        .unwrap();
    assert_eq!(method_order["paymentMethod"], "mock_alipay");
    assert!(db
        .create_order_with_method(u.id, "test-trial-20", "v112-method", "mock_wechat")
        .await
        .is_err());
    assert!(db
        .create_order_with_method(u.id, "test-trial-20", "v112-real", "wechat")
        .await
        .is_err());
    let records = db.records(u.id, Default::default()).await.unwrap();
    assert!(records["total"].as_i64().unwrap() > 0);
    let scoped = db
        .records(b.id, crate_query(Some(t.id.to_string())))
        .await
        .unwrap();
    assert_eq!(scoped["total"], 0);
    let own = db
        .records(u.id, crate_query(Some(t.id.to_string())))
        .await
        .unwrap();
    assert_eq!(own["total"], 2);
    assert_eq!(own["consumed"], 10);
    let empty = db
        .records(
            u.id,
            xianyu_commercial_backend::records::RecordQuery {
                offset: Some(100000),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(empty["total"], records["total"]);
    assert!(empty["entries"].as_array().unwrap().is_empty());
    assert!(db
        .records(
            u.id,
            xianyu_commercial_backend::records::RecordQuery {
                from: Some("not-date".into()),
                ..Default::default()
            }
        )
        .await
        .is_err());
    // Fresh zero-balance account: 20 -> two successes -> rejection -> recharge -> success.
    let trial = db
        .register(&format!("v112-{}@example.test", Uuid::new_v4()), password)
        .await
        .unwrap();
    let o = db
        .create_order(trial.id, "test-trial-20", "trial")
        .await
        .unwrap();
    db.mock_pay_order(trial.id, serde_json::from_value(o["id"].clone()).unwrap())
        .await
        .unwrap();
    for i in 0..2 {
        let t = db
            .create_task(trial.id, &task(&format!("trial-{i}")))
            .await
            .unwrap();
        assert!(
            xianyu_commercial_backend::worker::run_once(&db, state.provider.as_ref())
                .await
                .unwrap()
        );
        assert_eq!(db.get_task(trial.id, t.id).await.unwrap().settled, 10);
    }
    assert_eq!(db.balance(trial.id).await.unwrap().available, 0);
    let before = db.ledger(trial.id, 100).await.unwrap().len();
    assert!(db
        .create_task(trial.id, &task("after-recharge"))
        .await
        .is_err());
    assert_eq!(db.ledger(trial.id, 100).await.unwrap().len(), before);
    let o = db
        .create_order(trial.id, "reference-v111-500", "restore")
        .await
        .unwrap();
    let oid = serde_json::from_value(o["id"].clone()).unwrap();
    db.mock_pay_order(trial.id, oid).await.unwrap();
    db.mock_pay_order(trial.id, oid).await.unwrap();
    let t = db
        .create_task(trial.id, &task("after-recharge"))
        .await
        .unwrap();
    xianyu_commercial_backend::worker::run_once(&db, state.provider.as_ref())
        .await
        .unwrap();
    let done = db.get_task(trial.id, t.id).await.unwrap();
    assert_eq!(done.settled, 10);
    assert!(done.result.unwrap()["imageSvg"]
        .as_str()
        .unwrap()
        .contains("MOCK TEST IMAGE"));
    assert_eq!(db.balance(trial.id).await.unwrap().available, 490);
    // Dedicated temporary campaign tests no-prize and exhaustion without changing the public fixture.
    let campaign = Uuid::new_v4();
    let prize = Uuid::new_v4();
    let code = format!("inventory-test-{campaign}");
    raw.execute("INSERT INTO lottery_campaigns(id,code,status,starts_at,ends_at,rules_json) VALUES($1,$2,'active',now()+interval '1 millisecond',now()+interval '1 hour',$3)",&[&campaign,&code,&json!({"drawsPerAccount":2,"weightTotal":100,"rewardValidityDays":30})]).await.unwrap();
    raw.execute("INSERT INTO lottery_prizes(id,campaign_id,code,name,reward_kind,credits,weight,remaining) VALUES($1,$2,'none','No reward','credits',0,100,1)",&[&prize,&campaign]).await.unwrap();
    tokio::time::sleep(std::time::Duration::from_millis(5)).await;
    let before = db.balance(trial.id).await.unwrap();
    let ledger_before = db.ledger(trial.id, 100).await.unwrap().len();
    let no_reward = db.draw_lottery(trial.id, "no-reward-fixture").await;
    let replay = db.draw_lottery(trial.id, "no-reward-fixture").await;
    let exhausted = db.draw_lottery(trial.id, "exhausted-fixture").await;
    let remaining = db.lottery(trial.id).await.unwrap();
    raw.execute(
        "UPDATE lottery_campaigns SET status='ended' WHERE id=$1",
        &[&campaign],
    )
    .await
    .unwrap();
    let no_reward = no_reward.unwrap();
    assert_eq!(no_reward["status"], "no_reward");
    assert_eq!(no_reward, replay.unwrap());
    assert!(exhausted.is_err());
    assert_eq!(remaining["drawsRemaining"], 1);
    assert_eq!(remaining["available"], false);
    assert_eq!(
        db.balance(trial.id).await.unwrap().available,
        before.available
    );
    assert_eq!(db.ledger(trial.id, 100).await.unwrap().len(), ledger_before);
    let saved: String = raw
        .query_one(
            "SELECT status FROM lottery_draws WHERE id=$1",
            &[&serde_json::from_value::<Uuid>(no_reward["id"].clone()).unwrap()],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(saved, "no_reward");
}

fn crate_query(q: Option<String>) -> xianyu_commercial_backend::records::RecordQuery {
    xianyu_commercial_backend::records::RecordQuery {
        q,
        ..Default::default()
    }
}
