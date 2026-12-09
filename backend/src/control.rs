//! The private listener owns its credentials, routes, and session tokens.
mod reports;

use crate::{db::digest, db::Db, error::BackendError};
use argon2::{Argon2, PasswordHash, PasswordVerifier};
use axum::{
    extract::{ConnectInfo, DefaultBodyLimit, Request, State},
    http::{header, HeaderMap, HeaderValue, Method, StatusCode},
    middleware::{self, Next},
    response::{Html, IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use hmac::{Hmac, Mac};
use rand::{rngs::OsRng, RngCore};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::Sha256;
use std::{
    net::SocketAddr,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::Mutex;
use uuid::Uuid;

const SESSION_TTL: Duration = Duration::from_secs(1800);
const LOGIN_ATTEMPTS: i32 = 5;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Credentials {
    owner_id: Uuid,
    password_hash: String,
    totp_secret: String,
}

impl Credentials {
    pub fn load(path: &std::path::Path) -> Result<Self, BackendError> {
        let error = || BackendError::Config("invalid private control credentials".into());
        let metadata = std::fs::symlink_metadata(path).map_err(|_| error())?;
        if !metadata.is_file() || metadata.len() > 4096 {
            return Err(error());
        }
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            if metadata.permissions().mode() & 0o077 != 0 {
                return Err(error());
            }
        }
        let bytes = std::fs::read(path).map_err(|_| error())?;
        let credentials: Self = serde_json::from_slice(&bytes).map_err(|_| error())?;
        let hash = PasswordHash::new(&credentials.password_hash).map_err(|_| error())?;
        if hash.algorithm.as_str() != "argon2id"
            || hash.salt.is_none()
            || hash.hash.is_none()
            || decode_totp(&credentials.totp_secret).is_none()
        {
            return Err(error());
        }
        Ok(credentials)
    }
}

#[derive(Clone)]
pub struct ControlState {
    db: Db,
    credentials: Arc<Credentials>,
    secret: Arc<[u8]>,
    session: Arc<Mutex<Option<Session>>>,
    host: String,
    origin: String,
    production: bool,
    started: Instant,
}

struct Session {
    hash: String,
    expires: Instant,
}

pub fn router(
    db: Db,
    credentials: Credentials,
    port: u16,
    production: bool,
) -> Result<Router, BackendError> {
    let secret = decode_totp(&credentials.totp_secret)
        .ok_or_else(|| BackendError::Config("invalid control TOTP secret".into()))?;
    let state = ControlState {
        db,
        credentials: Arc::new(credentials),
        secret: secret.into(),
        session: Arc::new(Mutex::new(None)),
        host: format!("127.0.0.1:{port}"),
        origin: format!("http://127.0.0.1:{port}"),
        production,
        started: Instant::now(),
    };
    Ok(Router::new()
        .route(
            "/",
            get(|| async { Html(include_str!("control/index.html")) }),
        )
        .route(
            "/control.css",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/css; charset=utf-8")],
                    include_str!("control/control.css"),
                )
            }),
        )
        .route(
            "/control.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript; charset=utf-8")],
                    include_str!("control/control.js"),
                )
            }),
        )
        .route(
            "/control-brand.css",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/css; charset=utf-8")],
                    include_str!("../../智枢万象ZSVerse.v1/public/brand/tokens.css"),
                )
            }),
        )
        .route(
            "/control-brand.png",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "image/png")],
                    include_bytes!("../../智枢万象ZSVerse.v1/public/brand/logo/mark.png").as_slice(),
                )
            }),
        )
        .route(
            "/control-favicon.ico",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "image/x-icon")],
                    include_bytes!("../../智枢万象ZSVerse.v1/public/brand/favicon/favicon.ico").as_slice(),
                )
            }),
        )
        .route("/control-api/login", post(login))
        .route("/control-api/logout", post(logout))
        .route("/control-api/report/{section}", get(reports::report))
        .route(
            "/control-api/providers/{operation}",
            post(reports::set_provider_enabled),
        )
        .layer(DefaultBodyLimit::max(4096))
        .layer(middleware::from_fn_with_state(state.clone(), guard))
        .with_state(state))
}

async fn guard(State(state): State<ControlState>, req: Request, next: Next) -> Response {
    let local = req
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .is_some_and(|source| source.0.ip().is_loopback());
    let headers = req.headers();
    let origin = headers
        .get(header::ORIGIN)
        .and_then(|value| value.to_str().ok());
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok());
    let foreign_site = headers
        .get("sec-fetch-site")
        .is_some_and(|value| value != "same-origin" && value != "none");
    if !local
        || host != Some(state.host.as_str())
        || foreign_site
        || headers.contains_key("forwarded")
        || headers.contains_key("x-forwarded-for")
        || headers.contains_key("x-forwarded-host")
        || headers.contains_key("x-forwarded-proto")
        || origin.is_some_and(|value| value != state.origin)
        || (req.method() == Method::POST && origin != Some(state.origin.as_str()))
    {
        return StatusCode::NOT_FOUND.into_response();
    }
    let response = tokio::time::timeout(Duration::from_secs(15), next.run(req)).await;
    let mut response = response.unwrap_or_else(|_| StatusCode::GATEWAY_TIMEOUT.into_response());
    let headers = response.headers_mut();
    for (name, value) in [
        ("cache-control", "no-store"),
        ("x-content-type-options", "nosniff"),
        ("x-frame-options", "DENY"),
        ("referrer-policy", "no-referrer"),
        ("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"),
    ] {
        headers.insert(name, HeaderValue::from_static(value));
    }
    response
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Login {
    password: String,
    code: String,
}

async fn login(
    State(state): State<ControlState>,
    Json(input): Json<Login>,
) -> Result<Json<Value>, BackendError> {
    state
        .db
        .rate_limit("zhishuverse-control-login", LOGIN_ATTEMPTS, 300)
        .await?;
    let now_step = chrono::Utc::now().timestamp().div_euclid(30);
    let step =
        match_totp(&state.secret, &input.code, now_step).ok_or(BackendError::Unauthorized)?;
    if !(12..=256).contains(&input.password.len()) {
        return Err(BackendError::Unauthorized);
    }
    let credentials = state.credentials.clone();
    let password_valid = tokio::task::spawn_blocking(move || {
        PasswordHash::new(&credentials.password_hash)
            .ok()
            .is_some_and(|hash| {
                Argon2::default()
                    .verify_password(input.password.as_bytes(), &hash)
                    .is_ok()
            })
    })
    .await
    .map_err(|_| BackendError::Internal)?;
    if !password_valid {
        return Err(BackendError::Unauthorized);
    }
    state.consume_code(step).await?;
    let mut raw = [0_u8; 32];
    OsRng.fill_bytes(&mut raw);
    let token = format!("ctrl_{}", hex::encode(raw));
    *state.session.lock().await = Some(Session {
        hash: digest(&token),
        expires: Instant::now() + SESSION_TTL,
    });
    Ok(Json(
        json!({"token":token,"expiresInSeconds":SESSION_TTL.as_secs()}),
    ))
}

async fn logout(
    State(state): State<ControlState>,
    headers: HeaderMap,
) -> Result<StatusCode, BackendError> {
    let mut session = state.session.lock().await;
    check_session(session.as_ref(), &headers)?;
    *session = None;
    Ok(StatusCode::NO_CONTENT)
}

fn check_session(session: Option<&Session>, headers: &HeaderMap) -> Result<(), BackendError> {
    let token = headers
        .get(header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .filter(|token| token.len() == 69 && token.starts_with("ctrl_"))
        .ok_or(BackendError::Unauthorized)?;
    let session = session
        .filter(|value| value.expires > Instant::now())
        .ok_or(BackendError::Unauthorized)?;
    if !constant_time_eq(digest(token).as_bytes(), session.hash.as_bytes()) {
        return Err(BackendError::Unauthorized);
    }
    Ok(())
}

impl ControlState {
    async fn require_owner(&self, headers: &HeaderMap) -> Result<Uuid, BackendError> {
        {
            let session = self.session.lock().await;
            check_session(session.as_ref(), headers)?;
        }
        let owner = self.credentials.owner_id;
        let conn = self.db.connection().await?;
        if conn.query_opt("SELECT id FROM users WHERE id=$1 AND role='admin' AND status='active' AND NOT must_change_password", &[&owner]).await?.is_none() {
            return Err(BackendError::Forbidden);
        }
        Ok(owner)
    }

    async fn consume_code(&self, step: i64) -> Result<(), BackendError> {
        let owner = self.credentials.owner_id;
        let step = step.to_string();
        let mut conn = self.db.connection().await?;
        let tx = conn.transaction().await?;
        tx.query_one("SELECT pg_advisory_xact_lock(114003)", &[])
            .await?;
        if tx.query_opt("SELECT id FROM users WHERE id=$1 AND role='admin' AND status='active' AND NOT must_change_password", &[&owner]).await?.is_none() {
            return Err(BackendError::Unauthorized);
        }
        if tx.query_opt("SELECT id FROM operation_audit WHERE actor=$1 AND action='control_login' AND entity=$2 LIMIT 1", &[&owner, &step]).await?.is_some() {
            return Err(BackendError::Unauthorized);
        }
        crate::admin::audit(
            &tx,
            Some(owner),
            "control_login",
            &step,
            None,
            None,
            "private console MFA accepted",
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}

fn decode_totp(text: &str) -> Option<Vec<u8>> {
    // RFC 4648 Base32, unpadded. A 256-bit secret is encoded as 52 symbols.
    if text.len() != 52 {
        return None;
    }
    let mut accumulator = 0_u16;
    let mut bits = 0;
    let mut bytes = Vec::with_capacity(32);
    for byte in text.bytes() {
        let value = match byte {
            b'A'..=b'Z' => byte - b'A',
            b'2'..=b'7' => byte - b'2' + 26,
            _ => return None,
        };
        accumulator = (accumulator << 5) | u16::from(value);
        bits += 5;
        if bits >= 8 {
            bits -= 8;
            bytes.push((accumulator >> bits) as u8);
            accumulator &= (1 << bits) - 1;
        }
    }
    (bytes.len() == 32 && accumulator == 0).then_some(bytes)
}

fn totp(secret: &[u8], step: i64) -> u32 {
    let mut mac = Hmac::<Sha256>::new_from_slice(secret).expect("HMAC accepts any key length");
    mac.update(&step.to_be_bytes());
    let output = mac.finalize().into_bytes();
    let offset = usize::from(output[31] & 15);
    let value = u32::from_be_bytes(output[offset..offset + 4].try_into().unwrap());
    (value & 0x7fff_ffff) % 1_000_000
}

fn match_totp(secret: &[u8], code: &str, now_step: i64) -> Option<i64> {
    if code.len() != 6 || !code.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    [now_step, now_step - 1, now_step + 1]
        .into_iter()
        .find(|step| {
            constant_time_eq(
                format!("{:06}", totp(secret, *step)).as_bytes(),
                code.as_bytes(),
            )
        })
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    if left.len() != right.len() {
        return false;
    }
    let mut mac = Hmac::<Sha256>::new_from_slice(right).expect("HMAC accepts any key length");
    mac.update(b"private-console-compare");
    let expected = mac.finalize().into_bytes();
    let mut candidate = Hmac::<Sha256>::new_from_slice(left).expect("HMAC accepts any key length");
    candidate.update(b"private-console-compare");
    candidate.verify_slice(&expected).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc6238_sha256_vectors_truncated_to_six_digits() {
        let secret = b"12345678901234567890123456789012";
        assert_eq!(totp(secret, 59 / 30), 119246);
        assert_eq!(totp(secret, 1_111_111_109 / 30), 84_774);
        assert_eq!(totp(secret, 1_234_567_890 / 30), 819424);
        assert_eq!(match_totp(secret, "119246", 2), Some(1));
        assert_eq!(match_totp(secret, "119246", 3), None);
        assert_eq!(decode_totp(&"A".repeat(52)).unwrap(), vec![0; 32]);
        assert!(decode_totp(&format!("{}B", "A".repeat(51))).is_none());
    }

    #[test]
    fn rejects_public_sessions_and_expired_private_sessions() {
        let token = format!("ctrl_{}", "0".repeat(64));
        let mut headers = HeaderMap::new();
        let mut session = Session {
            hash: digest(&token),
            expires: Instant::now() + SESSION_TTL,
        };
        headers.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Bearer regular-account-session"),
        );
        assert!(check_session(Some(&session), &headers).is_err());
        headers.insert(
            header::AUTHORIZATION,
            format!("Bearer {token}").parse().unwrap(),
        );
        assert!(check_session(Some(&session), &headers).is_ok());
        session.expires = Instant::now();
        assert!(check_session(Some(&session), &headers).is_err());
    }

    #[tokio::test]
    #[ignore = "requires an explicitly isolated PostgreSQL test database"]
    async fn postgres_auth_privacy_and_money_provenance() {
        use argon2::{password_hash::SaltString, PasswordHasher};
        use axum::body::Body;
        use http_body_util::BodyExt;
        use tower::ServiceExt;

        let url = std::env::var("TEST_DATABASE_URL").expect("explicit test database");
        let db = Db::connect(&url).await.unwrap();
        db.migrate().await.unwrap();
        let email = format!("control-{}@example.invalid", Uuid::new_v4());
        let public_password = Uuid::new_v4().to_string();
        let owner = db.register(&email, &public_password).await.unwrap();
        let password = Uuid::new_v4().to_string();
        let password_hash = Argon2::default()
            .hash_password(password.as_bytes(), &SaltString::generate(&mut OsRng))
            .unwrap()
            .to_string();
        let secret = "A".repeat(52);
        let code = format!(
            "{:06}",
            totp(&[0; 32], chrono::Utc::now().timestamp().div_euclid(30))
        );
        let port = 8899;
        let app = router(
            db.clone(),
            Credentials {
                owner_id: owner.id,
                password_hash,
                totp_secret: secret,
            },
            port,
            false,
        )
        .unwrap();
        let host = "127.0.0.1:8899";
        let origin = "http://127.0.0.1:8899";
        let request =
            |uri: &str, method: &str, host: &str, origin: &str, token: &str, body: Value| {
                axum::http::Request::builder()
                    .uri(uri)
                    .method(method)
                    .header(header::HOST, host)
                    .header(header::ORIGIN, origin)
                    .header(header::CONTENT_TYPE, "application/json")
                    .header(header::AUTHORIZATION, format!("Bearer {token}"))
                    .extension(ConnectInfo(
                        "127.0.0.1:50777".parse::<SocketAddr>().unwrap(),
                    ))
                    .body(Body::from(body.to_string()))
                    .unwrap()
            };
        let make_login = |origin: &str, password: &str| {
            request(
                "/control-api/login",
                "POST",
                host,
                origin,
                "",
                json!({"password":password,"code":code}),
            )
        };
        assert_eq!(
            app.clone()
                .oneshot(make_login("https://public.example.invalid", &password))
                .await
                .unwrap()
                .status(),
            StatusCode::NOT_FOUND
        );
        assert_eq!(
            app.clone()
                .oneshot(make_login(origin, &password))
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        let c = db.connection().await.unwrap();
        c.execute("UPDATE users SET role='admin' WHERE id=$1", &[&owner.id])
            .await
            .unwrap();
        let order = Uuid::new_v4();
        c.execute("INSERT INTO recharge_orders(id,user_id,sku_version,state,amount_minor,currency,payment_method,paid_at) VALUES($1,$2,'control-fixture','paid',100000,'CNY','mock_alipay',now())", &[&order,&owner.id]).await.unwrap();
        let gateway = Uuid::new_v4();
        let trade = format!("fixture-{gateway}");
        c.execute("INSERT INTO gateway_transactions(id,order_id,channel,merchant,app_id,currency,amount,state,remote_id) VALUES($1,$2,'alipay','fixture','fixture','CNY',100000,'paid',$3)", &[&gateway,&order,&trade]).await.unwrap();
        // Even a production-marked event in the isolated test database is excluded.
        c.execute("INSERT INTO gateway_events(id,transaction_id,payload_hash,kind) VALUES($1,$2,'test','production_paid_verified')", &[&Uuid::new_v4().to_string(),&gateway]).await.unwrap();
        drop(c);
        assert_eq!(
            app.clone()
                .oneshot(make_login(origin, &public_password))
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        let signed_in = app
            .clone()
            .oneshot(make_login(origin, &password))
            .await
            .unwrap();
        assert_eq!(signed_in.status(), StatusCode::OK);
        let body: Value =
            serde_json::from_slice(&signed_in.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        let token = body["token"].as_str().unwrap();
        assert_eq!(
            app.clone()
                .oneshot(make_login(origin, &password))
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        for section in [
            "overview", "orders", "users", "ledger", "usage", "models", "trends", "payments",
            "audit", "system",
        ] {
            let path = format!("/control-api/report/{section}?user={}", owner.id);
            let response = app
                .clone()
                .oneshot(request(&path, "GET", host, origin, token, Value::Null))
                .await
                .unwrap();
            assert_eq!(response.status(), StatusCode::OK, "{section}");
            let payload = response.into_body().collect().await.unwrap().to_bytes();
            let payload = std::str::from_utf8(&payload).unwrap();
            assert!(!payload.contains(&email), "report exposed email");
            let data: Value = serde_json::from_str(payload).unwrap();
            if section == "overview" {
                assert_eq!(data["revenueAvailable"], false);
                assert_eq!(data["allMinor"], Value::Null);
            }
            if section == "orders" {
                assert_eq!(
                    data["entries"].as_array().unwrap()[0]["gatewayTransactions"][0]["tradeId"],
                    trade.as_str()
                );
            }
        }
        let endpoint = "/control-api/report/overview";
        assert_eq!(
            app.clone()
                .oneshot(request(
                    endpoint,
                    "GET",
                    host,
                    origin,
                    "public-account-token",
                    Value::Null
                ))
                .await
                .unwrap()
                .status(),
            StatusCode::UNAUTHORIZED
        );
        assert_eq!(
            app.clone()
                .oneshot(request(
                    endpoint,
                    "GET",
                    "official.example.invalid",
                    origin,
                    token,
                    Value::Null
                ))
                .await
                .unwrap()
                .status(),
            StatusCode::NOT_FOUND
        );
        let c = db.connection().await.unwrap();
        c.execute("UPDATE users SET role='user' WHERE id=$1", &[&owner.id])
            .await
            .unwrap();
        assert_eq!(
            app.oneshot(request(endpoint, "GET", host, origin, token, Value::Null))
                .await
                .unwrap()
                .status(),
            StatusCode::FORBIDDEN
        );
    }
}
