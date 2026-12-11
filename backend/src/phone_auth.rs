use crate::{
    api::{bearer, current_user, login_response, web_session_request},
    db::{digest, hash_password, validate_credentials, verify_password, Db},
    domain::{SessionView, UserView, REMEMBERED_SESSION_HOURS},
    error::BackendError,
    security::PhoneClientIp,
    sms::{Sms, SmsError},
    AppState,
};
use axum::{extract::State, http::HeaderMap, response::IntoResponse, Extension, Json};
use chrono::{Duration, Utc};
use rand::{rngs::OsRng, Rng};
use serde::Deserialize;
use serde_json::{json, Value};
use uuid::Uuid;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct StartInput {
    phone: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct FinishInput {
    challenge_id: Uuid,
    code: String,
    #[serde(default)]
    remember_me: bool,
    current_password: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RegistrationInput {
    challenge_id: Uuid,
    code: String,
    email: String,
    password: String,
    #[serde(default)]
    remember_me: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ResetInput {
    challenge_id: Uuid,
    code: String,
    password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UnbindInput {
    current_password: String,
}

#[derive(Clone,Copy)]
enum Intent {
    Bind(Uuid),
    Login,
    Register,
    Reset,
}

impl Intent {
    fn name(&self) -> &'static str {
        match self {
            Self::Bind(_) => "bind",
            Self::Login => "login",
            Self::Register => "register",
            Self::Reset => "reset",
        }
    }
}

pub async fn status(State(s): State<AppState>) -> Json<Value> {
    match configured_sender(&s) {
        Ok(_) => Json(json!({"enabled":true,"code":"sms_configured"})),
        Err(error) => Json(json!({"enabled":false,"code":error.code()})),
    }
}

fn configured_sender(s: &AppState) -> Result<Sms, SmsError> {
    if !matches!(s.config.environment.as_str(), "production" | "staging") {
        return Err(SmsError::Disabled);
    }
    Sms::configured()
}

pub async fn profile(
    State(s): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &headers).await?;
    let c = s.db.connection().await?;
    let row = c.query_opt("SELECT phone FROM account_phones WHERE user_id=$1", &[&user.id]).await?;
    Ok(Json(json!({"phone":row.map(|row| mask_phone(row.get(0)))})))
}

fn mask_phone(phone: &str) -> String {
    format!("{}****{}", &phone[3..6], &phone[10..])
}

fn normalize_phone(phone: &str) -> Result<String, BackendError> {
    let phone = phone.trim();
    let local = phone.strip_prefix("+86").unwrap_or(phone).as_bytes();
    if local.len() != 11 || local[0] != b'1' || !(b'3'..=b'9').contains(&local[1])
        || !local.iter().all(u8::is_ascii_digit)
    {
        return Err(BackendError::Invalid("invalid mainland mobile number".into()));
    }
    Ok(format!("+86{}",std::str::from_utf8(local).expect("validated ASCII digits")))
}

pub async fn start_login(
    State(s): State<AppState>,
    Extension(ip): Extension<PhoneClientIp>,
    Json(input): Json<StartInput>,
) -> Result<Json<Value>, BackendError> {
    start(&s, ip, &input.phone, Intent::Login).await
}

pub async fn start_bind(
    State(s): State<AppState>,
    headers: HeaderMap,
    Extension(ip): Extension<PhoneClientIp>,
    Json(input): Json<StartInput>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &headers).await?;
    if user.role != "user" { return Err(BackendError::Forbidden); }
    start(&s, ip, &input.phone, Intent::Bind(user.id)).await
}

pub async fn start_registration(
    State(s): State<AppState>,
    Extension(ip): Extension<PhoneClientIp>,
    Json(input): Json<StartInput>,
) -> Result<Json<Value>, BackendError> {
    start(&s, ip, &input.phone, Intent::Register).await
}

pub async fn start_reset(
    State(s): State<AppState>,
    Extension(ip): Extension<PhoneClientIp>,
    Json(input): Json<StartInput>,
) -> Result<Json<Value>, BackendError> {
    start(&s, ip, &input.phone, Intent::Reset).await
}

async fn start(
    s: &AppState,
    ip: PhoneClientIp,
    raw_phone: &str,
    intent: Intent,
) -> Result<Json<Value>, BackendError> {
    let phone = normalize_phone(raw_phone)?;
    let sms = configured_sender(s)?;
    let address = ip.0.to_canonical();
    s.db.rate_limit(&format!("sms-ip-minute:{address}"), 5, 60).await?;
    s.db.rate_limit(&format!("sms-ip-hour:{address}"), 20, 3600).await?;
    s.db.rate_limit(&format!("phone-minute:{phone}"), 1, 60).await?;
    s.db.rate_limit(&format!("phone-hour:{phone}"), 5, 3600).await?;
    if let Intent::Bind(user) = intent {
        s.db.rate_limit(&format!("phone-binding:{user}"), 4, 3600).await?;
    }
    s.db.rate_limit("phone-service-send",30,60).await?;
    let c = s.db.connection().await?;
    let user = match intent {
        Intent::Bind(user) => Some(user),
        Intent::Register => None,
        Intent::Login | Intent::Reset => c.query_opt(
            "SELECT p.user_id FROM account_phones p JOIN users u ON u.id=p.user_id
             WHERE p.phone=$1 AND u.status='active' AND u.role='user' AND NOT u.must_change_password",
            &[&phone],
        ).await?.map(|row|row.get(0)),
    };
    if user.is_none() && !matches!(intent, Intent::Register) {
        return Err(BackendError::Invalid("SMS verification request could not be started".into()));
    }
    let id = Uuid::new_v4();
    let code = format!("{:06}",OsRng.gen_range(0..1_000_000));
    c.execute("DELETE FROM phone_verification_attempts WHERE expires_at < now()", &[]).await?;
    c.execute(
        "INSERT INTO phone_verification_attempts(id,intent,user_id,phone,code_mac,expires_at)
         VALUES($1,$2,$3,$4,$5,now()+interval '5 minutes')",
        &[&id,&intent.name(),&user,&phone,&sms.code_mac(id,&code)],
    ).await?;
    drop(c);
    send_code(s, &sms, id, &phone, &code).await?;
    Ok(Json(json!({"challengeId":id,"expiresIn":300})))
}

async fn send_code(s: &AppState, sms: &Sms, id: Uuid, phone: &str, code: &str) -> Result<(),BackendError> {
    if let Err(error) = sms.send(phone,code).await {
        eprintln!("ZSVerse SMS delivery failed");
        return Err(error.into());
    }
    s.db.connection().await?.execute(
        "UPDATE phone_verification_attempts SET delivered=TRUE WHERE id=$1",
        &[&id],
    ).await?;
    Ok(())
}

pub async fn finish_login(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<FinishInput>,
) -> Result<impl IntoResponse, BackendError> {
    let (session,_,remembered) = verify(&s,&input,Intent::Login).await?;
    let session = session.ok_or(BackendError::Internal)?;
    login_response(&s,&headers,session,remembered,web_session_request(&headers)).await
}

pub async fn finish_bind(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<FinishInput>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &headers).await?;
    if user.role != "user" { return Err(BackendError::Forbidden); }
    let (_,phone,_) = verify(&s,&input,Intent::Bind(user.id)).await?;
    Ok(Json(json!({"phone":mask_phone(&phone)})))
}

pub async fn unbind(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<UnbindInput>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &headers).await?;
    if user.role != "user" { return Err(BackendError::Forbidden); }
    s.db.rate_limit(&format!("phone-unbind:{}", user.id), 5, 300).await?;
    let token_hash = digest(&bearer(&headers)?);
    let mut connection = s.db.connection().await?;
    let tx = connection.transaction().await?;
    let account = active_user(&tx, user.id).await?.ok_or(BackendError::Unauthorized)?;
    let session = tx.query_opt(
        "SELECT 1 FROM sessions WHERE token_hash=$1 AND user_id=$2 AND revoked_at IS NULL AND expires_at>now()",
        &[&token_hash, &user.id],
    ).await?;
    if session.is_none() || input.current_password.len() > 200
        || !verify_password(&input.current_password, account.get(2))?
    {
        return Err(BackendError::Unauthorized);
    }
    let removed = tx.execute("DELETE FROM account_phones WHERE user_id=$1", &[&user.id]).await?;
    if removed > 0 { crate::email_auth::enqueue_security_change(&tx,user.id).await?; }
    tx.commit().await?;
    drop(connection);
    Ok(Json(json!({"phone":null})))
}

async fn verify(
    s: &AppState,
    input: &FinishInput,
    intent: Intent,
) -> Result<(Option<SessionView>,String,bool),BackendError> {
    let mut c = s.db.connection().await?;
    let tx = c.transaction().await?;
    let verified = check_code(&tx,input.challenge_id,&input.code,&intent).await?;
    let Some((Some(user),phone)) = verified else {
        tx.commit().await?;
        return Err(BackendError::Unauthorized);
    };
    let account = active_user(&tx,user).await?;
    let Some(account) = account else {
        tx.commit().await?;
        return Err(BackendError::Unauthorized);
    };
    let session = if matches!(intent,Intent::Bind(_)) {
        let password_ok = match input.current_password.as_deref() {
            Some(password) if password.len()<=200 => verify_password(password,account.get(2))?,
            _ => false,
        };
        if !password_ok {
            tx.commit().await?;
            return Err(BackendError::Unauthorized);
        }
        if let Err(error) = tx.execute(
            "INSERT INTO account_phones(user_id,phone) VALUES($1,$2)
             ON CONFLICT(user_id) DO UPDATE SET phone=excluded.phone,verified_at=now()",
            &[&user,&phone],
        ).await {
            return Err(phone_conflict(error));
        }
        crate::email_auth::enqueue_security_change(&tx,user).await?;
        None
    } else {
        if !still_bound(&tx,user,&phone,input.challenge_id).await? {
            tx.commit().await?;
            return Err(BackendError::Unauthorized);
        }
        Some(issue_session(&tx,s,UserView {
            id:user, email:account.get(0), display_name:account.get(1),
            role:"user".into(), must_change_password:false,
        },input.remember_me).await?)
    };
    mark_used(&tx,input.challenge_id).await?;
    tx.commit().await?;
    Ok((session,phone,input.remember_me))
}

pub async fn finish_registration(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<RegistrationInput>,
) -> Result<impl IntoResponse,BackendError> {
    let email=input.email.trim().to_ascii_lowercase();
    validate_credentials(&email,&input.password)?;
    let mut c=s.db.connection().await?;
    let tx=c.transaction().await?;
    let Some((_,phone))=check_code(&tx,input.challenge_id,&input.code,&Intent::Register).await? else {
        tx.commit().await?;
        return Err(BackendError::Unauthorized);
    };
    let account=Db::insert_account(&tx,&email,&hash_password(&input.password)?).await?;
    tx.execute("INSERT INTO account_phones(user_id,phone) VALUES($1,$2)",&[&account.id,&phone])
        .await.map_err(phone_conflict)?;
    let session=issue_session(&tx,&s,account,input.remember_me).await?;
    mark_used(&tx,input.challenge_id).await?;
    tx.commit().await?;
    login_response(&s,&headers,session,input.remember_me,web_session_request(&headers)).await
}

pub async fn finish_reset(
    State(s): State<AppState>,
    Json(input): Json<ResetInput>,
) -> Result<Json<Value>,BackendError> {
    validate_credentials("reset@example.test",&input.password)?;
    let mut c=s.db.connection().await?;
    let tx=c.transaction().await?;
    let Some((Some(user),phone))=check_code(&tx,input.challenge_id,&input.code,&Intent::Reset).await? else {
        tx.commit().await?;
        return Err(BackendError::Unauthorized);
    };
    if active_user(&tx,user).await?.is_none() || !still_bound(&tx,user,&phone,input.challenge_id).await? {
        tx.commit().await?;
        return Err(BackendError::Unauthorized);
    }
    tx.execute("UPDATE users SET password_hash=$2 WHERE id=$1",&[&user,&hash_password(&input.password)?]).await?;
    tx.execute("UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL",&[&user]).await?;
    tx.execute("DELETE FROM admin_reauth WHERE user_id=$1",&[&user]).await?;
    crate::email_auth::enqueue_security_change(&tx,user).await?;
    mark_used(&tx,input.challenge_id).await?;
    tx.commit().await?;
    drop(c);
    Ok(Json(json!({"ok":true})))
}

type Transaction<'a> = tokio_postgres::Transaction<'a>;

async fn check_code(
    tx: &Transaction<'_>,
    id: Uuid,
    code: &str,
    intent: &Intent,
) -> Result<Option<(Option<Uuid>,String)>,BackendError> {
    let sms = Sms::configured()?;
    if code.len()!=6 || !code.bytes().all(|b|b.is_ascii_digit()) {
        return Err(BackendError::Invalid("expected six digits".into()));
    }
    let row = tx.query_opt(
        "SELECT user_id,phone,code_mac,delivered FROM phone_verification_attempts
         WHERE id=$1 AND intent=$2 AND used_at IS NULL AND expires_at>now() AND attempts<5
         FOR UPDATE",
        &[&id,&intent.name()],
    ).await?.ok_or(BackendError::Unauthorized)?;
    let user: Option<Uuid> = row.get(0);
    let phone: String = row.get(1);
    let expected: Vec<u8> = row.get(2);
    let delivered: bool = row.get(3);
    if matches!(intent,Intent::Bind(actor) if Some(*actor)!=user) {
        return Ok(None);
    }
    tx.execute("UPDATE phone_verification_attempts SET attempts=attempts+1 WHERE id=$1", &[&id]).await?;
    if !delivered || !sms.verify_code(id,code,&expected) {
       return Ok(None);
    }
    Ok(Some((user,phone)))
}

async fn active_user(tx:&Transaction<'_>,user:Uuid) -> Result<Option<tokio_postgres::Row>,BackendError> {
    Ok(tx.query_opt(
        "SELECT email,display_name,password_hash FROM users
         WHERE id=$1 AND role='user' AND status='active' AND NOT must_change_password FOR UPDATE",
        &[&user],
    ).await?)
}

async fn still_bound(tx:&Transaction<'_>,user:Uuid,phone:&str,challenge:Uuid) -> Result<bool,BackendError> {
    Ok(tx.query_opt(
        "SELECT 1 FROM account_phones p JOIN phone_verification_attempts c ON c.id=$3
         WHERE p.user_id=$1 AND p.phone=$2 AND p.verified_at <= c.expires_at - interval '5 minutes'",
        &[&user,&phone,&challenge],
    ).await?.is_some())
}

async fn mark_used(tx:&Transaction<'_>,id:Uuid) -> Result<(),BackendError> {
    tx.execute("UPDATE phone_verification_attempts SET used_at=now() WHERE id=$1", &[&id]).await?;
    Ok(())
}

async fn issue_session(tx:&Transaction<'_>,s:&AppState,user:UserView,remembered:bool) -> Result<SessionView,BackendError> {
    crate::welcome::grant_after_verification(tx, user.id).await?;
    let token=Uuid::new_v4().to_string();
    let hours=if remembered { REMEMBERED_SESSION_HOURS } else { s.config.session_ttl_hours };
    tx.execute("INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)",
        &[&digest(&token),&user.id,&(Utc::now()+Duration::hours(hours))]).await?;
    Ok(SessionView { token,user })
}

fn phone_conflict(error:tokio_postgres::Error) -> BackendError {
    if error.code()==Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION) {
        BackendError::Conflict("phone already bound".into())
    } else { error.into() }
}
