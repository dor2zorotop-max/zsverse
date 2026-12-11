pub mod account_wallet;
pub mod accounts;
pub mod adjustments;
pub mod admin;
pub mod ai_operations;
pub mod alipay_catalog;
pub mod alipay_nowpay;
pub mod alipay_oauth;
pub mod api;
pub mod budget;
pub mod captcha;
pub mod commerce;
pub mod config;
pub mod control;
pub mod db;
pub mod domain;
pub mod error;
pub mod fixture;
pub mod gateway;
pub mod gateway_api;
pub mod gateway_refunds;
pub mod gateway_transport;
pub mod hosted_provider;
pub mod live_calls;
pub mod nowpay_api;
pub mod payment_providers;
mod phone_auth;
mod welcome;
mod email_auth;
pub use email_auth::run_security_mail;
mod sms;
pub mod payments;
pub mod platform;
pub mod platform_adapters;
pub mod provider;
pub mod records;
pub mod reference_catalog;
pub mod runtime_provider;
pub mod security;
pub mod usage_pricing;
pub mod worker;
pub mod wechat_virtual;
pub mod workspace;

use std::sync::Arc;

use axum::{
    routing::{get, post},
    Router,
};
use db::Db;

#[derive(Clone)]
pub struct AppState {
    pub db: Db,
    pub config: config::Config,
    pub provider: Arc<dyn provider::AiProvider>,
}

pub fn router(state: AppState) -> Router {
    let legacy_admin = if matches!(state.config.environment.as_str(), "test" | "development") {
        Router::new()
            .route("/v1/admin/snapshot", get(admin::snapshot))
            .route("/v1/admin/reauth", post(admin::reauth))
            .route("/v1/admin/credits/{id}/grant", post(admin::grant))
            .route("/v1/admin/config/{kind}/{id}", post(admin::change))
            .route("/v1/admin/costs/{id}/reconcile", post(admin::reconcile))
    } else {
        Router::new()
    };
    Router::new()
        .merge(legacy_admin)
        .route("/health", get(api::health))
        .route("/v1/platform/action", post(platform::action))
        .route("/v1/workspace", get(workspace::list))
        .route("/v1/workspace/changes", get(workspace::changes))
        .route(
            "/v1/workspace/batch",
            post(workspace::batch).layer(axum::extract::DefaultBodyLimit::max(1024 * 1024)),
        )
        .route(
            "/v1/workspace/{kind}/{id}",
            axum::routing::put(workspace::write),
        )
        .route(
            "/v1/assets",
            get(workspace::assets)
                .post(workspace::upload)
                .layer(axum::extract::DefaultBodyLimit::max(8 * 1024 * 1024)),
        )
        .route(
            "/v1/assets/{id}",
            get(workspace::download).delete(workspace::delete_asset),
        )
        .route("/ready", get(security::ready))
        .route("/v1/auth/register", post(api::register))
        .route("/v1/auth/captcha/status", get(captcha::status))
        .route("/v1/auth/login", post(api::login))
        .route("/v1/auth/email/status", get(email_auth::status))
        .route("/v1/auth/email/verify/start", post(email_auth::start_verify))
        .route("/v1/auth/email/verify/finish", post(email_auth::finish_verify))
        .route("/v1/auth/email/reset/start", post(email_auth::start_reset))
        .route("/v1/auth/email/reset/finish", post(email_auth::finish_reset))
        .route("/v1/auth/logout", post(api::logout))
        .route("/v1/auth/phone/status", get(phone_auth::status))
        .route("/v1/auth/phone/start", post(phone_auth::start_login))
        .route("/v1/auth/phone/finish", post(phone_auth::finish_login))
        .route("/v1/auth/phone/register/start", post(phone_auth::start_registration))
        .route("/v1/auth/phone/register/finish", post(phone_auth::finish_registration))
        .route("/v1/auth/phone/reset/start", post(phone_auth::start_reset))
        .route("/v1/auth/phone/reset/finish", post(phone_auth::finish_reset))
        .route("/v1/auth/alipay/status", get(alipay_oauth::status))
        .route("/v1/auth/alipay/start", post(alipay_oauth::start))
        .route("/v1/auth/alipay/callback", get(alipay_oauth::callback))
        .route("/v1/auth/alipay/finish", post(alipay_oauth::finish))
        .route("/v1/me", get(api::me))
        .route("/v1/account/profile", post(accounts::update_profile))
        .route("/v1/account/language", get(accounts::language).put(accounts::set_language))
        .route("/v1/account/avatar", get(accounts::avatar).put(accounts::update_avatar)
            .layer(axum::extract::DefaultBodyLimit::max(527 * 1024)))
        .route("/v1/account/phone", get(phone_auth::profile))
        .route("/v1/account/phone/start", post(phone_auth::start_bind))
        .route("/v1/account/phone/finish", post(phone_auth::finish_bind))
        .route("/v1/account/phone/unbind", post(phone_auth::unbind))
        .route("/v1/account/password", post(accounts::change_password))
        .route("/v1/account/wallet", get(account_wallet::snapshot))
        .route("/v1/payments/nowpay", get(nowpay_api::overview).post(nowpay_api::create))
        .route("/v1/payments/nowpay/{id}/refresh", post(nowpay_api::refresh))
        .route("/v1/subscription", get(api::subscription))
        .route("/v1/subscriptions", get(api::subscriptions))
        .route("/v1/orders/{id}/cancel", post(api::cancel_order))
        .route("/v1/credits", get(api::credits))
        .route("/v1/credits/ledger", get(api::ledger))
        .route("/v1/records", get(api::records))
        .route("/v1/pricing", get(api::pricing))
        .route("/v1/catalog", get(api::catalog))
        .route("/v1/catalog/public", get(api::public_catalog))
        .route("/v1/site/welcome", get(welcome::status))
        .route("/v1/orders", post(api::create_order).get(api::orders))
        .route("/v1/orders/{id}", get(api::get_order))
        .route("/v1/orders/{id}/mock-pay", post(api::mock_pay_order))
        .route("/v1/orders/{id}/sandbox-refund", post(api::sandbox_refund))
        .route("/v1/payments/sandbox/callback", post(api::sandbox_callback))
        .route("/v1/payments/wechat/callback", post(gateway_api::wechat))
        .route("/v1/orders/{id}/gateway-test", post(gateway_api::create))
        .route("/v1/orders/{id}/gateway-refund", post(gateway_api::refund))
        .route("/v1/orders/{id}/gateway-query", get(gateway_api::query))
        .route("/v1/payments/alipay/callback", post(gateway_api::alipay))
        .route("/v1/lottery", get(api::lottery))
        .route("/v1/lottery/draw", post(api::draw_lottery))
        .route("/v1/lottery/history", get(api::lottery_history))
        .route(
            "/v1/tasks",
            post(api::create_task)
                .get(api::tasks)
                .layer(axum::extract::DefaultBodyLimit::max(7 * 1024 * 1024)),
        )
        .route("/v1/tasks/{id}", get(api::get_task))
        .route("/v1/tasks/{id}/cancel", post(api::cancel_task))
        .route("/v1/publish-tasks", post(api::create_publish_task))
        .route("/v1/publish-tasks/{id}", get(api::get_publish_task))
        .layer(axum::extract::DefaultBodyLimit::max(64 * 1024))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            security::guard,
        ))
        .with_state(state)
}

pub async fn start_worker(state: AppState) {
    worker::run(state).await;
}
