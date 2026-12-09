//! Executed only against the explicitly marked native PostgreSQL test database.
use serde_json::json;
use std::sync::{
    atomic::{AtomicUsize, Ordering},
    Arc,
};
use uuid::Uuid;
use xianyu_commercial_backend::{
    db::{json_digest, Db},
    domain::{CreateTaskRequest, Operation},
    provider::{AiProvider, ProviderOutcome},
    runtime_provider::RuntimeProvider,
};
async fn setup() -> (Db, String, Uuid) {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").expect("isolated test config required");
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    db.seed_test_rules().await.unwrap();
    db.seed_test_commerce().await.unwrap();
    db.seed_p0_test().await.unwrap();
    let u = db
        .register(
            &format!("p0-{}@example.test", Uuid::new_v4()),
            "synthetic-p0-test-password",
        )
        .await
        .unwrap();
    let order = db
        .create_order(u.id, "test-sub-monthly-studio", "seed")
        .await
        .unwrap();
    db.mock_pay_order(u.id, serde_json::from_value(order["id"].clone()).unwrap())
        .await
        .unwrap();
    (db, url, u.id)
}
async fn raw(url: &str) -> tokio_postgres::Client {
    xianyu_commercial_backend::config::validate_test_database(url).unwrap();
    let (c, connection) = tokio_postgres::connect(url, tokio_postgres::NoTls)
        .await
        .unwrap();
    tokio::spawn(async move {
        let _ = connection.await;
    });
    c
}
async fn task(db: &Db, u: Uuid, op: Operation) -> Uuid {
    let p = json!({"origin":"workbench","prompt":"本地契约验证","count":2,"quality":"high","size":"1152x1536","n":1});
    db.create_task(
        u,
        &CreateTaskRequest {
            operation: op,
            idempotency_key: Uuid::new_v4().to_string(),
            payload_sha256: json_digest(&p),
            payload: p,
        },
    )
    .await
    .unwrap()
    .id
}

#[tokio::test]
#[ignore = "requires isolated native PostgreSQL"]
async fn operator_reconciles_held_credits_and_historical_invoice_without_double_posting() {
    let (db, url, actor) = setup().await;
    let c = raw(&url).await;
    c.execute("UPDATE users SET role='admin' WHERE id=$1", &[&actor])
        .await
        .unwrap();
    let customer = db
        .register(
            &format!("v6-{}@example.test", Uuid::new_v4()),
            "isolated-v6-test-password",
        )
        .await
        .unwrap()
        .id;
    db.admin_grant(
        actor,
        customer,
        "v6-isolated-grant",
        100,
        1,
        "isolated V6 test",
    )
    .await
    .unwrap();
    let expected = task(&db, customer, Operation::TextChat).await;
    c.execute(
        "UPDATE ai_tasks SET status='pending_reconciliation' WHERE id=$1",
        &[&expected],
    )
    .await
    .unwrap();
    let resolution = |charge| {
        serde_json::from_value(json!({"actor":actor,"taskId":expected,
        "chargeCredits":charge,"evidenceReference":"isolated ambiguous dispatch test"}))
        .unwrap()
    };
    assert!(db.resolve_pending_credits(&resolution(1)).await.is_err());
    db.resolve_pending_credits(&resolution(0)).await.unwrap();
    db.resolve_pending_credits(&resolution(0)).await.unwrap();
    let balance = db.balance(customer).await.unwrap();
    assert_eq!(
        (balance.available, balance.frozen, balance.consumed),
        (100, 0, 0)
    );
    let permit = Uuid::new_v4();
    let receipt = Uuid::new_v4().to_string();
    c.execute("INSERT INTO live_call_authorizations(id,category,allowed_calls,expires_at,reason) VALUES($1,'text',1,now(),'isolated invoice test')",&[&permit]).await.unwrap();
    c.execute("INSERT INTO live_provider_calls(task_id,authorization_id,model,operation,endpoint_path,requested_parameters,state,request_id) VALUES($1,$2,'test-only','text_chat','/responses','{}','unknown',$3)", &[&expected,&permit,&receipt]).await.unwrap();
    let invoice = |amount| {
        serde_json::from_value(
            json!({"actor":actor,"invoiceReference":"isolated receipt import",
        "lines":[{"taskId":expected,"requestId":receipt,"currency":"CNY","amountMicros":amount}]}),
        )
        .unwrap()
    };
    let q = "SELECT actual_cost FROM live_provider_calls WHERE task_id=$1";
    db.review_live_invoice(&invoice(125), false).await.unwrap();
    assert_eq!(
        c.query_one(q, &[&expected])
            .await
            .unwrap()
            .get::<_, Option<i64>>(0),
        None
    );
    db.review_live_invoice(&invoice(125), true).await.unwrap();
    db.review_live_invoice(&invoice(125), true).await.unwrap();
    assert!(db.review_live_invoice(&invoice(126), true).await.is_err());
    assert_eq!(
        c.query_one(q, &[&expected])
            .await
            .unwrap()
            .get::<_, Option<i64>>(0),
        Some(125)
    );
}
#[tokio::test]
#[ignore = "requires isolated native PostgreSQL"]
async fn persistent_budget_concurrency_periods_recovery_and_authorization() {
    let (db, url, u) = setup().await;
    let tag = Uuid::new_v4().to_string();
    let provider = format!("test-{tag}");
    let scope = format!("provider:{provider}");
    let model_name = format!("model:{tag}");
    let model = json!({"provider":provider,"model":tag,"profile":"fixture","estimate_micros":5000,"task_max_micros":10000,"price_version":"isolated-v1"});
    {
        let c = raw(&url).await;
        for s in [&scope, &model_name] {
            for p in ["day", "month"] {
                c.execute(
                    "INSERT INTO budget_limits(scope,period,limit_micros) VALUES($1,$2,10000)",
                    &[s, &p],
                )
                .await
                .unwrap();
            }
        }
    }
    let a = task(&db, u, Operation::TextChat).await;
    let b = task(&db, u, Operation::TextChat).await;
    let now = chrono::Utc::now();
    let (ra, rb) = tokio::join!(
        db.cost_reserve(a, &model, now),
        db.cost_reserve(b, &model, now)
    );
    assert_ne!(ra.is_ok(), rb.is_ok());
    let winner = if ra.is_ok() { a } else { b };
    assert!(!db.cost_reserve(winner, &model, now).await.unwrap());
    assert!(db.cost_submitted(winner).await.unwrap());
    assert!(!db.cost_submitted(winner).await.unwrap());
    db.cost_finish(winner, None, Some("synthetic-request"), None, false)
        .await
        .unwrap();
    let restarted = Db::connect(&url).await.unwrap();
    assert_eq!(restarted.balance(u).await.unwrap().frozen, 20);
    {
        let c = raw(&url).await;
        let r = c
            .query_one(
                "SELECT state,estimated FROM provider_costs WHERE task_id=$1",
                &[&winner],
            )
            .await
            .unwrap();
        assert_eq!(r.get::<_, String>(0), "pending_reconciliation");
        assert_eq!(r.get::<_, i64>(1), 10000);
        let rows = c
            .query(
                "SELECT reserved,spent FROM budget_buckets WHERE scope=$1",
                &[&scope],
            )
            .await
            .unwrap();
        assert_eq!(rows.len(), 2);
        for r in rows {
            assert_eq!(r.get::<_, i64>(0), 10000);
            assert_eq!(r.get::<_, i64>(1), 0)
        }
    }
    assert!(db
        .cost_reconcile(winner, 50, u, "verified local evidence")
        .await
        .is_err());
    // The service role cannot rewrite immutable cost or operations events.
    {
        let c = raw(&url).await;
        assert!(c
            .execute(
                "UPDATE cost_events SET amount=0 WHERE task_id=$1",
                &[&winner]
            )
            .await
            .is_err());
    }
    db.cost_finish(winner, Some(10001), None, None, false)
        .await
        .unwrap();
    db.cost_finish(
        winner,
        Some(2000),
        Some("fixture"),
        Some(json!({"input_tokens":1})),
        false,
    )
    .await
    .unwrap();
    db.cost_finish(winner, Some(0), None, None, true)
        .await
        .unwrap();
    {
        let c = raw(&url).await;
        let r = c
            .query_one(
                "SELECT actual,state FROM provider_costs WHERE task_id=$1",
                &[&winner],
            )
            .await
            .unwrap();
        assert_eq!(r.get::<_, i64>(0), 2000);
        assert_eq!(r.get::<_, String>(1), "confirmed");
    }
    let next = task(&db, u, Operation::TextChat).await;
    let later = now + chrono::Duration::days(62);
    assert!(db.cost_reserve(next, &model, later).await.unwrap());
    db.cost_finish(next, None, None, None, true).await.unwrap();
    {
        let c = raw(&url).await;
        let rows = c
            .query(
                "SELECT reserved,spent FROM budget_buckets WHERE scope=$1 ORDER BY starts_on",
                &[&scope],
            )
            .await
            .unwrap();
        assert_eq!(rows.len(), 4);
        assert_eq!(rows.iter().map(|r| r.get::<_, i64>(0)).sum::<i64>(), 0);
        assert_eq!(rows.iter().map(|r| r.get::<_, i64>(1)).sum::<i64>(), 4000);
    }
    // Final invoice replaces measured cost without releasing another task's hold.
    {
        let c = raw(&url).await;
        c.execute("UPDATE users SET role='admin' WHERE id=$1", &[&u])
            .await
            .unwrap();
    }
    db.cancel_task(u, winner).await.unwrap();
    db.cost_reconcile(winner, 2500, u, "synthetic invoice verified")
        .await
        .unwrap();
    db.cost_reconcile(winner, 2500, u, "duplicate invoice verified")
        .await
        .unwrap();
    assert!(db
        .cost_reconcile(winner, 2600, u, "conflicting invoice")
        .await
        .is_err());
    {
        let c = raw(&url).await;
        let rows = c
            .query(
                "SELECT reserved,spent FROM budget_buckets WHERE scope=$1 ORDER BY starts_on",
                &[&scope],
            )
            .await
            .unwrap();
        assert_eq!(rows.iter().map(|r| r.get::<_, i64>(0)).sum::<i64>(), 0);
        assert_eq!(rows.iter().map(|r| r.get::<_, i64>(1)).sum::<i64>(), 5000);
    }
    // 32 concurrent pool queries, bounded pool, then new handle reconciliation.
    let mut jobs = Vec::new();
    for _ in 0..32 {
        let d = db.clone();
        jobs.push(tokio::spawn(async move {
            d.balance(u).await.unwrap().available
        }));
    }
    for j in jobs {
        assert_eq!(j.await.unwrap(), db.balance(u).await.unwrap().available)
    }
}
#[tokio::test]
#[ignore = "requires isolated native PostgreSQL"]
async fn runtime_fixture_text_vision_images_edit_and_no_retry() {
    let (db, url, u) = setup().await;
    let calls = Arc::new(AtomicUsize::new(0));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let app = xianyu_commercial_backend::fixture::router("fixture-only".into(), calls.clone());
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let provider = RuntimeProvider::new(
        db.clone(),
        "fixture".into(),
        origin,
        "fixture-only".into(),
        false,
        2,
    )
    .unwrap();
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::new_rgb8(12, 16)
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    use base64::Engine;
    for op in [
        Operation::TextChat,
        Operation::Copywriting,
        Operation::Vision,
        Operation::ImageGeneration,
        Operation::ImageEdit,
    ] {
        let id = task(&db, u, op).await;
        let payload = json!({"__serverTaskId":id,"prompt":"本地测试","count":2,"quality":"high","size":"1152x1536","n":1,"referenceBase64":base64::engine::general_purpose::STANDARD.encode(png.get_ref())});
        let outcome = provider.execute(op, payload.clone()).await.unwrap();
        let ProviderOutcome::Success { result } = outcome else {
            panic!("fixture must succeed")
        };
        assert_eq!(result["simulated"], true);
        assert!(result["supplierCost"].is_null());
        if op == Operation::Copywriting {
            let posts = result["posts"].as_array().unwrap();
            assert_eq!(posts.len(), 2);
            assert_ne!(posts[0]["body"], posts[1]["body"]);
            assert_ne!(posts[0]["title"], posts[1]["title"]);
        }
        if matches!(op, Operation::ImageGeneration | Operation::ImageEdit) {
            assert_eq!(result["images"][0]["width"], 1152);
            assert_eq!(result["images"][0]["height"], 1536);
            assert_eq!(result["requestedParameters"]["n"], 1);
            if op == Operation::ImageGeneration {
                assert_eq!(result["requestedParameters"]["quality"], "high")
            } else {
                assert!(result["requestedParameters"].get("quality").is_none())
            }
        }
        assert!(matches!(
            provider.execute(op, payload).await.unwrap(),
            ProviderOutcome::Unknown { .. }
        ));
    }
    assert_eq!(calls.load(Ordering::SeqCst), 5);
    let id = task(&db, u, Operation::TextChat).await;
    assert!(matches!(
        provider
            .execute(
                Operation::TextChat,
                json!({"__serverTaskId":id,"prompt":"[fixture-unknown]"})
            )
            .await
            .unwrap(),
        ProviderOutcome::Unknown { .. }
    ));
    assert_eq!(calls.load(Ordering::SeqCst), 6);
    let c = raw(&url).await;
    let r = c
        .query_one(
            "SELECT state,actual FROM provider_costs WHERE task_id=$1",
            &[&id],
        )
        .await
        .unwrap();
    assert_eq!(r.get::<_, String>(0), "pending_reconciliation");
    assert_eq!(r.get::<_, Option<i64>>(1), None);
    server.abort();
}

#[tokio::test]
#[ignore = "requires isolated native PostgreSQL"]
async fn operations_reauth_persistence_shared_limits_and_forgery() {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use http_body_util::BodyExt;
    use tower::ServiceExt;
    use xianyu_commercial_backend::{config::Config, provider::MockProvider, router, AppState};
    let (db, url, u) = setup().await;
    let email = format!("p0-admin-{}@example.test", Uuid::new_v4());
    let admin = db
        .register(&email, "synthetic-p0-admin-password")
        .await
        .unwrap();
    let c = raw(&url).await;
    c.execute("UPDATE users SET role='admin' WHERE id=$1", &[&admin.id])
        .await
        .unwrap();
    let cfg = Config {
        environment: "test".into(),
        host: "127.0.0.1".into(),
        port: 0,
        database_url: url.clone(),
        session_ttl_hours: 1,
        mock_provider_enabled: true,
        mock_commerce_enabled: true,
        allow_test_auth: false,
    };
    let token = db
        .login(&email, "synthetic-p0-admin-password", &cfg)
        .await
        .unwrap()
        .token;
    let app = router(AppState {
        db: db.clone(),
        config: cfg.clone(),
        provider: Arc::new(MockProvider::from_config(&cfg).unwrap()),
    });
    let request = |path: &str, method: &str, body: serde_json::Value, reauth: &str| {
        Request::builder()
            .method(method)
            .uri(path)
            .header("authorization", format!("Bearer {token}"))
            .header("content-type", "application/json")
            .header("x-admin-reauth", reauth)
            .body(Body::from(body.to_string()))
            .unwrap()
    };
    let snapshot = app
        .clone()
        .oneshot(request("/v1/admin/snapshot", "GET", json!({}), ""))
        .await
        .unwrap();
    assert_eq!(snapshot.status(), StatusCode::OK);
    let bytes = snapshot.into_body().collect().await.unwrap().to_bytes();
    let text = String::from_utf8(bytes.to_vec()).unwrap();
    assert!(!text.contains("password_hash"));
    assert!(!text.contains("synthetic-p0-admin-password"));
    let limit_scope = format!("provider:ops-{}", Uuid::new_v4());
    let path = format!("/v1/admin/config/budget/{limit_scope}");
    let body =
        json!({"value":{"period":"day","limitMicros":25000},"reason":"isolated operations test"});
    assert_eq!(
        app.clone()
            .oneshot(request(&path, "POST", body.clone(), ""))
            .await
            .unwrap()
            .status(),
        StatusCode::UNAUTHORIZED
    );
    let reauth = db
        .admin_reauth(admin.id, "synthetic-p0-admin-password")
        .await
        .unwrap();
    assert!(db.admin_reauth(admin.id, "wrong-password").await.is_err());
    assert_eq!(
        app.clone()
            .oneshot(request(&path, "POST", body.clone(), &reauth))
            .await
            .unwrap()
            .status(),
        StatusCode::OK
    );
    let restarted = Db::connect(&url).await.unwrap();
    let snap = restarted.admin_snapshot().await.unwrap();
    assert!(snap["limits"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["scope"] == limit_scope && r["limit_micros"] == 25000));
    assert!(snap["audit"]
        .as_array()
        .unwrap()
        .iter()
        .any(|r| r["entity"] == limit_scope && r["actor"] == admin.id.to_string()));
    let invalid = json!({"value":{"period":"day","limitMicros":-1},"reason":"invalid test limit"});
    assert_eq!(
        app.clone()
            .oneshot(request(&path, "POST", invalid, &reauth))
            .await
            .unwrap()
            .status(),
        StatusCode::BAD_REQUEST
    );
    assert!(db
        .admin_change(
            u,
            "budget",
            &limit_scope,
            xianyu_commercial_backend::admin::Change {
                value: body["value"].clone(),
                reason: "forged ordinary user".into()
            }
        )
        .await
        .is_err());
    let mut forged = request("/v1/admin/snapshot", "GET", json!({}), "");
    forged
        .headers_mut()
        .insert("x-forwarded-for", "127.0.0.1".parse().unwrap());
    assert_eq!(
        app.clone().oneshot(forged).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
    let mut origin = request("/v1/admin/snapshot", "GET", json!({}), "");
    origin
        .headers_mut()
        .insert("origin", "https://untrusted.example".parse().unwrap());
    assert_eq!(
        app.clone().oneshot(origin).await.unwrap().status(),
        StatusCode::FORBIDDEN
    );
    let key = format!("isolated-rate-{}", Uuid::new_v4());
    let mut jobs = vec![];
    for _ in 0..12 {
        let d = restarted.clone();
        let k = key.clone();
        jobs.push(tokio::spawn(async move {
            d.rate_limit(&k, 3, 300).await.is_ok()
        }));
    }
    let mut allowed = 0;
    for j in jobs {
        if j.await.unwrap() {
            allowed += 1
        }
    }
    assert_eq!(allowed, 3);
    c.execute(
        "UPDATE admin_reauth SET expires_at=now()-interval '1 second' WHERE user_id=$1",
        &[&admin.id],
    )
    .await
    .unwrap();
    assert!(db.require_reauth(admin.id, &reauth).await.is_err());
}

#[tokio::test]
#[ignore = "requires isolated native PostgreSQL"]
async fn gateway_verified_payment_refund_holds_duplicates_and_failure() {
    let (db, url, u) = setup().await;
    for mode in ["succeeded", "failed"] {
        let order = db
            .create_order(u, "test-pack-100", &Uuid::new_v4().to_string())
            .await
            .unwrap();
        let oid: Uuid = serde_json::from_value(order["id"].clone()).unwrap();
        let gid = db
            .gateway_create(u, oid, "wechat", "fixture-merchant", "fixture-app")
            .await
            .unwrap();
        let evt = format!("evt-{}", Uuid::new_v4());
        let remote = format!("remote-{}", Uuid::new_v4());
        assert!(db
            .gateway_verified_paid(
                gid,
                &evt,
                &remote,
                "fixture-merchant",
                "fixture-app",
                1,
                "CNY"
            )
            .await
            .is_err());
        let (a, b) = tokio::join!(
            db.gateway_verified_paid(
                gid,
                &evt,
                &remote,
                "fixture-merchant",
                "fixture-app",
                990,
                "CNY"
            ),
            db.gateway_verified_paid(
                gid,
                &evt,
                &remote,
                "fixture-merchant",
                "fixture-app",
                990,
                "CNY"
            )
        );
        a.unwrap();
        b.unwrap();
        let before = db.balance(u).await.unwrap();
        let refund = db
            .gateway_refund_create(
                u,
                gid,
                &format!("refund-{gid}"),
                "local protocol test refund",
            )
            .await
            .unwrap();
        let rid: Uuid = serde_json::from_value(refund["id"].clone()).unwrap();
        assert_eq!(refund["state"], "created");
        assert_eq!(
            db.balance(u).await.unwrap().available,
            before.available - 120
        );
        assert_eq!(db.balance(u).await.unwrap().frozen, before.frozen + 120);
        assert_eq!(
            db.gateway_refund_create(u, gid, "duplicate-request", "local duplicate refund")
                .await
                .unwrap()["id"],
            refund["id"]
        );
        assert!(db.gateway_refund_submitted(rid).await.unwrap());
        assert!(!db.gateway_refund_submitted(rid).await.unwrap());
        db.gateway_refund_result(rid, "pending_reconciliation")
            .await
            .unwrap();
        let restarted = Db::connect(&url).await.unwrap();
        assert_eq!(
            restarted.balance(u).await.unwrap().frozen,
            before.frozen + 120
        );
        let (a, b) = tokio::join!(
            db.gateway_refund_result(rid, mode),
            db.gateway_refund_result(rid, mode)
        );
        a.unwrap();
        b.unwrap();
        let after = db.balance(u).await.unwrap();
        assert_eq!(after.frozen, before.frozen);
        assert_eq!(
            after.available,
            if mode == "failed" {
                before.available
            } else {
                before.available - 120
            }
        );
        assert!(db
            .gateway_refund_result(
                rid,
                if mode == "failed" {
                    "succeeded"
                } else {
                    "failed"
                }
            )
            .await
            .is_err());
    }
    let c = raw(&url).await;
    let r=c.query_one("SELECT COALESCE(sum(delta_available),0)::bigint,COALESCE(sum(delta_frozen),0)::bigint FROM ledger_entries WHERE user_id=$1",&[&u]).await.unwrap();
    let b = db.balance(u).await.unwrap();
    assert_eq!(r.get::<_, i64>(0), b.available);
    assert_eq!(r.get::<_, i64>(1), b.frozen);
}

#[tokio::test]
#[ignore = "requires isolated native PostgreSQL"]
async fn gateway_binds_one_remote_trade_and_keeps_late_receipts_for_reconciliation() {
    let (db, url, user) = setup().await;
    let c = raw(&url).await;
    let make_order = || async {
        let order = db
            .create_order(user, "test-pack-100", &Uuid::new_v4().to_string())
            .await
            .unwrap();
        let id: Uuid = serde_json::from_value(order["id"].clone()).unwrap();
        let gateway = db
            .gateway_create(user, id, "alipay", "fixture-seller", "fixture-app")
            .await
            .unwrap();
        (id, gateway)
    };
    let (order, gateway) = make_order().await;
    assert_eq!(
        db.gateway_create(user, order, "alipay", "fixture-seller", "fixture-app")
            .await
            .unwrap(),
        gateway
    );
    assert!(db
        .gateway_create(user, order, "wechat", "fixture-seller", "fixture-app")
        .await
        .is_err());
    assert!(db
        .gateway_create(user, order, "alipay", "different-seller", "fixture-app")
        .await
        .is_err());
    let remote = Uuid::new_v4().to_string();
    let event = Uuid::new_v4().to_string();
    let before = db.balance(user).await.unwrap().available;
    db.gateway_verified_paid(
        gateway,
        &event,
        &remote,
        "fixture-seller",
        "fixture-app",
        990,
        "CNY",
    )
    .await
    .unwrap();
    let receipt = c
        .query_one(
            "SELECT remote_id,state FROM gateway_transactions WHERE id=$1",
            &[&gateway],
        )
        .await
        .unwrap();
    assert_eq!(receipt.get::<_, String>(0), remote);
    assert_eq!(receipt.get::<_, String>(1), "paid");
    assert_eq!(db.balance(user).await.unwrap().available, before + 120);

    let (_, other_gateway) = make_order().await;
    let replay = Uuid::new_v4().to_string();
    assert!(db
        .gateway_verified_paid(
            other_gateway,
            &replay,
            &remote,
            "fixture-seller",
            "fixture-app",
            990,
            "CNY"
        )
        .await
        .is_err());
    let replay_key = format!("verified:alipay:{replay}");
    assert!(c
        .query_opt("SELECT id FROM gateway_events WHERE id=$1", &[&replay_key])
        .await
        .unwrap()
        .is_none());
    assert_eq!(db.balance(user).await.unwrap().available, before + 120);

    let (expired, expired_gateway) = make_order().await;
    c.execute(
        "UPDATE recharge_orders SET expires_at=now()-interval '1 minute' WHERE id=$1",
        &[&expired],
    )
    .await
    .unwrap();
    let late_event = Uuid::new_v4().to_string();
    let late_remote = Uuid::new_v4().to_string();
    db.gateway_verified_paid(
        expired_gateway,
        &late_event,
        &late_remote,
        "fixture-seller",
        "fixture-app",
        990,
        "CNY",
    )
    .await
    .unwrap();
    assert_eq!(
        db.get_order(user, expired).await.unwrap()["status"],
        "expired"
    );
    let state: String = c
        .query_one(
            "SELECT state FROM gateway_transactions WHERE id=$1",
            &[&expired_gateway],
        )
        .await
        .unwrap()
        .get(0);
    assert_eq!(state, "pending_reconciliation");
    assert_eq!(db.balance(user).await.unwrap().available, before + 120);
}

#[tokio::test]
#[ignore = "requires isolated native PostgreSQL"]
async fn multiple_pool_connections_recover_without_changing_ledger() {
    let (db, url, user) = setup().await;
    let tag = format!("v114-pool-{}", Uuid::new_v4());
    let mut parsed = reqwest::Url::parse(&url).unwrap();
    parsed
        .query_pairs_mut()
        .append_pair("application_name", &tag);
    let pool = Db::connect(parsed.as_str()).await.unwrap();
    let before = serde_json::to_value(db.balance(user).await.unwrap()).unwrap();
    let c = raw(&url).await;
    for _ in 0..3 {
        let mut jobs = Vec::new();
        for _ in 0..32 {
            let d = pool.clone();
            jobs.push(tokio::spawn(async move { d.balance(user).await.unwrap() }));
        }
        for j in jobs {
            assert_eq!(serde_json::to_value(j.await.unwrap()).unwrap(), before);
        }
        let n: i64 = c
            .query_one(
                "SELECT count(*) FROM pg_stat_activity WHERE application_name=$1",
                &[&tag],
            )
            .await
            .unwrap()
            .get(0);
        assert!((2..=8).contains(&n));
        let killed = c.query("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name=$1 AND pid<>pg_backend_pid()", &[&tag]).await.unwrap();
        assert_eq!(killed.len(), n as usize);
        assert!(killed.iter().all(|r| r.get::<_, bool>(0)));
        // Checkout validates connections; bounded reconnect may need a new checkout after an in-flight disconnect.
        let mut recovered = None;
        for _ in 0..5 {
            match pool.balance(user).await {
                Ok(v) => {
                    recovered = Some(v);
                    break;
                }
                Err(_) => tokio::time::sleep(std::time::Duration::from_millis(100)).await,
            }
        }
        assert_eq!(
            serde_json::to_value(recovered.expect("pool must recover")).unwrap(),
            before
        );
    }
}
