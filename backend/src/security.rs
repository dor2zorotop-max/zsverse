use crate::{db::digest, error::BackendError, AppState};
use axum::{
    extract::{ConnectInfo, Request, State},
    http::{HeaderValue, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};

#[derive(Clone, Copy)]
pub(crate) struct PhoneClientIp(pub IpAddr);
impl crate::db::Db {
    pub async fn rate_limit(
        &self,
        key: &str,
        limit: i32,
        seconds: i64,
    ) -> Result<(), BackendError> {
        if limit <= 0 || !(1..=3600).contains(&seconds) {
            return Err(BackendError::Internal);
        }
        let c = self.connection().await?;
        c.execute("DELETE FROM rate_windows WHERE expires_at<now()", &[])
            .await?;
        let expiry = chrono::Utc::now() + chrono::Duration::seconds(seconds * 2);
        let hash = digest(key);
        let bucket = chrono::Utc::now().timestamp() / seconds;
        let row=c.query_opt("INSERT INTO rate_windows(key_hash,bucket,used,expires_at) VALUES($1,$2,1,$4) ON CONFLICT(key_hash,bucket) DO UPDATE SET used=rate_windows.used+1 WHERE rate_windows.used<$3 RETURNING used",&[&hash,&bucket,&limit,&expiry]).await?;
        if row.is_none() {
            return Err(BackendError::RateLimited);
        }
        Ok(())
    }
}
pub async fn guard(State(state): State<AppState>, mut req: Request, next: Next) -> Response {
    let path = req.uri().path().to_owned();
    if path == "/health" {
        return next.run(req).await;
    }
    // Never trust client-supplied forwarded addresses. Direct TLS and loopback reverse-proxy only.
    if req.headers().contains_key("x-forwarded-for") || req.headers().contains_key("forwarded") {
        return BackendError::Forbidden.into_response();
    }
    if let Some(origin) = req.headers().get("origin") {
        let allowed = std::env::var("ALLOWED_ORIGIN").unwrap_or_default();
        if allowed.is_empty() || origin.to_str().ok() != Some(&allowed) {
            return BackendError::Forbidden.into_response();
        }
    }
    let peer = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .map(|s| s.0.ip());
    let mut source = peer.map(|ip| ip.to_string()).unwrap_or_else(|| "in-process".into());
    if path=="/v1/auth/register" || path.starts_with("/v1/auth/email/") || path.starts_with("/v1/auth/phone/") || path.starts_with("/v1/account/phone/") {
        let mut client = peer.unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
        // The loopback Nginx upstream overwrites this header with its socket peer.
        if peer.is_some_and(|ip| ip.is_loopback())
            && state.config.host.parse::<IpAddr>().is_ok_and(|ip| ip.is_loopback())
        {
            if let Some(ip) = req.headers().get("x-zsverse-client-ip")
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.parse::<IpAddr>().ok())
            {
                client = ip;
            }
        }
        req.extensions_mut().insert(PhoneClientIp(client));
        source=client.to_string();
    }
    let (class, limit) = if path.starts_with("/v1/auth/") {
        ("auth", 30)
    } else if path.contains("callback") {
        ("callback", 120)
    } else if path == "/v1/tasks" && req.method() == "POST" {
        ("tasks", 60)
    } else if path.starts_with("/v1/admin/") {
        ("admin", 120)
    } else {
        ("read", 600)
    };
    if let Err(e) = state
        .db
        .rate_limit(&format!("source:{source}:{class}"), limit, 60)
        .await
    {
        return e.into_response();
    }
    if let Ok(token) = crate::api::bearer(req.headers()) {
        if let Ok(user) = state.db.authenticate(&token).await {
            if let Err(e) = state
                .db
                .rate_limit(&format!("user:{}:{class}", user.id), limit, 60)
                .await
            {
                return e.into_response();
            }
        }
    }
    match tokio::time::timeout(std::time::Duration::from_secs(30), next.run(req)).await {
        Ok(mut response) => {
            response.headers_mut().insert(
                "x-content-type-options",
                HeaderValue::from_static("nosniff"),
            );
            response
                .headers_mut()
                .insert("cache-control", HeaderValue::from_static("no-store"));
            response
                .headers_mut()
                .insert("referrer-policy", HeaderValue::from_static("no-referrer"));
            response
        }
        Err(_) => (
            StatusCode::GATEWAY_TIMEOUT,
            "request timeout; query existing business ID before resubmitting",
        )
            .into_response(),
    }
}
pub async fn ready(
    State(state): State<AppState>,
) -> Result<axum::Json<serde_json::Value>, BackendError> {
    state
        .db
        .connection()
        .await?
        .simple_query("SELECT 1")
        .await?;
    Ok(axum::Json(
        serde_json::json!({"status":"ready","pool":state.db.pool_status(),"provider":state.provider.name(),"capabilities":state.provider.readiness().await?}),
    ))
}
