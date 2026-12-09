//! Sandbox signature boundary. Not a WeChat/Alipay implementation or real money.
use crate::error::BackendError;
use hmac::{Hmac, Mac};
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use uuid::Uuid;

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PaymentEvent {
    pub event_id: String,
    pub order_id: Uuid,
    pub user_id: Uuid,
    pub amount_minor: i64,
    pub currency: String,
    pub success: bool,
    pub expires_at: i64,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SignedEvent {
    pub event: PaymentEvent,
    pub signature: String,
}
pub trait PaymentAdapter {
    fn sign(&self, event: &PaymentEvent) -> Result<String, BackendError>;
    fn verify(&self, event: &PaymentEvent, signature: &str, now: i64) -> Result<(), BackendError>;
}
pub struct SandboxPayments {
    key: [u8; 32],
}
impl SandboxPayments {
    pub fn new(key: [u8; 32]) -> Self {
        Self { key }
    }
}
impl PaymentAdapter for SandboxPayments {
    fn sign(&self, event: &PaymentEvent) -> Result<String, BackendError> {
        let mut mac =
            Hmac::<Sha256>::new_from_slice(&self.key).map_err(|_| BackendError::Internal)?;
        mac.update(&serde_json::to_vec(event).map_err(|_| BackendError::Internal)?);
        Ok(hex::encode(mac.finalize().into_bytes()))
    }
    fn verify(&self, event: &PaymentEvent, signature: &str, now: i64) -> Result<(), BackendError> {
        if event.expires_at < now
            || event.expires_at > now + 300
            || event.amount_minor < 0
            || event.currency != "CNY"
            || event.event_id.len() > 128
            || event.event_id.is_empty()
        {
            return Err(BackendError::Invalid(
                "invalid sandbox payment event".into(),
            ));
        }
        let mut mac =
            Hmac::<Sha256>::new_from_slice(&self.key).map_err(|_| BackendError::Internal)?;
        mac.update(&serde_json::to_vec(event).map_err(|_| BackendError::Internal)?);
        mac.verify_slice(&hex::decode(signature).map_err(|_| BackendError::Unauthorized)?)
            .map_err(|_| BackendError::Unauthorized)
    }
}
// Ephemeral signing authority is local sandbox only. Restart invalidates outstanding signatures;
// settled events remain durable. No signing endpoint or key is exposed to clients.
pub fn sandbox() -> &'static SandboxPayments {
    static ADAPTER: std::sync::LazyLock<SandboxPayments> =
        std::sync::LazyLock::new(|| SandboxPayments::new(rand::random()));
    &ADAPTER
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn signatures_reject_forgery_replay_and_wrong_amount() {
        let adapter = SandboxPayments::new([3; 32]);
        let mut event = PaymentEvent {
            event_id: "evt1".into(),
            order_id: Uuid::new_v4(),
            user_id: Uuid::new_v4(),
            amount_minor: 1900,
            currency: "CNY".into(),
            success: true,
            expires_at: 200,
        };
        let signature = adapter.sign(&event).unwrap();
        assert!(adapter.verify(&event, &signature, 100).is_ok());
        assert!(adapter.verify(&event, &signature, 201).is_err());
        event.amount_minor = 1;
        assert!(adapter.verify(&event, &signature, 100).is_err());
        event.amount_minor = 1900;
        event.success = false;
        assert!(adapter.verify(&event, &signature, 100).is_err());
        assert!(SandboxPayments::new([4; 32])
            .verify(&event, &signature, 100)
            .is_err());
    }
}
