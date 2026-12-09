use crate::{
    api::{bearer, current_user},
    db::{digest, verify_password, Db},
    domain::{SessionView, UserView},
    error::BackendError,
    gateway::GatewayKeys,
    gateway_transport::{alipay_fields, alipay_nowpay_charge_query},
    AppState,
};
use axum::{
    extract::{Query, State},
    http::HeaderMap,
    response::{Html, IntoResponse, Response},
    Json,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{Duration, Utc};
use rand::{rngs::OsRng, RngCore};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::BTreeMap, path::Path};
use uuid::Uuid;

const CALLBACK: &str = "https://zhishuverse.cn/v1/auth/alipay/callback";
const AUTHORIZE: &str = "https://openauth.alipay.com/oauth2/publicAppAuthorize.htm";
const API: &str = "https://openapi.alipay.com/gateway.do";
const KEY_ID: &str = "alipay";

fn unavailable() -> BackendError {
    BackendError::ProviderUnavailable("Alipay OAuth or API unavailable".into())
}

fn read_key(path: &Path, label: &str) -> Result<String, BackendError> {
    let meta = std::fs::symlink_metadata(path).map_err(|_| unavailable())?;
    if !path.is_absolute() || !meta.is_file() || meta.len() > 8192 {
        return Err(unavailable());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if label == "PRIVATE KEY" && meta.permissions().mode() & 0o077 != 0 {
            return Err(unavailable());
        }
    }
    let raw = std::fs::read_to_string(path).map_err(|_| unavailable())?;
    let raw = raw.trim();
    if raw.starts_with("-----BEGIN ") {
        return Ok(raw.to_owned());
    }
    let der: String = raw.chars().filter(|ch| !ch.is_ascii_whitespace()).collect();
    STANDARD.decode(&der).map_err(|_| unavailable())?;
    let pem = der
        .as_bytes()
        .chunks(64)
        .map(|row| std::str::from_utf8(row).expect("validated base64"))
        .collect::<Vec<_>>()
        .join("\n");
    Ok(format!(
        "-----BEGIN {label}-----\n{pem}\n-----END {label}-----\n"
    ))
}

pub fn keys_from_files(
    app_id: &str,
    private: &Path,
    platform: &Path,
) -> Result<GatewayKeys, BackendError> {
    if app_id.len() != 16 || !app_id.bytes().all(|b| b.is_ascii_digit()) {
        return Err(unavailable());
    }
    GatewayKeys::from_pem(
        // The OAuth and catalog transports do not use a seller identity.
        app_id.into(),
        app_id.into(),
        &read_key(private, "PRIVATE KEY")?,
        BTreeMap::from([(KEY_ID.into(), read_key(platform, "PUBLIC KEY")?)]),
        [0; 32],
    )
}

fn enabled(state: &AppState) -> bool {
    state.config.environment == "production"
        && std::env::var("ALIPAY_OAUTH_ENABLED").as_deref() == Ok("true")
}

fn keys(state: &AppState) -> Result<GatewayKeys, BackendError> {
    if !enabled(state) {
        return Err(unavailable());
    }
    keys_from_files(
        &std::env::var("ALIPAY_OAUTH_APP_ID").map_err(|_| unavailable())?,
        Path::new(&std::env::var_os("ALIPAY_OAUTH_PRIVATE_KEY_FILE").ok_or_else(unavailable)?),
        Path::new(&std::env::var_os("ALIPAY_OAUTH_PLATFORM_KEY_FILE").ok_or_else(unavailable)?),
    )
}

pub(crate) async fn signed_call(
    keys: &GatewayKeys,
    fields: &BTreeMap<String, String>,
    response_key: &str,
) -> Result<Value, BackendError> {
    let mut response = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(12))
        .build()
        .map_err(|_| unavailable())?
        .post(API)
        .form(fields)
        .send()
        .await
        .map_err(|_| unavailable())?;
    if !response.status().is_success() {
        return Err(unavailable());
    }
    let mut raw = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| unavailable())? {
        if raw.len().saturating_add(chunk.len()) > 256 * 1024 {
            return Err(unavailable());
        }
        raw.extend_from_slice(&chunk);
    }
    keys.alipay_response(KEY_ID, &raw, response_key)
        .map_err(|_| unavailable())
}

pub async fn query_nowpay_catalog(
    keys: &GatewayKeys,
    product: &str,
) -> Result<Value, BackendError> {
    signed_call(
        keys,
        &alipay_nowpay_charge_query(keys, product)?,
        "alipay_aipay_nowpaydirect_charge_query_response",
    )
    .await
}

pub fn verify_nowpay_catalog_response(
    keys: &GatewayKeys,
    raw: &[u8],
) -> Result<Value, BackendError> {
    keys.alipay_response(
        KEY_ID,
        raw,
        "alipay_aipay_nowpaydirect_charge_query_response",
    )
}

fn authorization_url(app_id: &str, state: &str) -> String {
    let mut url = reqwest::Url::parse(AUTHORIZE).expect("constant HTTPS authorization URL");
    url.query_pairs_mut()
        .append_pair("app_id", app_id)
        .append_pair("scope", "auth_base")
        .append_pair("redirect_uri", CALLBACK)
        .append_pair("state", state);
    url.into()
}

fn random_secret() -> String {
    let mut raw = [0u8; 32];
    OsRng.fill_bytes(&mut raw);
    hex::encode(raw)
}

fn is_secret(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

pub async fn status(State(state): State<AppState>) -> Json<Value> {
    Json(json!({"enabled": enabled(&state)}))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Start {
    #[serde(default)]
    bind: bool,
    #[serde(default)]
    desktop: bool,
    password: Option<String>,
}

pub async fn start(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<Start>,
) -> Result<Json<Value>, BackendError> {
    let keys = keys(&s)?;
    let (user, session_hash) = if input.bind {
        let user = current_user(&s, &headers).await?;
        if user.role != "user" {
            return Err(BackendError::Forbidden);
        }
        s.db.rate_limit(&format!("alipay-bind:{}", user.id), 5, 300)
            .await?;
        let token = digest(&bearer(&headers)?);
        let password = input
            .password
            .as_deref()
            .filter(|p| p.len() <= 200)
            .ok_or(BackendError::Unauthorized)?;
        let db = s.db.connection().await?;
        let row = db
            .query_one("SELECT password_hash FROM users WHERE id=$1", &[&user.id])
            .await?;
        if !verify_password(password, row.get(0))? {
            return Err(BackendError::Unauthorized);
        }
        (Some(user.id), Some(token))
    } else {
        (None, None)
    };
    let state = random_secret();
    let verifier = random_secret();
    let db = s.db.connection().await?;
    db.execute(
        "DELETE FROM alipay_oauth_attempts WHERE expires_at < now()",
        &[],
    )
    .await?;
    db.execute(
        "INSERT INTO alipay_oauth_attempts(state_hash,verifier_hash,app_id,expires_at,binding_user,binding_session_hash,desktop)
         VALUES($1,$2,$3,now()+interval '10 minutes',$4,$5,$6)",
        &[&digest(&state), &digest(&verifier), &keys.app_id, &user, &session_hash, &input.desktop],
    ).await?;
    Ok(Json(
        json!({"state":state,"verifier":verifier,"url":authorization_url(&keys.app_id,&state)}),
    ))
}

#[derive(Deserialize)]
pub struct Callback {
    state: String,
    auth_code: Option<String>,
    app_id: Option<String>,
}

pub async fn callback(
    State(s): State<AppState>,
    Query(input): Query<Callback>,
) -> Result<Response, BackendError> {
    let keys = keys(&s)?;
    if !is_secret(&input.state) || input.app_id.as_deref().is_some_and(|id| id != keys.app_id) {
        return Err(BackendError::Unauthorized);
    }
    let id = digest(&input.state);
    let db = s.db.connection().await?;
    let row = db.query_opt(
        "UPDATE alipay_oauth_attempts SET claimed=true WHERE state_hash=$1 AND app_id=$2 AND expires_at>now() AND NOT claimed
         RETURNING desktop",
        &[&id,&keys.app_id],
    ).await?.ok_or(BackendError::Unauthorized)?;
    let desktop: bool = row.get(0);
    drop(db);

    let subject = match input
        .auth_code
        .filter(|code| !code.is_empty() && code.len() <= 512 && !code.chars().any(char::is_control))
    {
        Some(code) => exchange_code(&keys, code).await.ok(),
        None => None,
    };
    let db = s.db.connection().await?;
    db.execute(
        "UPDATE alipay_oauth_attempts SET subject_hash=$2,failed=$3 WHERE state_hash=$1",
        &[&id, &subject, &subject.is_none()],
    )
    .await?;
    let client = if desktop {
        "Windows 应用"
    } else {
        "原浏览器标签页"
    };
    let status = if subject.is_some() {
        "支付宝已授权"
    } else {
        "支付宝授权未完成"
    };
    Ok(Html(format!("<!doctype html><html lang=\"zh-CN\"><meta charset=\"utf-8\"><title>智枢万象 ZSVerse</title><p>{status}。请返回{client}继续。</p></html>")).into_response())
}

async fn exchange_code(keys: &GatewayKeys, code: String) -> Result<String, BackendError> {
    let fields = alipay_fields(
        keys,
        "alipay.system.oauth.token",
        None,
        [("grant_type", "authorization_code".into()), ("code", code)],
    );
    let response = signed_call(keys, &fields, "alipay_system_oauth_token_response").await?;
    if response.get("code").is_some_and(|code| code != "10000") {
        return Err(unavailable());
    }
    let subject = response["open_id"]
        .as_str()
        .filter(|id| !id.is_empty() && id.len() <= 256)
        .ok_or_else(unavailable)?;
    Ok(digest(&format!("alipay:{}:{subject}", keys.app_id)))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Finish {
    state: String,
    verifier: String,
}

pub async fn finish(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<Finish>,
) -> Result<Json<Value>, BackendError> {
    let keys = keys(&s)?;
    if !is_secret(&input.state) || !is_secret(&input.verifier) {
        return Err(BackendError::Unauthorized);
    }
    let token_hash = bearer(&headers).ok().map(|token| digest(&token));
    s.db.finish_alipay(
        &keys.app_id,
        &digest(&input.state),
        &digest(&input.verifier),
        token_hash.as_deref(),
        s.config.session_ttl_hours,
    )
    .await
    .map(Json)
}

impl Db {
    async fn finish_alipay(
        &self,
        app_id: &str,
        state_hash: &str,
        verifier_hash: &str,
        session_hash: Option<&str>,
        ttl: i64,
    ) -> Result<Value, BackendError> {
        let mut db = self.connection().await?;
        let tx = db.transaction().await?;
        let attempt = tx.query_opt(
            "SELECT subject_hash,failed,binding_user,binding_session_hash FROM alipay_oauth_attempts
             WHERE state_hash=$1 AND verifier_hash=$2 AND app_id=$3 AND expires_at>now() FOR UPDATE",
            &[&state_hash,&verifier_hash,&app_id],
        ).await?.ok_or(BackendError::Unauthorized)?;
        let binding_user: Option<Uuid> = attempt.get(2);
        let binding_session: Option<String> = attempt.get(3);
        if binding_session.as_deref() != session_hash {
            return Err(BackendError::Unauthorized);
        }
        let result: Option<String> = attempt.get(0);
        if result.is_none() && !attempt.get::<_, bool>(1) {
            return Ok(json!({"status":"pending"}));
        }
        tx.execute(
            "DELETE FROM alipay_oauth_attempts WHERE state_hash=$1",
            &[&state_hash],
        )
        .await?;
        let Some(subject) = result else {
            tx.commit().await?;
            return Ok(json!({"status":"failed"}));
        };
        if let Some(user) = binding_user {
            if tx.query_opt(
                "SELECT u.id FROM users u JOIN sessions s ON s.user_id=u.id
                 WHERE u.id=$1 AND u.role='user' AND u.status='active' AND NOT u.must_change_password
                 AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>now() FOR UPDATE OF u,s",
                &[&user,&binding_session],
            ).await?.is_none() {
                tx.commit().await?;
                return Err(BackendError::Unauthorized);
            }
            tx.execute(
                "INSERT INTO alipay_oauth_identities(app_id,subject_hash,user_id) VALUES($1,$2,$3)
                ON CONFLICT DO NOTHING",
                &[&app_id, &subject, &user],
            )
            .await?;
            let same = tx
                .query_opt(
                    "SELECT user_id FROM alipay_oauth_identities
                WHERE app_id=$1 AND subject_hash=$2 AND user_id=$3",
                    &[&app_id, &subject, &user],
                )
                .await?
                .is_some();
            tx.commit().await?;
            if !same {
                return Err(BackendError::Conflict(
                    "Alipay account or ZSVerse account is already bound".into(),
                ));
            }
            return Ok(json!({"status":"bound"}));
        }
        let found = tx.query_opt(
            "SELECT u.id,u.email,u.role,u.display_name FROM alipay_oauth_identities a JOIN users u ON a.user_id=u.id
             WHERE a.app_id=$1 AND a.subject_hash=$2 AND u.status='active' AND u.role='user'
             AND NOT u.must_change_password FOR UPDATE OF u",
            &[&app_id,&subject],
        ).await?;
        let Some(row) = found else {
            tx.commit().await?;
            return Ok(json!({"status":"unlinked"}));
        };
        let user = UserView {
            id: row.get(0),
            email: row.get(1),
            role: row.get(2),
            display_name: row.get(3),
            must_change_password: false,
        };
        let token = Uuid::new_v4().to_string();
        let expires = Utc::now() + Duration::hours(ttl);
        tx.execute(
            "INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)",
            &[&digest(&token), &user.id, &expires],
        )
        .await?;
        tx.commit().await?;
        Ok(json!({"status":"signed_in","session":SessionView{token,user}}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authorization_is_bound_to_the_official_callback() {
        let secret = random_secret();
        assert!(is_secret(&secret));
        assert_ne!(secret, random_secret());
        let url = reqwest::Url::parse(&authorization_url("2021000000000000", &secret)).unwrap();
        let fields = url.query_pairs().into_owned().collect::<BTreeMap<_, _>>();
        assert_eq!(url.host_str(), Some("openauth.alipay.com"));
        assert_eq!(fields["redirect_uri"], CALLBACK);
        assert_eq!(fields["state"], secret);
        assert_eq!(fields["scope"], "auth_base");
        assert_eq!(fields["app_id"], "2021000000000000");
        assert!(!fields.contains_key("verifier"));
    }

    #[tokio::test]
    #[ignore = "requires marked local PostgreSQL test database"]
    async fn alipay_oauth_binding_login_and_single_use() {
        let url = std::env::var("TEST_DATABASE_URL").expect("isolated test configuration");
        let db = Db::connect(&url).await.unwrap();
        db.migrate().await.unwrap();
        db.migrate().await.unwrap();
        let app = "2021000000000000";
        let subject = digest(&random_secret());
        let user = db
            .register(
                &format!("oauth-{}@example.test", Uuid::new_v4().simple()),
                "isolated-oauth-test-password",
            )
            .await
            .unwrap();
        let other = db
            .register(
                &format!("oauth-{}@example.test", Uuid::new_v4().simple()),
                "isolated-oauth-test-password",
            )
            .await
            .unwrap();
        let client = db.connection().await.unwrap();
        for id in [user.id, other.id] {
            client.execute("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,now()+interval '1 hour')",
                &[&id.to_string(),&id]).await.unwrap();
        }
        async fn attempt(db: &Db, app: &str, subject: Option<&str>, owner: Option<Uuid>) -> String {
            let id = random_secret();
            let session = owner.map(|u| u.to_string());
            db.connection().await.unwrap().execute(
                "INSERT INTO alipay_oauth_attempts(state_hash,verifier_hash,app_id,expires_at,binding_user,binding_session_hash,desktop,subject_hash)
                 VALUES($1,'verifier',$2,now()+interval '5 minutes',$3,$4,false,$5)",
                &[&id,&app,&owner,&session,&subject]).await.unwrap();
            id
        }
        let pending = attempt(&db, app, None, None).await;
        assert_eq!(
            db.finish_alipay(app, &pending, "verifier", None, 1)
                .await
                .unwrap()["status"],
            "pending"
        );
        assert!(matches!(
            db.finish_alipay(app, &pending, "wrong", None, 1).await,
            Err(BackendError::Unauthorized)
        ));
        assert!(matches!(
            db.finish_alipay("2021000000000000", &pending, "verifier", None, 1)
                .await,
            Err(BackendError::Unauthorized)
        ));
        let unlinked = attempt(&db, app, Some(&subject), None).await;
        assert_eq!(
            db.finish_alipay(app, &unlinked, "verifier", None, 1)
                .await
                .unwrap()["status"],
            "unlinked"
        );
        let session = user.id.to_string();
        for _ in 0..2 {
            let binding = attempt(&db, app, Some(&subject), Some(user.id)).await;
            assert!(matches!(
                db.finish_alipay(app, &binding, "verifier", None, 1).await,
                Err(BackendError::Unauthorized)
            ));
            assert_eq!(
                db.finish_alipay(app, &binding, "verifier", Some(&session), 1)
                    .await
                    .unwrap()["status"],
                "bound"
            );
        }
        let wrong_account = attempt(&db, app, Some(&subject), Some(other.id)).await;
        assert!(matches!(
            db.finish_alipay(
                app,
                &wrong_account,
                "verifier",
                Some(&other.id.to_string()),
                1
            )
            .await,
            Err(BackendError::Conflict(_))
        ));
        let other_alipay = attempt(&db, app, Some(&digest(&random_secret())), Some(user.id)).await;
        assert!(matches!(
            db.finish_alipay(app, &other_alipay, "verifier", Some(&session), 1)
                .await,
            Err(BackendError::Conflict(_))
        ));
        let login = attempt(&db, app, Some(&subject), None).await;
        let (first, second) = tokio::join!(
            db.finish_alipay(app, &login, "verifier", None, 1),
            db.finish_alipay(app, &login, "verifier", None, 1),
        );
        let result = match (first, second) {
            (Ok(result), Err(BackendError::Unauthorized))
            | (Err(BackendError::Unauthorized), Ok(result)) => result,
            _ => panic!("OAuth completion must be single-use"),
        };
        assert_eq!(result["status"], "signed_in");
        let token = result["session"]["token"].as_str().unwrap();
        assert_eq!(db.authenticate(token).await.unwrap().id, user.id);
        assert_eq!(db.balance(user.id).await.unwrap().available, 0);
        db.revoke_session(token).await.unwrap();
        client
            .execute(
                "UPDATE users SET status='closed' WHERE id=ANY($1)",
                &[&vec![user.id, other.id]],
            )
            .await
            .unwrap();
    }
}
