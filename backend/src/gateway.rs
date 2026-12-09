//! Official protocol primitives: WeChat Pay APIv3 RSA-SHA256/AES-256-GCM;
//! Alipay RSA2 canonical form. Endpoint use is server-owned and disabled for live calls this release.
use crate::{
    db::{digest, Db},
    error::BackendError,
    payments::PaymentEvent,
};
use aes_gcm::{
    aead::{Aead, Payload},
    Aes256Gcm, KeyInit, Nonce,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rsa::{
    pkcs1v15::{Signature, SigningKey, VerifyingKey},
    pkcs8::{DecodePrivateKey, DecodePublicKey},
    signature::{SignatureEncoding, Signer, Verifier},
    RsaPrivateKey, RsaPublicKey,
};
use serde_json::{json, Value};
use sha2::Sha256;
use std::collections::BTreeMap;
use uuid::Uuid;
/// Trusted keys are loaded by key ID; supports overlap during rotation, never accepts a client key.
pub struct GatewayKeys {
    pub merchant: String,
    pub app_id: String,
    public: BTreeMap<String, RsaPublicKey>,
    private: RsaPrivateKey,
    api_v3: [u8; 32],
}
impl GatewayKeys {
    pub fn from_pem(
        merchant: String,
        app_id: String,
        private: &str,
        public: BTreeMap<String, String>,
        api_v3: [u8; 32],
    ) -> Result<Self, BackendError> {
        if [&merchant, &app_id].iter().any(|v| {
            v.is_empty()
                || v.len() > 100
                || !v
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
        }) {
            return Err(BackendError::Config("invalid merchant identity".into()));
        }
        let private = RsaPrivateKey::from_pkcs8_pem(private)
            .map_err(|_| BackendError::Config("invalid merchant signing key".into()))?;
        use rsa::traits::PublicKeyParts;
        if private.n().bits() < 2048 {
            return Err(BackendError::Config("RSA2048 or stronger required".into()));
        }
        let public = public
            .into_iter()
            .map(|(id, pem)| {
                Ok((
                    id,
                    RsaPublicKey::from_public_key_pem(&pem).map_err(|_| {
                        BackendError::Config("invalid trusted payment public key".into())
                    })?,
                ))
            })
            .collect::<Result<_, BackendError>>()?;
        Ok(Self {
            merchant,
            app_id,
            public,
            private,
            api_v3,
        })
    }
    pub fn wechat_request(
        &self,
        method: &str,
        path_query: &str,
        timestamp: i64,
        nonce: &str,
        body: &[u8],
    ) -> Result<String, BackendError> {
        if !matches!(method, "GET" | "POST")
            || !path_query.starts_with("/v3/")
            || nonce.contains('\n')
        {
            return Err(BackendError::Invalid(
                "invalid signed payment request".into(),
            ));
        }
        let canonical = format!(
            "{method}\n{path_query}\n{timestamp}\n{nonce}\n{}\n",
            std::str::from_utf8(body)
                .map_err(|_| BackendError::Invalid("invalid payment body".into()))?
        );
        Ok(STANDARD.encode(
            SigningKey::<Sha256>::new(self.private.clone())
                .sign(canonical.as_bytes())
                .to_bytes(),
        ))
    }
    pub fn wechat_notification(
        &self,
        key_id: &str,
        timestamp: i64,
        nonce: &str,
        raw: &[u8],
        signature: &str,
        now: i64,
    ) -> Result<Value, BackendError> {
        if now.abs_diff(timestamp) > 300 || nonce.len() > 128 || nonce.contains('\n') {
            return Err(BackendError::Unauthorized);
        }
        let canonical = format!(
            "{timestamp}\n{nonce}\n{}\n",
            std::str::from_utf8(raw).map_err(|_| BackendError::Unauthorized)?
        );
        verify(
            self.public.get(key_id).ok_or(BackendError::Unauthorized)?,
            canonical.as_bytes(),
            signature,
        )?;
        let event: Value = serde_json::from_slice(raw)
            .map_err(|_| BackendError::Invalid("invalid payment envelope".into()))?;
        let resource = &event["resource"];
        if resource["algorithm"] != "AEAD_AES_256_GCM" {
            return Err(BackendError::Unauthorized);
        }
        let nonce = resource["nonce"]
            .as_str()
            .filter(|s| s.len() == 12)
            .ok_or(BackendError::Unauthorized)?;
        let bytes = STANDARD
            .decode(
                resource["ciphertext"]
                    .as_str()
                    .ok_or(BackendError::Unauthorized)?,
            )
            .map_err(|_| BackendError::Unauthorized)?;
        let cipher = Aes256Gcm::new_from_slice(&self.api_v3).map_err(|_| BackendError::Internal)?;
        let decrypted = cipher
            .decrypt(
                Nonce::from_slice(nonce.as_bytes()),
                Payload {
                    msg: &bytes,
                    aad: resource["associated_data"]
                        .as_str()
                        .unwrap_or("")
                        .as_bytes(),
                },
            )
            .map_err(|_| BackendError::Unauthorized)?;
        let payload: Value =
            serde_json::from_slice(&decrypted).map_err(|_| BackendError::Unauthorized)?;
        if payload["mchid"] != self.merchant
            || payload.get("appid").is_some_and(|v| v != &self.app_id)
        {
            return Err(BackendError::Forbidden);
        }
        Ok(json!({"eventId":event["id"],"payload":payload}))
    }
    pub fn alipay_sign(&self, fields: &BTreeMap<String, String>) -> String {
        STANDARD.encode(
            SigningKey::<Sha256>::new(self.private.clone())
                .sign(alipay_canonical(fields).as_bytes())
                .to_bytes(),
        )
    }
    pub fn alipay_request_sign(&self, fields: &BTreeMap<String, String>) -> String {
        let canonical = fields
            .iter()
            .filter(|(k, v)| k.as_str() != "sign" && !v.is_empty())
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("&");
        STANDARD.encode(
            SigningKey::<Sha256>::new(self.private.clone())
                .sign(canonical.as_bytes())
                .to_bytes(),
        )
    }
    pub fn verify_response(
        &self,
        key_id: &str,
        timestamp: i64,
        nonce: &str,
        raw: &[u8],
        signature: &str,
        now: i64,
    ) -> Result<(), BackendError> {
        if now.abs_diff(timestamp) > 300 || nonce.len() > 128 || nonce.contains('\n') {
            return Err(BackendError::Unauthorized);
        }
        let body = std::str::from_utf8(raw).map_err(|_| BackendError::Unauthorized)?;
        verify(
            self.public.get(key_id).ok_or(BackendError::Unauthorized)?,
            format!("{timestamp}\n{nonce}\n{body}\n").as_bytes(),
            signature,
        )
    }
    pub fn alipay_response(
        &self,
        key_id: &str,
        raw: &[u8],
        response_key: &str,
    ) -> Result<Value, BackendError> {
        // Keep the original JSON node. The gateway can return GB18030 even
        // when the signed request specifies UTF-8.
        let utf8 = std::str::from_utf8(raw).ok();
        let decoded = match utf8 {
            Some(text) => std::borrow::Cow::Borrowed(text),
            None => encoding_rs::GB18030
                .decode_without_bom_handling_and_without_replacement(raw)
                .ok_or(BackendError::Unauthorized)?,
        };
        let fields: BTreeMap<String, &serde_json::value::RawValue> =
            serde_json::from_str(decoded.trim_start_matches('\u{feff}'))
                .map_err(|_| BackendError::Unauthorized)?;
        let node = fields.get(response_key).ok_or(BackendError::Unauthorized)?;
        let signature: String =
            serde_json::from_str(fields.get("sign").ok_or(BackendError::Unauthorized)?.get())
                .map_err(|_| BackendError::Unauthorized)?;
        let key = self.public.get(key_id).ok_or(BackendError::Unauthorized)?;
        if verify(key, node.get().as_bytes(), &signature).is_err() {
            let (encoded, _, errors) = encoding_rs::GB18030.encode(node.get());
            if utf8.is_some()
                || errors
                || !raw
                    .windows(encoded.len())
                    .any(|bytes| bytes == encoded.as_ref())
            {
                return Err(BackendError::Unauthorized);
            }
            verify(key, &encoded, &signature)?;
        }
        serde_json::from_str(node.get()).map_err(|_| BackendError::Unauthorized)
    }
    pub fn alipay_notification(
        &self,
        key_id: &str,
        fields: &BTreeMap<String, String>,
    ) -> Result<(), BackendError> {
        if fields.get("sign_type").map(String::as_str) != Some("RSA2")
            || fields.get("app_id") != Some(&self.app_id)
            || fields.get("seller_id") != Some(&self.merchant)
        {
            return Err(BackendError::Forbidden);
        }
        verify(
            self.public.get(key_id).ok_or(BackendError::Unauthorized)?,
            alipay_canonical(fields).as_bytes(),
            fields.get("sign").ok_or(BackendError::Unauthorized)?,
        )
    }
}
fn verify(key: &RsaPublicKey, body: &[u8], signature: &str) -> Result<(), BackendError> {
    let raw = STANDARD
        .decode(signature)
        .map_err(|_| BackendError::Unauthorized)?;
    let s = Signature::try_from(raw.as_slice()).map_err(|_| BackendError::Unauthorized)?;
    VerifyingKey::<Sha256>::new(key.clone())
        .verify(body, &s)
        .map_err(|_| BackendError::Unauthorized)
}
pub fn alipay_canonical(fields: &BTreeMap<String, String>) -> String {
    fields
        .iter()
        .filter(|(k, v)| k.as_str() != "sign" && k.as_str() != "sign_type" && !v.is_empty())
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&")
}
pub fn cny_minor(s: &str) -> Result<i64, BackendError> {
    let (whole, frac) = s.split_once('.').unwrap_or((s, "00"));
    if whole.is_empty()
        || !whole.bytes().all(|b| b.is_ascii_digit())
        || frac.len() != 2
        || !frac.bytes().all(|b| b.is_ascii_digit())
    {
        return Err(BackendError::Invalid("invalid CNY decimal amount".into()));
    }
    whole
        .parse::<i64>()
        .ok()
        .and_then(|v| v.checked_mul(100))
        .and_then(|v| v.checked_add(frac.parse::<i64>().ok()?))
        .filter(|n| *n > 0 && *n <= 100000000)
        .ok_or_else(|| BackendError::Invalid("payment amount out of range".into()))
}
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GatewayState {
    Created,
    Pending,
    Paid,
    Closed,
    RefundPending,
    Refunded,
    PendingReconciliation,
}
pub fn transition(state: GatewayState, event: &str) -> Result<GatewayState, BackendError> {
    use GatewayState::*;
    match (state, event) {
        (Created, "submit") => Ok(Pending),
        (Created | Pending, "timeout") => Ok(PendingReconciliation),
        (Created | Pending | PendingReconciliation, "paid") => Ok(Paid),
        (Paid, "paid") => Ok(Paid),
        (Created | Pending, "closed") => Ok(Closed),
        (Closed, "paid") => Ok(PendingReconciliation),
        (Paid, "refund") => Ok(RefundPending),
        (RefundPending, "refund_success") => Ok(Refunded),
        (RefundPending, "refund_failure" | "timeout") => Ok(PendingReconciliation),
        (Refunded, "refund_success") => Ok(Refunded),
        _ => Err(BackendError::InvalidTransition(
            "payment state conflict; reconcile".into(),
        )),
    }
}
impl Db {
    pub async fn gateway_create(
        &self,
        user: Uuid,
        order: Uuid,
        channel: &str,
        merchant: &str,
        app: &str,
    ) -> Result<Uuid, BackendError> {
        if !matches!(channel, "wechat" | "alipay") {
            return Err(BackendError::Invalid("invalid channel".into()));
        }
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        let row = tx
            .query_opt(
                "SELECT amount_minor,currency,state,payment_method,expires_at<=now()
                 FROM recharge_orders WHERE id=$1 AND user_id=$2 FOR UPDATE",
                &[&order, &user],
            )
            .await?
            .ok_or(BackendError::NotFound)?;
        if row.get::<_, String>(2) != "awaiting_payment" || row.get::<_, bool>(4) {
            return Err(BackendError::Conflict("order not payable".into()));
        }
        let method: String = row.get(3);
        if method != "mock" && method != format!("mock_{channel}") {
            return Err(BackendError::Conflict(
                "order payment channel mismatch".into(),
            ));
        }
        let existing = tx
            .query(
                "SELECT id,channel,merchant,app_id FROM gateway_transactions WHERE order_id=$1",
                &[&order],
            )
            .await?;
        if !existing.is_empty() {
            if existing.len() == 1
                && existing[0].get::<_, String>(1) == channel
                && existing[0].get::<_, String>(2) == merchant
                && existing[0].get::<_, String>(3) == app
            {
                return Ok(existing[0].get(0));
            }
            return Err(BackendError::Conflict(
                "order already bound to another gateway".into(),
            ));
        }
        let id = Uuid::new_v4();
        tx.execute(
            "INSERT INTO gateway_transactions(id,order_id,channel,merchant,app_id,currency,amount,state)
             VALUES($1,$2,$3,$4,$5,$6,$7,'pending')",
            &[&id, &order, &channel, &merchant, &app, &row.get::<_, String>(1), &row.get::<_, i64>(0)],
        )
        .await?;
        tx.commit().await?;
        Ok(id)
    }
    /// Persist the signed receipt, transaction binding and any entitlement grants atomically.
    /// A late receipt stays available for reconciliation even if the order cannot be paid.
    pub async fn gateway_verified_paid(
        &self,
        id: Uuid,
        event: &str,
        remote_id: &str,
        merchant: &str,
        app: &str,
        amount: i64,
        currency: &str,
    ) -> Result<(), BackendError> {
        if event.is_empty() || event.len() > 128 || event.chars().any(char::is_control) {
            return Err(BackendError::Invalid("invalid event ID".into()));
        }
        if remote_id.is_empty()
            || remote_id.len() > 64
            || !remote_id
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || b"_-".contains(&byte))
        {
            return Err(BackendError::Invalid(
                "invalid provider transaction ID".into(),
            ));
        }
        let mut c = self.connection().await?;
        let tx = c.transaction().await?;
        let identity = tx
            .query_opt(
                "SELECT g.order_id,o.user_id FROM gateway_transactions g
                 JOIN recharge_orders o ON o.id=g.order_id WHERE g.id=$1",
                &[&id],
            )
            .await?
            .ok_or(BackendError::NotFound)?;
        let order: Uuid = identity.get(0);
        let user: Uuid = identity.get(1);
        crate::commerce::lock_account(&tx, user).await?;
        let order_state: String = tx
            .query_one(
                "SELECT state FROM recharge_orders WHERE id=$1 FOR UPDATE",
                &[&order],
            )
            .await?
            .get(0);
        let row = tx
            .query_one(
                "SELECT merchant,app_id,amount,currency,state,channel,remote_id
                 FROM gateway_transactions WHERE id=$1 FOR UPDATE",
                &[&id],
            )
            .await?;
        if row.get::<_, String>(0) != merchant
            || row.get::<_, String>(1) != app
            || row.get::<_, i64>(2) != amount
            || row.get::<_, String>(3) != currency
            || row
                .get::<_, Option<String>>(6)
                .is_some_and(|bound| bound != remote_id)
        {
            return Err(BackendError::Conflict(
                "gateway merchant/order/amount mismatch".into(),
            ));
        }
        let state: String = row.get(4);
        let channel: String = row.get(5);
        let hash = digest(&format!(
            "{id}:{merchant}:{app}:{amount}:{currency}:{remote_id}"
        ));
        let event_key = format!("verified:{channel}:{event}");
        tx.execute(
            "INSERT INTO gateway_events(id,transaction_id,payload_hash,kind)
             VALUES($1,$2,$3,'paid_verified') ON CONFLICT DO NOTHING",
            &[&event_key, &id, &hash],
        )
        .await?;
        let previous = tx
            .query_opt(
                "SELECT transaction_id,payload_hash FROM gateway_events WHERE id=$1",
                &[&event_key],
            )
            .await?
            .ok_or(BackendError::Internal)?;
        if previous.get::<_, Uuid>(0) != id || previous.get::<_, String>(1) != hash {
            return Err(BackendError::Conflict("gateway replay mismatch".into()));
        }
        if let Err(error) = tx
            .execute(
                "UPDATE gateway_transactions SET remote_id=$2 WHERE id=$1",
                &[&id, &remote_id],
            )
            .await
        {
            if error.code() == Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION) {
                return Err(BackendError::Conflict(
                    "provider transaction already belongs to another order".into(),
                ));
            }
            return Err(error.into());
        }
        if matches!(order_state.as_str(), "refunded" | "refund_pending") {
            tx.commit().await?;
            return Err(BackendError::Conflict(
                "late payment after refund; reconcile".into(),
            ));
        }
        let gateway = format!("local-protocol-{channel}");
        let next = if order_state == "awaiting_payment" && state != "closed" {
            let normalized = PaymentEvent {
                event_id: event_key,
                order_id: order,
                user_id: user,
                amount_minor: amount,
                currency: currency.into(),
                success: true,
                expires_at: chrono::Utc::now().timestamp() + 300,
            };
            let result = Self::apply_verified_payment_tx(&tx, user, normalized, &gateway).await?;
            if result["status"] == "paid" {
                "paid"
            } else {
                "pending_reconciliation"
            }
        } else if order_state == "paid"
            && (state == "paid"
                || tx
                    .query_opt(
                        "SELECT id FROM payment_events WHERE order_id=$1 AND gateway=$2",
                        &[&order, &gateway],
                    )
                    .await?
                    .is_some())
        {
            // The second clause recovers orders settled by the previous two-transaction version.
            "paid"
        } else {
            "pending_reconciliation"
        };
        tx.execute(
            "UPDATE gateway_transactions SET state=$2 WHERE id=$1",
            &[&id, &next],
        )
        .await?;
        tx.commit().await?;
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strict_decimal_and_reordered_states() {
        assert_eq!(cny_minor("19.90").unwrap(), 1990);
        for s in ["NaN", "1.999", "-1.00", "1e3.00"] {
            assert!(cny_minor(s).is_err())
        }
        assert_eq!(
            transition(GatewayState::Closed, "paid").unwrap(),
            GatewayState::PendingReconciliation
        );
        assert_eq!(
            transition(GatewayState::Paid, "paid").unwrap(),
            GatewayState::Paid
        );
        assert_eq!(
            transition(GatewayState::RefundPending, "timeout").unwrap(),
            GatewayState::PendingReconciliation
        );
        assert!(transition(GatewayState::Refunded, "refund").is_err());
    }
    #[test]
    fn rsa2_signature_tamper_and_key_rotation() {
        let private = RsaPrivateKey::new(&mut rand::rngs::OsRng, 2048).unwrap();
        let public = RsaPublicKey::from(&private);
        let keys = GatewayKeys {
            merchant: "fixture-merchant".into(),
            app_id: "fixture-app".into(),
            public: BTreeMap::from([("v1".into(), public)]),
            private,
            api_v3: [7; 32],
        };
        let mut f = BTreeMap::from([
            ("app_id".into(), "fixture-app".into()),
            ("seller_id".into(), "fixture-merchant".into()),
            ("sign_type".into(), "RSA2".into()),
            ("total_amount".into(), "19.90".into()),
        ]);
        f.insert("sign".into(), keys.alipay_sign(&f));
        assert!(keys.alipay_notification("v1", &f).is_ok());
        assert!(keys.alipay_notification("missing", &f).is_err());
        f.insert("total_amount".into(), "0.01".into());
        assert!(keys.alipay_notification("v1", &f).is_err());
        let payload =
            json!({"mchid":"fixture-merchant","appid":"fixture-app","trade_state":"SUCCESS"});
        let cipher = Aes256Gcm::new_from_slice(&[7; 32]).unwrap();
        let ciphertext = cipher
            .encrypt(
                Nonce::from_slice(b"123456789012"),
                Payload {
                    msg: payload.to_string().as_bytes(),
                    aad: b"transaction",
                },
            )
            .unwrap();
        let body=json!({"id":"evt-fixture","resource":{"algorithm":"AEAD_AES_256_GCM","nonce":"123456789012","associated_data":"transaction","ciphertext":STANDARD.encode(ciphertext)}}).to_string();
        let sig = STANDARD.encode(
            SigningKey::<Sha256>::new(keys.private.clone())
                .sign(format!("100\nnonce\n{body}\n").as_bytes())
                .to_bytes(),
        );
        assert_eq!(
            keys.wechat_notification("v1", 100, "nonce", body.as_bytes(), &sig, 101)
                .unwrap()["payload"],
            payload
        );
        assert!(keys
            .wechat_notification("v1", 100, "nonce", body.as_bytes(), &sig, 500)
            .is_err());
        assert!(keys
            .wechat_notification("v1", 100, "tamper", body.as_bytes(), &sig, 101)
            .is_err());
    }

    #[test]
    fn alipay_response_verifies_gb18030_without_reserializing_json() {
        let private = RsaPrivateKey::new(&mut rand::rngs::OsRng, 2048).unwrap();
        let keys = GatewayKeys {
            merchant: "fixture-merchant".into(),
            app_id: "fixture-app".into(),
            public: BTreeMap::from([("alipay".into(), RsaPublicKey::from(&private))]),
            private,
            api_v3: [0; 32],
        };
        let node = r#"{ "msg":"积分包", "code":"10000" }"#;
        let sig = STANDARD.encode(
            SigningKey::<Sha256>::new(keys.private.clone())
                .sign(node.as_bytes())
                .to_bytes(),
        );
        let encoded = |node| {
            let message = format!(r#"{{"catalog_response":{node},"sign":"{sig}"}}"#);
            encoding_rs::GB18030.encode(&message).0.into_owned()
        };
        let raw = encoded(node);
        assert!(std::str::from_utf8(&raw).is_err());
        assert_eq!(
            keys.alipay_response("alipay", &raw, "catalog_response")
                .unwrap()["msg"],
            "积分包"
        );
        assert!(keys
            .alipay_response(
                "alipay",
                &encoded(&node.replace("积分包", "套餐")),
                "catalog_response"
            )
            .is_err());
    }
}

#[cfg(test)]
mod transport_tests {
    use super::*;
    use crate::gateway_transport::{alipay_command, PaymentCommand, WechatTransport};
    use axum::{
        body::to_bytes,
        extract::{Request, State},
        response::IntoResponse,
        routing::any,
    };
    use std::sync::{
        atomic::{AtomicUsize, Ordering},
        Arc,
    };
    async fn fixture(
        State((keys, calls)): State<(Arc<GatewayKeys>, Arc<AtomicUsize>)>,
        req: Request,
    ) -> axum::response::Response {
        calls.fetch_add(1, Ordering::SeqCst);
        let auth = req.headers()["authorization"]
            .to_str()
            .unwrap()
            .strip_prefix("WECHATPAY2-SHA256-RSA2048 ")
            .unwrap();
        let fields: BTreeMap<_, _> = auth
            .split(',')
            .map(|v| {
                let (k, v) = v.split_once('=').unwrap();
                (k.to_string(), v.trim_matches('"').to_string())
            })
            .collect();
        let method = req.method().to_string();
        let path = req.uri().to_string();
        let raw = to_bytes(req.into_body(), 65536).await.unwrap();
        verify(
            keys.public.get("fixture").unwrap(),
            format!(
                "{method}\n{path}\n{}\n{}\n{}\n",
                fields["timestamp"],
                fields["nonce_str"],
                std::str::from_utf8(&raw).unwrap()
            )
            .as_bytes(),
            &fields["signature"],
        )
        .unwrap();
        let response = if method == "GET" {
            json!({"trade_state":"SUCCESS","fixture":true})
        } else {
            let value: Value = serde_json::from_slice(&raw).unwrap();
            if path.contains("refund") {
                assert_eq!(value["amount"]["currency"], "CNY");
                json!({"status":"PROCESSING","fixture":true})
            } else {
                assert_eq!(value["amount"]["total"], 1990);
                json!({"code_url":"weixin://local-fixture-not-payable","fixture":true})
            }
        }
        .to_string();
        let ts = chrono::Utc::now().timestamp();
        let sig = STANDARD.encode(
            SigningKey::<Sha256>::new(keys.private.clone())
                .sign(format!("{ts}\nfixture-nonce\n{response}\n").as_bytes())
                .to_bytes(),
        );
        (
            [
                ("wechatpay-serial", "fixture".into()),
                ("wechatpay-timestamp", ts.to_string()),
                ("wechatpay-nonce", "fixture-nonce".into()),
                ("wechatpay-signature", sig),
            ],
            response,
        )
            .into_response()
    }
    #[tokio::test]
    async fn signed_gateway_create_query_refund_transport_without_live_endpoints() {
        let private = RsaPrivateKey::new(&mut rand::rngs::OsRng, 2048).unwrap();
        let public = RsaPublicKey::from(&private);
        let keys = || GatewayKeys {
            merchant: "fixturemerchant".into(),
            app_id: "fixtureapp".into(),
            public: BTreeMap::from([("fixture".into(), public.clone())]),
            private: private.clone(),
            api_v3: [7; 32],
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let count = Arc::new(AtomicUsize::new(0));
        let app = axum::Router::new()
            .fallback(any(fixture))
            .with_state((Arc::new(keys()), count.clone()));
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let adapter = WechatTransport::fixture(&origin, "fixture".into(), keys()).unwrap();
        let order = Uuid::new_v4();
        let refund = Uuid::new_v4();
        for cmd in [
            PaymentCommand::Create {
                order,
                amount: 1990,
                description: "local contract".into(),
                notify_url: "https://localhost/callback".into(),
            },
            PaymentCommand::Query { order },
            PaymentCommand::Refund {
                order,
                refund,
                total: 1990,
                amount: 1990,
                reason: "local refund".into(),
                notify_url: "https://localhost/callback".into(),
            },
            PaymentCommand::QueryRefund { order, refund },
        ] {
            assert_eq!(adapter.send(cmd).await.unwrap()["fixture"], true)
        }
        assert_eq!(count.load(Ordering::SeqCst), 4);
        assert!(WechatTransport::fixture(
            "https://api.mch.weixin.qq.com",
            "fixture".into(),
            keys()
        )
        .is_err());
        let fields = alipay_command(
            &keys(),
            PaymentCommand::Create {
                order,
                amount: 1990,
                description: "中文套餐".into(),
                notify_url: "https://localhost/callback".into(),
            },
        )
        .unwrap();
        assert_eq!(fields["method"], "alipay.trade.precreate");
        let canonical = fields
            .iter()
            .filter(|(k, _)| k.as_str() != "sign")
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("&");
        verify(&public, canonical.as_bytes(), &fields["sign"]).unwrap();
        assert!(canonical.contains("sign_type=RSA2"));
        let checkout = crate::gateway_transport::alipay_page_checkout(
            &keys(),
            crate::gateway_transport::AlipayPageCheckout {
                order,
                amount_minor: 1990,
                subject: "测试会员套餐",
                expires_at: chrono::Utc::now() + chrono::Duration::minutes(15),
                notify_url: "https://merchant.example.test/v1/payments/alipay/callback",
                return_url: "https://merchant.example.test/orders",
            },
        )
        .unwrap();
        assert_eq!(checkout["method"], "alipay.trade.page.pay");
        let biz: Value = serde_json::from_str(&checkout["biz_content"]).unwrap();
        assert_eq!(biz["product_code"], "FAST_INSTANT_TRADE_PAY");
        assert_eq!(biz["out_trade_no"], order.simple().to_string());
        assert_eq!(biz["total_amount"], "19.90");
        let canonical = checkout
            .iter()
            .filter(|(k, _)| *k != "sign")
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("&");
        assert!(canonical.contains("return_url=https://merchant.example.test/orders"));
        assert!(canonical
            .contains("notify_url=https://merchant.example.test/v1/payments/alipay/callback"));
        verify(&public, canonical.as_bytes(), &checkout["sign"]).unwrap();
        use crate::gateway_transport::{
            alipay_nowpay_charge_query, alipay_nowpay_purchase, AlipayNowpayPurchase,
        };
        let buyer = Uuid::new_v4();
        let query = alipay_nowpay_charge_query(&keys(), "np_d_example").unwrap();
        let purchase = alipay_nowpay_purchase(
            &keys(),
            AlipayNowpayPurchase {
                request_id: order,
                buyer_id: buyer,
                out_product_id: "np_d_example",
                sku_id: "sku-example",
                callback_url: "https://zhishuverse.cn/app/",
            },
        )
        .unwrap();
        assert_eq!(query["method"], "alipay.aipay.nowpaydirect.charge.query");
        assert_eq!(
            purchase["method"],
            "alipay.aipay.nowpaydirect.purchase.create"
        );
        let biz: Value = serde_json::from_str(&purchase["biz_content"]).unwrap();
        assert_eq!(biz["out_request_no"], order.simple().to_string());
        assert_eq!(biz["external_buyer_id"], buyer.simple().to_string());
        assert_eq!(biz["sku_id"], "sku-example");
        assert_eq!(biz["callback_url"], "https://zhishuverse.cn/app/");
        for request in [query, purchase] {
            assert!(!request.contains_key("notify_url"));
            let canonical = request
                .iter()
                .filter(|(key, _)| *key != "sign")
                .map(|(key, value)| format!("{key}={value}"))
                .collect::<Vec<_>>()
                .join("&");
            verify(&public, canonical.as_bytes(), &request["sign"]).unwrap();
        }
        server.abort();
    }
    async fn alipay_fixture(
        State(keys): State<Arc<GatewayKeys>>,
        req: Request,
    ) -> axum::response::Response {
        let raw = to_bytes(req.into_body(), 65536).await.unwrap();
        let url = reqwest::Url::parse(&format!(
            "http://localhost/?{}",
            std::str::from_utf8(&raw).unwrap()
        ))
        .unwrap();
        let fields: BTreeMap<String, String> = url
            .query_pairs()
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        let canonical = fields
            .iter()
            .filter(|(k, v)| k.as_str() != "sign" && !v.is_empty())
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("&");
        verify(
            keys.public.get("fixture").unwrap(),
            canonical.as_bytes(),
            &fields["sign"],
        )
        .unwrap();
        let node = "{ \"code\": \"10000\", \"fixture\": true }";
        let signature = STANDARD.encode(
            SigningKey::<Sha256>::new(keys.private.clone())
                .sign(node.as_bytes())
                .to_bytes(),
        );
        (
            [("content-type", "application/json")],
            format!(
                "{{\"{}_response\":{},\"sign\":\"{}\"}}",
                fields["method"].replace('.', "_"),
                node,
                signature
            ),
        )
            .into_response()
    }
    #[tokio::test]
    async fn alipay_signed_local_transport_all_commands_preserves_raw_json_signature() {
        let private = RsaPrivateKey::new(&mut rand::rngs::OsRng, 2048).unwrap();
        let public = RsaPublicKey::from(&private);
        let keys = || GatewayKeys {
            merchant: "fixturemerchant".into(),
            app_id: "fixtureapp".into(),
            public: BTreeMap::from([("fixture".into(), public.clone())]),
            private: private.clone(),
            api_v3: [7; 32],
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let origin = format!("http://{}", listener.local_addr().unwrap());
        let app = axum::Router::new()
            .fallback(any(alipay_fixture))
            .with_state(Arc::new(keys()));
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let adapter =
            crate::gateway_transport::AlipayTransport::fixture(&origin, "fixture".into(), keys())
                .unwrap();
        let order = Uuid::new_v4();
        let refund = Uuid::new_v4();
        for cmd in [
            PaymentCommand::Create {
                order,
                amount: 1990,
                description: "本地套餐".into(),
                notify_url: "https://localhost/callback".into(),
            },
            PaymentCommand::Query { order },
            PaymentCommand::Refund {
                order,
                refund,
                total: 1990,
                amount: 1990,
                reason: "本地测试".into(),
                notify_url: "https://localhost/callback".into(),
            },
            PaymentCommand::QueryRefund { order, refund },
        ] {
            assert_eq!(adapter.send(cmd).await.unwrap()["fixture"], true);
        }
        assert!(keys()
            .alipay_response(
                "fixture",
                br#"{"alipay_trade_query_response":{"code":"10000"},"sign":"forged"}"#,
                "alipay_trade_query_response"
            )
            .is_err());
        server.abort();
    }
}
