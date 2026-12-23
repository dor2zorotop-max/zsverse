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
const ATTACHMENT_CACHE_TTL: Duration = Duration::from_secs(12 * 3600);
static ATTACHMENT_CACHE: LazyLock<
    Mutex<std::collections::HashMap<(String, String, String), (String, std::time::Instant)>>,
> = LazyLock::new(|| Mutex::new(std::collections::HashMap::new()));
static RESTORE_RUNNING: Mutex<()> = Mutex::new(());
#[cfg(test)]
static SESSION_TEST: Mutex<()> = Mutex::new(());
fn begin_connection(state: Option<&crate::state::AppState>) -> u64 {
    let mut epoch = CONNECTION_EPOCH.lock();
    *epoch += 1;
    *ALIPAY_ATTEMPT.lock() = None;
    ATTACHMENT_CACHE.lock().clear();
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
    receipt: Option<String>,
    display_name: Option<String>,
    invite_code: Option<String>,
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
    let registered_zs_card = if register {
        let mut body = json!({"email":s.email,"password":password,"receipt":receipt});
        if let Some(code) = invite_code.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
            body["inviteCode"] = json!(code);
        }
        if let Some(name) = display_name.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
            body["displayName"] = json!(name);
        }
        let reg = request(
            &s,
            "POST",
            "/v1/auth/register",
            Some(body),
        )?;
        reg.get("zsCard").filter(|v| v.is_object()).cloned()
    } else {
        None
    };
    let login = request(
        &s,
        "POST",
        "/v1/auth/login",
        Some(json!({"email":s.email,"password":password,"rememberMe":remember_me.unwrap_or(false)})),
    )?;
    let remember = remember_me.unwrap_or(false) && login["remembered"] == true;
    finish_cloud_login(epoch, s, login, &state, Some(remember))?;
    Ok(super::billing_status_with_card(remember, registered_zs_card))
}

#[tauri::command]
pub fn billing_admin_test_login(
    code: String,
    remember_me: bool,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<super::BillingStatus, AppError> {
    let base = cloud_base().ok_or_else(|| error("BILLING_DISABLED", "云端账户服务尚未配置"))?;
    let epoch = begin_connection(Some(&state));
    let session = Session {
        base,
        token: String::new(),
        email: String::new(),
        cloud: true,
        local_runtime: Some(state.runtime.clone()),
    };
    let login = request(
        &session,
        "POST",
        "/v1/auth/admin-test-login",
        Some(json!({"code": code, "rememberMe": remember_me})),
    )?;
    let remember = remember_me && login["remembered"] == true;
    finish_cloud_login(epoch, session, login, &state, Some(remember))?;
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
        "DELETE" => client.delete(url),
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
    let auth_path = matches!(path, "/v1/auth/login" | "/v1/auth/admin-test-login" | "/v1/auth/register" | "/v1/me")
        || path.starts_with("/v1/auth/phone/") || path.starts_with("/v1/auth/email/");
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
        if status.as_u16() == 401
            && !path.starts_with("/v1/admin/")
            && path != "/v1/auth/accounts/switch"
        {
            invalidate_session(s);
        }
        let body_json = response.json::<Value>().ok();
        let structured_code = body_json.as_ref().and_then(|v| {
            match v["code"].as_str()? {
                "quote_stale" | "quote_required" => Some("BILLING_QUOTE_STALE"),
                "display_name_required" => Some("DISPLAY_NAME_REQUIRED"),
                "invalid_display_name" => Some("INVALID_DISPLAY_NAME"),
                _ => None,
            }
        });
        let structured_msg = body_json.as_ref().and_then(|v| {
            let code = v["code"].as_str()?;
            if matches!(code, "display_name_required" | "invalid_display_name") {
                v["message"]
                    .as_str()
                    .map(str::trim)
                    .filter(|m| !m.is_empty() && m.chars().count() <= 240)
            } else {
                None
            }
        });
        let detail = structured_msg.unwrap_or(match (status.as_u16(), path) {
            (401, "/v1/auth/login") => "邮箱或密码不正确，或该账户当前不可登录。",
            (401, "/v1/auth/admin-test-login") => "内测码无效或已过期。",
            (409, "/v1/auth/register") => "该邮箱已有账户，请切换到登录。",
            (403, "/v1/auth/login" | "/v1/auth/register") => "账户入口当前受访问限制。",
            (422 | 400, "/v1/auth/register" | "/v1/auth/phone/register/finish") => "请检查昵称（2–24 字符）、邮箱格式和密码要求。",
            (401, _) => "登录已失效，请重新连接",
            (403, _) => "当前账户没有执行此操作的权限",
            (402, _) => "Credits 不足",
            (409, _) if structured_code == Some("BILLING_QUOTE_STALE") => "报价已变化，请刷新后确认新报价",
            (409, _) => "操作冲突或次数不足，请刷新后查看原记录",
            (_, _) if auth_path => "账户请求未完成，请稍后重试。",
            _ => "计费请求失败，请刷新查询，不会自动重试",
        });
        return Err(error(
            structured_code.unwrap_or(if auth_path { "ACCOUNT_REJECTED" } else { "BILLING_REJECTED" }),
            detail,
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
    display_name: Option<String>,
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
    let registered_zs_card = if register {
        let name = display_name
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
            .unwrap_or("测试账户");
        let reg = request(
            &s,
            "POST",
            "/v1/auth/register",
            Some(json!({"email":s.email,"password":password,"displayName":name})),
        )?;
        reg.get("zsCard").filter(|v| v.is_object()).cloned()
    } else {
        None
    };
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
    Ok(super::billing_status_with_card(false, registered_zs_card))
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
        let scope = cloud_request_scope(&s, &wallet["userId"])?;
        wallet["status"] = json!("connected_cloud");
        wallet["testMode"] = json!(false);
        wallet["requestScope"] = json!(scope);
        if let Some(db) = query_store(&s)? {
            let mut statement = db.prepare("SELECT task_id,operation FROM accepted")?;
            let pending = statement.query_map([], |r| Ok(json!({
                "id":r.get::<_,String>(0)?, "operation":r.get::<_,String>(1)?
            })))?.collect::<Result<Vec<_>,_>>()?;
            wallet["acceptedTasks"] = json!(pending);
        }
        same_identity(&s)?;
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
    Invite,
    TestCredits { code: String },
    Profile,
    Accounts,
    SwitchAccount {
        #[serde(default)]
        email: Option<String>,
        #[serde(default)]
        password: Option<String>,
        #[serde(default)]
        code: Option<String>,
        #[serde(default, alias = "rememberMe")]
        remember_me: Option<bool>,
    },
    RemoveAccount {
        id: uuid::Uuid,
    },
    VerifyEmail { language: String, receipt: Option<String> },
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
        display_name: Option<String>,
        invite_code: Option<String>,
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
        EmailRequest::Status => {
            let status = || request(&anonymous, "GET", "/v1/auth/email/status", None);
            match status() {
                Err(err) if err.code == "ACCOUNT_NETWORK" => status(),
                result => result,
            }
        }
        EmailRequest::RegistrationPolicy => request(&anonymous,"GET","/v1/auth/captcha/status",None),
        EmailRequest::FinishVerify {challenge_id,code} => request(&session()?,"POST","/v1/auth/email/verify/finish",Some(json!({"challengeId":challenge_id,"code":code}))),
        EmailRequest::FinishReset {challenge_id,code,password} => request(&anonymous,"POST","/v1/auth/email/reset/finish",Some(json!({"challengeId":challenge_id,"code":code,"password":password}))),
        EmailRequest::Reset {email,language,receipt} => request(&anonymous,"POST","/v1/auth/email/reset/start",Some(json!({ "email":email, "language":language,"receipt":receipt }))),
    }
}

#[derive(Deserialize)]
#[serde(tag="action",rename_all="snake_case",deny_unknown_fields)]
pub enum EmailRequest {
    RegistrationPolicy,
    FinishVerify { challenge_id:String, code:String },
    FinishReset { challenge_id:String, code:String, password:String },
    Status,
    Reset { email: String, language: String, receipt: Option<String> },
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
        PhoneRequest::Finish{challenge_id,code,bind,current_password,remember_me,purpose,email,password,display_name,invite_code} => {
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
                PhonePurpose::Register=> {
                    let mut body = json!({
                        "challengeId":challenge_id,"code":code,"rememberMe":remember_me.unwrap_or(false),
                        "email":email,"password":password,
                        "inviteCode":invite_code,
                    });
                    if let Some(name) = display_name.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
                        body["displayName"] = json!(name);
                    }
                    body
                }
                PhonePurpose::Reset=>json!({"challengeId":challenge_id,"code":code,"password":password}),
            };
            if matches!(purpose,PhonePurpose::Reset) {
                return request(&anonymous,"POST",purpose.path(true),Some(payload));
            }
            let epoch=begin_connection(Some(&state));
            let login=request(&anonymous,"POST",purpose.path(true),Some(payload))?;
            let zs_card = if matches!(purpose, PhonePurpose::Register) {
                login.get("zsCard").filter(|v| v.is_object()).cloned()
            } else {
                None
            };
            let remember=remember_me.unwrap_or(false) && login["remembered"]==true;
            finish_cloud_login(epoch,anonymous,login,&state,Some(remember))?;
            let mut resp = json!({"ok":true,"remembered":remember});
            if let Some(card) = zs_card {
                resp["zsCard"] = card;
            }
            Ok(resp)
        }
    }
}
#[tauri::command]
pub fn billing_account_request(
    input: AccountRequest,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Value, AppError> {
    let s = session()?;
    if let AccountRequest::SwitchAccount {
        email,
        password,
        code,
        remember_me,
    } = input
    {
        let remember_req = remember_me.unwrap_or(false);
        let body = if let Some(admin_code) = code.as_deref().map(str::trim).filter(|v| !v.is_empty()) {
            json!({ "code": admin_code, "rememberMe": remember_req })
        } else {
            let target_email = email
                .as_deref()
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .ok_or_else(|| error("ACCOUNT_REJECTED", "请输入有效邮箱。"))?;
            let target_pwd = password
                .as_deref()
                .filter(|v| !v.is_empty())
                .ok_or_else(|| error("ACCOUNT_REJECTED", "请输入密码。"))?;
            json!({ "email": target_email, "password": target_pwd, "rememberMe": remember_req })
        };
        let login = request(&s, "POST", "/v1/auth/accounts/switch", Some(body))?;
        let remember = remember_req && login["remembered"] == true;
        let epoch = begin_connection(Some(&state));
        let next = Session {
            base: s.base.clone(),
            token: String::new(),
            email: String::new(),
            cloud: s.cloud,
            local_runtime: Some(state.runtime.clone()),
        };
        finish_cloud_login(epoch, next, login.clone(), &state, Some(remember))?;
        return Ok(login);
    }
    let changed = matches!(&input, AccountRequest::ChangePassword { .. });
    let result = match input {
        AccountRequest::Profile => request(&s, "GET", "/v1/me", None),
        AccountRequest::Accounts => request(&s, "GET", "/v1/auth/accounts", None),
        AccountRequest::RemoveAccount { id } => {
            request(&s, "DELETE", &format!("/v1/auth/accounts/{id}"), None)
        }
        AccountRequest::SwitchAccount { .. } => unreachable!(),
        AccountRequest::Invite => request(&s, "GET", "/v1/account/invite", None),
        AccountRequest::TestCredits { code } => request(
            &s, "POST", "/v1/account/test-credits", Some(json!({"code":code})),
        ),
        AccountRequest::VerifyEmail { language, receipt } => request(&s,"POST","/v1/auth/email/verify/start",Some(json!({"language":language,"receipt":receipt}))),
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
    NowPayCancel { id: uuid::Uuid },
    TestRecharge {
        #[serde(alias = "skuVersion")]
        sku_version: String,
        #[serde(alias = "idempotencyKey")]
        key: String,
    },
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
    Quote {
        operation: String,
        payload: Value,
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
        WalletRequest::NowPayCancel { id } => (
            "POST", format!("/v1/payments/nowpay/{id}/cancel"), Some(json!({})),
        ),
        WalletRequest::NowPayRefresh { id } => (
            "POST", format!("/v1/payments/nowpay/{id}/refresh"), Some(json!({})),
        ),
        WalletRequest::TestRecharge { sku_version, key } => (
            "POST",
            "/v1/payments/test-recharge".into(),
            Some(json!({"skuVersion": sku_version, "idempotencyKey": key})),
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
        WalletRequest::Quote { operation, payload } => (
            "POST",
            "/v1/tasks/quote".into(),
            Some(json!({"operation": operation, "payload": payload})),
        ),
        WalletRequest::TaskStatus { id } => ("GET", format!("/v1/tasks/{id}"), None),
        WalletRequest::Cancel { id } => ("POST", format!("/v1/tasks/{id}/cancel"), Some(json!({}))),
    })
}
#[tauri::command]
pub fn billing_wallet_request(
    mut input: WalletRequest,
    state: tauri::State<'_, crate::state::AppState>,
) -> Result<Value, AppError> {
    if let WalletRequest::Quote { operation, payload } = &mut input {
        if let Some(local) = payload.get("desktop").cloned() {
            let mut rebuilt = if operation == "copywriting" {
                let invalid = |_| AppError::invalid_input("报价参数无效");
                let refs = local.get("imageReferences").cloned().unwrap_or_else(|| json!([]));
                let refs: Vec<crate::mvp_library::workflow::ImageReference> =
                    serde_json::from_value(refs).map_err(invalid)?;
                let copy_input = serde_json::from_value(local).map_err(invalid)?;
                // Phase 1: read local assets under runtime lock, then release lock BEFORE uploading attachments.
                let prepared = {
                    let guard = state.runtime.lock();
                    let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
                    crate::mvp_library::vision_chat::prepare_copy_payload(
                        &c.connection,
                        &c.paths,
                        &copy_input,
                        &refs,
                    )?
                };
                // Phase 2: network chunk upload runs strictly outside runtime lock.
                crate::mvp_library::vision_chat::finalize_copy_payload(prepared)?
            } else {
                let guard = state.runtime.lock();
                let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
                crate::mvp_library::image_chat::quote_payload(
                    &c.connection,
                    &c.paths,
                    operation,
                    local,
                )?
            };
            restore_model_options(payload, &mut rebuilt);
            *payload = rebuilt;
        }
    }
    let s = session()?;
    if !s.cloud && matches!(&input, WalletRequest::NowPayOverview | WalletRequest::NowPayCreate { .. } | WalletRequest::NowPayRefresh { .. } | WalletRequest::NowPayCancel { .. }) {
        return Err(error("BILLING_DISABLED", "支付宝 AI 付仅限云端账户"));
    }
    if s.cloud
        && !matches!(
            &input,
            WalletRequest::Records { .. }
                | WalletRequest::Ledger { .. }
                | WalletRequest::Orders { .. }
                | WalletRequest::OrderStatus { .. }
                | WalletRequest::CancelOrder { .. }
                | WalletRequest::NowPayCancel { .. }
                | WalletRequest::Quote { .. }
                | WalletRequest::TaskStatus { .. }
                | WalletRequest::Cancel { .. }
                | WalletRequest::NowPayOverview
                | WalletRequest::NowPayCreate { .. }
                | WalletRequest::NowPayRefresh { .. }
                | WalletRequest::TestRecharge { .. }
                | WalletRequest::Draw { .. }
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
    let epoch = *CONNECTION_EPOCH.lock();
    let (method, path, body) = route(input)?;
    let has_attachments = body
        .as_ref()
        .and_then(|b| b.get("payload"))
        .and_then(|p| p.get("attachmentIds"))
        .is_some();
    let result = match request(&s, method, &path, body.clone()) {
        Ok(val) => val,
        Err(err) => {
            if has_attachments {
                invalidate_attachment_cache();
            }
            return Err(err);
        }
    };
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
    if method == "GET" {
        if let Some(id) = path.strip_prefix("/v1/tasks/") {
            confirm_query(query_store(&s)?.as_ref(), id, &result)?;
        }
    } else if s.cloud && path == "/v1/tasks/quote" && result["enabled"] == true {
        let body = body.ok_or_else(stale_quote)?;
        remember_quote(epoch, body["operation"].as_str().ok_or_else(stale_quote)?, &body["payload"], &result)?;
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
    fn cancellation_routes_are_distinct() {
        let id = uuid::Uuid::new_v4();
        for (action, base) in [("cancel_order", "orders"), ("now_pay_cancel", "payments/nowpay")] {
            let request = serde_json::from_value(json!({"action":action,"id":id})).unwrap();
            let (method, path, body) = route(request).unwrap();
            assert_eq!(method, "POST");
            assert_eq!(path, format!("/v1/{base}/{id}/cancel"));
            assert_eq!(body, Some(json!({})));
        }
    }
    #[test]
    fn cloud_origin_requires_https_without_credentials_or_paths() {
        assert_eq!(
            normalize_cloud_base("https://192.0.2.1:8843/").unwrap(),
            "https://192.0.2.1:8843"
        );
        for url in [
            "http://192.0.2.1:8843",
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
    #[test]
    fn v100_test_recharge_and_account_switch_ipc_contracts() {
        let req: WalletRequest = serde_json::from_value(json!({
            "action": "test_recharge",
            "sku_version": "ZV-C100-v1",
            "key": "idem-fixed-key-1"
        }))
        .unwrap();
        let (method, path, body) = route(req).unwrap();
        assert_eq!(method, "POST");
        assert_eq!(path, "/v1/payments/test-recharge");
        assert_eq!(
            body.unwrap(),
            json!({"skuVersion": "ZV-C100-v1", "idempotencyKey": "idem-fixed-key-1"})
        );

        assert!(serde_json::from_value::<AccountRequest>(json!({"action": "accounts"})).is_ok());
        assert!(serde_json::from_value::<AccountRequest>(json!({
            "action": "switch_account",
            "email": "user@example.test",
            "password": "secret-password",
            "remember_me": true
        }))
        .is_ok());
        assert!(serde_json::from_value::<AccountRequest>(json!({
            "action": "switch_account",
            "code": "admin-code",
            "rememberMe": false
        }))
        .is_ok());
        assert!(serde_json::from_value::<AccountRequest>(json!({
            "action": "remove_account",
            "id": uuid::Uuid::new_v4().to_string()
        }))
        .is_ok());
    }
    #[test]
    fn v100_chunked_attachments_preserve_order_and_cache_across_quote_and_submit() {
        use std::io::{Read, Write};
        use std::net::TcpListener;
        let _serial = SESSION_TEST.lock();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        // 15 ordered assets: asset-0 is 1.2 MiB (2 real chunks: 0/2, 1/2), assets 1..14 are 1 chunk each -> 16 chunks first pass + 1 chunk after invalidation = 17 POSTs.
        let server = std::thread::spawn(move || {
            let mut seen_paths = Vec::new();
            for _ in 0..17 {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut bytes = Vec::new();
                let split;
                loop {
                    let mut buf = [0; 8192];
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                    if let Some(i) = bytes.windows(4).position(|w| w == b"\r\n\r\n") {
                        split = i + 4;
                        break;
                    }
                }
                let header = String::from_utf8(bytes[..split].to_vec()).unwrap();
                let first_line = header.lines().next().unwrap().to_owned();
                assert!(first_line.starts_with("POST /v1/attachments/"));
                let length: usize = header
                    .lines()
                    .find_map(|l| {
                        l.to_ascii_lowercase()
                            .strip_prefix("content-length: ")
                            .map(|v| v.parse().unwrap())
                    })
                    .unwrap();
                while bytes.len() < split + length {
                    let mut buf = [0; 8192];
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    bytes.extend_from_slice(&buf[..n]);
                }
                seen_paths.push((first_line, length));
                let resp_body = r#"{"id":"ok","complete":true}"#;
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    resp_body.len(),
                    resp_body
                );
                stream.write_all(response.as_bytes()).unwrap();
            }
            seen_paths
        });

        let previous = SESSION.lock().replace(Session {
            base: format!("http://{address}"),
            token: "test-token-v100".into(),
            email: "qa@example.test".into(),
            cloud: false,
            local_runtime: None,
        });
        invalidate_attachment_cache();
        let big_bytes = vec![0xABu8; 1_200_000]; // > 1 MiB -> splits into 1_048_576 + 151_424
        let mut first_pass = Vec::new();
        for idx in 0..15 {
            let payload_bytes: &[u8] = if idx == 0 { &big_bytes } else { b"png-bytes" };
            let id = upload_attachment_for_asset(&format!("asset-{idx}"), payload_bytes, "image/png").unwrap();
            first_pass.push(id);
        }
        // Second pass (submit after quote) hits cache with exact preserved order and 0 extra HTTP calls.
        let mut second_pass = Vec::new();
        for idx in 0..15 {
            let payload_bytes: &[u8] = if idx == 0 { &big_bytes } else { b"png-bytes" };
            let id = upload_attachment_for_asset(&format!("asset-{idx}"), payload_bytes, "image/png").unwrap();
            second_pass.push(id);
        }
        assert_eq!(first_pass.len(), 15);
        assert_eq!(first_pass, second_pass);
        // After explicit invalidation (e.g. server reported expired attachment), re-uploads with a new UUID.
        invalidate_attachment_cache();
        let reuploaded = upload_attachment_for_asset("asset-1", b"png-bytes", "image/png").unwrap();
        assert_ne!(reuploaded, first_pass[1]);

        invalidate_attachment_cache();
        *SESSION.lock() = previous;
        let seen = server.join().unwrap();
        assert_eq!(seen.len(), 17);
        assert!(seen[0].0.contains("/0?total=2 HTTP/1.1"));
        assert_eq!(seen[0].1, 1024 * 1024);
        assert!(seen[1].0.contains("/1?total=2 HTTP/1.1"));
        assert_eq!(seen[1].1, 1_200_000 - 1024 * 1024);
        // Ensure chunk 0 and chunk 1 of asset-0 used the exact same attachment UUID
        let id0 = seen[0].0.split('/').nth(3).unwrap();
        let id1 = seen[1].0.split('/').nth(3).unwrap();
        assert_eq!(id0, id1);
        assert_eq!(id0, first_pass[0]);
    }

    #[test]
    fn v100_workspace_assets_and_strict_folder_post_ipc_contracts() {
        use base64::Engine;
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let _lock = SESSION_TEST.lock();
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let asset_uuid = uuid::Uuid::new_v4().to_string();
        let folder_uuid = uuid::Uuid::new_v4().to_string();
        let post_uuid = uuid::Uuid::new_v4().to_string();
        let sample_png = vec![0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3, 4];

        let asset_id_srv = asset_uuid.clone();
        let folder_id_srv = folder_uuid.clone();
        let post_id_srv = post_uuid.clone();
        let png_srv = sample_png.clone();

        let server = std::thread::spawn(move || {
            let mut seen_paths = Vec::new();
            let mut stored_asset_bytes: Vec<u8> = Vec::new();
            let mut asset_referenced = false;
            for _ in 0..8 {
                let (mut stream, _) = listener.accept().unwrap();
                stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
                let mut raw = Vec::new();
                let split;
                loop {
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    raw.extend_from_slice(&buf[..n]);
                    if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
                        split = pos + 4;
                        break;
                    }
                }
                let head = String::from_utf8(raw[..split].to_vec()).unwrap();
                let req_line = head.lines().next().unwrap().to_owned();
                let auth_ok = head
                    .lines()
                    .any(|l| l.eq_ignore_ascii_case("authorization: bearer asset-token"));
                assert!(auth_ok, "missing bearer auth on {req_line}");
                let len: usize = head
                    .lines()
                    .find_map(|l| {
                        let lower = l.to_ascii_lowercase();
                        lower.strip_prefix("content-length: ").and_then(|v| v.trim().parse().ok())
                    })
                    .unwrap_or(0);
                while raw.len() < split + len {
                    let mut buf = [0u8; 4096];
                    let n = stream.read(&mut buf).unwrap();
                    assert!(n > 0);
                    raw.extend_from_slice(&buf[..n]);
                }
                let body = &raw[split..split + len];
                seen_paths.push(req_line.clone());

                if req_line.starts_with("POST /v1/assets ") {
                    stored_asset_bytes = body.to_vec();
                    let resp_body = json!({
                        "id": asset_id_srv,
                        "name": "%E5%B0%81%E9%9D%A2%E5%9B%BE.png",
                        "mime": "image/png",
                        "sizeBytes": stored_asset_bytes.len(),
                        "createdAt": "2026-12-22T00:00:00Z"
                    })
                    .to_string();
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        resp_body.len(),
                        resp_body
                    );
                    stream.write_all(resp.as_bytes()).unwrap();
                } else if req_line.starts_with("GET /v1/assets ") {
                    let resp_body = json!({
                        "entries": [{
                            "id": asset_id_srv,
                            "name": "%E5%B0%81%E9%9D%A2%E5%9B%BE.png",
                            "mime": "image/png",
                            "sizeBytes": png_srv.len(),
                            "createdAt": "2026-12-22T00:00:00Z"
                        }]
                    })
                    .to_string();
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        resp_body.len(),
                        resp_body
                    );
                    stream.write_all(resp.as_bytes()).unwrap();
                } else if req_line.starts_with(&format!("GET /v1/assets/{asset_id_srv} ")) {
                    let resp_head = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: image/png\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        stored_asset_bytes.len()
                    );
                    stream.write_all(resp_head.as_bytes()).unwrap();
                    stream.write_all(&stored_asset_bytes).unwrap();
                } else if req_line.starts_with(&format!("PUT /v1/workspace/folder/{folder_id_srv} ")) {
                    let parsed: Value = serde_json::from_slice(body).unwrap();
                    assert_eq!(parsed["value"]["name"], "爆款图文");
                    let resp_body = json!({"kind":"folder","id":folder_id_srv,"revision":1,"updatedAt":"2026-12-22T00:00:00Z","value":parsed["value"]}).to_string();
                    let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", resp_body.len(), resp_body);
                    stream.write_all(resp.as_bytes()).unwrap();
                } else if req_line.starts_with(&format!("PUT /v1/workspace/post/{post_id_srv} ")) {
                    let parsed: Value = serde_json::from_slice(body).unwrap();
                    assert_eq!(parsed["value"]["folderId"], folder_id_srv);
                    let refs = parsed["value"]["assetIds"].as_array().cloned().unwrap_or_default();
                    asset_referenced = refs.iter().any(|v| v.as_str() == Some(asset_id_srv.as_str()));
                    let next_rev = parsed["baseRevision"].as_i64().unwrap_or(0) + 1;
                    let resp_body = json!({"kind":"post","id":post_id_srv,"revision":next_rev,"updatedAt":"2026-12-22T00:00:00Z","value":parsed["value"]}).to_string();
                    let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", resp_body.len(), resp_body);
                    stream.write_all(resp.as_bytes()).unwrap();
                } else if req_line.starts_with(&format!("DELETE /v1/assets/{asset_id_srv} ")) {
                    if asset_referenced {
                        let resp_body = json!({"error":"asset_in_use","message":"asset is referenced by workspace records"}).to_string();
                        let resp = format!("HTTP/1.1 409 Conflict\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", resp_body.len(), resp_body);
                        stream.write_all(resp.as_bytes()).unwrap();
                    } else {
                        let resp = "HTTP/1.1 204 No Content\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                        stream.write_all(resp.as_bytes()).unwrap();
                    }
                } else {
                    panic!("unexpected request: {req_line}");
                }
            }
            seen_paths
        });

        let previous = SESSION.lock().replace(Session {
            base: format!("http://{address}"),
            token: "asset-token".into(),
            email: "asset@example.test".into(),
            cloud: false,
            local_runtime: None,
        });

        let uploaded = workspace_upload_asset(
            "封面图.png".into(),
            "image/png".into(),
            base64::engine::general_purpose::STANDARD.encode(&sample_png),
        )
        .unwrap();
        assert_eq!(uploaded["id"], asset_uuid);

        let listed = workspace_list_assets().unwrap();
        assert_eq!(listed["entries"][0]["id"], asset_uuid);

        let read_back = workspace_read_asset(asset_uuid.clone()).unwrap();
        assert_eq!(read_back["contentType"], "image/png");
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(read_back["base64"].as_str().unwrap())
            .unwrap();
        assert_eq!(decoded, sample_png);

        let folder_saved = workspace_save_entry(
            "folder".into(),
            folder_uuid.clone(),
            0,
            json!({"name": "爆款图文"}),
        )
        .unwrap();
        assert_eq!(folder_saved["revision"], 1);

        let post_saved = workspace_save_entry(
            "post".into(),
            post_uuid.clone(),
            0,
            json!({"folderId": folder_uuid, "title": "跨端图文帖", "text": "正文", "assetIds": [asset_uuid]}),
        )
        .unwrap();
        assert_eq!(post_saved["revision"], 1);

        // Backend workspace.rs:393 strictly returns 409 Conflict while asset is still referenced by a post.
        let blocked_delete = workspace_delete_asset(asset_uuid.clone()).unwrap_err();
        assert_eq!(blocked_delete.code, "BILLING_CONFLICT");

        // Unlink asset from post first, then DELETE /v1/assets/{id} returns 204 No Content.
        let unlinked = workspace_save_entry(
            "post".into(),
            post_uuid,
            1,
            json!({"folderId": folder_uuid, "title": "跨端图文帖", "text": "正文", "assetIds": []}),
        )
        .unwrap();
        assert_eq!(unlinked["revision"], 2);

        let deleted = workspace_delete_asset(asset_uuid).unwrap();
        assert_eq!(deleted["deleted"], true);

        *SESSION.lock() = previous;
        let seen = server.join().unwrap();
        assert_eq!(seen.len(), 8);
    }
}

/// The connected server owns all billing decisions. No fallback to a desktop supplier.
pub fn managed_connected() -> bool {
    !crate::app_mode::current().personal() && SESSION.lock().is_some()
}
// The cloud runtime root is pinned to origin + user id at sign-in. Capture
// it before POST so a late response can only update the original account.
fn query_store(s: &Session) -> Result<Option<rusqlite::Connection>, AppError> {
    let Some(runtime) = &s.local_runtime else { return Ok(None) };
    let root = {
        let guard = runtime.lock();
        guard.as_ref().ok_or_else(AppError::runtime_required)?.paths.root().to_owned()
    };
    same_identity(s)?;
    let db = rusqlite::Connection::open(root.join("managed-tasks.db"))?;
    db.execute_batch("CREATE TABLE IF NOT EXISTS accepted (
        task_id TEXT PRIMARY KEY, operation TEXT NOT NULL, request_key TEXT NOT NULL
    )")?;
    Ok(Some(db))
}

fn query_required(id: &str) -> AppError {
    let mut err = error("BILLING_QUERY_REQUIRED", "任务已受理，请查询原任务，避免重复提交。");
    err.request_id = Some(id.to_owned());
    err
}

fn confirm_query(db: Option<&rusqlite::Connection>, id: &str, task: &Value) -> Result<(),AppError> {
    if let Some(db) = db {
        if task["id"].as_str() == Some(id) &&
            matches!(task["status"].as_str(), Some("settled" | "succeeded" | "refunded" | "failed")) {
            db.execute("DELETE FROM accepted WHERE task_id=?1", [id])?;
        }
    }
    Ok(())
}

// Chat and copy generators rebuild their payload from local data. Explicit
// conflicts must survive this merge so the digest check rejects the request.
fn restore_model_options(source: &Value, target: &mut Value) {
    for key in ["model", "reasoningEffort"] {
        if let Some(value) = source.get(key) {
            if target.get(key).is_none() {
                target[key] = value.clone();
            }
        }
    }
}

#[test]
fn native_quote_restores_exact_selection_without_overwriting_conflicts() {
    let source = json!({"model":"a","reasoningEffort":"high","prompt":"old"});
    let mut target = json!({"prompt":"new"});
    restore_model_options(&source, &mut target);
    assert_eq!(target, json!({"prompt":"new","model":"a","reasoningEffort":"high"}));
    target["reasoningEffort"] = json!("low");
    restore_model_options(&source, &mut target);
    assert_eq!(target["reasoningEffort"], "low");
    let mut legacy = json!({});
    restore_model_options(&json!({"model":"a"}), &mut legacy);
    assert_eq!(legacy, json!({"model":"a"}));
}

struct Quote {
    epoch: u64,
    operation: String,
    model_options: Value,
    digest: String,
    expires: chrono::DateTime<chrono::Utc>,
}
static QUOTES: LazyLock<Mutex<std::collections::HashMap<String,Quote>>> = LazyLock::new(Default::default);
fn stale_quote() -> AppError {
    error("BILLING_QUOTE_STALE", "报价无效或已过期，请重新确认。")
}
fn remember_quote(epoch:u64, operation:&str, payload:&Value, entry:&Value) -> Result<(),AppError> {
    let id = entry["quoteId"].as_str().ok_or_else(stale_quote)?;
    uuid::Uuid::parse_str(id).map_err(|_| stale_quote())?;
    let expires = chrono::DateTime::parse_from_rfc3339(entry["expiresAt"].as_str().ok_or_else(stale_quote)?)
        .map_err(|_| stale_quote())?.to_utc();
    let digest = crate::providers::vision::sha256(payload.to_string().as_bytes());
    let split = &entry["breakdown"];
    let local = split["localReserveCredits"].as_u64().ok_or_else(stale_quote)?;
    let hosted = split["hostedReserveCredits"].as_u64().ok_or_else(stale_quote)?;
    let reserve = entry["reserveCredits"].as_u64().ok_or_else(stale_quote)?;
    if local.checked_add(hosted) != Some(reserve) || entry["reserve"] != reserve ||
        entry["source"].as_str().is_none() || split["source"] != entry["source"] ||
        entry["estimatedCredits"].as_u64().is_none() || entry["ruleVersion"].as_str().is_none_or(str::is_empty) ||
        entry["operation"] != operation || entry["payloadSha256"] != digest || expires <= chrono::Utc::now() {
        return Err(stale_quote());
    }
    let mut quotes = QUOTES.lock();
    quotes.retain(|_, q| q.expires > chrono::Utc::now() && q.epoch == epoch);
    let mut model_options = json!({});
    restore_model_options(payload, &mut model_options);
    quotes.insert(id.to_owned(), Quote { epoch, operation:operation.into(), model_options, digest, expires });
    Ok(())
}

tokio::task_local! {
    pub static CHAT_REQUEST: (Option<String>, std::sync::Arc<crate::mvp_library::chat_tasks::Signal>);
}
pub async fn managed_execute(
    operation: &str,
    key: &str,
    payload: Value,
) -> Result<Value, AppError> {
    let quote_id = CHAT_REQUEST.try_with(|(id, _)| id.clone()).ok().flatten();
    managed_quoted(operation, key, payload, quote_id).await
}
pub async fn managed_quoted(
    operation: &str, key: &str, payload: Value, quote_id: Option<String>,
) -> Result<Value, AppError> {
    managed_execute_for_session(session()?, operation, key, payload, quote_id).await
}
async fn managed_execute_for_session(
    s: Session,
    operation: &str,
    key: &str,
    mut payload: Value,
    quote_id: Option<String>,
) -> Result<Value, AppError> {
    let epoch = *CONNECTION_EPOCH.lock();
    let db = query_store(&s)?;
    if let Some(db) = &db {
        use rusqlite::OptionalExtension;
        let pending: Option<String> = db.query_row(
            "SELECT task_id FROM accepted WHERE operation=?1 LIMIT 1", [operation], |r| r.get(0)
        ).optional()?;
        if let Some(id) = pending { return Err(query_required(&id)); }
    }
    if s.cloud {
        let id = quote_id.as_ref().ok_or_else(stale_quote)?;
        let quote = QUOTES.lock().remove(id).ok_or_else(stale_quote)?;
        restore_model_options(&quote.model_options, &mut payload);
        if quote.epoch != epoch || quote.operation != operation || quote.expires <= chrono::Utc::now()
            || quote.digest != crate::providers::vision::sha256(payload.to_string().as_bytes()) {
            return Err(stale_quote());
        }
    }
    same_identity(&s)?;
    let mut body = json!({"operation":operation,"idempotencyKey":key,"payloadSha256":crate::providers::vision::sha256(payload.to_string().as_bytes()),"payload":payload});
    if let Some(id) = quote_id {
        body["quoteId"] = json!(id);
    }
    let initial = match managed_request(s.clone(), "POST".into(), "/v1/tasks".into(), Some(body)).await {
        Ok(value) => value,
        Err(err) => {
            if payload.get("attachmentIds").is_some() {
                invalidate_attachment_cache();
            }
            return Err(err);
        }
    };
    let id = initial["id"]
        .as_str()
        .ok_or_else(|| error("BILLING_RESPONSE", "任务编号缺失"))?
        .to_owned();
    let interrupted = || query_required(&id);
    if let Some(db) = &db {
        db.execute("INSERT OR IGNORE INTO accepted(task_id,operation,request_key) VALUES(?1,?2,?3)",
            rusqlite::params![id,operation,key]).map_err(|_|interrupted())?;
    }
    let mut cancel_sent = false;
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
                confirm_query(db.as_ref(), &id, &task)?;
                let mut result = task["result"].clone();
                result["billing"] = json!({"taskId":id,"reserved":task["reserved"],"settled":task["settled"],"ruleVersion":task["ruleVersion"]});
                return Ok(result);
            }
            "refunded" | "failed" => {
                confirm_query(db.as_ref(), &id, &task)?;
                if task["status"] == "refunded" && task["errorCode"] == "content_policy_violation" {
                    return Err(error(
                        "BILLING_CONTENT_POLICY",
                        "内容审核未通过，预留额度已退回。请修改描述或更换参考图后重新生成。",
                    ));
                }
                return Err(error(
                    "BILLING_TASK_FAILED",
                    "生成失败，额度已按任务状态释放；请查看使用记录",
                ));
            }
            "pending_reconciliation" => {
                return Err(error(
                    "BILLING_PENDING",
                    "结果待核对，额度仍冻结，请在使用记录查询原任务；不会自动重试",
                ));
            }
            "reserved" | "submitted" if !cancel_sent &&
                CHAT_REQUEST.try_with(|(_, signal)| signal.cancelled()).unwrap_or(false) => {
                cancel_sent = true;
                task = managed_request(s.clone(), "POST".into(), format!("/v1/tasks/{id}/cancel"), Some(json!({}))).await.map_err(|_| interrupted())?;
                continue;
            }
            "created" | "reserved" | "submitted" | "cancel_requested" => {}
            _ => return Err(interrupted()),
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
        task = managed_request(s.clone(), "GET".into(), format!("/v1/tasks/{id}"), None)
            .await.map_err(|_| interrupted())?;
        if task["id"].as_str() != Some(&id) {
            return Err(interrupted());
        }
    }
    Err(interrupted())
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
#[cfg(test)]
mod managed_transport_tests {
    use super::*;
    use std::io::{Read, Write};

    #[test]
    fn accepted_images_recover_by_original_id_after_disconnection() {
        let _serial = SESSION_TEST.lock();
        let root = crate::database::test_data_root().join(uuid::Uuid::new_v4().to_string());
        for operation in ["image_generation", "image_edit"] {
            for lost in [1,2] {
                let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
                let account = root.join("A");
                let runtime = std::sync::Arc::new(Mutex::new(Some(
                    crate::state::RuntimeContext::open(&account).unwrap()
                )));
                let session = Session {
                    base: format!("http://{}", listener.local_addr().unwrap()),
                    token: "fixture".into(), email: "qa@example.invalid".into(),
                    cloud: true, local_runtime: Some(runtime.clone()),
                };
                *SESSION.lock() = Some(session.clone());
                let payload = json!({"origin":"workbench","size":"864x1536","quality":"medium","n":1,"prompt":"fixture"});
                let execute = |key:&str, quote:Option<String>| tauri::async_runtime::block_on(
                    managed_execute_for_session(session.clone(),operation,key,payload.clone(),quote));
                assert_eq!(execute("missing",None).unwrap_err().code,"BILLING_QUOTE_STALE");
                listener.set_nonblocking(true).unwrap();
                assert!(listener.accept().is_err());
                listener.set_nonblocking(false).unwrap();
                let quote = uuid::Uuid::new_v4().to_string();
                let entry = json!({"operation":operation,"quoteId":quote,"ruleVersion":"test","estimatedCredits":12,"reserveCredits":20,"reserve":20,"source":"ledger","breakdown":{"source":"ledger","localReserveCredits":20,"hostedReserveCredits":0},"expiresAt":"2099-01-01T00:00:00Z",
                    "payloadSha256":crate::providers::vision::sha256(payload.to_string().as_bytes())});
                remember_quote(*CONNECTION_EPOCH.lock(),operation,&payload,&entry).unwrap();
                let server = std::thread::spawn(move || {
                    for request_number in 0..=lost+1 {
                        let (mut stream,_) = listener.accept().unwrap();
                        let mut buffer = [0;8192];
                        let n = stream.read(&mut buffer).unwrap();
                        if request_number == 0 {
                            assert!(buffer[..n].starts_with(b"POST /v1/tasks "));
                        } else {
                            assert!(buffer[..n].starts_with(b"GET /v1/tasks/original "));
                        }
                        if request_number == lost {continue;}
                        let status = if request_number>lost {"settled"} else {"submitted"};
                        let reply = json!({"id":"original","status":status,"settled":12}).to_string();
                        write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",reply.len(),reply).unwrap();
                    }
                    listener.set_nonblocking(true).unwrap();
                    assert!(listener.accept().is_err());
                });
                let key = if operation=="image_generation" {"turn"} else {"requestId"};
                let err = execute(key,Some(quote)).unwrap_err();
                assert_eq!(err.request_id.as_deref(), Some("original"));
                *runtime.lock() = None;
                *runtime.lock() = Some(crate::state::RuntimeContext::open(root.join("B")).unwrap());
                let count = || query_store(&session).unwrap().unwrap()
                    .query_row("SELECT COUNT(*) FROM accepted",[],|r|r.get::<_,i64>(0)).unwrap();
                assert_eq!(count(),0);
                *runtime.lock() = Some(crate::state::RuntimeContext::open(&account).unwrap());
                assert_eq!(count(),1);
                assert_eq!(execute("new-key",None).unwrap_err().request_id.as_deref(),Some("original"));
                let task = request(&session,"GET","/v1/tasks/original",None).unwrap();
                confirm_query(query_store(&session).unwrap().as_ref(),"original",&task).unwrap();
                assert_eq!(count(),0);
                server.join().unwrap();
                println!("{operation} 864x1536 lost GET {lost}: POST 1, GET {}, cancel 0, replay 0",lost+1);
                *SESSION.lock() = None;
            }
        }
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_explicit_stop_cancels_a_managed_task() {
        let _serial = SESSION_TEST.lock();
        for stop in [false, true] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let s = Session {
                base: format!("http://{}", listener.local_addr().unwrap()),
                token: "fixture".into(),
                email: "qa@example.invalid".into(),
                cloud: false,
                local_runtime: None,
            };
            *SESSION.lock() = Some(s.clone());
            let signal = std::sync::Arc::new(crate::mvp_library::chat_tasks::Signal::default());
            let control = signal.clone();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buffer = [0; 4096];
                let n = stream.read(&mut buffer).unwrap();
                assert!(buffer[..n].starts_with(b"POST /v1/tasks "));
                if stop { control.cancel(); }
                let reply = json!({"id":"fixture-id","status":"submitted"}).to_string();
                write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",reply.len(),reply).unwrap();
                let (mut query, _) = listener.accept().unwrap();
                let n = query.read(&mut buffer).unwrap();
                let expected = if stop { "POST /v1/tasks/fixture-id/cancel " } else { "GET /v1/tasks/fixture-id " };
                assert!(buffer[..n].starts_with(expected.as_bytes()));
                drop(query);
                std::thread::sleep(Duration::from_millis(200));
                listener.set_nonblocking(true).unwrap();
                assert!(listener.accept().is_err());
            });
            let outcome = tauri::async_runtime::block_on(CHAT_REQUEST.scope(
                (None, signal), managed_execute_for_session(s,"text_chat","key",json!({"prompt":"fixture"}),None)
            ));
            assert_eq!(outcome.unwrap_err().request_id.as_deref(), Some("fixture-id"));

            server.join().unwrap();
            *SESSION.lock() = None;
        }
    }

    #[test]
    fn expired_identity_locks_local_data_but_late_401_preserves_new_login() {
        let _serial = SESSION_TEST.lock();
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
        let _serial = SESSION_TEST.lock();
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
            assert_eq!(body["quoteId"], "fixture-quote");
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
            Some("fixture-quote".into()),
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
fn cloud_request_scope(s: &Session, user: &Value) -> Result<String, AppError> {
    use sha2::{Digest, Sha256};
    let id = user.as_str().ok_or_else(|| error("BILLING_RESPONSE", "账户标识缺失"))?;
    Ok(Sha256::digest(format!("{}:{id}", s.base).as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}

#[tauri::command]
pub fn platform_request(input: Value) -> Result<Value, AppError> {
    let s = session()?;
    if input["action"] == "request_scope" && s.cloud {
        let profile = request(&s, "GET", "/v1/me", None)?;
        same_identity(&s)?;
        return Ok(json!(cloud_request_scope(&s, &profile["id"])?));
    }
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
pub(crate) fn is_cloud_session() -> bool {
    SESSION.lock().as_ref().is_some_and(|s| s.cloud)
}

pub(crate) fn invalidate_attachment_cache() {
    ATTACHMENT_CACHE.lock().clear();
}

pub(crate) fn upload_attachment_for_asset(
    asset_id: &str,
    bytes: &[u8],
    content_type: &str,
) -> Result<String, AppError> {
    use sha2::{Digest, Sha256};
    const CHUNK_BYTES: usize = 1024 * 1024;
    const MAX_FILE_BYTES: usize = 8 * 1024 * 1024;
    if bytes.is_empty() || bytes.len() > MAX_FILE_BYTES {
        return Err(error("ATTACHMENT_SIZE", "单个附件不能超过 8 MiB"));
    }
    let normalized_ct = match content_type {
        "image/png" | "image/jpeg" | "image/webp" | "text/plain" => content_type,
        "image/jpg" => "image/jpeg",
        _ => return Err(error("ATTACHMENT_TYPE", "附件格式不受支持")),
    };
    let s = session()?;
    let digest: String = Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let cache_key = (s.token.clone(), asset_id.to_owned(), digest);
    {
        let mut guard = ATTACHMENT_CACHE.lock();
        guard.retain(|_, (_, cached_at)| cached_at.elapsed() < ATTACHMENT_CACHE_TTL);
        if let Some((existing, _)) = guard.get(&cache_key) {
            return Ok(existing.clone());
        }
    }
    let attachment_id = uuid::Uuid::new_v4().to_string();
    let total = bytes.len().div_ceil(CHUNK_BYTES).max(1);
    let mut builder = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(30));
    if s.cloud {
        if option_env!("XIANYU_CONTROLLED_INGRESS") == Some("1") && s.base == "https://zhishuverse.cn" {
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
        .map_err(|_| error("BILLING_NETWORK", "无法创建附件上传连接"))?;
    for (idx, chunk) in bytes.chunks(CHUNK_BYTES).enumerate() {
        let url = format!("{}/v1/attachments/{attachment_id}/{idx}?total={total}", s.base);
        let mut req = client
            .post(url)
            .header("Content-Type", normalized_ct)
            .body(chunk.to_vec());
        if !s.token.is_empty() {
            req = req.bearer_auth(&s.token);
        }
        let resp = req
            .send()
            .map_err(|_| error("BILLING_NETWORK", "附件分片上传失败，请检查网络后重试"))?;
        if !resp.status().is_success() {
            return Err(error("BILLING_REJECTED", "附件分片上传被拒绝，请检查文件大小与格式"));
        }
        if idx + 1 == total {
            let body = resp.json::<Value>().unwrap_or(Value::Null);
            if body.get("complete").and_then(Value::as_bool) != Some(true) {
                return Err(error("BILLING_REJECTED", "附件分片未完成服务端校验，请重试"));
            }
        }
    }
    ATTACHMENT_CACHE
        .lock()
        .insert(cache_key, (attachment_id.clone(), std::time::Instant::now()));
    Ok(attachment_id)
}

#[tauri::command]
pub fn workspace_list_all() -> Result<Value, AppError> {
    let s = session()?;
    let response = request(&s, "GET", "/v1/workspace", None)?;
    same_identity(&s)?;
    Ok(response)
}

#[tauri::command]
pub fn workspace_save_entry(
    kind: String,
    id: String,
    base_revision: i64,
    value: Value,
) -> Result<Value, AppError> {
    if !matches!(kind.as_str(), "folder" | "post" | "draft" | "template" | "chat") {
        return Err(AppError::invalid_input("云端记录类型无效"));
    }
    workspace_id(&id)?;
    let s = session()?;
    let result = request(
        &s,
        "PUT",
        &format!("/v1/workspace/{kind}/{id}"),
        Some(json!({ "baseRevision": base_revision, "value": value })),
    )?;
    same_identity(&s)?;
    Ok(result)
}

fn build_session_http_client(s: &Session, timeout_secs: u64) -> Result<Client, AppError> {
    let mut builder = Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(timeout_secs));
    if s.cloud {
        if option_env!("XIANYU_CONTROLLED_INGRESS") == Some("1") && s.base == "https://zhishuverse.cn" {
            builder = builder.resolve("zhishuverse.cn", ([127, 0, 0, 1], 18445).into());
        }
        if let Some(pem) = option_env!("XIANYU_CLOUD_CA_PEM") {
            builder = builder.add_root_certificate(
                reqwest::Certificate::from_pem(pem.as_bytes())
                    .map_err(|_| error("BILLING_TLS", "云端证书配置无效"))?,
            );
        }
    }
    builder
        .build()
        .map_err(|_| error("BILLING_NETWORK", "无法创建云端连接"))
}

fn percent_encode_asset_name(name: &str) -> String {
    let trimmed = name.trim();
    let source = if trimmed.is_empty() { "image.png" } else { trimmed };
    let mut out = String::with_capacity(source.len() * 3);
    for byte in source.as_bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(*byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

#[tauri::command]
pub fn workspace_list_assets() -> Result<Value, AppError> {
    let s = session()?;
    let response = request(&s, "GET", "/v1/assets", None)?;
    same_identity(&s)?;
    Ok(response)
}

#[tauri::command]
pub fn workspace_read_asset(id: String) -> Result<Value, AppError> {
    use base64::Engine;
    let parsed = uuid::Uuid::parse_str(&id)
        .map_err(|_| AppError::invalid_input("云端素材 ID 无效"))?;
    let canonical = parsed.to_string();
    let s = session()?;
    let client = build_session_http_client(&s, 30)?;
    let mut req = client.get(format!("{}/v1/assets/{canonical}", s.base));
    if !s.token.is_empty() {
        req = req.bearer_auth(&s.token);
    }
    let resp = req
        .send()
        .map_err(|_| error("BILLING_NETWORK", "读取云端素材失败，请检查网络连接"))?;
    if !resp.status().is_success() {
        return Err(error("BILLING_REJECTED", "无法读取云端素材，可能已被删除或无权访问"));
    }
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .map(|v| v.split(';').next().unwrap_or("image/png").trim().to_owned())
        .unwrap_or_else(|| "image/png".to_owned());
    let bytes = resp
        .bytes()
        .map_err(|_| error("BILLING_NETWORK", "读取云端素材字节失败"))?;
    if bytes.len() > 10 * 1024 * 1024 {
        return Err(error("BILLING_REJECTED", "云端素材大小超出允许范围"));
    }
    same_identity(&s)?;
    Ok(json!({
        "contentType": content_type,
        "base64": base64::engine::general_purpose::STANDARD.encode(&bytes),
    }))
}

#[tauri::command]
pub fn workspace_upload_asset(
    name: String,
    content_type: String,
    base64_data: String,
) -> Result<Value, AppError> {
    use base64::Engine;
    let normalized_ct = content_type.split(';').next().unwrap_or("").trim();
    if !matches!(normalized_ct, "image/png" | "image/jpeg" | "image/webp") {
        return Err(AppError::invalid_input("仅支持上传 PNG、JPEG 或 WebP 图片"));
    }
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_data.trim())
        .map_err(|_| AppError::invalid_input("图片数据编码无效"))?;
    if bytes.is_empty() || bytes.len() > 8 * 1024 * 1024 {
        return Err(AppError::invalid_input("图片大小必须在 1 字节至 8 MiB 之间"));
    }
    let s = session()?;
    let client = build_session_http_client(&s, 45)?;
    let mut req = client
        .post(format!("{}/v1/assets", s.base))
        .header("Content-Type", normalized_ct)
        .header("X-Asset-Name", percent_encode_asset_name(&name))
        .body(bytes);
    if !s.token.is_empty() {
        req = req.bearer_auth(&s.token);
    }
    let resp = req
        .send()
        .map_err(|_| error("BILLING_NETWORK", "上传云端图片失败，请检查网络连接"))?;
    if !resp.status().is_success() {
        return Err(error("BILLING_REJECTED", "云端素材上传被拒绝，请检查格式、大小或登录状态"));
    }
    let asset = resp
        .json::<Value>()
        .map_err(|_| error("BILLING_RESPONSE", "云端素材响应解析失败"))?;
    same_identity(&s)?;
    Ok(asset)
}

#[tauri::command]
pub fn workspace_delete_asset(id: String) -> Result<Value, AppError> {
    let parsed = uuid::Uuid::parse_str(&id)
        .map_err(|_| AppError::invalid_input("云端素材 ID 无效"))?;
    let canonical = parsed.to_string();
    let s = session()?;
    let client = build_session_http_client(&s, 20)?;
    let mut req = client.delete(format!("{}/v1/assets/{canonical}", s.base));
    if !s.token.is_empty() {
        req = req.bearer_auth(&s.token);
    }
    let resp = req
        .send()
        .map_err(|_| error("BILLING_NETWORK", "删除云端素材失败，请检查网络连接"))?;
    let status = resp.status();
    if status == reqwest::StatusCode::CONFLICT {
        return Err(error(
            "BILLING_CONFLICT",
            "该图片仍被云端帖子引用，请先在相关帖子中移除该配图后再删除",
        ));
    }
    if !status.is_success() {
        return Err(error("BILLING_REJECTED", "删除云端素材被拒绝或素材不存在"));
    }
    same_identity(&s)?;
    Ok(json!({ "deleted": true }))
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
        || !["xiaohongshu.com", "goofish.com", "xhslink.com", "douyin.com"]
            .iter()
            .any(|d| h == *d || h.ends_with(&format!(".{d}")))
    {
        return Err(error("PLATFORM_URL", "只允许平台官方 HTTPS 链接"));
    }
    app.opener()
        .open_url(u.as_str(), None::<&str>)
        .map_err(|_| error("PLATFORM_URL", "无法打开平台页面"))
}
