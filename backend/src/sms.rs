use crate::error::BackendError;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use chrono::Utc;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{env, time::Duration};

const HOST: &str = "sms.tencentcloudapi.com";
const ACTION: &str = "SendSms";

#[derive(Clone, Copy, Debug, thiserror::Error)]
pub enum SmsError {
    #[error("SMS verification is not enabled")]
    Disabled,
    #[error("SMS service configuration is missing")]
    ConfigMissing,
    #[error("SMS service configuration is invalid")]
    ConfigInvalid,
    #[error("SMS application is unavailable")]
    Application,
    #[error("SMS signature is invalid or unapproved")]
    Signature,
    #[error("SMS template is invalid or unapproved")]
    Template,
    #[error("SMS carrier registration is incomplete")]
    Carrier,
    #[error("SMS provider authorization failed")]
    Permission,
    #[error("SMS provider did not confirm the send request")]
    SendFailed,
}

impl SmsError {
    pub fn code(self) -> &'static str {
        match self {
            Self::Disabled => "sms_disabled",
            Self::ConfigMissing => "sms_config_missing",
            Self::ConfigInvalid => "sms_config_invalid",
            Self::Application => "sms_application_unavailable",
            Self::Signature => "sms_signature_unapproved",
            Self::Template => "sms_template_unapproved",
            Self::Carrier => "sms_carrier_not_registered",
            Self::Permission => "sms_permission_denied",
            Self::SendFailed => "sms_send_failed",
        }
    }
}

pub(crate) struct Sms {
    key: Vec<u8>,
    secret_id: String,
    secret_key: String,
    sdk_app_id: String,
    sign_name: String,
    template_id: String,
    template_minutes: bool,
}

impl Sms {
    pub(crate) fn configured() -> Result<Self, SmsError> {
        if env::var("ZSVERSE_SMS_ENABLED").as_deref() != Ok("true") {
            return Err(SmsError::Disabled);
        }
        let value = |key| {
            env::var(key).ok().filter(|text| !text.trim().is_empty()).ok_or(SmsError::ConfigMissing)
        };
        let key = STANDARD.decode(value("ZSVERSE_SMS_CODE_KEY")?).map_err(|_| SmsError::ConfigInvalid)?;
        if key.len() != 32 {
            return Err(SmsError::ConfigInvalid);
        }
        Ok(Self {
            key,
            secret_id: value("ZSVERSE_SMS_TENCENT_SECRET_ID")?,
            secret_key: value("ZSVERSE_SMS_TENCENT_SECRET_KEY")?,
            sdk_app_id: value("ZSVERSE_SMS_TENCENT_SDK_APP_ID")?,
            sign_name: value("ZSVERSE_SMS_TENCENT_SIGN_NAME")?,
            template_id: value("ZSVERSE_SMS_TENCENT_TEMPLATE_ID")?,
            template_minutes: env::var("ZSVERSE_SMS_TEMPLATE_MINUTES_PARAM").as_deref() == Ok("true"),
        })
    }

    fn code_hasher(&self, id: uuid::Uuid, code: &str) -> Hmac<Sha256> {
        let mut mac = Hmac::new_from_slice(&self.key).expect("HMAC accepts the validated key");
        mac.update(id.as_bytes());
        mac.update(code.as_bytes());
        mac
    }

    pub(crate) fn code_mac(&self, id: uuid::Uuid, code: &str) -> Vec<u8> {
        self.code_hasher(id, code).finalize().into_bytes().to_vec()
    }

    pub(crate) fn verify_code(&self, id: uuid::Uuid, code: &str, expected: &[u8]) -> bool {
        self.code_hasher(id, code).verify_slice(expected).is_ok()
    }

    pub(crate) async fn send(&self, phone: &str, code: &str) -> Result<(), BackendError> {
        let parameters = if self.template_minutes { vec![code, "5"] } else { vec![code] };
        let body = json!({
            "PhoneNumberSet":[phone], "SmsSdkAppId":self.sdk_app_id,
            "SignName":self.sign_name, "TemplateId":self.template_id,
            "TemplateParamSet":parameters,
        }).to_string();
        let now = Utc::now();
        let timestamp = now.timestamp();
        let date = now.format("%Y-%m-%d").to_string();
        let auth = authorization(&self.secret_id,&self.secret_key,("sms",HOST,ACTION),&date,timestamp,&body);
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none()).timeout(Duration::from_secs(8))
            .build().map_err(|_| SmsError::SendFailed)?;
        let result: Value = client.post(format!("https://{HOST}/"))
            .header("Host",HOST)
            .header("Content-Type","application/json; charset=utf-8")
            .header("Authorization",auth)
            .header("X-TC-Action",ACTION)
            .header("X-TC-Version","2021-01-11")
            .header("X-TC-Region","ap-guangzhou")
            .header("X-TC-Timestamp",timestamp.to_string())
            .body(body)
            .send().await.map_err(|_| SmsError::SendFailed)?
            .error_for_status().map_err(|_| SmsError::SendFailed)?
            .json().await.map_err(|_| SmsError::SendFailed)?;
        send_result(&result).map_err(Into::into)
    }
}

fn send_result(result: &Value) -> Result<(), SmsError> {
    let response = &result["Response"];
    if response["Error"].is_null() && response["SendStatusSet"][0]["Code"] == "Ok" {
        return Ok(());
    }
    let code = response["Error"]["Code"].as_str()
        .or_else(|| response["SendStatusSet"][0]["Code"].as_str()).unwrap_or_default();
    let error = match code {
        "FailedOperation.SignatureIncorrectOrUnapproved" | "FailedOperation.SignatureNotApproved" => SmsError::Signature,
        "FailedOperation.TemplateIncorrectOrUnapproved" | "FailedOperation.TemplateNotApproved" => SmsError::Template,
        "FailedOperation.SignatureNotReport" => SmsError::Carrier,
        "InvalidParameterValue.SdkAppIdNotExist" | "FailedOperation.SmsSdkAppIdVerifyFail" => SmsError::Application,
        _ if code.starts_with("AuthFailure") || code.starts_with("UnauthorizedOperation") => SmsError::Permission,
        _ => SmsError::SendFailed,
    };
    Err(error)
}

pub(crate) fn authorization(id: &str, secret: &str, (service,host,action): (&str,&str,&str), date: &str, timestamp: i64, body: &str) -> String {
    let signed = "content-type;host;x-tc-action";
    let hash = |bytes: &[u8]| hex::encode(Sha256::digest(bytes));
    let request = format!(
        "POST\n/\n\ncontent-type:application/json; charset=utf-8\nhost:{host}\nx-tc-action:{}\n\n{signed}\n{}",
        action.to_ascii_lowercase(),
        hash(body.as_bytes())
    );
    let scope = format!("{date}/{service}/tc3_request");
    let to_sign = format!("TC3-HMAC-SHA256\n{timestamp}\n{scope}\n{}",hash(request.as_bytes()));
    let mac = |key: &[u8], value: &[u8]| {
        let mut signer = Hmac::<Sha256>::new_from_slice(key).expect("HMAC accepts arbitrary keys");
        signer.update(value);
        signer.finalize().into_bytes()
    };
    let date_key=mac(format!("TC3{secret}").as_bytes(),date.as_bytes());
    let service_key=mac(&date_key,service.as_bytes());
    let signing_key=mac(&service_key,b"tc3_request");
    let signature=hex::encode(mac(&signing_key,to_sign.as_bytes()));
    format!("TC3-HMAC-SHA256 Credential={id}/{scope}, SignedHeaders={signed}, Signature={signature}")
}
