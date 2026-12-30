//! Server-facing contracts only. Credentials belong to the concrete server adapter, not DTOs.
use super::domain::*;

/// Do not implement Debug/Serialize: text/images must not enter accounting logs.
pub struct ProviderPayload {
    pub text: String,
    pub images: Vec<Vec<u8>>,
}
pub struct ProviderSubmission {
    pub call: ProviderCall,
    pub payload: ProviderPayload,
}
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    Success,
    FailureNoCharge { evidence_id: String },
    FailureChargeUnknown,
    Timeout,
    Unknown,
}
pub struct ProviderReply {
    pub outcome: Outcome,
    pub audit: ProviderCall,
    pub text: Option<String>,
    pub images: Vec<Vec<u8>>,
}

#[async_trait::async_trait]
pub trait ProviderAdapter: Send + Sync {
    /// Exactly one attempt. Transport errors after dispatch are ambiguous, never automatic retries.
    async fn submit_once(&self, input: ProviderSubmission) -> Result<ProviderReply>;
    /// Reconciliation lookup must be read-only; unsupported lookup returns Unknown.
    async fn reconcile(&self, call_id: &str) -> Result<Evidence<ProviderCall>>;
}

#[async_trait::async_trait]
pub trait BillingService: Send + Sync {
    /// Principal is from server authentication; rules and balances are never taken from the client.
    async fn create_task(
        &self,
        authenticated_account: &str,
        request: CreateTaskRequest,
    ) -> Result<String>;
    async fn balance(&self, authenticated_account: &str) -> Result<super::ledger::Balance>;
}
pub struct UnconfiguredBilling;
#[async_trait::async_trait]
impl BillingService for UnconfiguredBilling {
    async fn create_task(&self, _: &str, _: CreateTaskRequest) -> Result<String> {
        Err(BillingError::NotConfigured)
    }
    async fn balance(&self, _: &str) -> Result<super::ledger::Balance> {
        Err(BillingError::NotConfigured)
    }
}

/// Future server implementation: validate signature, timestamp, merchant, order, amount and currency
/// before a single database transaction records a payment event and credits its order exactly once.
/// No verifier or payment SDK is configured in this desktop product.
#[async_trait::async_trait]
pub trait PaymentVerifier: Send + Sync {
    async fn verify(&self, raw_body: &[u8], signature: &[u8]) -> Result<PaymentEvent>;
}
