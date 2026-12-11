use axum::{
    extract::{Path, Query, State},
    http::{header, HeaderMap, HeaderValue},
    response::IntoResponse,
    Json,
};
use serde::Deserialize;
use serde_json::Value;
use uuid::Uuid;

use crate::{
    domain::{
        CreateOrderRequest, CreatePublishTaskRequest, CreateTaskRequest, DrawLotteryRequest,
        LoginRequest, RegisterRequest,
    },
    error::BackendError,
    AppState,
};

pub async fn health() -> impl IntoResponse {
    Json(
        serde_json::json!({"status":"ok","service":"commercial-backend","version":env!("CARGO_PKG_VERSION")}),
    )
}
pub async fn subscriptions(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(state.db.subscriptions(user.id).await?))
}
pub async fn cancel_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(_input): Json<crate::domain::EmptyRequest>,
) -> Result<Json<Value>, BackendError> {
    let user = test_user(&state, &headers).await?;
    Ok(Json(state.db.cancel_order(user.id, id).await?))
}

pub(crate) async fn register(
    State(state): State<AppState>,
    axum::Extension(ip): axum::Extension<crate::security::PhoneClientIp>,
    Json(input): Json<RegisterRequest>,
) -> Result<Json<Value>, BackendError> {
    crate::captcha::check_registration(&state.db,ip.0,input.captcha.as_ref()).await?;
    Ok(Json(
        serde_json::to_value(state.db.register(&input.email, &input.password).await?)
            .map_err(|_| BackendError::Internal)?,
    ))
}

pub async fn login(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<LoginRequest>,
) -> Result<impl IntoResponse, BackendError> {
    state
        .db
        .rate_limit(&format!("login:{}", input.email.to_lowercase()), 10, 300)
        .await?;
    let browser = web_session_request(&headers);
    let (session, remembered) = state
        .db
        .login_with_preference(&input.email, &input.password, &state.config, input.remember_me)
        .await?;
    Ok(login_response(&state,&headers,session,remembered,browser).await?)
}

pub async fn public_catalog(State(state): State<AppState>) -> Result<Json<Value>, BackendError> {
    let catalog = state.db.launch_catalog().await?;
    Ok(Json(serde_json::json!({"products":catalog["products"]})))
}

pub(crate) async fn login_response(
    state: &AppState,
    headers: &HeaderMap,
    session: crate::domain::SessionView,
    remembered: bool,
    browser: bool,
) -> Result<impl IntoResponse, BackendError> {
    let mut response = HeaderMap::new();
    if browser {
        if let Some(token) = web_session_token(&headers) {
            state.db.revoke_session(&token).await?;
        }
        response.insert(
            header::SET_COOKIE,
            session_cookie(if remembered { Some(&session.token) } else { None })?,
        );
    }
    let token = if browser && remembered { "" } else { session.token.as_str() };
    Ok((response, Json(serde_json::json!({"token":token,"user":session.user,"remembered":remembered}))))
}

pub async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<impl IntoResponse, BackendError> {
    let token = bearer(&headers)?;
    state.db.revoke_session(&token).await?;
    let mut response = HeaderMap::new();
    if web_session_request(&headers) {
        if let Some(cookie) = web_session_token(&headers).filter(|cookie| cookie != &token) {
            state.db.revoke_session(&cookie).await?;
        }
        response.insert(header::SET_COOKIE, session_cookie(None)?);
    }
    Ok((response, Json(serde_json::json!({"ok":true}))))
}

pub async fn subscription(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(
        state
            .db
            .subscription(user.id)
            .await?
            .unwrap_or_else(|| serde_json::json!({"status":"none"})),
    ))
}

pub async fn credits(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(
        serde_json::to_value(state.db.balance(user.id).await?)
            .map_err(|_| BackendError::Internal)?,
    ))
}

#[derive(Debug, Deserialize)]
pub struct LedgerQuery {
    pub limit: Option<i64>,
    pub offset: Option<i64>,
}

pub async fn ledger(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<LedgerQuery>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(
        serde_json::json!({"entries": state.db.ledger_page(user.id, query.limit.unwrap_or(20), query.offset.unwrap_or(0)).await?}),
    ))
}

pub async fn pricing(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let _ = current_user(&state, &headers).await?;
    Ok(Json(
        serde_json::json!({"rules": state.db.pricing().await?}),
    ))
}

pub async fn catalog(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let _ = test_user(&state, &headers).await?;
    Ok(Json(state.db.catalog().await?))
}

pub async fn create_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateOrderRequest>,
) -> Result<Json<Value>, BackendError> {
    let user = test_user(&state, &headers).await?;
    Ok(Json(
        state
            .db
            .create_order_with_method(
                user.id,
                &input.sku_version,
                &input.idempotency_key,
                input.payment_method.as_deref().unwrap_or("mock"),
            )
            .await?,
    ))
}

pub async fn get_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(state.db.get_order(user.id, id).await?))
}

pub async fn mock_pay_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(_input): Json<crate::domain::EmptyRequest>,
) -> Result<Json<Value>, BackendError> {
    let user = test_user(&state, &headers).await?;
    Ok(Json(state.db.mock_pay_order(user.id, id).await?))
}

pub async fn lottery(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = test_user(&state, &headers).await?;
    Ok(Json(state.db.lottery(user.id).await?))
}

pub async fn draw_lottery(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<DrawLotteryRequest>,
) -> Result<Json<Value>, BackendError> {
    let user = test_user(&state, &headers).await?;
    Ok(Json(
        state
            .db
            .draw_lottery(user.id, &input.idempotency_key)
            .await?,
    ))
}

pub async fn lottery_history(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = test_user(&state, &headers).await?;
    Ok(Json(
        serde_json::json!({"entries": state.db.lottery_history(user.id).await?}),
    ))
}

pub async fn create_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreateTaskRequest>,
) -> Result<Json<Value>, BackendError> {
    let user = if !state.config.mock_provider_enabled {
        current_user(&state, &headers).await?
    } else {
        test_user(&state, &headers).await?
    };
    let hosted = !crate::live_calls::acceptance_account(user.id)
        && state.config.environment == "production"
        && crate::nowpay_api::pilot_account(user.id)
        && std::env::var("ALIPAY_NOWPAY_DISPATCH_ENABLED").as_deref() == Ok("true");
    let first = state.db.create_task_with_nowpay(user.id, &input, hosted, None).await;
    let task = if matches!(first, Err(BackendError::InsufficientCredits))
        && hosted && crate::nowpay_api::ai_enabled()
        && input.operation == crate::domain::Operation::TextChat {
        state
            .db
            .rate_limit(&format!("nowpay-ai:{}", user.id), 6, 60)
            .await?;
        let balance = crate::alipay_nowpay::quota_query(
                &crate::nowpay_api::keys()?,
                crate::alipay_nowpay::Beneficiary {
                    product: crate::alipay_nowpay::PRODUCT,
                    user: user.id,
                },
            )
            .await?;
        state.db.create_task_with_nowpay(user.id, &input, true, Some(balance)).await?
    } else {
        first?
    };
    Ok(Json(
        serde_json::to_value(task)
        .map_err(|_| BackendError::Internal)?,
    ))
}

pub async fn get_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(
        serde_json::to_value(state.db.get_task(user.id, id).await?)
            .map_err(|_| BackendError::Internal)?,
    ))
}

pub async fn cancel_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(
        serde_json::to_value(state.db.cancel_task(user.id, id).await?)
            .map_err(|_| BackendError::Internal)?,
    ))
}

pub async fn create_publish_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<CreatePublishTaskRequest>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(
        state
            .db
            .create_publish_task(
                user.id,
                &input.platform,
                &input.idempotency_key,
                input.payload,
            )
            .await?,
    ))
}

pub async fn get_publish_task(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(state.db.get_publish_task(user.id, id).await?))
}

pub(crate) async fn current_user(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<crate::domain::UserView, BackendError> {
    let user = state.db.authenticate(&bearer(headers)?).await?;
    if user.must_change_password {
        return Err(BackendError::PasswordChangeRequired);
    }
    Ok(user)
}

const WEB_SESSION_COOKIE: &str = "__Host-zsverse-session";

pub(crate) fn web_session_request(headers: &HeaderMap) -> bool {
    headers.get("x-zsverse-web-session").is_some_and(|v| v == "1")
        && headers.get("sec-fetch-site").is_none_or(|v| v == "same-origin")
}

fn web_session_token(headers: &HeaderMap) -> Option<String> {
    if !web_session_request(headers) {
        return None;
    }
    headers.get_all(header::COOKIE).iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find_map(|(name, token)| {
            (name == WEB_SESSION_COOKIE && Uuid::parse_str(token).is_ok()).then(|| token.to_owned())
        })
}

fn session_cookie(token: Option<&str>) -> Result<HeaderValue, BackendError> {
    let max_age = token.map_or(0, |_| crate::domain::REMEMBERED_SESSION_HOURS * 3600);
    let token = token.unwrap_or_default();
    HeaderValue::from_str(&format!(
        "{WEB_SESSION_COOKIE}={token}; Max-Age={max_age}; Path=/; Secure; HttpOnly; SameSite=Strict"
    )).map_err(|_| BackendError::Internal)
}

pub(crate) fn bearer(headers: &HeaderMap) -> Result<String, BackendError> {
    if !headers.contains_key(header::AUTHORIZATION) {
        return web_session_token(headers).ok_or(BackendError::Unauthorized);
    }
    let value = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .ok_or(BackendError::Unauthorized)?;
    let token = value
        .strip_prefix("Bearer ")
        .ok_or(BackendError::Unauthorized)?
        .trim();
    if token.is_empty() {
        return Err(BackendError::Unauthorized);
    }
    Ok(token.to_owned())
}

fn ensure_mock_commerce(state: &AppState) -> Result<(), BackendError> {
    if state.config.mock_commerce_enabled
        && matches!(
            state.config.environment.as_str(),
            "development" | "test" | "staging"
        )
    {
        Ok(())
    } else {
        Err(BackendError::ProviderUnavailable(
            "commerce test mode is not enabled".into(),
        ))
    }
}

async fn test_user(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<crate::domain::UserView, BackendError> {
    ensure_mock_commerce(state)?;
    let user = current_user(state, headers).await?;
    if user.role != "tester" && user.role != "admin" {
        return Err(BackendError::Forbidden);
    }
    Ok(user)
}
pub async fn orders(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<LedgerQuery>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(
        serde_json::json!({"entries":state.db.orders(user.id,query.offset.unwrap_or(0)).await?}),
    ))
}

pub async fn tasks(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(
        serde_json::json!({"entries":state.db.tasks(user.id).await?}),
    ))
}

pub async fn records(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<crate::records::RecordQuery>,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    Ok(Json(state.db.records(user.id, query).await?))
}

/// Sandbox callbacks still require a tester identity and a server-only signature.
pub async fn sandbox_callback(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(input): Json<crate::payments::SignedEvent>,
) -> Result<Json<Value>, BackendError> {
    let user = test_user(&state, &headers).await?;
    Ok(Json(
        state
            .db
            .apply_sandbox_payment(user.id, input.event, &input.signature)
            .await?,
    ))
}
pub async fn sandbox_refund(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<Uuid>,
    Json(_): Json<crate::domain::EmptyRequest>,
) -> Result<Json<Value>, BackendError> {
    let user = test_user(&state, &headers).await?;
    Ok(Json(state.db.sandbox_refund(user.id, id).await?))
}

pub async fn me(State(s): State<AppState>, h: HeaderMap) -> Result<Json<Value>, BackendError> {
    Ok(Json(
        serde_json::to_value(s.db.authenticate(&bearer(&h)?).await?)
            .map_err(|_| BackendError::Internal)?,
    ))
}
