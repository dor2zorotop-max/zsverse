//! Account transport with pinned cloud origin and separate loopback test mode. No supplier keys, local balance authority, proxy, retries or redirects.
use crate::error::AppError;
use parking_lot::Mutex;
use reqwest::blocking::Client;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{sync::LazyLock, time::Duration};

#[derive(Clone)]
pub(super) struct Session {
    base: String,
    token: String,
    pub email: String,
    pub cloud: bool,
    local_runtime: Option<std::sync::Arc<Mutex<Option<crate::state::RuntimeContext>>>>,
}
pub(super) static SESSION: LazyLock<Mutex<Option<Session>>> = LazyLock::new(|| Mutex::new(None));
// Serialize identity transitions, not network I/O. A slow login must not undo logout/new login.
static CONNECTION_EPOCH: Mutex<u64> = Mutex::new(0);
static ALIPAY_ATTEMPT: Mutex<Option<(u64, String, String)>> = Mutex::new(None);
static RESTORE_RUNNING: Mutex<()> = Mutex::new(());
fn begin_connection(state: Option<&crate::state::AppState>) -> u64 {
    let mut epoch = CONNECTION_EPOCH.lock();
    *epoch += 1;
    *ALIPAY_ATTEMPT.lock() = None;
    *SESSION.lock() = None;
    if let Some(state) = state {
        *state.runtime.lock() = None;
    }
    *epoch
}
fn finish_connection(
    epoch: u64,
    s: Session,
    runtime: Option<(&crate::state::AppState, crate::state::RuntimeContext)>,
    remember: Option<bool>,
) -> Result<(), AppError> {
    let current = CONNECTION_EPOCH.lock();
    if *current != epoch {
        drop(current);
        if remember.is_some() || !s.cloud {
            let _ = request(&s, "POST", "/v1/auth/logout", Some(json!({})));
        }
        return Err(error(
            "BILLING_IDENTITY_CHANGED",
            "登录操作已取消或账户已切换",
        ));
    }
    if let Some(remember) = remember {
        if remember {
            crate::credentials::cloud_session_entry(&s.base)?
                .set_password(&s.token)
                .map_err(|_| error("ACCOUNT_SESSION_STORE", "无法保存登录会话，请检查 Windows 凭据管理器。"))?;
        } else {
            remove_saved_session(&s.base)?;
        }
    }
    if let Some((state, context)) = runtime {
        *state.runtime.lock() = Some(context);
    }
    *SESSION.lock() = Some(s);
    Ok(())
}

fn remove_saved_session(origin: &str) -> Result<(), AppError> {
    match crate::credentials::cloud_session_entry(origin)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(_) => Err(error("ACCOUNT_SESSION_STORE", "无法清除已保存的登录会话。")),
    }
}
pub(super) fn test_mode() -> bool {
    crate::app_mode::current().tests()
        && ((cfg!(debug_assertions)
            && std::env::var("XIANYU_BILLING_TEST_MODE").as_deref() == Ok("1"))
            || option_env!("XIANYU_BILLING_TEST_BUILD").is_some_and(|value| value == "1"))
}
fn error(code: &str, message: &str) -> AppError {
    AppError::new(code, "errors.unknown", Some(message.into()))
}
fn session() -> Result<Session, AppError> {
    SESSION
        .lock()
        .clone()
        .ok_or_else(|| error("BILLING_NOT_CONNECTED", "请先连接测试账户"))
}
fn normalize_base(value: &str) -> Result<String, AppError> {
    let url = reqwest::Url::parse(value).map_err(|_| error("BILLING_URL", "测试后端地址无效"))?;
    if url.scheme() != "http"
        || !matches!(url.host_str(), Some("127.0.0.1" | "[::1]"))
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err(error(
            "BILLING_URL",
            "仅允许本机 IP 地址，不允许认证信息或额外路径",
        ));
    }
    Ok(url.as_str().trim_end_matches('/').into())
}

pub(crate) fn cloud_base() -> Option<String> {
    option_env!("XIANYU_CLOUD_ORIGIN").and_then(|v| normalize_cloud_base(v).ok())
}
fn normalize_cloud_base(value: &str) -> Result<String, AppError> {
    let url = reqwest::Url::parse(value).map_err(|_| error("BILLING_URL", "云端地址无效"))?;
    if url.scheme() != "https"
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
        || url.path() != "/"
    {
        return Err(error("BILLING_URL", "云端账户仅允许预配置的 HTTPS 服务"));
    }
    Ok(url.as_str().trim_end_matches('/').into())
}
/// The caller supplies credentials only; neither an origin nor a user ID is accepted.
#[tauri::command]
pub fn billing_connect_cloud(
    email: String,
    password: String,
    register: bool,
    remember_me: Option<bool>,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<super::BillingStatus, AppError> {
    let epoch = begin_connection(Some(&state));
    let s = Session {
        base: cloud_base().ok_or_else(|| error("BILLING_DISABLED", "云端账户服务尚未配置"))?,
        token: String::new(),
        email,
        cloud: true,
        local_runtime: Some(state.runtime.clone()),
    };
    if register {
        request(
            &s,
            "POST",
            "/v1/auth/register",
            Some(json!({"email":s.email,"password":password})),
        )?;
    }
    let login = request(
        &s,
        "POST",
        "/v1/auth/login",
        Some(json!({"email":s.email,"password":password,"rememberMe":remember_me.unwrap_or(false)})),
    )?;
    let remember = remember_me.unwrap_or(false) && login["remembered"] == true;
    finish_cloud_login(epoch, s, login, &state, Some(remember))?;
    Ok(super::billing_status_with_remembered(remember))
}

fn finish_cloud_login(
    epoch: u64,
    mut s: Session,
    login: Value,
    state: &crate::state::AppState,
    remember: Option<bool>,
) -> Result<super::BillingStatus, AppError> {
    s.token = login["token"]
        .as_str()
        .filter(|v| !v.is_empty())
        .ok_or_else(|| error("BILLING_RESPONSE", "登录响应无效"))?
        .into();
    let me = request(&s, "GET", "/v1/me", None)?;
    s.email = me["email"]
        .as_str()
        .ok_or_else(|| error("BILLING_RESPONSE", "账户响应无效"))?
        .into();
    let user = me["id"]
        .as_str()
        .and_then(|v| uuid::Uuid::parse_str(v).ok())
        .ok_or_else(|| error("BILLING_RESPONSE", "账户标识无效"))?;
    let base = state
        .bootstrap
        .load()?
        .data_root
        .ok_or_else(AppError::runtime_required)?;
    let root = crate::state::cloud_data_root(&base, &s.base, &user.to_string());
    let context = crate::state::RuntimeContext::open(root)?;
    finish_connection(epoch, s, Some((state, context)), remember)?;
    Ok(super::billing_status())
}

#[tauri::command]
pub fn billing_restore_cloud(
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<super::BillingStatus, AppError> {
    let _restore = RESTORE_RUNNING.lock();
    let Some(base) = cloud_base() else { return Ok(super::billing_status()) };
    let (epoch, token) = {
        let mut epoch = CONNECTION_EPOCH.lock();
        if SESSION.lock().is_some() {
            return Ok(super::billing_status());
        }
        let token = match crate::credentials::cloud_session_entry(&base)?.get_password() {
            Ok(token) => token,
            Err(keyring::Error::NoEntry) => return Ok(super::billing_status()),
            Err(_) => return Err(error("ACCOUNT_SESSION_STORE", "无法读取已保存的登录会话。")),
        };
        *epoch += 1;
        (*epoch, token)
    };
    let s = Session {
        base: base.clone(),
        token: String::new(),
        email: String::new(),
        cloud: true,
        local_runtime: Some(state.runtime.clone()),
    };
    match finish_cloud_login(epoch, s, json!({"token":token}), &state, None) {
        Err(cause) if cause.http_status == Some(401) => {
            let current = CONNECTION_EPOCH.lock();
            if *current == epoch {
                remove_saved_session(&base)?;
            }
            Ok(super::billing_status())
        }
        Ok(_) => Ok(super::billing_status_with_remembered(true)),
        Err(cause) => Err(cause),
    }
}

#[tauri::command]
pub fn billing_alipay(
    action: String,
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Value, AppError> {
    use tauri_plugin_opener::OpenerExt;
    let s = Session {
        base: cloud_base().ok_or_else(|| error("BILLING_DISABLED", "云端账户服务尚未配置"))?,
        token: String::new(),
        email: String::new(),
        cloud: true,
        local_runtime: Some(state.runtime.clone()),
    };
    let unavailable = || error("ALIPAY_OAUTH", "支付宝授权未完成，请重新发起");
    match action.as_str() {
        "status" => request(&s, "GET", "/v1/auth/alipay/status", None),
        "start" => {
            let epoch = *CONNECTION_EPOCH.lock();
            let result = request(
                &s,
                "POST",
                "/v1/auth/alipay/start",
                Some(json!({"desktop":true})),
            )?;
            let url = result["url"]
                .as_str()
                .and_then(|v| reqwest::Url::parse(v).ok())
                .filter(|url| {
                    url.scheme() == "https"
                        && url.host_str() == Some("openauth.alipay.com")
                        && url.port().is_none()
                        && url.username().is_empty()
                        && url.password().is_none()
                        && url.path() == "/oauth2/publicAppAuthorize.htm"
                })
                .ok_or_else(unavailable)?;
            let auth_state = result["state"].as_str().ok_or_else(unavailable)?;
            let verifier = result["verifier"].as_str().ok_or_else(unavailable)?;
            app.opener()
                .open_url(url.as_str(), None::<&str>)
                .map_err(|_| unavailable())?;
            *ALIPAY_ATTEMPT.lock() = Some((epoch, auth_state.into(), verifier.into()));
            Ok(json!({"status":"pending"}))
        }
        "finish" => {
            let (epoch, auth_state, verifier) =
                ALIPAY_ATTEMPT.lock().clone().ok_or_else(unavailable)?;
            if *CONNECTION_EPOCH.lock() != epoch {
                return Err(unavailable());
            }
            let result = request(
                &s,
                "POST",
                "/v1/auth/alipay/finish",
                Some(json!({"state":auth_state,"verifier":verifier})),
            )?;
            let status = result["status"].as_str().ok_or_else(unavailable)?;
            if status != "pending" {
                let mut pending = ALIPAY_ATTEMPT.lock();
                if pending
                    .as_ref()
                    .is_some_and(|(_, active, _)| active == &auth_state)
                {
                    *pending = None;
                }
            }
            if status == "signed_in" {
                finish_cloud_login(epoch, s, result["session"].clone(), &state, Some(false))?;
            }
            Ok(json!({"status":status}))
        }
        _ => Err(unavailable()),
    }
}
fn request(s: &Session, method: &str, path: &str, body: Option<Value>) -> Result<Value, AppError> {
    request_authorized(s, method, path, body, None)
}
fn invalidate_session(s: &Session) {
    let mut epoch = CONNECTION_EPOCH.lock();
    let mut current = SESSION.lock();
    // A late 401 from A must not revoke B or clear B's local workspace.
    if current
        .as_ref()
        .is_some_and(|v| v.token == s.token && v.base == s.base)
    {
        *epoch += 1;
        *current = None;
        drop(current);
        if let Some(runtime) = &s.local_runtime {
            *runtime.lock() = None;
        }
    }
}
fn request_authorized(
    s: &Session,
    method: &str,
    path: &str,
    body: Option<Value>,
    reauth: Option<&str>,
) -> Result<Value, AppError> {
    let mut builder = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(20));
    if s.cloud {
        if option_env!("XIANYU_CONTROLLED_INGRESS") == Some("1") && s.base == "https://zhishuverse.cn" {
            // Override only the socket address. TLS still verifies the official domain.
            builder = builder.resolve("zhishuverse.cn", ([127, 0, 0, 1], 18445).into());
        }
        if let Some(pem) = option_env!("XIANYU_CLOUD_CA_PEM") {
            builder = builder.add_root_certificate(
                reqwest::Certificate::from_pem(pem.as_bytes())
                    .map_err(|_| error("BILLING_TLS", "云端证书配置无效"))?,
            );
        }
    }
    let client = builder
        .build()
        .map_err(|_| error("BILLING_NETWORK", "无法创建计费连接"))?;
    let url = format!("{}{path}", s.base);
    let mut req = match method {
        "GET" => client.get(url),
        "PUT" => client.put(url),
        _ => client.post(url),
    };
    if !s.token.is_empty() {
        req = req.bearer_auth(&s.token);
    }
    if let Some(token) = reauth {
        req = req.header("x-admin-reauth", token);
    }
    if let Some(v) = body {
        req = req.json(&v);
    }
    let auth_path = matches!(path, "/v1/auth/login" | "/v1/auth/register" | "/v1/me")
        || path.starts_with("/v1/auth/phone/");
    let response = req.send().map_err(|cause| {
        if auth_path {
            return if s.cloud && option_env!("XIANYU_CONTROLLED_INGRESS") == Some("1") {
                error("ACCOUNT_NETWORK", "账户服务连接未完成，请检查本机受控 Web 隧道后再试。")
            } else if cause.is_timeout() {
                error("ACCOUNT_NETWORK", "账户连接超时，请检查网络后再试。")
            } else {
                error("ACCOUNT_NETWORK", "无法连接账户服务，请检查 HTTPS 访问后再试。")
            };
        }
        error(
            "BILLING_NETWORK",
            "计费连接失败或超时。结果可能未确认，请查询原订单或任务，不要重复创建。",
        )
    })?;
    let status = response.status();
    if !status.is_success() {
        if status.as_u16() == 401 && !path.starts_with("/v1/admin/") {
            invalidate_session(s);
        }
        return Err(error(
            if auth_path { "ACCOUNT_REJECTED" } else { "BILLING_REJECTED" },
            match (status.as_u16(), path) {
                (401, "/v1/auth/login") => "邮箱或密码不正确，或该账户当前不可登录。",
                (409, "/v1/auth/register") => "该邮箱已有账户，请切换到登录。",
                (403, "/v1/auth/login" | "/v1/auth/register") => "账户入口当前受访问限制。",
                (422 | 400, "/v1/auth/register") => "请检查邮箱格式和密码要求。",
                (401, _) => "登录已失效，请重新连接",
                (403, _) => "当前账户没有执行此操作的权限",
                (402, _) => "Credits 不足",
                (409, _) => "操作冲突或次数不足，请刷新后查看原记录",
                (_, _) if auth_path => "账户请求未完成，请稍后重试。",
                _ => "计费请求失败，请刷新查询，不会自动重试",
            },
        )
        .with_http_metadata(status.as_u16(), None));
    }
    response
        .json()
        .map_err(|_| error("BILLING_RESPONSE", "计费响应无效，未确认操作结果"))
}
#[tauri::command]
pub fn billing_connect_test(
    base_url: String,
    email: String,
    password: String,
    register: bool,
) -> Result<super::BillingStatus, AppError> {
    if !test_mode() {
        return Err(error("BILLING_DISABLED", "测试计费未启用"));
    }
    // Forget the previous identity before attempting a different login.
    let epoch = begin_connection(None);
    let mut s = Session {
        base: normalize_base(&base_url)?,
        email,
        token: String::new(),
        cloud: false,
        local_runtime: None,
    };
    if register {
        request(
            &s,
            "POST",
            "/v1/auth/register",
            Some(json!({"email":s.email,"password":password})),
        )?;
    }
    let login = request(
        &s,
        "POST",
        "/v1/auth/login",
        Some(json!({"email":s.email,"password":password})),
    )?;
    s.token = login["token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| error("BILLING_RESPONSE", "登录响应无效"))?
        .into();
    // Catalog requires an explicitly authorized tester; ordinary registration is insufficient.
    if let Err(e) = request(&s, "GET", "/v1/catalog", None) {
        let _ = request(&s, "POST", "/v1/auth/logout", Some(json!({})));
        return Err(e);
    }
    finish_connection(epoch, s, None, None)?;
    Ok(super::billing_status())
}
#[tauri::command]
pub fn billing_disconnect(state: tauri::State<'_, crate::state::AppState>) -> Result<(), AppError> {
    let (s, forget) = {
        let mut epoch = CONNECTION_EPOCH.lock();
        *epoch += 1;
        let old = SESSION.lock().take();
        let mut forget = Ok(());
        if old.as_ref().is_some_and(|s| s.cloud) {
            // Lock local data immediately, even if logout HTTP fails.
            *state.runtime.lock() = None;
            let base = state
                .bootstrap
                .load()?
                .data_root
                .ok_or_else(AppError::runtime_required)?;
            let origin = old.as_ref().unwrap().base.as_str();
            forget = remove_saved_session(origin);
            *state.runtime.lock() = Some(crate::state::RuntimeContext::open(
                crate::state::cloud_data_root(&base, origin, "signed-out"),
            )?);
        }
        (old, forget)
    };
    if let Some(s) = s {
        request(&s, "POST", "/v1/auth/logout", Some(json!({})))?;
    }
    forget
}
#[tauri::command]
pub fn billing_snapshot() -> Result<Value, AppError> {
    let s = session()?;
    if s.cloud {
        let mut wallet = request(&s, "GET", "/v1/account/wallet", None)?;
        if SESSION
            .lock()
            .as_ref()
            .is_none_or(|current| current.token != s.token)
        {
            return Err(error(
                "BILLING_IDENTITY_CHANGED",
                "账户已切换，请刷新当前账户",
            ));
        }
        let user = wallet["userId"]
            .as_str()
            .ok_or_else(|| error("BILLING_RESPONSE", "账户标识缺失"))?;
        use sha2::{Digest, Sha256};
        let scope: String = Sha256::digest(format!("{}:{user}", s.base).as_bytes())
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        wallet["status"] = json!("connected_cloud");
        wallet["testMode"] = json!(false);
        wallet["requestScope"] = json!(scope);
        return Ok(wallet);
    }
    use sha2::{Digest, Sha256};
    let request_scope: String =
        Sha256::digest(serde_json::to_vec(&(&s.base, &s.email)).expect("string tuple"))
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
    Ok(
        json!({"status":"connected_test","testMode":true,"email":s.email,"requestScope":request_scope,"role":request(&s,"GET","/v1/me",None)?["role"],"overview":request(&s,"GET","/v1/records?section=tasks",None)?,"credits":request(&s,"GET","/v1/credits",None)?,"subscription":request(&s,"GET","/v1/subscription",None)?,"subscriptions":request(&s,"GET","/v1/subscriptions",None)?,"catalog":request(&s,"GET","/v1/catalog",None)?,"ledger":request(&s,"GET","/v1/credits/ledger?limit=20",None)?,"orders":request(&s,"GET","/v1/orders",None)?,"lottery":request(&s,"GET","/v1/lottery",None)?,"lotteryHistory":request(&s,"GET","/v1/lottery/history",None)?,"tasks":request(&s,"GET","/v1/tasks",None)?}),
    )
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum AccountRequest {
    Profile,
    VerifyEmail { language: String },
    Language,
    SetLanguage { account_id: String, language: String },
    Avatar,
    UpdateAvatar { png: Option<String> },
    UpdateProfile {
        display_name: String,
    },
    ChangePassword {
        current_password: String,
        new_password: String,
    },
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum PhoneRequest {
    Status,
    Profile,
    Start { phone: String, bind: bool, purpose: Option<PhonePurpose> },
    Finish {
        challenge_id: uuid::Uuid,
        code: String,
        bind: bool,
        current_password: Option<String>,
        remember_me: Option<bool>,
        purpose: Option<PhonePurpose>,
        email: Option<String>,
        password: Option<String>,
    },
}

#[derive(Clone,Copy,Default,Deserialize)]
#[serde(rename_all="snake_case")]
pub enum PhonePurpose {
    #[default]
    Login,
    Register,
    Reset,
}

impl PhonePurpose {
    fn path(self, finish:bool) -> &'static str {
        match (self,finish) {
            (Self::Login,false)=>"/v1/auth/phone/start",
            (Self::Login,true)=>"/v1/auth/phone/finish",
            (Self::Register,false)=>"/v1/auth/phone/register/start",
            (Self::Register,true)=>"/v1/auth/phone/register/finish",
            (Self::Reset,false)=>"/v1/auth/phone/reset/start",
            (Self::Reset,true)=>"/v1/auth/phone/reset/finish",
        }
    }
}

#[tauri::command]
pub fn billing_email(input: EmailRequest,state: tauri::State<'_,crate::state::AppState>) -> Result<Value,AppError> {
    let anonymous = Session {
        base:cloud_base().ok_or_else(||error("BILLING_DISABLED","云端账户服务尚未配置"))?,
        token:String::new(),email:String::new(),cloud:true,local_runtime:Some(state.runtime.clone()),
    };
    match input {
        EmailRequest::Status => request(&anonymous,"GET","/v1/auth/email/status",None),
        EmailRequest::RegistrationPolicy => request(&anonymous,"GET","/v1/auth/captcha/status",None),
        EmailRequest::FinishVerify {challenge_id,code} => request(&session()?,"POST","/v1/auth/email/verify/finish",Some(json!({"challengeId":challenge_id,"code":code}))),
        EmailRequest::FinishReset {challenge_id,code,password} => request(&anonymous,"POST","/v1/auth/email/reset/finish",Some(json!({"challengeId":challenge_id,"code":code,"password":password}))),
        EmailRequest::Reset {email,language} => request(&anonymous,"POST","/v1/auth/email/reset/start",Some(json!({ "email":email, "language":language }))),
    }
}

#[derive(Deserialize)]
#[serde(tag="action",rename_all="snake_case",deny_unknown_fields)]
pub enum EmailRequest {
    RegistrationPolicy,
    FinishVerify { challenge_id:String, code:String },
    FinishReset { challenge_id:String, code:String, password:String },
    Status,
    Reset { email: String, language: String },
}

#[tauri::command]
pub fn billing_phone(
    input: PhoneRequest,
    state: tauri::State<'_,crate::state::AppState>,
) -> Result<Value,AppError> {
    let base = cloud_base().ok_or_else(|| error("BILLING_DISABLED","云端账户服务尚未配置"))?;
    let anonymous = Session {
        base, token:String::new(),email:String::new(),cloud:true,
        local_runtime:Some(state.runtime.clone()),
    };
    match input {
        PhoneRequest::Status => request(&anonymous,"GET","/v1/auth/phone/status",None),
        PhoneRequest::Profile => request(&session()?,"GET","/v1/account/phone",None),
        PhoneRequest::Start{phone,bind,purpose} => {
            let (s,path) = if bind {
                (session()?,"/v1/account/phone/start")
            } else {
                (anonymous,purpose.unwrap_or_default().path(false))
            };
            request(&s,"POST",path,Some(json!({"phone":phone})))
        }
        PhoneRequest::Finish{challenge_id,code,bind,current_password,remember_me,purpose,email,password} => {
            if bind {
                return request(&session()?,"POST","/v1/account/phone/finish",Some(json!({
                    "challengeId":challenge_id,"code":code,"currentPassword":current_password,
                })));
            }
            let purpose=purpose.unwrap_or_default();
            let payload=match purpose {
                PhonePurpose::Login=>json!({
                    "challengeId":challenge_id,"code":code,"rememberMe":remember_me.unwrap_or(false),
                }),
                PhonePurpose::Register=>json!({
                    "challengeId":challenge_id,"code":code,"rememberMe":remember_me.unwrap_or(false),
                    "email":email,"password":password,
                }),
                PhonePurpose::Reset=>json!({"challengeId":challenge_id,"code":code,"password":password}),
            };
            if matches!(purpose,PhonePurpose::Reset) {
                return request(&anonymous,"POST",purpose.path(true),Some(payload));
            }
            let epoch=begin_connection(Some(&state));
            let login=request(&anonymous,"POST",purpose.path(true),Some(payload))?;
            let remember=remember_me.unwrap_or(false) && login["remembered"]==true;
            finish_cloud_login(epoch,anonymous,login,&state,Some(remember))?;
            Ok(json!({"ok":true,"remembered":remember}))
        }
    }
}
#[tauri::command]
pub fn billing_account_request(input: AccountRequest) -> Result<Value, AppError> {
    let s = session()?;
    let changed = matches!(&input, AccountRequest::ChangePassword { .. });
    let result = match input {
        AccountRequest::Profile => request(&s, "GET", "/v1/me", None),
        AccountRequest::VerifyEmail { language } => request(&s,"POST","/v1/auth/email/verify/start",Some(json!({"language":language}))),
        AccountRequest::Language => request(&s, "GET", "/v1/account/language", None),
        AccountRequest::SetLanguage { account_id, language } => request(
            &s, "PUT", "/v1/account/language", Some(json!({"accountId":account_id,"language":language})),
        ),
        AccountRequest::Avatar => request(&s, "GET", "/v1/account/avatar", None),
        AccountRequest::UpdateAvatar { png } => request(
            &s, "PUT", "/v1/account/avatar", Some(json!({"png":png})),
        ),
        AccountRequest::UpdateProfile { display_name } => request(
            &s,
            "POST",
            "/v1/account/profile",
            Some(json!({"displayName":display_name})),
        ),
        AccountRequest::ChangePassword {
            current_password,
            new_password,
        } => request(
            &s,
            "POST",
            "/v1/account/password",
            Some(json!({"currentPassword":current_password,"newPassword":new_password})),
        ),
    }?;
    if changed {
        invalidate_session(&s);
    }
    if !changed
        && SESSION
            .lock()
            .as_ref()
            .is_none_or(|current| current.token != s.token || current.base != s.base)
    {
        return Err(error(
            "BILLING_IDENTITY_CHANGED",
            "账户已切换，请刷新当前账户",
        ));
    }
    Ok(result)
}
#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum WalletRequest {
    NowPayOverview,
    NowPayCreate { sku_version: String, order_id: Option<uuid::Uuid>, batch: Option<Value> },
    NowPayRefresh { id: uuid::Uuid },
    Order {
        #[serde(default)]
        method: Option<String>,
        sku: String,
        key: String,
    },
    CancelOrder {
        id: uuid::Uuid,
    },
    RefundOrder {
        id: uuid::Uuid,
    },
    Pay {
        id: uuid::Uuid,
    },
    OrderStatus {
        id: uuid::Uuid,
    },
    Records {
        section: String,
        offset: u32,
        from: String,
        to: String,
        kind: String,
        q: String,
    },
    Ledger {
        offset: u32,
    },
    Orders {
        offset: u32,
    },
    Draw {
        key: String,
    },
    Task {
        operation: super::domain::Operation,
        key: String,
        outcome: TestOutcome,
        #[serde(default)]
        prompt: String,
    },
    TaskStatus {
        id: uuid::Uuid,
    },
    Cancel {
        id: uuid::Uuid,
    },
}
#[derive(Deserialize, serde::Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TestOutcome {
    Success,
    Failure,
    Unknown,
    Timeout,
}
fn route(input: WalletRequest) -> Result<(&'static str, String, Option<Value>), AppError> {
    Ok(match input {
        WalletRequest::NowPayOverview => ("GET", "/v1/payments/nowpay".into(), None),
        WalletRequest::NowPayCreate { sku_version, order_id, batch } => (
            "POST", "/v1/payments/nowpay".into(), Some(match order_id {
                Some(id) if batch.is_some() => json!({"skuVersion":sku_version,"orderId":id,"batch":batch}),
                Some(id) => json!({"skuVersion":sku_version,"orderId":id}),
                None => json!({"skuVersion":sku_version}),
            }),
        ),
        WalletRequest::NowPayRefresh { id } => (
            "POST", format!("/v1/payments/nowpay/{id}/refresh"), Some(json!({})),
        ),
        WalletRequest::Order { sku, key, method } => (
            "POST",
            "/v1/orders".into(),
            Some(
                json!({"skuVersion":sku,"idempotencyKey":key,"paymentMethod":method.unwrap_or("mock".into())}),
            ),
        ),
        WalletRequest::CancelOrder { id } => {
            ("POST", format!("/v1/orders/{id}/cancel"), Some(json!({})))
        }
        WalletRequest::RefundOrder { id } => (
            "POST",
            format!("/v1/orders/{id}/sandbox-refund"),
            Some(json!({})),
        ),
        WalletRequest::Pay { id } => ("POST", format!("/v1/orders/{id}/mock-pay"), Some(json!({}))),
        WalletRequest::OrderStatus { id } => ("GET", format!("/v1/orders/{id}"), None),
        WalletRequest::Records {
            section,
            offset,
            from,
            to,
            kind,
            q,
        } => {
            let mut url = reqwest::Url::parse("http://127.0.0.1/v1/records").expect("static URL");
            url.query_pairs_mut()
                .append_pair("section", &section)
                .append_pair("offset", &offset.min(100000).to_string())
                .append_pair("from", &from)
                .append_pair("to", &to)
                .append_pair("kind", &kind)
                .append_pair("q", &q);
            (
                "GET",
                format!("{}?{}", url.path(), url.query().unwrap_or("")),
                None,
            )
        }
        WalletRequest::Ledger { offset } => (
            "GET",
            format!("/v1/credits/ledger?limit=20&offset={}", offset.min(100000)),
            None,
        ),
        WalletRequest::Orders { offset } => (
            "GET",
            format!("/v1/orders?offset={}", offset.min(100000)),
            None,
        ),
        WalletRequest::Draw { key } => (
            "POST",
            "/v1/lottery/draw".into(),
            Some(json!({"idempotencyKey":key})),
        ),
        WalletRequest::Task {
            operation,
            key,
            outcome,
            prompt,
        } => {
            if operation == super::domain::Operation::Research {
                return Err(error("BILLING_UNSUPPORTED", "该测试任务未开放"));
            }
            use sha2::{Digest, Sha256};
            if prompt.chars().count() > 2000 {
                return Err(error("BILLING_INVALID", "测试输入最多2000字"));
            }
            let payload = json!({"mockOutcome":outcome,"prompt":prompt});
            let hash: String = Sha256::digest(payload.to_string().as_bytes())
                .iter()
                .map(|b| format!("{b:02x}"))
                .collect();
            (
                "POST",
                "/v1/tasks".into(),
                Some(
                    json!({"operation":operation,"idempotencyKey":key,"payload":payload,"payloadSha256":hash}),
                ),
            )
        }
        WalletRequest::TaskStatus { id } => ("GET", format!("/v1/tasks/{id}"), None),
        WalletRequest::Cancel { id } => ("POST", format!("/v1/tasks/{id}/cancel"), Some(json!({}))),
    })
}
#[tauri::command]
pub fn billing_wallet_request(input: WalletRequest) -> Result<Value, AppError> {
    let s = session()?;
    if !s.cloud && matches!(&input, WalletRequest::NowPayOverview | WalletRequest::NowPayCreate { .. } | WalletRequest::NowPayRefresh { .. }) {
        return Err(error("BILLING_DISABLED", "支付宝 AI 付仅限云端账户"));
    }
    if s.cloud
        && !matches!(
            &input,
            WalletRequest::Records { .. }
                | WalletRequest::Ledger { .. }
                | WalletRequest::Orders { .. }
                | WalletRequest::OrderStatus { .. }
                | WalletRequest::TaskStatus { .. }
                | WalletRequest::Cancel { .. }
                | WalletRequest::NowPayOverview
                | WalletRequest::NowPayCreate { .. }
                | WalletRequest::NowPayRefresh { .. }
        )
    {
        if matches!(&input, WalletRequest::Task { .. })
            || request(&s, "GET", "/v1/account/wallet", None)?["commerceSandbox"] != true
        {
            return Err(error(
                "BILLING_DISABLED",
                "正式支付尚未开放；模拟充值仅限服务端授权的测试账户，云端不接受客户端指定 AI 结果",
            ));
        }
    }
    let (method, path, body) = route(input)?;
    let result = request(&s, method, &path, body)?;
    if SESSION
        .lock()
        .as_ref()
        .is_none_or(|v| v.token != s.token || v.base != s.base)
    {
        return Err(error(
            "BILLING_IDENTITY_CHANGED",
            "账户已切换，请刷新当前账户",
        ));
    }
    Ok(result)
}

#[tauri::command]
pub fn billing_open_nowpay(url: String, app: tauri::AppHandle) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    let parsed = reqwest::Url::parse(&url).map_err(|_| error("BILLING_URL", "支付宝链接无效"))?;
    if !session()?.cloud || parsed.scheme() != "https"
        || parsed.host_str() != Some("mobilecodec.alipay.com") || parsed.port().is_some()
        || !parsed.username().is_empty() || parsed.password().is_some() || url.len() > 512
    {
        return Err(error("BILLING_URL", "仅支持支付宝官方购买链接"));
    }
    app.opener().open_url(parsed.to_string(), None::<&str>)
        .map_err(|_| error("BILLING_URL", "无法打开系统浏览器"))
}

#[tauri::command]
pub fn billing_export_mock_image(id: uuid::Uuid) -> Result<Value, AppError> {
    let s = session()?;
    let task = request(&s, "GET", &format!("/v1/tasks/{id}"), None)?;
    let root = crate::rehearsal::root()?
        .ok_or_else(|| error("BILLING_EXPORT", "仅隔离验收目录可导出模拟图片"))?;
    let directory = root.join("mock-exports");
    if directory.exists() && directory.symlink_metadata()?.file_type().is_symlink() {
        return Err(error("BILLING_EXPORT", "导出目录不允许链接"));
    }
    #[cfg(windows)]
    if directory.exists() {
        use std::os::windows::fs::MetadataExt;
        if directory.symlink_metadata()?.file_attributes() & 0x400 != 0 {
            return Err(error("BILLING_EXPORT", "导出目录不允许重解析点"));
        }
    }
    std::fs::create_dir_all(&directory)?;
    export_mock_bytes(&task, id, &directory)
}
fn export_mock_bytes(
    task: &Value,
    id: uuid::Uuid,
    directory: &std::path::Path,
) -> Result<Value, AppError> {
    if task["id"] != id.to_string()
        || task["status"] != "succeeded"
        || task["result"]["simulated"] != true
    {
        return Err(error("BILLING_EXPORT", "任务尚未完成或不是模拟结果"));
    }
    let svg = task["result"]["imageSvg"]
        .as_str()
        .filter(|s| s.len() <= 100000 && s.starts_with("<svg "))
        .ok_or_else(|| error("BILLING_EXPORT", "没有可导出的模拟图片"))?;
    use sha2::{Digest, Sha256};
    use std::io::Write;
    let hash: String = Sha256::digest(svg.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let path = directory.join(format!("mock-{id}-{}.svg", uuid::Uuid::new_v4()));
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)?;
    file.write_all(svg.as_bytes())?;
    file.sync_all()?;
    Ok(json!({"path":path,"bytes":svg.len(),"sha256":hash,"simulated":true}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cloud_origin_requires_https_without_credentials_or_paths() {
        assert_eq!(
            normalize_cloud_base("https://api.example.invalid:8843/").unwrap(),
            "https://api.example.invalid:8843"
        );
        for url in [
            "http://api.example.invalid:8843",
            "https://user:secret@example.test",
            "https://example.test/v1",
            "https://example.test?key=secret",
            "https://example.test/#fragment",
        ] {
            assert!(normalize_cloud_base(url).is_err());
        }
    }
    #[test]
    fn mock_export_preserves_bytes_and_rejects_non_success_without_overwrite() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../.build-cache/temp/mock-export-test")
            .join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir_all(&dir).unwrap();
        let id = uuid::Uuid::new_v4();
        let svg = "<svg xmlns=\"http://www.w3.org/2000/svg\">测试</svg>";
        let task = json!({"id":id,"status":"succeeded","result":{"simulated":true,"imageSvg":svg}});
        let first = export_mock_bytes(&task, id, &dir).unwrap();
        let second = export_mock_bytes(&task, id, &dir).unwrap();
        assert_ne!(first["path"], second["path"]);
        assert_eq!(first["sha256"], second["sha256"]);
        assert_eq!(
            std::fs::read(first["path"].as_str().unwrap()).unwrap(),
            svg.as_bytes()
        );
        let mut bad = task;
        bad["status"] = json!("pending_reconciliation");
        assert!(export_mock_bytes(&bad, id, &dir).is_err());
    }

    #[test]
    fn loopback_http_serializes_order_and_never_follows_redirects_or_retries() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        for status in [200, 302, 500] {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut bytes = Vec::new();
                let split;
                loop {
                    let mut buf = [0; 1024];
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                    if let Some(i) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                        split = i + 4;
                        break;
                    }
                }
                let header = String::from_utf8(bytes[..split].to_vec()).unwrap();
                assert!(header.starts_with("POST /v1/orders HTTP/1.1"));
                let length: usize = header
                    .lines()
                    .find_map(|l| {
                        l.to_ascii_lowercase()
                            .strip_prefix("content-length: ")
                            .map(|v| v.parse().unwrap())
                    })
                    .unwrap();
                while bytes.len() < split + length {
                    let mut buf = [0; 1024];
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                }
                let body: Value = serde_json::from_slice(&bytes[split..split + length]).unwrap();
                assert_eq!(
                    body,
                    json!({"skuVersion":"fixture","idempotencyKey":"stable-key","paymentMethod":"mock"})
                );
                let response = format!("HTTP/1.1 {status} Test\r\nContent-Type: application/json\r\nContent-Length: 2\r\nLocation: http://{address}/forbidden\r\nConnection: close\r\n\r\n{{}}");
                stream.write_all(response.as_bytes()).unwrap();
                drop(stream);
                listener.set_nonblocking(true).unwrap();
                std::thread::sleep(Duration::from_millis(100));
                assert_eq!(
                    listener.accept().unwrap_err().kind(),
                    std::io::ErrorKind::WouldBlock
                );
            });
            let s = Session {
                base: format!("http://{address}"),
                token: String::new(),
                email: "fixture@example.test".into(),
                cloud: false,
                local_runtime: None,
            };
            let (method, path, body) = route(WalletRequest::Order {
                sku: "fixture".into(),
                method: None,
                key: "stable-key".into(),
            })
            .unwrap();
            let response = request(&s, method, &path, body);
            assert_eq!(response.is_ok(), status == 200);
            server.join().unwrap();
        }
    }
    #[test]
    fn exact_loopback_only() {
        for bad in [
            "http://127.0.0.1.evil.test",
            "http://127.0.0.1@evil.test",
            "https://127.0.0.1",
            "http://localhost.evil.test",
            "http://127.0.0.1/path",
            "http://127.0.0.1?secret=x",
        ] {
            assert!(normalize_base(bad).is_err());
        }
        assert_eq!(
            normalize_base("http://127.0.0.1:8787/").unwrap(),
            "http://127.0.0.1:8787"
        );
    }
    #[test]
    fn forged_amount_and_winning_result_rejected() {
        assert!(serde_json::from_value::<WalletRequest>(
            json!({"action":"draw","key":"k","prize":"big"})
        )
        .is_err());
        assert!(serde_json::from_value::<WalletRequest>(
            json!({"action":"order","sku":"test","key":"k","credits":99999})
        )
        .is_err());
    }
    #[test]
    fn task_route_never_uses_supplier_or_client_balance() {
        let (method, path, body) = route(WalletRequest::Task {
            operation: super::super::domain::Operation::ImageGeneration,
            key: "k".into(),
            outcome: TestOutcome::Success,
            prompt: "模拟图片".into(),
        })
        .unwrap();
        assert_eq!(method, "POST");
        assert_eq!(path, "/v1/tasks");
        let body = body.unwrap();
        assert_eq!(body["operation"], "image_generation");
        assert!(body.get("price").is_none());
        assert!(body.get("userId").is_none());
        assert_eq!(body["payloadSha256"].as_str().unwrap().len(), 64);
    }
}

/// The connected server owns all billing decisions. No fallback to a desktop supplier.
pub fn managed_connected() -> bool {
    !crate::app_mode::current().personal() && SESSION.lock().is_some()
}
pub async fn managed_execute(
    operation: &str,
    key: &str,
    payload: Value,
) -> Result<Value, AppError> {
    managed_execute_for_session(session()?, operation, key, payload).await
}
async fn managed_execute_for_session(
    s: Session,
    operation: &str,
    key: &str,
    payload: Value,
) -> Result<Value, AppError> {
    let body = json!({"operation":operation,"idempotencyKey":key,"payloadSha256":crate::providers::vision::sha256(payload.to_string().as_bytes()),"payload":payload});
    let initial = managed_request(s.clone(), "POST".into(), "/v1/tasks".into(), Some(body)).await?;
    let id = initial["id"]
        .as_str()
        .ok_or_else(|| error("BILLING_RESPONSE", "任务编号缺失"))?
        .to_owned();
    let mut lease = ManagedLease {
        session: s.clone(),
        id: id.clone(),
        finished: false,
    };
    let mut task = initial;
    let deadline = tokio::time::Instant::now()
        + Duration::from_secs(if matches!(operation, "image_generation" | "image_edit") {
            690
        } else {
            240
        });
    while tokio::time::Instant::now() < deadline {
        if SESSION
            .lock()
            .as_ref()
            .is_none_or(|current| current.token != s.token)
        {
            return Err(error(
                "BILLING_IDENTITY_CHANGED",
                "账户已切换，原任务保留在原账户记录中",
            ));
        }
        match task["status"].as_str().unwrap_or("") {
            "settled" | "succeeded" => {
                lease.finished = true;
                let mut result = task["result"].clone();
                result["billing"] = json!({"taskId":id,"reserved":task["reserved"],"settled":task["settled"],"ruleVersion":task["ruleVersion"]});
                return Ok(result);
            }
            "refunded" | "failed" => {
                lease.finished = true;
                return Err(error(
                    "BILLING_TASK_FAILED",
                    "生成失败，额度已按任务状态释放；请查看使用记录",
                ));
            }
            "pending_reconciliation" => {
                lease.finished = true;
                return Err(error(
                    "BILLING_PENDING",
                    "结果待核对，额度仍冻结，请在使用记录查询原任务；不会自动重试",
                ));
            }
            "reserved" | "submitted" | "cancel_requested" => {}
            _ => return Err(error("BILLING_RESPONSE", "任务状态异常，请查询使用记录")),
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
        task = managed_request(s.clone(), "GET".into(), format!("/v1/tasks/{id}"), None).await?;
    }
    lease.finished = true; // A UI wait deadline is not a user's cancellation or permission to redispatch.
    Err(error(
        "BILLING_PENDING",
        "等待超时，请查看原任务记录；不会自动重新生成",
    ))
}
async fn managed_request(
    s: Session,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, AppError> {
    tauri::async_runtime::spawn_blocking(move || request(&s, &method, &path, body))
        .await
        .map_err(|_| error("BILLING_NETWORK", "任务连接中断"))?
}
struct ManagedLease {
    session: Session,
    id: String,
    finished: bool,
}
impl Drop for ManagedLease {
    fn drop(&mut self) {
        if !self.finished {
            let s = self.session.clone();
            let id = self.id.clone();
            std::thread::spawn(move || {
                let _ = request(
                    &s,
                    "POST",
                    &format!("/v1/tasks/{id}/cancel"),
                    Some(json!({})),
                );
            });
        }
    }
}

#[cfg(test)]
mod managed_transport_tests {
    use super::*;
    use std::io::{Read, Write};
    #[test]
    fn expired_identity_locks_local_data_but_late_401_preserves_new_login() {
        let root = crate::database::test_data_root()
            .join(format!("session-expiry-{}", uuid::Uuid::new_v4()));
        let runtime = std::sync::Arc::new(Mutex::new(Some(
            crate::state::RuntimeContext::open(&root).unwrap(),
        )));
        let old = Session {
            base: "https://example.invalid".into(),
            token: "old".into(),
            email: "a@example.test".into(),
            cloud: true,
            local_runtime: Some(runtime.clone()),
        };
        let new = Session {
            token: "new".into(),
            ..old.clone()
        };
        *SESSION.lock() = Some(new.clone());
        let epoch = *CONNECTION_EPOCH.lock();
        invalidate_session(&old);
        assert_eq!(SESSION.lock().as_ref().unwrap().token, "new");
        assert!(runtime.lock().is_some());
        assert_eq!(*CONNECTION_EPOCH.lock(), epoch);
        invalidate_session(&new);
        assert!(SESSION.lock().is_none());
        assert!(runtime.lock().is_none());
        assert_eq!(*CONNECTION_EPOCH.lock(), epoch + 1);
        // Expiration locks the handle, never erases the account's persisted data.
        assert!(root.exists());
        std::fs::remove_dir_all(&root).unwrap();
    }
    #[test]
    fn workbench_uses_server_settled_success_without_retry_and_preserves_parameters() {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let s = Session {
            base,
            token: "fixture-session".into(),
            email: "fixture@example.test".into(),
            cloud: false,
            local_runtime: None,
        };
        *SESSION.lock() = Some(s.clone());
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            stream
                .set_read_timeout(Some(Duration::from_secs(3)))
                .unwrap();
            let mut raw = Vec::new();
            let mut buffer = [0; 4096];
            let body_start;
            loop {
                let n = stream.read(&mut buffer).unwrap();
                assert!(n > 0);
                raw.extend_from_slice(&buffer[..n]);
                if let Some(i) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                    body_start = i + 4;
                    break;
                }
            }
            let header = String::from_utf8_lossy(&raw[..body_start]).to_lowercase();
            let len: usize = header
                .lines()
                .find_map(|l| l.strip_prefix("content-length:"))
                .unwrap()
                .trim()
                .parse()
                .unwrap();
            while raw.len() < body_start + len {
                let n = stream.read(&mut buffer).unwrap();
                assert!(n > 0);
                raw.extend_from_slice(&buffer[..n]);
            }
            assert!(header.starts_with("post /v1/tasks "));
            let body: Value = serde_json::from_slice(&raw[body_start..body_start + len]).unwrap();
            assert_eq!(body["payload"]["quality"], "high");
            assert_eq!(body["payload"]["size"], "1152x1536");
            assert_eq!(body["payload"]["n"], 1);
            assert_eq!(body["idempotencyKey"], "same-request");
            assert!(body.get("price").is_none());
            let reply=json!({"id":"fixture-task","status":"succeeded","reserved":10,"settled":10,"ruleVersion":"fixture-v1","result":{"simulated":true,"text":"persisted"}}).to_string();
            write!(stream,"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",reply.len(),reply).unwrap();
            body
        });
        let result = tauri::async_runtime::block_on(managed_execute_for_session(
            s,
            "image_generation",
            "same-request",
            json!({"origin":"workbench","prompt":"test","quality":"high","size":"1152x1536","n":1}),
        ))
        .unwrap();
        assert_eq!(result["billing"]["settled"], 10);
        assert_eq!(result["text"], "persisted");
        server.join().unwrap();
        *SESSION.lock() = None;
    }
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "snake_case", deny_unknown_fields)]
pub enum AdminRequest {
    Grant {
        id: uuid::Uuid,
        key: String,
        amount: i64,
        days: i64,
        reason: String,
        reauth: String,
    },
    Snapshot,
    Reauth {
        password: String,
    },
    Change {
        kind: String,
        id: String,
        value: Value,
        reason: String,
        reauth: String,
    },
    Reconcile {
        id: uuid::Uuid,
        actual_micros: i64,
        reason: String,
        reauth: String,
    },
}
#[tauri::command]
pub fn billing_admin_request(input: AdminRequest) -> Result<Value, AppError> {
    let s = session()?;
    match input {
        AdminRequest::Grant {
            id,
            key,
            amount,
            days,
            reason,
            reauth,
        } => request_authorized(
            &s,
            "POST",
            &format!("/v1/admin/credits/{id}/grant"),
            Some(json!({"idempotencyKey":key,"amount":amount,"days":days,"reason":reason})),
            Some(&reauth),
        ),
        AdminRequest::Snapshot => request(&s, "GET", "/v1/admin/snapshot", None),
        AdminRequest::Reauth { password } => request(
            &s,
            "POST",
            "/v1/admin/reauth",
            Some(json!({"password":password})),
        ),
        AdminRequest::Change {
            kind,
            id,
            value,
            reason,
            reauth,
        } => {
            if !matches!(
                kind.as_str(),
                "model" | "budget" | "product" | "user" | "campaign" | "prize" | "pricing"
            ) || id.is_empty()
                || id.len() > 150
                || !id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || "-_:".contains(c))
            {
                return Err(error("BILLING_ADMIN_INPUT", "配置标识无效"));
            }
            request_authorized(
                &s,
                "POST",
                &format!("/v1/admin/config/{kind}/{id}"),
                Some(json!({"value":value,"reason":reason})),
                Some(&reauth),
            )
        }
        AdminRequest::Reconcile {
            id,
            actual_micros,
            reason,
            reauth,
        } => request_authorized(
            &s,
            "POST",
            &format!("/v1/admin/costs/{id}/reconcile"),
            Some(json!({"actual_micros":actual_micros,"reason":reason})),
            Some(&reauth),
        ),
    }
}

/// Fixed account-scoped V2 endpoint: no arbitrary URL, bearer, user ID or provider key from JS.
#[tauri::command]
pub fn platform_request(input: Value) -> Result<Value, AppError> {
    let s = session()?;
    if input.to_string().len() > 64000 {
        return Err(error("PLATFORM_INVALID", "请求过大"));
    }
    let result = request(&s, "POST", "/v1/platform/action", Some(input))?;
    if SESSION
        .lock()
        .as_ref()
        .is_none_or(|v| v.token != s.token || v.base != s.base)
    {
        return Err(error("BILLING_IDENTITY_CHANGED", "账户已切换"));
    }
    Ok(result)
}

fn workspace_id(id: &str) -> Result<(), AppError> {
    if id.is_empty()
        || id.len() > 96
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(AppError::invalid_input("云端记录标识无效"));
    }
    Ok(())
}

fn same_identity(s: &Session) -> Result<(), AppError> {
    if SESSION
        .lock()
        .as_ref()
        .is_none_or(|v| v.token != s.token || v.base != s.base)
    {
        return Err(error("BILLING_IDENTITY_CHANGED", "账户已切换"));
    }
    Ok(())
}

fn workspace_list(kind: &str) -> Result<Value, AppError> {
    let s = session()?;
    let response = request(&s, "GET", "/v1/workspace", None)?;
    same_identity(&s)?;
    let drafts: Vec<_> = response["entries"]
        .as_array()
        .ok_or_else(|| error("BILLING_RESPONSE", "工作区响应无效"))?
        .iter()
        .filter(|entry| entry["kind"] == kind && entry["value"].is_object())
        .cloned()
        .collect();
    Ok(json!(drafts))
}

#[tauri::command]
pub fn workspace_list_drafts() -> Result<Value, AppError> {
    workspace_list("draft")
}

#[tauri::command]
pub fn workspace_list_templates() -> Result<Value, AppError> {
    workspace_list("template")
}

fn workspace_value(
    response: &Value,
    kind: &str,
    id: &str,
    revision: i64,
) -> Result<Value, AppError> {
    response["entries"]
        .as_array()
        .and_then(|entries| {
            entries.iter().find(|entry| {
                entry["kind"] == kind
                    && entry["id"] == id
                    && entry["revision"] == revision
                    && entry["value"].is_object()
            })
        })
        .map(|entry| entry["value"].clone())
        .ok_or_else(|| AppError::invalid_input("云端记录已变化，请刷新列表"))
}

#[tauri::command]
pub fn workspace_upload_draft(
    id: String,
    base_revision: i64,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Value, AppError> {
    workspace_id(&id)?;
    let (s, draft) = {
        let _epoch = CONNECTION_EPOCH.lock();
        let s = session()?;
        let runtime = state.runtime.lock();
        let context = runtime.as_ref().ok_or_else(AppError::runtime_required)?;
        let draft = crate::mvp::list(&context.connection)?
            .into_iter()
            .find(|draft| draft.id == id)
            .ok_or_else(|| AppError::invalid_input("请先保存本地草稿"))?;
        (s, draft)
    };
    let mut value =
        serde_json::to_value(draft).map_err(|_| AppError::invalid_input("草稿格式无效"))?;
    // Reference context may contain local-only provenance. Upload the editable draft fields.
    value
        .as_object_mut()
        .expect("MvpDraft is an object")
        .remove("referenceContext");
    let result = request(
        &s,
        "PUT",
        &format!("/v1/workspace/draft/{id}"),
        Some(json!({"baseRevision":base_revision,"value":value})),
    )?;
    same_identity(&s)?;
    Ok(result)
}

#[tauri::command]
pub fn workspace_import_draft(
    id: String,
    revision: i64,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<crate::mvp::MvpDraft, AppError> {
    workspace_id(&id)?;
    let s = session()?;
    let response = request(&s, "GET", "/v1/workspace", None)?;
    let mut draft: crate::mvp::DraftInput =
        serde_json::from_value(workspace_value(&response, "draft", &id, revision)?)
            .map_err(|_| AppError::invalid_input("云端草稿字段不完整"))?;
    draft.id = None;
    let _epoch = CONNECTION_EPOCH.lock();
    same_identity(&s)?;
    let runtime = state.runtime.lock();
    let context = runtime.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::mvp::save(&context.connection, draft)
}

#[tauri::command]
pub fn workspace_upload_template(
    id: String,
    base_revision: i64,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Value, AppError> {
    workspace_id(&id)?;
    let (s, template) = {
        let _epoch = CONNECTION_EPOCH.lock();
        let s = session()?;
        let runtime = state.runtime.lock();
        let context = runtime.as_ref().ok_or_else(AppError::runtime_required)?;
        let template = crate::mvp_library::templates(&context.connection)?
            .into_iter()
            .find(|template| template.id == id)
            .ok_or_else(|| AppError::invalid_input("请先保存本地模板"))?;
        (s, template)
    };
    let result = request(
        &s,
        "PUT",
        &format!("/v1/workspace/template/{id}"),
        Some(json!({"baseRevision":base_revision,"value":template})),
    )?;
    same_identity(&s)?;
    Ok(result)
}

#[tauri::command]
pub fn workspace_import_template(
    id: String,
    revision: i64,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<crate::mvp_library::Template, AppError> {
    workspace_id(&id)?;
    let s = session()?;
    let response = request(&s, "GET", "/v1/workspace", None)?;
    let value = workspace_value(&response, "template", &id, revision)?;
    let mut template: crate::mvp_library::Template =
        serde_json::from_value(value).map_err(|_| AppError::invalid_input("云端模板字段不完整"))?;
    template.id.clear();
    let _epoch = CONNECTION_EPOCH.lock();
    same_identity(&s)?;
    let runtime = state.runtime.lock();
    let context = runtime.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::mvp_library::save(&context.connection, template)
}
#[tauri::command]
pub fn platform_open_source(url: String, app: tauri::AppHandle) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    let u = reqwest::Url::parse(&url).map_err(|_| error("PLATFORM_URL", "链接无效"))?;
    let h = u.host_str().unwrap_or("");
    if u.scheme() != "https"
        || !u.username().is_empty()
        || u.password().is_some()
        || u.port().is_some()
        || !["xiaohongshu.com", "goofish.com", "xhslink.com"]
            .iter()
            .any(|d| h == *d || h.ends_with(&format!(".{d}")))
    {
        return Err(error("PLATFORM_URL", "只允许平台官方 HTTPS 链接"));
    }
    app.opener()
        .open_url(u.as_str(), None::<&str>)
        .map_err(|_| error("PLATFORM_URL", "无法打开平台页面"))
}
