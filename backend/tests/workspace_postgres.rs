use axum::{
    body::{to_bytes, Body},
    http::{Request, StatusCode},
};
use serde_json::{json, Value};
use std::sync::Arc;
use tower::ServiceExt;
use uuid::Uuid;
use xianyu_commercial_backend::{config::Config, db::Db, provider::MockProvider, router, AppState};

async fn call(
    app: &axum::Router,
    method: &str,
    uri: &str,
    token: &str,
    body: Value,
) -> (StatusCode, Value) {
    let request = Request::builder()
        .method(method)
        .uri(uri)
        .header("content-type", "application/json")
        .header("authorization", format!("Bearer {token}"))
        .body(Body::from(body.to_string()))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let bytes = to_bytes(response.into_body(), 1024 * 1024).await.unwrap();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
#[ignore = "requires a dedicated marked PostgreSQL test database"]
async fn account_isolation_conflicts_retry_and_tombstones() {
    assert_eq!(std::env::var("APP_ENV").as_deref(), Ok("test"));
    let cfg = Config::from_env().unwrap();
    let db = Db::connect(&cfg.database_url).await.unwrap();
    db.migrate().await.unwrap();
    let provider = MockProvider::from_config(&cfg).unwrap();
    let app = router(AppState {
        db,
        config: cfg,
        provider: Arc::new(provider),
    });
    let mut tokens = Vec::new();
    for _ in 0..2 {
        let credentials = json!({"email":format!("workspace-{}@example.test",Uuid::new_v4()),"password":"isolated-workspace-check"});
        assert!(
            call(&app, "POST", "/v1/auth/register", "", credentials.clone())
                .await
                .0
                .is_success()
        );
        let (status, login) = call(&app, "POST", "/v1/auth/login", "", credentials).await;
        assert_eq!(status, StatusCode::OK);
        tokens.push(login["token"].as_str().unwrap().to_owned());
    }
    let a = &tokens[0];
    let b = &tokens[1];
    let uri = "/v1/workspace/draft/concurrent-post";
    let body = json!({"baseRevision":0,"value":{"title":"first"}});
    let (status, first) = call(&app, "PUT", uri, a, body.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(first["revision"], 1);
    assert_eq!(call(&app, "PUT", uri, a, body).await.1, first);
    assert_eq!(
        call(&app, "GET", "/v1/workspace", b, Value::Null).await.1["entries"],
        json!([])
    );
    assert_eq!(
        call(&app, "PUT", uri, b, json!({"baseRevision":1,"value":null}))
            .await
            .0,
        StatusCode::CONFLICT
    );
    let (left, right) = tokio::join!(
        call(
            &app,
            "PUT",
            uri,
            a,
            json!({"baseRevision":1,"value":{"title":"left"}})
        ),
        call(
            &app,
            "PUT",
            uri,
            a,
            json!({"baseRevision":1,"value":{"title":"right"}})
        ),
    );
    assert!(matches!(
        (left.0, right.0),
        (StatusCode::OK, StatusCode::CONFLICT) | (StatusCode::CONFLICT, StatusCode::OK)
    ));
    let (status, tombstone) =
        call(&app, "PUT", uri, a, json!({"baseRevision":2,"value":null})).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(tombstone["revision"], 3);
    assert!(tombstone["value"].is_null());
    assert_eq!(
        call(
            &app,
            "PUT",
            uri,
            a,
            json!({"baseRevision":2,"value":{"title":"stale"}})
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        call(&app, "GET", "/v1/workspace", "", Value::Null).await.0,
        StatusCode::UNAUTHORIZED
    );

    let changes = "/v1/workspace/changes";
    let batch = "/v1/workspace/batch";
    let (_, initial) = call(&app, "GET", changes, a, Value::Null).await;
    assert_eq!(initial["entries"][0], tombstone);
    let next = format!("{changes}?after={}", initial["cursor"].as_str().unwrap());
    let entry = json!({"kind":"draft","id":"batch-copy","baseRevision":0,
        "value":{"title":"batch copy","referenceImages":[{"id":"local-ref","purpose":"reference"}]}});
    let stale =
        json!({"kind":"draft","id":"concurrent-post","baseRevision":2,"value":{"title":"stale"}});
    assert_eq!(
        call(&app, "POST", batch, a, json!({"entries":[entry,stale]}))
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        call(&app, "GET", &next, a, Value::Null).await.1["entries"],
        json!([])
    );
    let body = json!({"entries":[entry,{"kind":"template","id":"full-template","baseRevision":0,"value":{"custom":{"nested":true}}}]});
    let (status, saved) = call(&app, "POST", batch, a, body.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(call(&app, "POST", batch, a, body).await.1, saved);
    let delta = call(&app, "GET", &next, a, Value::Null).await.1;
    assert_eq!(delta["entries"], saved["entries"]);
    assert_eq!(
        call(&app, "GET", changes, b, Value::Null).await.1["entries"],
        json!([])
    );
}
