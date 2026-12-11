use crate::{
    api::current_user,
    db::{digest, hash_password, validate_credentials},
    error::BackendError,
    AppState,
};
use axum::{extract::State, http::HeaderMap, Json};
use chrono::Utc;
use hmac::{Hmac, Mac};
use rand::Rng;
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::Sha256;
use uuid::Uuid;

const HOST: &str = "ses.tencentcloudapi.com";
const ACTION: &str = "SendEmail";

struct Mail {
    id: String,
    secret: String,
    sender: String,
    region: String,
    templates: [Option<u64>; 2],
    code_key: Vec<u8>,
    alias: String,
    allowed_recipient: Option<String>,
}

impl Mail {
    fn from_state(state: &AppState) -> Option<Self> {
        if state.config.environment != "production"
            || std::env::var("ZSVERSE_SES_ENABLED").as_deref() != Ok("true")
        {
            return None;
        }
        let read = |key| {
            std::env::var(key)
                .ok()
                .filter(|value| !value.trim().is_empty())
        };
        let template = |key| read(key)?.parse::<u64>().ok().filter(|id| *id > 0);
        let code_key = code_key()?;
        let templates = [
            template("ZSVERSE_SES_VERIFY_TEMPLATE_ZH"),
            template("ZSVERSE_SES_VERIFY_TEMPLATE_EN"),
        ];
        Some(Self {
            id: read("ZSVERSE_SES_SECRET_ID")?,
            secret: read("ZSVERSE_SES_SECRET_KEY")?,
            sender: read("ZSVERSE_SES_FROM")?,
            region: read("ZSVERSE_SES_REGION")?,
            templates,
            code_key,
            alias: read("ZSVERSE_SES_FROM_NAME")?,
            allowed_recipient: read("ZSVERSE_SES_TEST_RECIPIENT")
                .map(|value| value.to_ascii_lowercase()),
        })
    }

    fn allows(&self, address: &str) -> bool {
        self.allowed_recipient
            .as_deref()
            .map(|allowed| allowed.split(',').any(|entry| entry.trim().eq_ignore_ascii_case(address.trim())))
            .unwrap_or(true)
    }

    async fn send(
        &self,
        address: &str,
        purpose: &str,
        code: &str,
        english: bool,
    ) -> Result<String, BackendError> {
        let subject = match (purpose, english) {
            ("verify", true) => "Verify your ZSVerse email",
            ("verify", false) => "验证 ZSVerse 邮箱",
            (_, true) => "Reset your ZSVerse password",
            (_, false) => "重置 ZSVerse 密码",
        };
        let template_id = self.templates[usize::from(english)].ok_or(BackendError::Unavailable)?;
        self.send_template(address, subject, template_id, json!({"code":code})).await
    }

    async fn send_template(&self, address: &str, subject: &str, template_id: u64, variables: Value) -> Result<String, BackendError> {
        if !self.allows(address) {
            return Err(BackendError::Unavailable);
        }
        let variables = variables.to_string();
        let body = json!({
            "FromEmailAddress":format!("{} <{}>",self.alias,self.sender),"Destination":[address],"Subject":subject,
            "Template":{"TemplateID":template_id,"TemplateData":variables}
        }).to_string();
        let now = Utc::now();
        let signed = crate::sms::authorization(
            &self.id,
            &self.secret,
            ("ses", HOST, ACTION),
            &now.format("%Y-%m-%d").to_string(),
            now.timestamp(),
            &body,
        );
        let response = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(std::time::Duration::from_secs(8))
            .build()
            .map_err(|_| BackendError::Unavailable)?
            .post(format!("https://{HOST}/"))
            .header("Content-Type", "application/json; charset=utf-8")
            .header("Authorization", signed)
            .header("X-TC-Action", ACTION)
            .header("X-TC-Version", "2020-10-02")
            .header("X-TC-Region", &self.region)
            .header("X-TC-Timestamp", now.timestamp().to_string())
            .body(body)
            .send()
            .await
            .map_err(|_| BackendError::Unavailable)?
            .error_for_status()
            .map_err(|_| BackendError::Unavailable)?
            .json::<Value>()
            .await
            .map_err(|_| BackendError::Unavailable)?;
        if response["Response"]["Error"].is_object()
            || !response["Response"]["MessageId"]
                .as_str()
                .is_some_and(|id| !id.is_empty())
        {
            return Err(BackendError::Unavailable);
        }
        let request_id = response["Response"]["RequestId"].as_str().unwrap_or_default();
        if let Ok(id) = Uuid::parse_str(request_id) {
            eprintln!("ZSVerse SES accepted request_id={id}");
        }
        Ok(request_id.to_owned())
    }
}

fn security_template(english: bool) -> Option<u64> {
    let key = if english { "ZSVERSE_SES_SECURITY_TEMPLATE_EN" } else { "ZSVERSE_SES_SECURITY_TEMPLATE_ZH" };
    std::env::var(key).ok()?.parse().ok().filter(|id| *id > 0)
}

pub(crate) async fn enqueue_security_change(tx: &tokio_postgres::Transaction<'_>, user: Uuid) -> Result<(), BackendError> {
    if std::env::var("ZSVERSE_SES_ENABLED").as_deref() != Ok("true") { return Ok(()) }
    tx.execute("INSERT INTO security_mail_outbox(id,user_id,email_hash,english)
        SELECT $1,id,sha256(convert_to(email,'UTF8')),coalesce(preferred_language='en-US',false)
        FROM users WHERE id=$2 AND role='user' AND status='active' AND email_verified_at IS NOT NULL
        AND CASE WHEN preferred_language='en-US' THEN $3::boolean ELSE $4::boolean END",
        &[&Uuid::new_v4(),&user,&security_template(true).is_some(),&security_template(false).is_some()]).await?;
    Ok(())
}

async fn deliver_security_notice<F, Fut>(db: &crate::db::Db, send: F) -> Result<bool, BackendError>
where F: FnOnce(String,bool,u64) -> Fut, Fut: std::future::Future<Output=Result<(),BackendError>> {
    let connection = db.connection().await?;
    // A committed lease survives restarts. Its duration exceeds the eight-second HTTP timeout.
    let job = connection.query_opt("WITH due AS (SELECT id FROM security_mail_outbox WHERE next_attempt_at<=now()
        ORDER BY next_attempt_at,id LIMIT 1 FOR UPDATE SKIP LOCKED)
        UPDATE security_mail_outbox q SET attempts=attempts+1,next_attempt_at=now()+interval '2 minutes'
        FROM due WHERE q.id=due.id RETURNING q.id,q.user_id,q.email_hash,q.english,q.attempts,
        q.created_at < now()-interval '24 hours'", &[]).await?;
    let Some(job) = job else { return Ok(false) };
    let (id,user,hash,english,attempt,expired): (Uuid,Uuid,Vec<u8>,bool,i32,bool) =
        (job.get(0),job.get(1),job.get(2),job.get(3),job.get(4),job.get(5));
    let recipient = connection.query_opt("SELECT email FROM users WHERE id=$1 AND status='active' AND role='user'
        AND email_verified_at IS NOT NULL AND sha256(convert_to(email,'UTF8'))=$2", &[&user,&hash]).await?;
    drop(connection);
    let failed = match (recipient,security_template(english)) {
        (None,_) => false,
        (Some(row),Some(template)) if !expired && attempt<=5 => {
            send(row.get(0),english,template).await.is_err()
        }
        _ => true,
    };
    let db = db.connection().await?;
    if failed { eprintln!("ZSVerse SES delivery failed"); }
    if failed && !expired && attempt<5 {
        let minutes = [1i32,5,30,120][(attempt-1) as usize];
        db.execute("UPDATE security_mail_outbox SET next_attempt_at=now()+make_interval(mins=>$3)
            WHERE id=$1 AND attempts=$2", &[&id,&attempt,&minutes]).await?;
    } else {
        db.execute("DELETE FROM security_mail_outbox WHERE id=$1 AND attempts=$2", &[&id,&attempt]).await?;
    }
    Ok(true)
}

pub async fn run_security_mail(state: AppState, mut stop: tokio::sync::watch::Receiver<bool>) {
    let Some(mail) = Mail::from_state(&state) else { return };
    while !*stop.borrow() {
        let mail = &mail;
        match deliver_security_notice(&state.db, |address,english,template| async move {
            let subject = if english {"ZSVerse account security notice"} else {"ZSVerse 账户安全提醒"};
            mail.send_template(&address,subject,template,json!({})).await.map(|_| ())
        }).await {
            Ok(true) => continue,
            Err(_) => eprintln!("ZSVerse SES delivery failed"),
            Ok(false) => {}
        }
        tokio::select! {
            _ = tokio::time::sleep(std::time::Duration::from_secs(10)) => (),
            _ = stop.changed() => break,
        }
    }
}

#[derive(Deserialize)]
pub struct Start {
    email: Option<String>,
    language: Option<String>,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Finish {
    token: Option<String>,
    challenge_id: Option<Uuid>,
    code: Option<String>,
    password: Option<String>,
}

fn code_key() -> Option<Vec<u8>> {
    hex::decode(std::env::var("ZSVERSE_SES_CODE_KEY").ok()?)
        .ok()
        .filter(|key| key.len() >= 32)
}

fn code_mac(key: &[u8], challenge: Uuid, purpose: &str, code: &str) -> Hmac<Sha256> {
    let mut mac = Hmac::<Sha256>::new_from_slice(key).expect("HMAC accepts this key size");
    mac.update(challenge.as_bytes());
    mac.update(purpose.as_bytes());
    mac.update(code.as_bytes());
    mac
}

pub async fn status(State(s): State<AppState>) -> Json<Value> {
    match Mail::from_state(&s) {
        Some(mail) if mail.templates.iter().any(Option::is_some) => Json(
            json!({"enabled":true,"zh":mail.templates[0].is_some(),"en":mail.templates[1].is_some()}),
        ),
        _ => Json(json!({"enabled":false})),
    }
}

pub async fn start_verify(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<Start>,
) -> Result<Json<Value>, BackendError> {
    let mail = Mail::from_state(&s).ok_or(BackendError::Unavailable)?;
    let user = current_user(&s, &headers).await?;
    if !mail.allows(&user.email) { return Err(BackendError::Unavailable); }
    s.db.rate_limit("ses-verify-global", 20, 60).await?;
    let challenge = Uuid::new_v4();
    let request_id = issue(
        &s,
        &mail,
        user.id,
        &user.email,
        "verify",
        input.language.as_deref() == Some("en-US"),
        challenge,
    )
    .await?;
    Ok(Json(json!({"accepted":true,"challengeId":challenge,"providerRequestId":request_id})))
}

pub async fn start_reset(
    State(s): State<AppState>,
    Json(input): Json<Start>,
) -> Result<Json<Value>, BackendError> {
    let mail = Mail::from_state(&s).ok_or(BackendError::Unavailable)?;
    let english = input.language.as_deref() == Some("en-US");
    mail.templates[usize::from(english)].ok_or(BackendError::Unavailable)?;
    let email = input.email.unwrap_or_default().trim().to_ascii_lowercase();
    if !mail.allows(&email) { return Err(BackendError::Unavailable); }
    let challenge = Uuid::new_v4();
    if email.len() > 254 || !email.contains('@') {
        return Err(BackendError::Invalid("invalid email".into()));
    }
    s.db.rate_limit("ses-reset-global", 20, 60).await?;
    s.db.rate_limit(&format!("ses-reset:{}", digest(&email)), 3, 3600)
        .await?;
    let user = s.db.connection().await?.query_opt(
        "SELECT id FROM users WHERE email=$1 AND email_verified_at IS NOT NULL AND role='user' AND status='active'",
        &[&email],
    ).await?;
    if let Some(user) = user {
        let id: Uuid = user.get(0);

        tokio::spawn(async move {
            let _ = issue(&s, &mail, id, &email, "reset", english, challenge).await;
        });
    }
    Ok(Json(json!({"accepted":true,"challengeId":challenge})))
}

async fn issue(
    s: &AppState,
    mail: &Mail,
    user: Uuid,
    email: &str,
    purpose: &str,
    english: bool,
    challenge: Uuid,
) -> Result<String, BackendError> {
    mail.templates[usize::from(english)].ok_or(BackendError::Unavailable)?;
    if !mail.allows(email) { return Err(BackendError::Unavailable); }
    s.db.rate_limit(&format!("ses:{purpose}:{user}"), 3, 3600)
        .await?;
    s.db.rate_limit(&format!("ses-gap:{purpose}:{user}"), 1, 60)
        .await?;
    let code = format!("{:06}", rand::rngs::OsRng.gen_range(0..1_000_000u32));
    let hash = hex::encode(
        code_mac(&mail.code_key, challenge, purpose, &code)
            .finalize()
            .into_bytes(),
    );
    let c = s.db.connection().await?;
    c.execute(
        "DELETE FROM email_action_tokens WHERE expires_at < now()",
        &[],
    )
    .await?;
    c.execute("INSERT INTO email_action_tokens(token_hash,user_id,purpose,expires_at,challenge_id,email_at_issue)
       VALUES($1,$2,$3,now()+interval '5 minutes',$4,$5)", &[&hash,&user,&purpose,&challenge,&email]).await?;
    drop(c);
    let request_id = match mail.send(email, purpose, &code, english).await {
        Ok(request_id) => request_id,
        Err(error) => {
        eprintln!("ZSVerse SES delivery failed");
        s.db.connection()
            .await?
            .execute(
                "DELETE FROM email_action_tokens WHERE challenge_id=$1",
                &[&challenge],
            )
            .await?;
        return Err(error);
        }
    };
    Ok(request_id)
}

pub async fn finish_verify(
    State(s): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<Finish>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&s, &headers).await?;
    finish(&s, input, Some(user.id)).await
}

pub async fn finish_reset(
    State(s): State<AppState>,
    Json(input): Json<Finish>,
) -> Result<Json<Value>, BackendError> {
    finish(&s, input, None).await
}

async fn finish(
    s: &AppState,
    input: Finish,
    user: Option<Uuid>,
) -> Result<Json<Value>, BackendError> {
    let purpose = if user.is_some() { "verify" } else { "reset" };
    let mut c = s.db.connection().await?;
    let tx = c.transaction().await?;
    let (hash, id) = match (
        input.challenge_id,
        input.code.as_deref(),
        input.token.as_deref(),
    ) {
        (Some(challenge), Some(code), None)
            if code.len() == 6 && code.bytes().all(|c| c.is_ascii_digit()) =>
        {
            let row=tx.query_opt("SELECT t.token_hash,t.user_id FROM email_action_tokens t JOIN users u ON u.id=t.user_id
                WHERE challenge_id=$1 AND purpose=$2 AND ($3::uuid IS NULL OR user_id=$3)
                AND t.email_at_issue=u.email AND u.status='active' AND u.role='user'
                AND used_at IS NULL AND expires_at>now() AND errors<5 FOR UPDATE OF u,t", &[&challenge,&purpose,&user])
                .await?.ok_or(BackendError::Unauthorized)?;
            let hash: String = row.get(0);
            let key = code_key().ok_or(BackendError::Unavailable)?;
            if code_mac(&key, challenge, purpose, code)
                .verify_slice(&hex::decode(&hash).map_err(|_| BackendError::Internal)?)
                .is_err()
            {
                tx.execute(
                    "UPDATE email_action_tokens SET errors=errors+1 WHERE challenge_id=$1",
                    &[&challenge],
                )
                .await?;
                tx.commit().await?;
                return Err(BackendError::Unauthorized);
            }
            (hash, row.get::<_, Uuid>(1))
        }
        (None, None, Some(token))
            if token.len() == 64 && token.bytes().all(|c| c.is_ascii_hexdigit()) =>
        {
            let hash = digest(token);
            let id=tx.query_opt("SELECT user_id FROM email_action_tokens WHERE token_hash=$1 AND purpose=$2
                AND challenge_id IS NULL AND expires_at>now() AND used_at IS NULL AND ($3::uuid IS NULL OR user_id=$3)",
                &[&hash,&purpose,&user]).await?.ok_or(BackendError::Unauthorized)?.get(0);
            (hash, id)
        }
        _ => return Err(BackendError::Unauthorized),
    };
    let account = tx
        .query_opt(
            "SELECT email FROM users WHERE id=$1 AND role='user' AND status='active' FOR UPDATE",
            &[&id],
        )
        .await?
        .ok_or(BackendError::Unauthorized)?;
    if tx.execute(
        "UPDATE email_action_tokens SET used_at=now() WHERE token_hash=$1 AND expires_at>now() AND used_at IS NULL",
        &[&hash],
    ).await? != 1 {
        return Err(BackendError::Unauthorized);
    }
    if user.is_some() {
        tx.execute(
            "UPDATE users SET email_verified_at=coalesce(email_verified_at,now()) WHERE id=$1",
            &[&id],
        )
        .await?;
        crate::welcome::grant_after_verification(&tx, id).await?;
    } else {
        let password = input
            .password
            .as_deref()
            .ok_or(BackendError::Unauthorized)?;
        validate_credentials(account.get(0), password)?;
        tx.execute(
            "UPDATE users SET password_hash=$2 WHERE id=$1",
            &[&id, &hash_password(password)?],
        )
        .await?;
        tx.execute(
            "UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL",
            &[&id],
        )
        .await?;
    }
    if user.is_none() { enqueue_security_change(&tx,id).await?; }
    tx.execute("UPDATE email_action_tokens SET used_at=now() WHERE user_id=$1 AND purpose=$2 AND used_at IS NULL",&[&id,&purpose]).await?;
    tx.commit().await?;
    drop(c);
    Ok(Json(json!({"ok":true})))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{config::Config, db::Db, provider::MockProvider};
    use std::sync::Arc;

    #[tokio::test]
    #[ignore = "requires dedicated empty marked PostgreSQL and isolated SES test flags"]
    async fn security_outbox_retries_after_restart_and_checks_recipient() {
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let db = Db::connect(&url).await.unwrap();
        db.migrate().await.unwrap();
        let user = db.register(&format!("notice-{}@example.test", Uuid::new_v4()),
            "isolated-test-account-password").await.unwrap();
        let mut conn = db.connection().await.unwrap();
        conn.execute("UPDATE users SET email_verified_at=now() WHERE id=$1", &[&user.id]).await.unwrap();
        let pending = "SELECT count(*) FROM security_mail_outbox WHERE user_id=$1";
        let tx = conn.transaction().await.unwrap();
        enqueue_security_change(&tx,user.id).await.unwrap();
        tx.rollback().await.unwrap();
        assert_eq!(conn.query_one(pending,&[&user.id]).await.unwrap().get::<_,i64>(0),0);
        let tx = conn.transaction().await.unwrap();
        enqueue_security_change(&tx,user.id).await.unwrap();
        tx.commit().await.unwrap();
        let fail = |_:String,_:bool,_:u64| async { Err(BackendError::Unavailable) };
        let (a,b) = tokio::join!(deliver_security_notice(&db,fail),deliver_security_notice(&db,fail));
        assert_ne!(a.unwrap(),b.unwrap());
        let row = conn.query_one("SELECT attempts,next_attempt_at>now() FROM security_mail_outbox WHERE user_id=$1", &[&user.id]).await.unwrap();
        assert_eq!(row.get::<_,i32>(0),1);
        assert!(row.get::<_,bool>(1));
        conn.execute("UPDATE security_mail_outbox SET next_attempt_at=now() WHERE user_id=$1",&[&user.id]).await.unwrap();
        let restarted = Db::connect(&url).await.unwrap();
        assert!(deliver_security_notice(&restarted,|address,_,_| async move {
            assert_eq!(address,user.email);
            Ok(())
        }).await.unwrap());
        assert_eq!(conn.query_one(pending,&[&user.id]).await.unwrap().get::<_,i64>(0),0);
        let tx = conn.transaction().await.unwrap();
        enqueue_security_change(&tx,user.id).await.unwrap();
        tx.execute("UPDATE users SET email_verified_at=NULL WHERE id=$1",&[&user.id]).await.unwrap();
        tx.commit().await.unwrap();
        assert!(deliver_security_notice(&db,|_,_,_| async { panic!("recipient no longer verified") }).await.unwrap());
        assert_eq!(conn.query_one(pending,&[&user.id]).await.unwrap().get::<_,i64>(0),0);
    }

    #[tokio::test]
    #[ignore = "requires explicitly isolated PostgreSQL"]
    async fn email_code_checks_account_expiry_attempt_limit_and_replay() {
        let url = std::env::var("TEST_DATABASE_URL").unwrap();
        let db = Db::connect(&url).await.unwrap();
        db.migrate().await.unwrap();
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
        let state = AppState {
            provider: Arc::new(MockProvider::from_config(&config).unwrap()),
            db,
            config,
        };
        let key = code_key().expect("provide an isolated ephemeral code key");
        let email = format!("email-{}@example.test", Uuid::new_v4());
        let user = state
            .db
            .register(&email, "isolated-test-account-password")
            .await
            .unwrap();
        let code = format!("{:06}", rand::rngs::OsRng.gen_range(1..1_000_000u32));
        let input = |challenge, code: &str| Finish {
            challenge_id: Some(challenge),
            code: Some(code.into()),
            token: None,
            password: None,
        };
        for scenario in ["expired", "limit", "success"] {
            let challenge = Uuid::new_v4();
            let hash = hex::encode(
                code_mac(&key, challenge, "verify", &code)
                    .finalize()
                    .into_bytes(),
            );
            let conn = state.db.connection().await.unwrap();
            conn.execute("INSERT INTO email_action_tokens(token_hash,user_id,purpose,expires_at,challenge_id,email_at_issue)
                VALUES($1,$2,'verify',now()+interval '5 minutes',$3,$4)", &[&hash,&user.id,&challenge,&email]).await.unwrap();
            if scenario == "expired" {
                conn.execute("UPDATE email_action_tokens SET expires_at=now()-interval '1 second' WHERE challenge_id=$1",&[&challenge]).await.unwrap();
            }
            drop(conn);
            if scenario == "limit" {
                for _ in 0..5 {
                    assert!(matches!(
                        finish(&state, input(challenge, "000000"), Some(user.id)).await,
                        Err(BackendError::Unauthorized)
                    ));
                }
            }
            assert!(matches!(
                finish(&state, input(challenge, &code), Some(Uuid::new_v4())).await,
                Err(BackendError::Unauthorized)
            ));
            if scenario == "success" {
                let (a, b) = tokio::join!(
                    finish(&state, input(challenge, &code), Some(user.id)),
                    finish(&state, input(challenge, &code), Some(user.id))
                );
                assert_eq!(usize::from(a.is_ok()) + usize::from(b.is_ok()), 1);
            } else {
                assert!(matches!(
                    finish(&state, input(challenge, &code), Some(user.id)).await,
                    Err(BackendError::Unauthorized)
                ));
            }
        }
    }
}
