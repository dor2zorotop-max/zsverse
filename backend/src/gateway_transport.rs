//! Payment request construction and single-attempt transport. No live endpoints enabled by default.
use crate::{error::BackendError, gateway::GatewayKeys};
use chrono::{DateTime, FixedOffset, Utc};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use uuid::Uuid;
pub enum PaymentCommand {
    Create {
        order: Uuid,
        amount: i64,
        description: String,
        notify_url: String,
    },
    Query {
        order: Uuid,
    },
    Refund {
        order: Uuid,
        refund: Uuid,
        total: i64,
        amount: i64,
        reason: String,
        notify_url: String,
    },
    QueryRefund {
        order: Uuid,
        refund: Uuid,
    },
}
pub struct Prepared {
    pub method: &'static str,
    pub path: String,
    pub body: Value,
}
pub fn wechat_command(keys: &GatewayKeys, cmd: PaymentCommand) -> Result<Prepared, BackendError> {
    let (method, path, body) = match cmd {
        PaymentCommand::Create {
            order,
            amount,
            description,
            notify_url,
        } => {
            check_amount(amount, amount)?;
            check_notify(&notify_url)?;
            (
                "POST",
                "/v3/pay/transactions/native".into(),
                json!({"appid":keys.app_id,"mchid":keys.merchant,"description":description,"out_trade_no":order.simple().to_string(),"notify_url":notify_url,"amount":{"total":amount,"currency":"CNY"}}),
            )
        }
        PaymentCommand::Query { order } => (
            "GET",
            format!(
                "/v3/pay/transactions/out-trade-no/{}?mchid={}",
                order.simple(),
                keys.merchant
            ),
            Value::Null,
        ),
        PaymentCommand::Refund {
            order,
            refund,
            total,
            amount,
            reason,
            notify_url,
        } => {
            check_amount(amount, total)?;
            check_notify(&notify_url)?;
            (
                "POST",
                "/v3/refund/domestic/refunds".into(),
                json!({"out_trade_no":order.simple().to_string(),"out_refund_no":refund.simple().to_string(),"reason":reason,"notify_url":notify_url,"amount":{"refund":amount,"total":total,"currency":"CNY"}}),
            )
        }
        PaymentCommand::QueryRefund { order: _, refund } => (
            "GET",
            format!("/v3/refund/domestic/refunds/{}", refund.simple()),
            Value::Null,
        ),
    };
    Ok(Prepared { method, path, body })
}
fn check_amount(n: i64, total: i64) -> Result<(), BackendError> {
    if n <= 0 || n > total || total > 100000000 {
        Err(BackendError::Invalid("invalid payment amount".into()))
    } else {
        Ok(())
    }
}
fn check_notify(s: &str) -> Result<(), BackendError> {
    let u = reqwest::Url::parse(s)
        .map_err(|_| BackendError::Invalid("invalid notification URL".into()))?;
    if u.scheme() != "https"
        || !u.username().is_empty()
        || u.password().is_some()
        || u.fragment().is_some()
    {
        return Err(BackendError::Invalid(
            "HTTPS notification URL required".into(),
        ));
    }
    Ok(())
}

/// Vibe Pay basic Web collection: the caller submits this form to the approved
/// Alipay gateway. A return URL is navigational only and never applies a receipt.
pub struct AlipayPageCheckout<'a> {
    pub order: Uuid,
    pub amount_minor: i64,
    pub subject: &'a str,
    pub expires_at: DateTime<Utc>,
    pub notify_url: &'a str,
    pub return_url: &'a str,
}

pub fn alipay_page_checkout(
    keys: &GatewayKeys,
    checkout: AlipayPageCheckout<'_>,
) -> Result<BTreeMap<String, String>, BackendError> {
    check_amount(checkout.amount_minor, checkout.amount_minor)?;
    check_notify(checkout.notify_url)?;
    check_notify(checkout.return_url)?;
    let subject = checkout.subject.trim();
    if subject.is_empty() || subject.chars().count() > 256 || subject.chars().any(char::is_control)
    {
        return Err(BackendError::Invalid("invalid checkout subject".into()));
    }
    if checkout.expires_at <= Utc::now() {
        return Err(BackendError::Conflict("order has expired".into()));
    }
    let amount = checkout.amount_minor;
    Ok(alipay_fields(
        keys,
        "alipay.trade.page.pay",
        Some(json!({
            "out_trade_no": checkout.order.simple().to_string(),
            "total_amount": format!("{}.{:02}", amount / 100, amount % 100),
            "subject": subject,
            "product_code": "FAST_INSTANT_TRADE_PAY",
            "time_expire": beijing_timestamp(checkout.expires_at),
        })),
        [
            ("notify_url", checkout.notify_url.to_owned()),
            ("return_url", checkout.return_url.to_owned()),
        ],
    ))
}

/// The caller obtains product and SKU IDs from the approved merchant mapping.
pub struct AlipayNowpayPurchase<'a> {
    pub request_id: Uuid,
    pub buyer_id: Uuid,
    pub out_product_id: &'a str,
    pub sku_id: &'a str,
    pub callback_url: &'a str,
}

pub fn alipay_nowpay_charge_query(
    keys: &GatewayKeys,
    out_product_id: &str,
) -> Result<BTreeMap<String, String>, BackendError> {
    check_nowpay_id(out_product_id, 128)?;
    Ok(alipay_fields(
        keys,
        "alipay.aipay.nowpaydirect.charge.query",
        Some(json!({"out_product_id":out_product_id})),
        [],
    ))
}

pub fn alipay_nowpay_quota_query(
    keys: &GatewayKeys,
    buyer: crate::alipay_nowpay::Beneficiary<'_>,
) -> Result<BTreeMap<String, String>, BackendError> {
    Ok(alipay_fields(
        keys,
        "alipay.aipay.nowpaydirect.quota.query",
        Some(buyer.fields()?),
        [],
    ))
}

pub fn alipay_nowpay_purchase(
    keys: &GatewayKeys,
    purchase: AlipayNowpayPurchase<'_>,
) -> Result<BTreeMap<String, String>, BackendError> {
    check_nowpay_id(purchase.out_product_id, 128)?;
    check_nowpay_id(purchase.sku_id, 64)?;
    check_notify(purchase.callback_url)?;
    if purchase.callback_url.len() > 512
        || purchase.request_id.is_nil()
        || purchase.buyer_id.is_nil()
    {
        return Err(BackendError::Invalid(
            "invalid direct purchase identifiers or return URL".into(),
        ));
    }
    Ok(alipay_fields(
        keys,
        "alipay.aipay.nowpaydirect.purchase.create",
        Some(json!({
            "out_request_no":purchase.request_id.simple().to_string(),
            "out_product_id":purchase.out_product_id,
            "external_buyer_id":purchase.buyer_id.simple().to_string(),
            "sku_id":purchase.sku_id,
            "callback_url":purchase.callback_url,
        })),
        [],
    ))
}

fn check_nowpay_id(value: &str, max: usize) -> Result<(), BackendError> {
    if value.is_empty()
        || value.len() > max
        || value.trim() != value
        || value.chars().any(char::is_control)
    {
        return Err(BackendError::Invalid(
            "invalid Alipay product or SKU identifier".into(),
        ));
    }
    Ok(())
}

pub fn alipay_command(
    keys: &GatewayKeys,
    cmd: PaymentCommand,
) -> Result<BTreeMap<String, String>, BackendError> {
    let (method, biz, notify) = match cmd {
        PaymentCommand::Create {
            order,
            amount,
            description,
            notify_url,
        } => {
            check_amount(amount, amount)?;
            check_notify(&notify_url)?;
            (
                "alipay.trade.precreate",
                json!({"out_trade_no":order.simple().to_string(),"total_amount":format!("{}.{:02}",amount/100,amount%100),"subject":description}),
                Some(notify_url),
            )
        }
        PaymentCommand::Query { order } => (
            "alipay.trade.query",
            json!({"out_trade_no":order.simple().to_string()}),
            None,
        ),
        PaymentCommand::Refund {
            order,
            refund,
            total,
            amount,
            reason,
            notify_url: _,
        } => {
            check_amount(amount, total)?;
            (
                "alipay.trade.refund",
                json!({"out_trade_no":order.simple().to_string(),"out_request_no":refund.simple().to_string(),"refund_amount":format!("{}.{:02}",amount/100,amount%100),"refund_reason":reason}),
                None,
            )
        }
        PaymentCommand::QueryRefund { order, refund } => (
            "alipay.trade.fastpay.refund.query",
            json!({"out_trade_no":order.simple().to_string(),"out_request_no":refund.simple().to_string()}),
            None,
        ),
    };
    Ok(alipay_fields(
        keys,
        method,
        Some(biz),
        notify.map(|url| ("notify_url", url)),
    ))
}

fn beijing_timestamp(time: DateTime<Utc>) -> String {
    time.with_timezone(&FixedOffset::east_opt(8 * 3600).expect("fixed UTC+08:00 offset"))
        .format("%Y-%m-%d %H:%M:%S")
        .to_string()
}

pub(crate) fn alipay_fields<'a>(
    keys: &GatewayKeys,
    method: &str,
    biz: Option<Value>,
    extras: impl IntoIterator<Item = (&'a str, String)>,
) -> BTreeMap<String, String> {
    let mut fields = BTreeMap::from([
        ("app_id".into(), keys.app_id.clone()),
        ("method".into(), method.into()),
        ("format".into(), "JSON".into()),
        ("charset".into(), "utf-8".into()),
        ("sign_type".into(), "RSA2".into()),
        ("timestamp".into(), beijing_timestamp(Utc::now())),
        ("version".into(), "1.0".into()),
    ]);
    if let Some(biz) = biz {
        fields.insert("biz_content".into(), biz.to_string());
    }
    fields.extend(
        extras
            .into_iter()
            .map(|(key, value)| (key.to_owned(), value)),
    );
    fields.insert("sign".into(), keys.alipay_request_sign(&fields));
    fields
}
pub struct WechatTransport {
    client: reqwest::Client,
    origin: String,
    serial: String,
    keys: GatewayKeys,
}
impl WechatTransport {
    pub fn fixture(origin: &str, serial: String, keys: GatewayKeys) -> Result<Self, BackendError> {
        if serial.is_empty()
            || serial.len() > 100
            || !serial
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        {
            return Err(BackendError::Config("invalid merchant serial".into()));
        }
        let u = reqwest::Url::parse(origin)
            .map_err(|_| BackendError::Config("invalid gateway".into()))?;
        if u.scheme() != "http"
            || u.host_str() != Some("127.0.0.1")
            || u.path() != "/"
            || u.query().is_some()
            || !u.username().is_empty()
            || u.password().is_some()
        {
            return Err(BackendError::Config(
                "payment fixture must be loopback".into(),
            ));
        }
        Ok(Self {
            client: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .timeout(std::time::Duration::from_secs(3))
                .build()
                .map_err(|_| BackendError::Internal)?,
            origin: origin.trim_end_matches('/').into(),
            serial,
            keys,
        })
    }
    pub async fn send(&self, cmd: PaymentCommand) -> Result<Value, BackendError> {
        let p = wechat_command(&self.keys, cmd)?;
        let body = if p.method == "GET" {
            String::new()
        } else {
            p.body.to_string()
        };
        let ts = chrono::Utc::now().timestamp();
        let nonce = Uuid::new_v4().simple().to_string();
        let sig = self
            .keys
            .wechat_request(p.method, &p.path, ts, &nonce, body.as_bytes())?;
        let auth=format!("WECHATPAY2-SHA256-RSA2048 mchid=\"{}\",nonce_str=\"{nonce}\",signature=\"{sig}\",timestamp=\"{ts}\",serial_no=\"{}\"",self.keys.merchant,self.serial);
        let response = self
            .client
            .request(
                p.method.parse().map_err(|_| BackendError::Internal)?,
                format!("{}{}", self.origin, p.path),
            )
            .header("authorization", auth)
            .header("content-type", "application/json")
            .body(body)
            .send()
            .await
            .map_err(|_| BackendError::Unavailable)?;
        let status = response.status();
        let h = response.headers().clone();
        if response.content_length().is_some_and(|v| v > 65536) {
            return Err(BackendError::Unavailable);
        }
        let mut response = response;
        let mut raw = Vec::new();
        while let Some(c) = response
            .chunk()
            .await
            .map_err(|_| BackendError::Unavailable)?
        {
            if raw.len() + c.len() > 65536 {
                return Err(BackendError::Unavailable);
            }
            raw.extend_from_slice(&c)
        }
        let get = |name: &str| {
            h.get(name)
                .and_then(|v| v.to_str().ok())
                .ok_or(BackendError::Unauthorized)
        };
        self.keys.verify_response(
            get("wechatpay-serial")?,
            get("wechatpay-timestamp")?
                .parse()
                .map_err(|_| BackendError::Unauthorized)?,
            get("wechatpay-nonce")?,
            &raw,
            get("wechatpay-signature")?,
            chrono::Utc::now().timestamp(),
        )?;
        if !status.is_success() {
            return Err(BackendError::Unavailable);
        }
        serde_json::from_slice(&raw).map_err(|_| BackendError::Unavailable)
    }
}

/// Alipay RSA2 fixture transport. No official endpoint or retry path is available in this build.
pub struct AlipayTransport {
    inner: WechatTransport,
    key_id: String,
}
impl AlipayTransport {
    pub fn fixture(origin: &str, key_id: String, keys: GatewayKeys) -> Result<Self, BackendError> {
        Ok(Self {
            inner: WechatTransport::fixture(origin, "fixture".into(), keys)?,
            key_id,
        })
    }
    pub async fn send(&self, command: PaymentCommand) -> Result<Value, BackendError> {
        let fields = alipay_command(&self.inner.keys, command)?;
        let response_key = format!("{}_response", fields["method"].replace('.', "_"));
        let mut encoded =
            reqwest::Url::parse("http://localhost/").map_err(|_| BackendError::Internal)?;
        encoded.query_pairs_mut().extend_pairs(fields.iter());
        let mut response = self
            .inner
            .client
            .post(format!("{}/gateway.do", self.inner.origin))
            .header(
                "content-type",
                "application/x-www-form-urlencoded;charset=utf-8",
            )
            .body(encoded.query().unwrap_or("").to_owned())
            .send()
            .await
            .map_err(|_| BackendError::Unavailable)?;
        let status = response.status();
        let mut raw = Vec::new();
        while let Some(bytes) = response
            .chunk()
            .await
            .map_err(|_| BackendError::Unavailable)?
        {
            if raw.len() + bytes.len() > 65536 {
                return Err(BackendError::Unavailable);
            }
            raw.extend_from_slice(&bytes);
        }
        let v = self
            .inner
            .keys
            .alipay_response(&self.key_id, &raw, &response_key)?;
        if !status.is_success() || v["code"] != "10000" {
            return Err(BackendError::Unavailable);
        }
        Ok(v)
    }
}
