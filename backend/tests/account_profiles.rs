use axum::{body::Body, http::Request};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;
use xianyu_commercial_backend::{config::Config, db::Db, provider::MockProvider, router, AppState};

#[tokio::test]
#[ignore = "requires dedicated marked PostgreSQL"]
async fn remembered_sessions_keep_secrets_out_of_web_json_and_expire_or_revoke() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").unwrap();
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    let (database, connection) = tokio_postgres::connect(&url, tokio_postgres::NoTls).await.unwrap();
    tokio::spawn(connection);
    let config = Config {
        environment: "test".into(),
        host: "127.0.0.1".into(),
        port: 0,
        database_url: url,
        session_ttl_hours: 1,
        mock_provider_enabled: true,
        mock_commerce_enabled: false,
        allow_test_auth: false,
    };
    let app = router(AppState {
        db: db.clone(),
        config: config.clone(),
        provider: Arc::new(MockProvider::from_config(&config).unwrap()),
    });
    let email = format!("remember-{}@example.test", Uuid::new_v4());
    let password = "isolated-account-password-only";
    let account = db.register(&email, password).await.unwrap();
    let response = app.clone().oneshot(
        Request::post("/v1/auth/login")
            .header("content-type","application/json")
            .header("x-zsverse-web-session","1")
            .header("sec-fetch-site","same-origin")
            .body(Body::from(json!({"email":email,"password":password,"rememberMe":true}).to_string())).unwrap()
    ).await.unwrap();
    assert_eq!(response.status(), 200);
    let cookie = response.headers()["set-cookie"].to_str().unwrap().to_owned();
    assert!(cookie.starts_with("__Host-zsverse-session="));
    for flag in ["Max-Age=604800", "Path=/", "Secure", "HttpOnly", "SameSite=Strict"] {
        assert!(cookie.contains(flag));
    }
    let payload:Value=serde_json::from_slice(&response.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(payload["token"], "");
    assert_eq!(payload["remembered"], true);
    let cookie = cookie.split(';').next().unwrap();
    let request = |method:&str, path:&str, source:&str| {
        Request::builder().method(method).uri(path)
            .header("cookie",cookie).header("x-zsverse-web-session","1")
            .header("sec-fetch-site",source).body(Body::empty()).unwrap()
    };
    let (_, token) = cookie.split_once('=').unwrap();
    let hash = xianyu_commercial_backend::db::digest(token);
    let remaining: i32 = database.query_one(
        "SELECT EXTRACT(EPOCH FROM expires_at-now())::int FROM sessions WHERE token_hash=$1",
        &[&hash],
    ).await.unwrap().get(0);
    assert!((604_740..=604_800).contains(&remaining));
    let profile = app.clone().oneshot(request("GET","/v1/me","same-origin")).await.unwrap();
    assert_eq!(profile.status(),200);
    let profile:Value=serde_json::from_slice(&profile.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(profile["id"], account.id.to_string());
    let native = db.login(&email,password,&config).await.unwrap();
    let native_put = |account_id:Uuid,lang:&str| Request::put("/v1/account/language")
        .header("authorization",format!("Bearer {}",native.token))
        .header("content-type","application/json")
        .body(Body::from(json!({"accountId":account_id,"language":lang}).to_string())).unwrap();
    assert_eq!(app.clone().oneshot(native_put(Uuid::new_v4(),"en-US")).await.unwrap().status(),403);
    assert_eq!(app.clone().oneshot(native_put(account.id,"unrecognized")).await.unwrap().status(),400);
    assert_eq!(app.clone().oneshot(native_put(account.id,"en-US")).await.unwrap().status(),200);
    let web=app.clone().oneshot(request("GET","/v1/account/language","same-origin")).await.unwrap();
    let preference:Value=serde_json::from_slice(&web.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(preference,json!({"accountId":account.id,"language":"en-US"}));
    assert_eq!(app.clone().oneshot(request("GET","/v1/me","cross-site")).await.unwrap().status(),401);
    let logout=app.clone().oneshot(request("POST","/v1/auth/logout","same-origin")).await.unwrap();
    assert_eq!(logout.status(),200);
    assert!(logout.headers()["set-cookie"].to_str().unwrap().contains("Max-Age=0"));
    assert_eq!(app.oneshot(request("GET","/v1/me","same-origin")).await.unwrap().status(),401);
    let (desktop,remembered)=db.login_with_preference(&email,password,&config,true).await.unwrap();
    assert!(remembered);
    database.execute("UPDATE sessions SET expires_at=now()-interval '1 second' WHERE token_hash=$1",
        &[&xianyu_commercial_backend::db::digest(&desktop.token)],
    ).await.unwrap();
    assert!(db.authenticate(&desktop.token).await.is_err());
}

#[tokio::test]
#[ignore = "requires dedicated marked PostgreSQL"]
async fn temporary_password_profile_rotation_revocation_and_user_isolation() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let url = std::env::var("TEST_DATABASE_URL").unwrap();
    let db = Db::connect(&url).await.unwrap();
    db.migrate().await.unwrap();
    let cfg = Config {
        environment: "test".into(),
        host: "127.0.0.1".into(),
        port: 0,
        database_url: url,
        session_ttl_hours: 1,
        mock_provider_enabled: true,
        mock_commerce_enabled: false,
        allow_test_auth: false,
    };
    let app = router(AppState {
        db: db.clone(),
        config: cfg.clone(),
        provider: Arc::new(MockProvider::from_config(&cfg).unwrap()),
    });
    async fn http(
        app: &axum::Router,
        path: &str,
        token: &str,
        body: Option<Value>,
    ) -> (u16, Value) {
        let r = app
            .clone()
            .oneshot(
                Request::builder()
                    .method(if body.is_some() { "POST" } else { "GET" })
                    .uri(path)
                    .header("authorization", format!("Bearer {token}"))
                    .header("content-type", "application/json")
                    .body(Body::from(body.map(|x| x.to_string()).unwrap_or_default()))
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
    let email = format!("profile-{}@example.test", Uuid::new_v4());
    let initial = "synthetic-temporary-password";
    let password = "synthetic-rotated-password";
    let id = db
        .create_initial_account(&email, initial, false)
        .await
        .unwrap();
    assert!(db
        .create_initial_account(&email, initial, false)
        .await
        .is_err());
    let s = db
        .login(&email.to_uppercase(), initial, &cfg)
        .await
        .unwrap();
    assert!(s.user.must_change_password);
    let second = db.login(&email, initial, &cfg).await.unwrap();
    assert_eq!(http(&app, "/v1/credits", &s.token, None).await.0, 403);
    assert_eq!(
        http(&app, "/v1/me", &s.token, None).await.1["mustChangePassword"],
        true
    );
    assert_eq!(
        http(
            &app,
            "/v1/account/password",
            &s.token,
            Some(json!({"currentPassword":"incorrect-password","newPassword":password}))
        )
        .await
        .0,
        401
    );
    assert!(db.authenticate(&s.token).await.is_ok());
    let changed = http(
        &app,
        "/v1/account/password",
        &s.token,
        Some(json!({"currentPassword":initial,"newPassword":password})),
    )
    .await;
    assert_eq!(changed.0, 200);
    assert!(db.authenticate(&s.token).await.is_err());
    assert!(db.authenticate(&second.token).await.is_err());
    assert!(db.login(&email, initial, &cfg).await.is_err());
    let fresh = db.login(&email, password, &cfg).await.unwrap();
    assert!(!fresh.user.must_change_password);
    let b = db
        .register(
            &format!("profile-b-{}@example.test", Uuid::new_v4()),
            password,
        )
        .await
        .unwrap();
    let bt = db.login(&b.email, password, &cfg).await.unwrap().token;
    assert_eq!(
        http(
            &app,
            "/v1/account/profile",
            &fresh.token,
            Some(json!({"displayName":"小店主","userId":b.id}))
        )
        .await
        .0,
        422
    );
    assert_eq!(
        http(
            &app,
            "/v1/account/profile",
            &fresh.token,
            Some(json!({"displayName":"小店主"}))
        )
        .await
        .0,
        200
    );
    assert_eq!(
        db.authenticate(&fresh.token).await.unwrap().display_name,
        "小店主"
    );
    assert_eq!(db.authenticate(&bt).await.unwrap().display_name, "");
    assert_eq!(
        http(&app, "/v1/admin/snapshot", &fresh.token, None).await.0,
        403
    );
    assert_eq!(db.balance(id).await.unwrap().available, 0);
    assert!(db.register(&email.to_uppercase(), password).await.is_err());
    let mut production = cfg.clone();
    production.environment = "production".into();
    production.mock_provider_enabled = false;
    production.mock_commerce_enabled = false;
    let prod = router(AppState {
        db: db.clone(),
        config: production,
        provider: Arc::new(MockProvider::from_config(&cfg).unwrap()),
    });
    for administrative_path in ["/v1/admin/snapshot", "/control-api/report/overview"] {
        assert_eq!(
            http(&prod, administrative_path, &fresh.token, None).await.0,
            404
        );
    }
    assert_eq!(
        http(
            &prod,
            "/v1/orders",
            &fresh.token,
            Some(json!({"skuVersion":"test-pack-100","idempotencyKey":"no-prod-mock"}))
        )
        .await
        .0,
        503
    );
}
