//! V2 test fixtures only; Db validates the database name, loopback and isolation marker.
use serde_json::{json, Value};
use uuid::Uuid;
use xianyu_commercial_backend::{
    config::Config, db::Db, platform::Action, provider::MockProvider, worker,
};
async fn setup() -> (Db, Uuid, Uuid, tokio_postgres::Client) {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").unwrap();
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    db.seed_test_rules().await.unwrap();
    let a = db
        .register(
            &format!("v2-{}@example.test", Uuid::new_v4()),
            "synthetic-v2-test-password",
        )
        .await
        .unwrap()
        .id;
    let b = db
        .register(
            &format!("v2-{}@example.test", Uuid::new_v4()),
            "synthetic-v2-test-password",
        )
        .await
        .unwrap()
        .id;
    let (sql, c) = tokio_postgres::connect(&url, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(async move {
        let _ = c.await;
    });
    (db, a, b, sql)
}
async fn action(db: &Db, u: Uuid, v: Value) -> Value {
    db.platform_action(u, serde_json::from_value(v).unwrap())
        .await
        .unwrap()
}
async fn denied(db: &Db, u: Uuid, v: Value) {
    assert!(db
        .platform_action(u, serde_json::from_value(v).unwrap())
        .await
        .is_err())
}
async fn post(db: &Db, u: Uuid, tag: &str) -> Value {
    action(db,u,json!({"action":"import_post","post":{"platform":"xianyu","title":"MOCK 网站建设测试资料","summary":"人工录入的合成验收数据，不是真实平台数据","url":format!("https://www.goofish.com/item?id={tag}"),"publishedAt":"2026-10-30T10:00:00Z","likes":null,"favorites":2,"comments":10,"keyword":"网站建设","sourceType":"manual"}})).await
}
async fn comment(db: &Db, u: Uuid, p: &Value, n: &str) -> Value {
    action(db,u,json!({"action":"add_comment","post_id":p["id"],"nickname":format!("MOCK-{n}"),"content":"合成验收评论：网站建设报价需要哪些信息？","comment_created_at":"2026-10-30T12:00:00Z","basis":"隔离环境合成测试数据，不用于营销","retention_days":7})).await
}
fn criteria() -> Value {
    serde_json::to_value(xianyu_commercial_backend::platform::Criteria::default()).unwrap()
}
#[tokio::test]
#[ignore = "requires marked native PostgreSQL"]
async fn imports_queue_filters_dedup_and_owner_isolation() {
    let (db, a, b, _) = setup().await;
    let tag = Uuid::new_v4().to_string();
    let p = post(&db, a, &tag).await;
    assert_eq!(p["id"], post(&db, a, &tag).await["id"]);
    let r = action(
        &db,
        a,
        json!({"action":"posts","criteria":criteria(),"offset":0}),
    )
    .await;
    assert_eq!(r["total"], 1);
    assert!(r["entries"][0]["likes"].is_null());
    assert_eq!(r["entries"][0]["completeness"], 2);
    assert_eq!(
        action(
            &db,
            b,
            json!({"action":"posts","criteria":criteria(),"offset":0})
        )
        .await["total"],
        0
    );
    denied(
        &db,
        b,
        json!({"action":"comments","post_id":p["id"],"oldest":false,"keyword":""}),
    )
    .await;
    denied(&db, b, json!({"action":"delete_post","id":p["id"]})).await;
    let q = json!({"action":"search","key":"stable","criteria":criteria()});
    let j = action(&db, a, q.clone()).await;
    assert_eq!(j["id"], action(&db, a, q).await["id"]);
    let cancel = action(
        &db,
        a,
        json!({"action":"search","key":"cancel","criteria":criteria()}),
    )
    .await;
    action(&db, a, json!({"action":"cancel_search","id":cancel["id"]})).await;
    for _ in 0..100 {
        if !db.platform_work_once().await.unwrap() {
            break;
        }
    }
    let jobs = action(&db, a, json!({"action":"jobs"})).await;
    let entries = jobs["entries"].as_array().unwrap();
    let completed = entries.iter().find(|v| v["id"] == j["id"]).unwrap();
    assert_eq!(completed["state"], "completed");
    assert_eq!(completed["result_ids"][0], p["id"]);
    assert_eq!(
        entries.iter().find(|v| v["id"] == cancel["id"]).unwrap()["state"],
        "cancelled"
    );
    let mut c = criteria();
    c["minLikes"] = json!(1);
    assert_eq!(
        action(&db, a, json!({"action":"posts","criteria":c,"offset":0})).await["total"],
        0
    );
    c = criteria();
    c["from"] = json!("2026-10-31T00:00:00Z");
    assert_eq!(
        action(&db, a, json!({"action":"posts","criteria":c,"offset":0})).await["total"],
        0
    );
}
#[tokio::test]
#[ignore = "requires marked native PostgreSQL"]
async fn comments_leads_refusal_history_expiry_and_delete() {
    let (db, a, b, sql) = setup().await;
    let p = post(&db, a, &Uuid::new_v4().to_string()).await;
    let c = comment(&db, a, &p, "one").await;
    assert_eq!(c["id"], comment(&db, a, &p, "one").await["id"]);
    let newer=action(&db,a,json!({"action":"add_comment","post_id":p["id"],"nickname":"MOCK newer","content":"合成资料","comment_created_at":"2026-10-31T12:00:00Z","basis":"synthetic fixture","retention_days":1})).await;
    let list = action(
        &db,
        a,
        json!({"action":"comments","post_id":p["id"],"oldest":false,"keyword":""}),
    )
    .await;
    assert_eq!(list["entries"][0]["id"], newer["id"]);
    assert_eq!(
        action(
            &db,
            a,
            json!({"action":"comments","post_id":p["id"],"oldest":true,"keyword":""})
        )
        .await["entries"][0]["id"],
        c["id"]
    );
    let input = json!({"action":"save_lead","comment_id":c["id"],"basis":"synthetic fixture"});
    let l = action(&db, a, input.clone()).await;
    assert_eq!(l["id"], action(&db, a, input.clone()).await["id"]);
    denied(&db, b, input).await;
    denied(
        &db,
        b,
        json!({"action":"followup","id":l["id"],"status":"contacted","note":""}),
    )
    .await;
    for status in ["contacted", "replied", "interested", "refused"] {
        action(
            &db,
            a,
            json!({"action":"followup","id":l["id"],"status":status,"note":"MOCK follow-up"}),
        )
        .await;
    }
    denied(
        &db,
        a,
        json!({"action":"followup","id":l["id"],"status":"pending","note":"must not reactivate"}),
    )
    .await;
    assert_eq!(
        action(&db, a, json!({"action":"history","id":l["id"]})).await["entries"]
            .as_array()
            .unwrap()
            .len(),
        4
    );
    let id: Uuid = serde_json::from_value(c["id"].clone()).unwrap();
    sql.execute(
        "UPDATE authorized_comments SET retention_until=now()-interval '1 second' WHERE id=$1",
        &[&id],
    )
    .await
    .unwrap();
    action(&db, a, json!({"action":"purge_expired"})).await;
    denied(&db, a, json!({"action":"history","id":l["id"]})).await;
    let l2 = action(
        &db,
        a,
        json!({"action":"save_lead","comment_id":newer["id"],"basis":"synthetic fixture"}),
    )
    .await;
    action(&db, a, json!({"action":"delete_lead","id":l2["id"]})).await;
    assert_eq!(
        action(
            &db,
            a,
            json!({"action":"comments","post_id":p["id"],"oldest":false,"keyword":""})
        )
        .await["entries"],
        json!([])
    );
}
#[tokio::test]
#[ignore = "requires marked native PostgreSQL"]
async fn ai_credits_worker_idempotency_retention_and_failures() {
    let (db, a, b, sql) = setup().await;
    let p = post(&db, a, &Uuid::new_v4().to_string()).await;
    let c = comment(&db, a, &p, "AI").await;
    let request = json!({"action":"analyze","target":c["id"],"kind":"demand","key":"analysis","consent":true});
    denied(&db, a, request.clone()).await;
    denied(&db, b, request.clone()).await;
    sql.execute("UPDATE users SET role='admin' WHERE id=$1", &[&a])
        .await
        .unwrap();
    db.admin_grant(a, a, "v2-grant", 1000, 7, "synthetic fixture")
        .await
        .unwrap();
    let (x, y) = tokio::join!(
        action(&db, a, request.clone()),
        action(&db, a, request.clone())
    );
    assert_eq!(x["id"], y["id"]);
    let id: Uuid = serde_json::from_value(x["id"].clone()).unwrap();
    let provider = MockProvider::from_config(&Config::from_env().unwrap()).unwrap();
    for _ in 0..200 {
        if db.get_task(a, id).await.unwrap().status == "succeeded" {
            break;
        }
        worker::run_once(&db, &provider).await.unwrap();
    }
    let task = db.get_task(a, id).await.unwrap();
    assert_eq!(task.status, "succeeded");
    assert!(task.settled > 0);
    assert_eq!(task.result.as_ref().unwrap()["simulated"], true);
    assert!(task.result.as_ref().unwrap()["supplierCost"].is_null());
    db.platform_sync_analyses().await.unwrap();
    let cs = action(
        &db,
        a,
        json!({"action":"comments","post_id":p["id"],"oldest":false,"keyword":""}),
    )
    .await;
    assert_eq!(cs["entries"][0]["demandScore"], 10);
    assert_eq!(cs["entries"][0]["analysisSimulated"], true);
    let before = db.balance(a).await.unwrap();
    db.complete_task(id, "mock", "success", task.result.clone(), None)
        .await
        .unwrap();
    assert_eq!(db.balance(a).await.unwrap().consumed, before.consumed);
    for (key, outcome, expected) in [
        ("failure", "failure", "refunded"),
        ("unknown", "unknown", "pending_reconciliation"),
    ] {
        let mut q = request.clone();
        q["key"] = json!(key);
        let t = action(&db, a, q).await;
        let tid: Uuid = serde_json::from_value(t["id"].clone()).unwrap();
        sql.execute("UPDATE ai_tasks SET status='submitted',attempts=1,lease_expires_at=now()+interval '5 minutes' WHERE id=$1",&[&tid]).await.unwrap();
        db.complete_task(tid, "mock", outcome, None, Some("synthetic"))
            .await
            .unwrap();
        assert_eq!(db.get_task(a, tid).await.unwrap().status, expected);
    }
    action(&db, a, json!({"action":"delete_comment","id":c["id"]})).await;
    let row = sql
        .query_one(
            "SELECT payload_json,result_json FROM ai_tasks WHERE id=$1",
            &[&id],
        )
        .await
        .unwrap();
    assert!(row.get::<_, Value>(0).get("prompt").is_none());
    assert!(row.get::<_, Value>(1).get("text").is_none());
    assert_eq!(db.get_task(a, id).await.unwrap().settled, task.settled);
    let n: i64 = sql
        .query_one(
            "SELECT count(*) FROM ledger_entries WHERE task_id=$1 AND kind='reserve'",
            &[&id],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(n, 1);
}
#[tokio::test]
#[ignore = "requires marked native PostgreSQL"]
async fn publication_requires_owner_and_manual_confirmation() {
    let (db, a, b, _) = setup().await;
    let input = json!({"action":"publish_save","key":"publish-1","document":{"platform":"xianyu","title":"MOCK 商品","body":"合成验收内容","draftId":"local-fixture"}});
    let p = action(&db, a, input.clone()).await;
    assert_eq!(p["id"], action(&db, a, input).await["id"]);
    denied(
        &db,
        b,
        json!({"action":"publish_state","id":p["id"],"state":"review","url":"","confirmed":false}),
    )
    .await;
    denied(&db,a,json!({"action":"publish_state","id":p["id"],"state":"published","url":"","confirmed":true})).await;
    for state in ["review", "ready", "publishing"] {
        action(
            &db,
            a,
            json!({"action":"publish_state","id":p["id"],"state":state,"url":"","confirmed":false}),
        )
        .await;
    }
    denied(&db,a,json!({"action":"publish_state","id":p["id"],"state":"published","url":"","confirmed":false})).await;
    action(&db,a,json!({"action":"publish_state","id":p["id"],"state":"published","url":"https://www.goofish.com/item?id=mock","confirmed":true})).await;
    let list = action(&db, a, json!({"action":"publish_list","offset":0})).await;
    assert_eq!(list["entries"][0]["manual_confirmation"], true);
    assert_eq!(db.balance(a).await.unwrap().consumed, 0);
    assert!(
        serde_json::from_value::<Action>(json!({"action":"capabilities","user_id":a})).is_err()
    );
}
