//! Signed notification ingress. No endpoint exposes signing keys or accepts unsigned success.
use crate::{
    error::BackendError,
    gateway::{cny_minor, GatewayKeys},
    AppState,
};
use axum::{body::Bytes, extract::State, http::HeaderMap, Json};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeMap;
use uuid::Uuid;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct KeyFile {
    merchant: String,
    app_id: String,
    private_pem: String,
    trusted_public: BTreeMap<String, String>,
    api_v3: String,
}
fn keys(s: &AppState) -> Result<GatewayKeys, BackendError> {
    // Live money disabled for this acceptance build; the exact signature boundary is exercised locally.
    if s.config.environment != "test"
        || std::env::var("PAYMENT_GATEWAY_MODE").as_deref() != Ok("fixture")
    {
        return Err(BackendError::Forbidden);
    }
    let path = std::env::var("PAYMENT_KEYS_FILE").map_err(|_| BackendError::Unavailable)?;
    let raw = std::fs::read(path).map_err(|_| BackendError::Unavailable)?;
    let v: KeyFile = serde_json::from_slice(&raw).map_err(|_| BackendError::Unavailable)?;
    let secret: [u8; 32] = v
        .api_v3
        .as_bytes()
        .try_into()
        .map_err(|_| BackendError::Unavailable)?;
    GatewayKeys::from_pem(
        v.merchant,
        v.app_id,
        &v.private_pem,
        v.trusted_public,
        secret,
    )
}
async fn paid(
    s: &AppState,
    channel: &str,
    keys: &GatewayKeys,
    order: &str,
    event: &str,
    remote_id: &str,
    amount: i64,
    currency: &str,
) -> Result<(), BackendError> {
    let oid = Uuid::parse_str(order)
        .map_err(|_| BackendError::Invalid("invalid merchant order".into()))?;
    let c = s.db.connection().await?;
    let id: Uuid = c
        .query_opt(
            "SELECT id FROM gateway_transactions WHERE order_id=$1 AND channel=$2",
            &[&oid, &channel],
        )
        .await?
        .ok_or(BackendError::NotFound)?
        .get(0);
    drop(c);
    s.db.gateway_verified_paid(
        id,
        event,
        remote_id,
        &keys.merchant,
        &keys.app_id,
        amount,
        currency,
    )
    .await
}
pub async fn wechat(
    State(s): State<AppState>,
    h: HeaderMap,
    raw: Bytes,
) -> Result<Json<Value>, BackendError> {
    if std::env::var("WECHAT_PAY_ENABLED").as_deref() != Ok("true") {
        return Err(BackendError::Forbidden);
    }
    let k = keys(&s)?;
    let get = |name: &str| {
        h.get(name)
            .and_then(|v| v.to_str().ok())
            .ok_or(BackendError::Unauthorized)
    };
    let v = k.wechat_notification(
        get("wechatpay-serial")?,
        get("wechatpay-timestamp")?
            .parse()
            .map_err(|_| BackendError::Unauthorized)?,
        get("wechatpay-nonce")?,
        &raw,
        get("wechatpay-signature")?,
        chrono::Utc::now().timestamp(),
    )?;
    let p = &v["payload"];
    let event = v["eventId"].as_str().ok_or(BackendError::Unauthorized)?;
    if p["trade_state"] == "SUCCESS" {
        if p["appid"] != k.app_id {
            return Err(BackendError::Forbidden);
        }
        paid(
            &s,
            "wechat",
            &k,
            p["out_trade_no"]
                .as_str()
                .ok_or(BackendError::Unauthorized)?,
            event,
            p["transaction_id"]
                .as_str()
                .ok_or(BackendError::Unauthorized)?,
            p["amount"]["total"]
                .as_i64()
                .ok_or(BackendError::Unauthorized)?,
            p["amount"]["currency"]
                .as_str()
                .ok_or(BackendError::Unauthorized)?,
        )
        .await?;
    } else if let Some(status) = p["refund_status"].as_str() {
        apply_refund(&s, &k, p, status).await?;
    } else {
        return Err(BackendError::Invalid(
            "unsupported notification state; reconcile".into(),
        ));
    }
    Ok(Json(json!({"code":"SUCCESS","message":"成功"})))
}
pub async fn alipay(State(s): State<AppState>, raw: Bytes) -> Result<&'static str, BackendError> {
    let k = keys(&s)?;
    let text = std::str::from_utf8(&raw).map_err(|_| BackendError::Unauthorized)?;
    let u = reqwest::Url::parse(&format!("http://localhost/?{text}"))
        .map_err(|_| BackendError::Unauthorized)?;
    let mut f = BTreeMap::new();
    for (key, val) in u.query_pairs() {
        if f.insert(key.into_owned(), val.into_owned()).is_some() {
            return Err(BackendError::Unauthorized);
        }
    }
    let key_id = std::env::var("ALIPAY_TRUSTED_KEY_ID").map_err(|_| BackendError::Unavailable)?;
    k.alipay_notification(&key_id, &f)?;
    let field = |key: &str| {
        f.get(key)
            .map(String::as_str)
            .ok_or(BackendError::Unauthorized)
    };
    if !matches!(field("trade_status")?, "TRADE_SUCCESS" | "TRADE_FINISHED")
        || f.get("out_biz_no")
            .is_some_and(|value| !value.is_empty() && value != "null")
    {
        return Err(BackendError::Invalid(
            "non-success notification retained for reconciliation".into(),
        ));
    }
    paid(
        &s,
        "alipay",
        &k,
        field("out_trade_no")?,
        field("notify_id")?,
        field("trade_no")?,
        cny_minor(field("total_amount")?)?,
        "CNY",
    )
    .await?;
    Ok("success")
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Empty {}
async fn tester(s: &AppState, h: &HeaderMap) -> Result<Uuid, BackendError> {
    let u = crate::api::current_user(s, h).await?;
    if s.config.environment != "test" || !matches!(u.role.as_str(), "tester" | "admin") {
        return Err(BackendError::Forbidden);
    }
    Ok(u.id)
}
fn transport(s: &AppState) -> Result<crate::gateway_transport::WechatTransport, BackendError> {
    let k = keys(s)?;
    let origin = std::env::var("PAYMENT_FIXTURE_ORIGIN").map_err(|_| BackendError::Unavailable)?;
    let serial = std::env::var("WECHAT_MERCHANT_SERIAL").map_err(|_| BackendError::Unavailable)?;
    crate::gateway_transport::WechatTransport::fixture(&origin, serial, k)
}
pub async fn create(
    State(s): State<AppState>,
    h: HeaderMap,
    axum::extract::Path(order): axum::extract::Path<Uuid>,
    Json(_): Json<Empty>,
) -> Result<Json<Value>, BackendError> {
    let user = tester(&s, &h).await?;
    let k = keys(&s)?;
    let value = s.db.get_order(user, order).await?;
    let g =
        s.db.gateway_create(user, order, "wechat", &k.merchant, &k.app_id)
            .await?;
    let c = s.db.connection().await?;
    let fence = format!("dispatch:{g}");
    let n=c.execute("INSERT INTO gateway_events(id,transaction_id,payload_hash,kind) VALUES($1,$2,'single-dispatch','create_submitted') ON CONFLICT DO NOTHING",&[&fence,&g]).await?;
    drop(c);
    if n == 0 {
        return Ok(Json(
            json!({"state":"pending_reconciliation","message":"query original order; create dispatch is never repeated","testMode":true}),
        ));
    }
    let response = transport(&s)?
        .send(crate::gateway_transport::PaymentCommand::Create {
            order,
            amount: value["amountMinor"]
                .as_i64()
                .ok_or(BackendError::Internal)?,
            description: "本机协议验收订单，不可真实付款".into(),
            notify_url: "https://localhost/v1/payments/wechat/callback".into(),
        })
        .await;
    match response {
        Ok(v) => Ok(Json(
            json!({"state":"pending","channelResult":v,"testMode":true}),
        )),
        Err(_) => {
            let c = s.db.connection().await?;
            c.execute("UPDATE gateway_transactions SET state='pending_reconciliation' WHERE id=$1 AND state='pending'",&[&g]).await?;
            Ok(Json(
                json!({"state":"pending_reconciliation","testMode":true}),
            ))
        }
    }
}
pub async fn refund(
    State(s): State<AppState>,
    h: HeaderMap,
    axum::extract::Path(order): axum::extract::Path<Uuid>,
    Json(_): Json<Empty>,
) -> Result<Json<Value>, BackendError> {
    let user = tester(&s, &h).await?;
    let adapter = transport(&s)?;
    s.db.get_order(user, order).await?;
    let c = s.db.connection().await?;
    let g: Uuid = c
        .query_opt(
            "SELECT id FROM gateway_transactions WHERE order_id=$1 AND channel='wechat'",
            &[&order],
        )
        .await?
        .ok_or(BackendError::NotFound)?
        .get(0);
    drop(c);
    let record =
        s.db.gateway_refund_create(
            user,
            g,
            &format!("gateway-refund:{g}"),
            "user requested local protocol refund",
        )
        .await?;
    let id: Uuid =
        serde_json::from_value(record["id"].clone()).map_err(|_| BackendError::Internal)?;
    if s.db.gateway_refund_submitted(id).await? {
        let amount = record["amount"].as_i64().ok_or(BackendError::Internal)?;
        let response = adapter
            .send(crate::gateway_transport::PaymentCommand::Refund {
                order,
                refund: id,
                total: amount,
                amount,
                reason: "本机退款协议验收".into(),
                notify_url: "https://localhost/v1/payments/wechat/callback".into(),
            })
            .await;
        // A response only acknowledges acceptance; final signed notification determines the result.
        if response.is_err() {
            s.db.gateway_refund_result(id, "pending_reconciliation")
                .await?;
        }
    }
    let c = s.db.connection().await?;
    let v: Value = c
        .query_one(
            "SELECT to_jsonb(r) FROM gateway_refunds r WHERE id=$1",
            &[&id],
        )
        .await?
        .get(0);
    Ok(Json(v))
}

// Both signed notifications and signed query responses use the same strict binding checks.
async fn apply_refund(
    s: &AppState,
    k: &GatewayKeys,
    p: &Value,
    status: &str,
) -> Result<(), BackendError> {
    let id = Uuid::parse_str(
        p["out_refund_no"]
            .as_str()
            .ok_or(BackendError::Unauthorized)?,
    )
    .map_err(|_| BackendError::Unauthorized)?;
    let order = Uuid::parse_str(
        p["out_trade_no"]
            .as_str()
            .ok_or(BackendError::Unauthorized)?,
    )
    .map_err(|_| BackendError::Unauthorized)?;
    let c = s.db.connection().await?;
    let r = c.query_opt("SELECT r.amount,g.merchant,g.app_id,g.order_id,g.amount FROM gateway_refunds r JOIN gateway_transactions g ON g.id=r.transaction_id WHERE r.id=$1 AND g.channel='wechat'", &[&id]).await?.ok_or(BackendError::NotFound)?;
    if r.get::<_, i64>(0)
        != p["amount"]["refund"]
            .as_i64()
            .ok_or(BackendError::Unauthorized)?
        || r.get::<_, String>(1) != k.merchant
        || r.get::<_, String>(2) != k.app_id
        || r.get::<_, Uuid>(3) != order
        || r.get::<_, i64>(4)
            != p["amount"]["total"]
                .as_i64()
                .ok_or(BackendError::Unauthorized)?
        || p["amount"]["currency"] != "CNY"
        || p["mchid"] != k.merchant
    {
        return Err(BackendError::Forbidden);
    }
    drop(c);
    let outcome = match status {
        "SUCCESS" => "succeeded",
        "CLOSED" => "failed",
        _ => "pending_reconciliation",
    };
    s.db.gateway_refund_result(id, outcome).await
}

/// Explicit read-only upstream query, never creates a new payment or refund dispatch.
pub async fn query(
    State(s): State<AppState>,
    h: HeaderMap,
    axum::extract::Path(order): axum::extract::Path<Uuid>,
) -> Result<Json<Value>, BackendError> {
    let user = tester(&s, &h).await?;
    s.db.get_order(user, order).await?;
    let k = keys(&s)?;
    let c = s.db.connection().await?;
    let row = c.query_opt("SELECT g.id,r.id FROM gateway_transactions g LEFT JOIN gateway_refunds r ON r.transaction_id=g.id WHERE g.order_id=$1 AND g.channel='wechat'", &[&order]).await?.ok_or(BackendError::NotFound)?;
    let refund: Option<Uuid> = row.get(1);
    drop(c);
    let command = match refund {
        Some(refund) => crate::gateway_transport::PaymentCommand::QueryRefund { order, refund },
        None => crate::gateway_transport::PaymentCommand::Query { order },
    };
    let p = transport(&s)?.send(command).await?;
    if p["mchid"] != k.merchant
        || Uuid::parse_str(p["out_trade_no"].as_str().unwrap_or("")).ok() != Some(order)
    {
        return Err(BackendError::Forbidden);
    }
    if let Some(expected) = refund {
        if Uuid::parse_str(p["out_refund_no"].as_str().unwrap_or("")).ok() != Some(expected) {
            return Err(BackendError::Forbidden);
        }
        apply_refund(
            &s,
            &k,
            &p,
            p["status"].as_str().ok_or(BackendError::Unauthorized)?,
        )
        .await?;
    } else if p["trade_state"] == "SUCCESS" {
        if p["appid"] != k.app_id {
            return Err(BackendError::Forbidden);
        }
        paid(
            &s,
            "wechat",
            &k,
            &order.to_string(),
            &format!("query:{order}"),
            p["transaction_id"]
                .as_str()
                .ok_or(BackendError::Unauthorized)?,
            p["amount"]["total"]
                .as_i64()
                .ok_or(BackendError::Unauthorized)?,
            p["amount"]["currency"]
                .as_str()
                .ok_or(BackendError::Unauthorized)?,
        )
        .await?;
    }
    Ok(Json(
        json!({"testMode":true,"order":s.db.get_order(user,order).await?,"providerState":p["trade_state"],"refundState":p["status"]}),
    ))
}
