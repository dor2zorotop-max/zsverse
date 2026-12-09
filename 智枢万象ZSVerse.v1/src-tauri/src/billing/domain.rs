//! Draft server records. Amounts are integer micro-Credits or currency minor units, never floats.
//! These types are not migrations for the desktop business database.
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Evidence<T> {
    Unknown,
    Reported { value: T, evidence_id: String },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccountStatus {
    Active,
    Suspended,
    Closed,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Account {
    pub id: String,
    pub status: AccountStatus,
    pub created_at: String,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EntitlementStatus {
    Pending,
    Active,
    Expired,
    Revoked,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceAuthorization {
    pub id: String,
    pub account_id: String,
    pub public_key_thumbprint: String,
    pub status: EntitlementStatus,
    pub expires_at: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Subscription {
    pub id: String,
    pub account_id: String,
    pub plan_version: String,
    pub status: EntitlementStatus,
    pub starts_at: String,
    pub ends_at: String,
    pub license_id: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct License {
    pub id: String,
    pub account_id: String,
    pub subscription_id: String,
    pub device_limit: u16,
    pub status: EntitlementStatus,
    pub expires_at: String,
    pub signing_key_id: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Money {
    pub currency: String,
    pub minor_units: u64,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlanVersion {
    pub id: String,
    pub plan_id: String,
    pub monthly_price: Evidence<Money>,
    pub included_microcredits: Evidence<u64>,
    pub published_at: Option<String>,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Operation {
    Copywriting,
    TextChat,
    ImageGeneration,
    ImageEdit,
    Vision,
    Research,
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
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PriceRule {
    pub id: String,
    pub operation: Operation,
    pub reserve: u64,
    pub success_charge: u64,
    pub valid_from: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct RequestedParameters {
    pub model: String,
    pub quality: Option<String>,
    pub size: Option<String>,
    pub aspect: Option<String>,
    pub count: u8,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct TokenUsage {
    pub input: Evidence<u64>,
    pub output: Evidence<u64>,
    pub cached_input: Evidence<u64>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProviderCall {
    pub id: String,
    pub task_id: String,
    pub provider: String,
    pub endpoint_id: String,
    pub operation: Operation,
    pub requested: RequestedParameters,
    pub submitted_at: String,
    pub completed_at: Option<String>,
    pub upstream_request_id: Evidence<String>,
    pub http_status: Evidence<u16>,
    pub usage: TokenUsage,
    pub cost: Evidence<Money>,
    pub executed_model: Evidence<String>,
    pub executed_quality: Evidence<String>,
    pub safe_error_code: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RechargeOrder {
    pub id: String,
    pub account_id: String,
    pub sku_version: String,
    pub expected_payment: Money,
    pub microcredits: u64,
    pub state: OrderState,
}
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OrderState {
    Created,
    AwaitingPayment,
    Paid,
    Closed,
    RefundPending,
    Refunded,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PaymentEvent {
    pub id: String,
    pub gateway: String,
    pub gateway_event_id: String,
    pub merchant_id: String,
    pub order_id: String,
    pub transaction_id: String,
    pub amount: Money,
    pub payload_sha256: String,
    pub verified_at: Option<String>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Refund {
    pub id: String,
    pub order_id: String,
    pub payment_event_id: String,
    pub amount: Money,
    pub state: OrderState,
    pub gateway_refund_id: Option<String>,
    pub reason_code: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Review {
    pub id: String,
    pub task_id: String,
    pub actor_id: String,
    pub approver_id: String,
    pub evidence_id: String,
    pub reason_code: String,
}

/// Client creates a task with an opaque request digest, never a proposed balance or price.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct CreateTaskRequest {
    pub idempotency_key: String,
    pub operation: Operation,
    pub payload_sha256: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BillingError {
    NotConfigured,
    Invalid,
    Conflict,
    Insufficient,
    InvalidTransition,
    NotFound,
    Unauthorized,
    Overflow,
}
pub type Result<T> = std::result::Result<T, BillingError>;

pub fn valid_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_.:".contains(&b))
}
pub fn valid_digest(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
