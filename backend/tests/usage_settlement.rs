use serde_json::json;
use uuid::Uuid;
use xianyu_commercial_backend::{
    db::{json_digest, Db},
    domain::{CreateTaskRequest, Operation},
};

#[tokio::test]
#[ignore = "requires dedicated marked PostgreSQL"]
async fn wallet_task_list_omits_image_bytes_but_owner_detail_keeps_original() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").unwrap();
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    db.seed_test_rules().await.unwrap();
    let user = db
        .register(
            &format!("image-list-{}@example.test", Uuid::new_v4()),
            "synthetic-password-1234",
        )
        .await
        .unwrap();
    let (sql, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(async move { connection.await.unwrap() });
    sql.execute("UPDATE users SET role='admin' WHERE id=$1", &[&user.id])
        .await
        .unwrap();
    db.admin_grant(
        user.id,
        user.id,
        "list-fixture",
        1000,
        30,
        "dedicated list fixture",
    )
    .await
    .unwrap();
    let payload = json!({"prompt":"offline fixture only"});
    let task = db
        .create_task(
            user.id,
            &CreateTaskRequest {
                operation: Operation::ImageGeneration,
                idempotency_key: Uuid::new_v4().to_string(),
                payload_sha256: json_digest(&payload),
                payload,
            },
        )
        .await
        .unwrap();
    sql.execute(
        "UPDATE ai_tasks SET status='submitted',attempts=1,lease_expires_at=now()+interval '5 minutes' WHERE id=$1",
        &[&task.id],
    )
    .await
    .unwrap();
    let result = json!({"simulated":true,"model":"fixture","usage":{"input_tokens":2},"images":[{"base64":"offline-fixture-bytes","sha256":"fixture-hash"}]});
    db.complete_task(task.id, "offline", "success", Some(result.clone()), None)
        .await
        .unwrap();
    let detail = db.get_task(user.id, task.id).await.unwrap();
    assert_eq!(detail.status, "succeeded");
    let summary = db
        .tasks(user.id)
        .await
        .unwrap()
        .into_iter()
        .find(|t| t.id == task.id)
        .unwrap();
    assert_eq!(detail.result.as_ref().unwrap()["images"], result["images"]);
    assert!(summary.result.as_ref().unwrap().get("images").is_none());
    assert_eq!(summary.result.as_ref().unwrap()["usage"], result["usage"]);
    assert_eq!(summary.settled, detail.settled);
    assert_eq!(summary.status, detail.status);
    assert!(db.get_task(Uuid::new_v4(), task.id).await.is_err());
}

#[tokio::test]
#[ignore = "requires dedicated marked PostgreSQL"]
async fn usage_settlement_is_versioned_atomic_bounded_and_idempotent() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").unwrap();
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    db.seed_test_rules().await.unwrap();
    let (sql, c) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(async move { c.await.unwrap() });
    let email = format!("usage-{}@example.test", Uuid::new_v4());
    let u = db
        .register(&email, "synthetic-password-1234")
        .await
        .unwrap();
    sql.execute("UPDATE users SET role='admin' WHERE id=$1", &[&u.id])
        .await
        .unwrap();
    db.admin_grant(u.id, u.id, "usage-grant", 100, 30, "isolated usage fixture")
        .await
        .unwrap();
    let version = format!("usage-test-{}", Uuid::new_v4());
    let rule = json!({"mode":"tokens","tokensPerUnit":1000,"inputCredits":1,"outputCredits":2,"minimumCredits":1});
    let old: String = sql
        .query_one(
            "SELECT version FROM pricing_rules WHERE operation='text_chat' AND active",
            &[],
        )
        .await
        .unwrap()
        .get(0);
    sql.batch_execute("UPDATE pricing_rules SET active=false WHERE operation='text_chat'")
        .await
        .unwrap();
    sql.execute("INSERT INTO pricing_rules(id,operation,version,reserve,success_charge,usage_pricing,active) VALUES($1,'text_chat',$2,10,10,$3,true)",&[&Uuid::new_v4(),&version,&rule]).await.unwrap();
    let payload = json!({"prompt":"test usage"});
    let request = CreateTaskRequest {
        operation: Operation::TextChat,
        idempotency_key: format!("usage-{}", Uuid::new_v4()),
        payload_sha256: json_digest(&payload),
        payload,
    };
    let task = db.create_task(u.id, &request).await.unwrap();
    assert_eq!(db.create_task(u.id, &request).await.unwrap().id, task.id);
    // Deterministically mark this fixture as worker-claimed; never touch another user's queue entry.
    sql.execute("UPDATE ai_tasks SET status='submitted',attempts=1,lease_expires_at=now()+interval '5 minutes' WHERE id=$1 AND status='reserved'",&[&task.id]).await.unwrap();
    assert!(sql
        .execute(
            "UPDATE pricing_rules SET usage_pricing='{}' WHERE version=$1",
            &[&version]
        )
        .await
        .is_err());
    sql.execute(
        "UPDATE pricing_rules SET active=false WHERE version=$1",
        &[&version],
    )
    .await
    .unwrap();
    sql.execute(
        "UPDATE pricing_rules SET active=true WHERE version=$1",
        &[&old],
    )
    .await
    .unwrap();
    let result = json!({"text":"synthetic usage evidence","usage":{"input_tokens":1250,"output_tokens":510},"simulated":true});
    let (a, b) = tokio::join!(
        db.complete_task(task.id, "offline", "success", Some(result.clone()), None),
        db.complete_task(task.id, "offline", "success", Some(result), None)
    );
    a.unwrap();
    b.unwrap();
    let stored = db.get_task(u.id, task.id).await.unwrap();
    assert_eq!(stored.settled, 3);
    assert_eq!(stored.rule_version, version);
    let balance = db.balance(u.id).await.unwrap();
    assert_eq!(
        (balance.available, balance.frozen, balance.consumed),
        (97, 0, 3)
    );
    assert_eq!(
        sql.query_one(
            "SELECT count(*) FROM ledger_entries WHERE task_id=$1 AND kind='settle'",
            &[&task.id]
        )
        .await
        .unwrap()
        .get::<_, i64>(0),
        1
    );
    // A success without trustworthy usage stays held and saves the result for reconciliation.
    sql.execute(
        "UPDATE pricing_rules SET active=false WHERE version=$1",
        &[&old],
    )
    .await
    .unwrap();
    sql.execute(
        "UPDATE pricing_rules SET active=true WHERE version=$1",
        &[&version],
    )
    .await
    .unwrap();
    let mut missing = request.clone();
    missing.idempotency_key = format!("missing-{}", Uuid::new_v4());
    let t = db.create_task(u.id, &missing).await.unwrap();
    sql.execute("UPDATE ai_tasks SET status='submitted',attempts=1,lease_expires_at=now()+interval '5 minutes' WHERE id=$1",&[&t.id]).await.unwrap();
    db.complete_task(
        t.id,
        "offline",
        "success",
        Some(json!({"text":"saved but unmetered"})),
        None,
    )
    .await
    .unwrap();
    let t = db.get_task(u.id, t.id).await.unwrap();
    assert_eq!(t.status, "pending_reconciliation");
    assert_eq!(t.settled, 0);
    assert!(t.result.is_some());
    assert_eq!(db.balance(u.id).await.unwrap().frozen, 10);
    sql.execute(
        "UPDATE pricing_rules SET active=false WHERE version=$1",
        &[&version],
    )
    .await
    .unwrap();
    sql.execute(
        "UPDATE pricing_rules SET active=true WHERE version=$1",
        &[&old],
    )
    .await
    .unwrap();
}
