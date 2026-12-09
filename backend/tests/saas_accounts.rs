use axum::{body::Body, http::Request};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;
use xianyu_commercial_backend::{
    config::Config,
    db::{json_digest, Db},
    domain::{CreateTaskRequest, Operation},
    provider::MockProvider,
    router, AppState,
};

#[tokio::test]
#[ignore = "requires dedicated marked PostgreSQL"]
async fn cloud_accounts_grants_ledger_and_durable_call_caps() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").unwrap();
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    db.seed_test_rules().await.unwrap();
    let (sql, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(async move { connection.await.unwrap() });
    // Retire only this test's queued fixtures left by an interrupted previous run.
    // Use the real cancellation transaction so ledger and lots remain auditable.
    for row in sql.query("SELECT t.user_id,t.id FROM ai_tasks t JOIN pricing_rules p ON p.version=t.rule_version WHERE t.status='reserved' AND t.idempotency_key='new-price' AND p.version LIKE 'saas-pricing-%'", &[]).await.unwrap() {
        assert_eq!(db.cancel_task(row.get(0), row.get(1)).await.unwrap().status, "refunded");
    }
    sql.batch_execute("BEGIN; UPDATE pricing_rules SET active=false WHERE operation='text_chat'; UPDATE pricing_rules SET active=true WHERE version='test-text-v1'; COMMIT;").await.unwrap();
    let password = "synthetic-isolated-password";
    let a = db
        .register(&format!("a-{}@example.test", Uuid::new_v4()), password)
        .await
        .unwrap();
    let b = db
        .register(&format!("b-{}@example.test", Uuid::new_v4()), password)
        .await
        .unwrap();
    let admin = db
        .register(&format!("admin-{}@example.test", Uuid::new_v4()), password)
        .await
        .unwrap();
    sql.execute("UPDATE users SET role='admin' WHERE id=$1", &[&admin.id])
        .await
        .unwrap();
    assert!(db
        .admin_grant(b.id, a.id, "illegal", 20, 30, "fixture grant")
        .await
        .is_err());
    let (g1, g2) = tokio::join!(
        db.admin_grant(admin.id, a.id, "grant", 20, 30, "fixture grant"),
        db.admin_grant(admin.id, a.id, "grant", 20, 30, "fixture grant")
    );
    assert!(g1.is_ok() && g2.is_ok(), "{g1:?} / {g2:?}");
    assert!(db
        .admin_grant(admin.id, a.id, "grant", 30, 30, "fixture grant")
        .await
        .is_err());
    assert_eq!(db.balance(a.id).await.unwrap().available, 20);
    assert_eq!(db.balance(b.id).await.unwrap().available, 0);
    let cfg = Config {
        environment: "test".into(),
        host: "127.0.0.1".into(),
        port: 0,
        database_url: url.clone(),
        session_ttl_hours: 1,
        mock_provider_enabled: true,
        mock_commerce_enabled: false,
        allow_test_auth: false,
    };
    let provider = Arc::new(MockProvider::from_config(&cfg).unwrap());
    let mut hosted_cfg = cfg.clone();
    hosted_cfg.mock_provider_enabled = false;
    let app = router(AppState {
        db: db.clone(),
        config: hosted_cfg,
        provider,
    });
    let token = db.login(&a.email, password, &cfg).await.unwrap().token;
    let btoken = db.login(&b.email, password, &cfg).await.unwrap().token;
    async fn http(
        app: &axum::Router,
        method: &str,
        path: &str,
        token: &str,
        body: Value,
    ) -> (u16, Value) {
        let r = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(method)
                    .uri(path)
                    .header("content-type", "application/json")
                    .header("authorization", format!("Bearer {token}"))
                    .body(Body::from(body.to_string()))
                    .unwrap(),
            )
            .await
            .unwrap();
        let status = r.status().as_u16();
        let bytes = r.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }
    let (status, wallet) = http(&app, "GET", "/v1/account/wallet", &token, json!({})).await;
    assert_eq!(status, 200);
    assert_eq!(wallet["credits"]["available"], 20);
    assert_eq!(wallet["paymentsEnabled"], false);
    assert!(wallet["catalog"]["products"].as_array().unwrap().is_empty());
    assert_eq!(
        http(&app, "GET", "/v1/admin/snapshot", &btoken, json!({}))
            .await
            .0,
        403
    );
    let payload = json!({"origin":"workbench","prompt":"isolated no provider dispatch"});
    let input = CreateTaskRequest {
        operation: Operation::TextChat,
        idempotency_key: "stable-task".into(),
        payload_sha256: json_digest(&payload),
        payload: payload.clone(),
    };
    let body = json!({"operation":"text_chat","idempotencyKey":"stable-task","payload":payload,"payloadSha256":json_digest(&payload)});
    assert_eq!(
        http(&app, "POST", "/v1/tasks", &btoken, body.clone())
            .await
            .0,
        402
    );
    let (status, t) = http(&app, "POST", "/v1/tasks", &token, body.clone()).await;
    assert_eq!(status, 200);
    assert_eq!(
        http(&app, "POST", "/v1/tasks", &token, body).await.1["id"],
        t["id"]
    );
    let task = db.create_task(a.id, &input).await.unwrap();
    assert!(db.get_task(b.id, task.id).await.is_err());
    sql.execute(
        "UPDATE ai_tasks SET status='submitted',lease_expires_at=now()+interval '1 hour',attempts=1 WHERE id=$1",
        &[&task.id],
    )
    .await
    .unwrap();
    let auth = Uuid::new_v4();
    sql.execute("INSERT INTO live_call_authorizations(id,category,allowed_calls,expires_at,enabled,reason) VALUES($1,'text',1,now()+interval '1 hour',true,'test only; no actual provider')",&[&auth]).await.unwrap();
    let model =
        json!({"call_authorization":auth,"model":"fixture","endpoint_path":"/v1/responses"});
    let (c1, c2) = tokio::join!(
        db.live_call_claim(task.id, &model, Operation::TextChat, &payload),
        db.live_call_claim(task.id, &model, Operation::TextChat, &payload)
    );
    assert_ne!(c1.unwrap(), c2.unwrap());
    let other = db
        .create_task(
            a.id,
            &CreateTaskRequest {
                idempotency_key: "second-task".into(),
                ..input
            },
        )
        .await
        .unwrap();
    sql.execute(
        "UPDATE ai_tasks SET status='submitted',lease_expires_at=now()+interval '1 hour',attempts=1 WHERE id=$1",
        &[&other.id],
    )
    .await
    .unwrap();
    assert!(db
        .live_call_claim(other.id, &model, Operation::TextChat, &payload)
        .await
        .is_err());
    let reopened = Db::connect(&url).await.unwrap();
    assert!(!reopened
        .live_call_claim(task.id, &model, Operation::TextChat, &payload)
        .await
        .unwrap());
    db.live_call_finish(
        task.id,
        Some(&json!({"requestId":"fixture-request","usage":{"input_tokens":9}})),
    )
    .await
    .unwrap();
    let r = sql
        .query_one(
            "SELECT actual_cost,usage_json FROM live_provider_calls WHERE task_id=$1",
            &[&task.id],
        )
        .await
        .unwrap();
    assert_eq!(r.get::<_, Option<i64>>(0), None);
    assert_eq!(r.get::<_, Value>(1)["input_tokens"], 9);
    assert!(sql
        .execute(
            "DELETE FROM live_provider_events WHERE task_id=$1",
            &[&task.id]
        )
        .await
        .is_err());
    db.complete_task(task.id, "fixture", "failure", None, Some("fixture failure"))
        .await
        .unwrap();
    db.complete_task(task.id, "fixture", "failure", None, Some("fixture failure"))
        .await
        .unwrap();
    assert_eq!(db.balance(b.id).await.unwrap().available, 0);
    assert_eq!(db.get_task(a.id, task.id).await.unwrap().status, "refunded");
    assert_eq!(db.balance(a.id).await.unwrap().available, 10);
    let mismatch:i64=sql.query_one("SELECT count(*) FROM credit_accounts a WHERE a.user_id=$1 AND (a.available<>(SELECT COALESCE(sum(delta_available),0) FROM ledger_entries WHERE user_id=a.user_id) OR a.available<>(SELECT COALESCE(sum(available),0) FROM credit_lots WHERE user_id=a.user_id))",&[&a.id]).await.unwrap().get(0);
    assert_eq!(mismatch, 0);
    let version = format!("saas-pricing-{}", Uuid::new_v4());
    let change = || xianyu_commercial_backend::admin::Change {
        value: json!({"newVersion":version,"reserve":7,"successCharge":5}),
        reason: "isolated historical pricing regression".into(),
    };
    assert!(db
        .admin_change(b.id, "pricing", &other.rule_version, change())
        .await
        .is_err());
    db.admin_change(admin.id, "pricing", &other.rule_version, change())
        .await
        .unwrap();
    assert!(db
        .admin_change(admin.id, "pricing", &other.rule_version, change())
        .await
        .is_err());
    db.complete_task(
        other.id,
        "fixture",
        "success",
        Some(json!({"simulated":true,"text":"fixture"})),
        None,
    )
    .await
    .unwrap();
    let historic = db.get_task(a.id, other.id).await.unwrap();
    assert_eq!(historic.rule_version, other.rule_version);
    assert_eq!(historic.settled, 10);
    let new = db
        .create_task(
            a.id,
            &CreateTaskRequest {
                operation: Operation::TextChat,
                idempotency_key: "new-price".into(),
                payload_sha256: json_digest(&payload),
                payload,
            },
        )
        .await
        .unwrap();
    assert_eq!(new.reserved, 7);
    assert_eq!(new.rule_version, version);
    assert_eq!(
        db.cancel_task(a.id, new.id).await.unwrap().status,
        "refunded"
    );
    let finance = db.admin_snapshot().await.unwrap();
    assert_eq!(finance["finance"]["supplierCostStatus"], "UNKNOWN");
    assert!(finance["finance"]["realRevenueMinor"].is_null());
    // Restore the shared isolated fixture's active rule; immutable historical rows remain.
    sql.execute(
        "UPDATE pricing_rules SET active=false WHERE version=$1",
        &[&version],
    )
    .await
    .unwrap();
    sql.execute(
        "UPDATE pricing_rules SET active=true WHERE version=$1",
        &[&other.rule_version],
    )
    .await
    .unwrap();
}
