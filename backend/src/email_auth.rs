use crate::{api::current_user, db::{digest, hash_password, validate_credentials}, error::BackendError, AppState};
use axum::{Json, extract::State, http::HeaderMap};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{Value, json};
use uuid::Uuid;

const HOST: &str = "ses.tencentcloudapi.com";
const ACTION: &str = "SendEmail";

struct Mail {
    id: String,
    secret: String,
    sender: String,
    region: String,
    templates: [[u64; 2]; 2],
    link_variable: String,
}

impl Mail {
    fn from_state(state: &AppState) -> Option<Self> {
        if state.config.environment != "production"
            || std::env::var("ZSVERSE_SES_ENABLED").as_deref() != Ok("true") {
            return None;
        }
        let read = |key| std::env::var(key).ok().filter(|value| !value.trim().is_empty());
        let template = |key| read(key)?.parse::<u64>().ok().filter(|id| *id > 0);
        let link_variable = read("ZSVERSE_SES_LINK_VARIABLE")?;
        if link_variable.len() > 64 || !link_variable.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_') {
            return None;
        }
        Some(Self {
            id: read("ZSVERSE_SES_SECRET_ID")?,
            secret: read("ZSVERSE_SES_SECRET_KEY")?,
            sender: read("ZSVERSE_SES_FROM")?,
            region: read("ZSVERSE_SES_REGION")?,
            templates: [
                [template("ZSVERSE_SES_VERIFY_TEMPLATE_ZH")?, template("ZSVERSE_SES_VERIFY_TEMPLATE_EN")?],
                [template("ZSVERSE_SES_RESET_TEMPLATE_ZH")?, template("ZSVERSE_SES_RESET_TEMPLATE_EN")?],
            ],
            link_variable,
        })
    }

    async fn send(&self, address: &str, purpose: &str, token: &str, english: bool) -> Result<(), BackendError> {
        let url = format!("https://zhishuverse.cn/#email-{purpose}={token}");
        let subject = match (purpose, english) {
            ("verify", true) => "Verify your ZSVerse email",
            ("verify", false) => "验证 ZSVerse 邮箱",
            (_, true) => "Reset your ZSVerse password",
            (_, false) => "重置 ZSVerse 密码",
        };
        let template_id = self.templates[usize::from(purpose == "reset")][usize::from(english)];
        let variables = json!({ (&self.link_variable): url }).to_string();
        let body = json!({
            "FromEmailAddress":self.sender,"Destination":[address],"Subject":subject,
            "Template":{"TemplateID":template_id,"TemplateData":variables}
        }).to_string();
        let now = Utc::now();
        let signed = crate::sms::authorization(&self.id,&self.secret,("ses",HOST,ACTION),&now.format("%Y-%m-%d").to_string(),now.timestamp(),&body);
        let response = reqwest::Client::builder().redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(8)).build()
            .map_err(|_| BackendError::Unavailable)?
            .post(format!("https://{HOST}/"))
            .header("Content-Type","application/json; charset=utf-8")
            .header("Authorization",signed)
            .header("X-TC-Action",ACTION)
            .header("X-TC-Version","2020-10-02")
            .header("X-TC-Region",&self.region)
            .header("X-TC-Timestamp",now.timestamp().to_string())
            .body(body).send().await.map_err(|_| BackendError::Unavailable)?
            .error_for_status().map_err(|_| BackendError::Unavailable)?
            .json::<Value>().await.map_err(|_| BackendError::Unavailable)?;
        if response["Response"]["Error"].is_object()
            || !response["Response"]["MessageId"].as_str().is_some_and(|id| !id.is_empty()) {
            return Err(BackendError::Unavailable);
        }
        Ok(())
    }
}

#[derive(Deserialize)]
pub struct Start { email: Option<String>, language: Option<String> }
#[derive(Deserialize)]
pub struct Finish { token: String, password: Option<String> }

pub async fn status(State(s): State<AppState>) -> Json<Value> {
    Json(json!({"enabled":Mail::from_state(&s).is_some()}))
}

pub async fn start_verify(State(s): State<AppState>, headers: HeaderMap, Json(input): Json<Start>) -> Result<Json<Value>,BackendError> {
    let mail = Mail::from_state(&s).ok_or(BackendError::Unavailable)?;
    let user = current_user(&s,&headers).await?;
    s.db.rate_limit("ses-verify-global",20,60).await?;
    issue(&s,&mail,user.id,&user.email,"verify",input.language.as_deref()==Some("en-US")).await?;
    Ok(Json(json!({"accepted":true})))
}

pub async fn start_reset(State(s): State<AppState>, Json(input): Json<Start>) -> Result<Json<Value>,BackendError> {
    let mail = Mail::from_state(&s).ok_or(BackendError::Unavailable)?;
    let email = input.email.unwrap_or_default().trim().to_ascii_lowercase();
    if email.len() > 254 || !email.contains('@') {
        return Ok(Json(json!({"accepted":true})));
    }
    s.db.rate_limit("ses-reset-global",20,60).await?;
    s.db.rate_limit(&format!("ses-reset:{}",digest(&email)),3,3600).await?;
    let user = s.db.connection().await?.query_opt(
        "SELECT id FROM users WHERE email=$1 AND email_verified_at IS NOT NULL AND role='user' AND status='active'",
        &[&email],
    ).await?;
    if let Some(user) = user {
        let id: Uuid = user.get(0);
        let english = input.language.as_deref()==Some("en-US");
        tokio::spawn(async move {
            let _ = issue(&s,&mail,id,&email,"reset",english).await;
        });
    }
    Ok(Json(json!({"accepted":true})))
}

async fn issue(s:&AppState, mail:&Mail, user:Uuid, email:&str, purpose:&str, english:bool) -> Result<(),BackendError> {
    s.db.rate_limit(&format!("ses:{purpose}:{user}"),3,3600).await?;
    let c = s.db.connection().await?;
    c.execute("DELETE FROM email_action_tokens WHERE expires_at < now()", &[]).await?;
    let token = format!("{}{}",Uuid::new_v4().simple(),Uuid::new_v4().simple());
    c.execute("INSERT INTO email_action_tokens(token_hash,user_id,purpose,expires_at)
       VALUES($1,$2,$3,now()+interval '20 minutes')", &[&digest(&token),&user,&purpose]).await?;
    drop(c);
    mail.send(email,purpose,&token,english).await
}

pub async fn finish_verify(State(s):State<AppState>, headers:HeaderMap, Json(input):Json<Finish>) -> Result<Json<Value>,BackendError> {
    let user = current_user(&s,&headers).await?;
    finish(&s,input,Some(user.id)).await
}

pub async fn finish_reset(State(s):State<AppState>, Json(input):Json<Finish>) -> Result<Json<Value>,BackendError> {
    finish(&s,input,None).await
}

async fn finish(s:&AppState, input:Finish, user:Option<Uuid>) -> Result<Json<Value>,BackendError> {
    if input.token.len()!=64 || !input.token.bytes().all(|byte|byte.is_ascii_hexdigit()) {
        return Err(BackendError::Unauthorized);
    }
    let purpose = if user.is_some() { "verify" } else { "reset" };
    let mut c = s.db.connection().await?;
    let tx = c.transaction().await?;
    let id:Uuid = tx.query_opt(
        "SELECT user_id FROM email_action_tokens WHERE token_hash=$1 AND purpose=$2
         AND expires_at>now() AND used_at IS NULL AND ($3::uuid IS NULL OR user_id=$3)",
        &[&digest(&input.token),&purpose,&user],
    ).await?.ok_or(BackendError::Unauthorized)?.get(0);
    let account = tx.query_opt("SELECT email FROM users WHERE id=$1 AND role='user' AND status='active' FOR UPDATE",&[&id])
        .await?.ok_or(BackendError::Unauthorized)?;
    if tx.execute(
        "UPDATE email_action_tokens SET used_at=now() WHERE token_hash=$1 AND expires_at>now() AND used_at IS NULL",
        &[&digest(&input.token)],
    ).await? != 1 {
        return Err(BackendError::Unauthorized);
    }
    if user.is_some() {
        tx.execute("UPDATE users SET email_verified_at=coalesce(email_verified_at,now()) WHERE id=$1",&[&id]).await?;
        crate::welcome::grant_after_verification(&tx,id).await?;
    } else {
        let password = input.password.as_deref().ok_or(BackendError::Unauthorized)?;
        validate_credentials(account.get(0),password)?;
        tx.execute("UPDATE users SET password_hash=$2 WHERE id=$1",&[&id,&hash_password(password)?]).await?;
        tx.execute("UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL",&[&id]).await?;
    }
    tx.execute("UPDATE email_action_tokens SET used_at=now() WHERE user_id=$1 AND purpose=$2 AND used_at IS NULL",&[&id,&purpose]).await?;
    tx.commit().await?;
    Ok(Json(json!({"ok":true})))
}
