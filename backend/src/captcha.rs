use crate::{
    db::{digest, Db},
    error::BackendError,
};
use chrono::Utc;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{net::IpAddr, time::Duration};

#[derive(Clone, Deserialize, serde::Serialize, Debug)]
pub struct Ticket {
    ticket: String,
    randstr: String,
}

pub fn enabled() -> bool {
    std::env::var("ZSVERSE_CAPTCHA_ENABLED").as_deref() == Ok("true")
}

pub fn app_id() -> Option<u64> {
    std::env::var("ZSVERSE_CAPTCHA_APP_ID")
        .ok()?
        .parse::<u64>()
        .ok()
        .filter(|id| *id > 0)
}

pub async fn status() -> axum::Json<Value> {
    axum::Json(
        json!({"enabled":enabled(),"appId":if enabled(){app_id().map(|id|id.to_string())}else{None}}),
    )
}

// The registration handler is the sole consumer of this instance's tickets.
pub async fn check_registration(
    db: &Db,
    ip: IpAddr,
    proof: Option<&Ticket>,
) -> Result<(), BackendError> {
    if !enabled() {
        return Ok(());
    }
    let read = |name| {
        std::env::var(name)
            .ok()
            .filter(|v| !v.trim().is_empty())
            .ok_or(BackendError::Unavailable)
    };
    let app = app_id().ok_or(BackendError::Unavailable)?;
    let secret = read("ZSVERSE_CAPTCHA_APP_SECRET_KEY")?;
    let cam_id = read("ZSVERSE_CAPTCHA_SECRET_ID")?;
    let cam_key = read("ZSVERSE_CAPTCHA_SECRET_KEY")?;
    let proof = proof
        .filter(|p| {
            !p.ticket.is_empty()
                && p.ticket.len() <= 4096
                && !p.randstr.is_empty()
                && p.randstr.len() <= 128
        })
        .ok_or(BackendError::Forbidden)?;
    db.rate_limit(&format!("captcha-register-ip:{ip}"), 12, 60)
        .await?;
    let host = "captcha.tencentcloudapi.com";
    let action = "DescribeCaptchaResult";
    let now = Utc::now();
    let body=json!({"CaptchaType":9,"CaptchaAppId":app,"AppSecretKey":secret,"Ticket":proof.ticket,"Randstr":proof.randstr,"UserIp":ip.to_string()}).to_string();
    let signed = crate::sms::authorization(
        &cam_id,
        &cam_key,
        ("captcha", host, action),
        &now.format("%Y-%m-%d").to_string(),
        now.timestamp(),
        &body,
    );
    let result = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| BackendError::Unavailable)?
        .post(format!("https://{host}/"))
        .header("Content-Type", "application/json; charset=utf-8")
        .header("Authorization", signed)
        .header("X-TC-Action", action)
        .header("X-TC-Version", "2019-07-22")
        .header("X-TC-Timestamp", now.timestamp())
        .body(body)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| BackendError::Unavailable)?
        .json::<Value>()
        .await
        .map_err(|_| BackendError::Unavailable)?;
    let reply = &result["Response"];
    if reply["Error"].is_object() || !reply["CaptchaCode"].is_number() {
        return Err(BackendError::Unavailable);
    }
    if reply["CaptchaCode"] != 1 || reply["EvilLevel"].as_i64().unwrap_or(0) > 0 {
        return Err(BackendError::Forbidden);
    }
    let conn = db.connection().await?;
    conn.execute(
        "DELETE FROM captcha_registration_receipts WHERE expires_at<=now()",
        &[],
    )
    .await?;
    if conn.execute("INSERT INTO captcha_registration_receipts(ticket_hash,expires_at) VALUES($1,now()+interval '1 day') ON CONFLICT DO NOTHING",&[&digest(&proof.ticket)]).await?!=1 {
        return Err(BackendError::Forbidden);
    }
    Ok(())
}
