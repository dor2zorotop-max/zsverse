use serde::{Deserialize, Serialize};
use serde_json::Value;
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Operation {
    Copywriting,
    TextChat,
    ImageGeneration,
    ImageEdit,
    Vision,
}

impl Operation {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Copywriting => "copywriting",
            Self::TextChat => "text_chat",
            Self::ImageGeneration => "image_generation",
            Self::ImageEdit => "image_edit",
            Self::Vision => "vision",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    Created,
    Reserved,
    Submitted,
    Succeeded,
    Failed,
    CancelRequested,
    PendingReconciliation,
    Settled,
    Refunded,
}

impl TaskStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Created => "created",
            Self::Reserved => "reserved",
            Self::Submitted => "submitted",
            Self::Succeeded => "succeeded",
            Self::Failed => "failed",
            Self::CancelRequested => "cancel_requested",
            Self::PendingReconciliation => "pending_reconciliation",
            Self::Settled => "settled",
            Self::Refunded => "refunded",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegisterRequest {
    pub email: String,
    pub password: String,
    pub captcha: Option<crate::captcha::Ticket>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LoginRequest {
    pub email: String,
    pub password: String,
    #[serde(default)]
    pub remember_me: bool,
}

pub const REMEMBERED_SESSION_HOURS: i64 = 7 * 24;
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateTaskRequest {
    pub operation: Operation,
    pub idempotency_key: String,
    pub payload_sha256: String,
    pub payload: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreatePublishTaskRequest {
    pub platform: String,
    pub idempotency_key: String,
    pub payload: Value,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateOrderRequest {
    #[serde(default)]
    pub payment_method: Option<String>,
    pub sku_version: String,
    pub idempotency_key: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DrawLotteryRequest {
    pub idempotency_key: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UserView {
    pub id: Uuid,
    pub email: String,
    pub role: String,
    pub display_name: String,
    pub must_change_password: bool,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionView {
    pub token: String,
    pub user: UserView,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BalanceView {
    pub total: i64,
    pub recharged: i64,
    pub available: i64,
    pub frozen: i64,
    pub consumed: i64,
    pub expiring_soon: i64,
    pub expiring_at: Option<chrono::DateTime<chrono::Utc>>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PricingView {
    pub operation: String,
    pub version: String,
    pub reserve: i64,
    pub success_charge: i64,
    pub usage_pricing: Option<Value>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskView {
    pub id: Uuid,
    pub operation: String,
    pub status: String,
    pub rule_version: String,
    pub reserved: i64,
    pub settled: i64,
    pub attempts: i32,
    pub result: Option<Value>,
    pub error_code: Option<String>,
    pub created_at: chrono::DateTime<chrono::Utc>,
    pub ended_at: Option<chrono::DateTime<chrono::Utc>>,
}

#[derive(serde::Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EmptyRequest {}

#[cfg(test)]
mod wallet_contract_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn client_cannot_inject_payment_credit_or_prize_results() {
        assert!(serde_json::from_value::<EmptyRequest>(json!({"success":true})).is_err());
        assert!(serde_json::from_value::<EmptyRequest>(json!({"amountMinor":1})).is_err());
        assert!(serde_json::from_value::<CreateOrderRequest>(
            json!({"skuVersion":"test","idempotencyKey":"k","credits":999})
        )
        .is_err());
        assert!(serde_json::from_value::<DrawLotteryRequest>(
            json!({"idempotencyKey":"k","winner":"jackpot"})
        )
        .is_err());
        assert!(serde_json::from_value::<CreateTaskRequest>(json!({"operation":"image_generation","idempotencyKey":"k","payloadSha256":"hash","payload":{},"userId":"other","price":0})).is_err());
        assert!(serde_json::from_value::<EmptyRequest>(json!({})).is_ok());
    }
}
