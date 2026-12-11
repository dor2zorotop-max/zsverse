//! Authenticated account read model, independent of sandbox commerce permissions.
use crate::{api::current_user, error::BackendError, records::RecordQuery, AppState};
use axum::{extract::State, http::HeaderMap, Json};
use serde_json::{json, Value};

pub async fn snapshot(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, BackendError> {
    let user = current_user(&state, &headers).await?;
    let sandbox = state.config.mock_commerce_enabled
        && matches!(
            state.config.environment.as_str(),
            "test" | "development" | "staging"
        )
        && matches!(user.role.as_str(), "admin" | "tester");
    let subscription = state
        .db
        .subscription(user.id)
        .await?
        .unwrap_or(json!({"status":"none"}));
    let hosted = if state.config.environment == "production"
        && user.role == "user"
        && crate::nowpay_api::pilot_account(user.id)
    {
        Some(crate::nowpay_api::hosted_wallet(&state.db, user.id).await?)
    } else {
        None
    };
    let welcome_available = crate::welcome::available(&*state.db.connection().await?, user.id).await?;
    let ai_acceptance = if user.role == "user" && crate::live_calls::acceptance_account(user.id) {
        state.db.connection().await?.query_one(
            "SELECT COALESCE(jsonb_object_agg(m.operation,a.allowed_calls-a.used_calls),'{}'::jsonb)
             FROM provider_models m JOIN live_call_authorizations a ON a.id=m.call_authorization
             WHERE m.enabled AND m.provider='daseinai' AND a.enabled AND a.expires_at>now()",
            &[],
        ).await?.get::<_,Value>(0)
    } else {
        json!(null)
    };
    // No sandbox catalog, prizes or synthetic balances are used for ordinary accounts.
    Ok(Json(json!({
        "userId":user.id,"email":user.email,"role":user.role,
        "credits":state.db.balance(user.id).await?,"hostedCredits":hosted,"welcomeCredits":welcome_available,
        "aiAcceptance":ai_acceptance,"subscription":subscription,
        "subscriptions":state.db.subscriptions(user.id).await?,
        "catalog":if sandbox {state.db.catalog().await?} else if state.config.environment == "production" {
            state.db.launch_catalog().await?
        } else {json!({"products":[],"pricing":state.db.pricing().await?})},
        "ledger":{"entries":state.db.ledger_page(user.id,20,0).await?},
        "orders":{"entries":state.db.orders(user.id,0).await?},
        "tasks":{"entries":state.db.tasks(user.id).await?},
        "overview":state.db.records(user.id,RecordQuery{section:Some("tasks".into()),..Default::default()}).await?,
        "lottery":if sandbox {state.db.lottery(user.id).await?} else {json!({"available":false})},
        "lotteryHistory":{"entries":if sandbox {state.db.lottery_history(user.id).await?} else {vec![]}},
        "paymentsEnabled":false,"lotteryEnabled":sandbox,"commerceSandbox":sandbox,
        "environment":state.config.environment,
        "provider":state.provider.name()
    })))
}
