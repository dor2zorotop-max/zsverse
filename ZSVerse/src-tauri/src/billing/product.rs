//! Product-facing Credits contract. This is an in-memory/API contract only;
//! it is intentionally not connected to the desktop database or payments.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CreditSource {
    SubscriptionGrant,
    Purchase,
    Promotion,
    ManualAdjustment,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditLot {
    pub id: String,
    pub source: CreditSource,
    pub available: u64,
    pub frozen: u64,
    pub consumed: u64,
    pub valid_until: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CreditOperation {
    Copywriting,
    ImageGeneration,
    ImageEdit,
    ImageUnderstanding,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditLedgerEntry {
    pub id: String,
    pub operation: CreditOperation,
    pub delta: i64,
    pub state: String,
    pub task_id: String,
    pub rule_version: String,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CreditProductSnapshot {
    pub configured: bool,
    pub subscription_plan: Option<String>,
    pub subscription_expires_at: Option<String>,
    pub lots: Vec<CreditLot>,
    pub entries: Vec<CreditLedgerEntry>,
}

impl CreditProductSnapshot {
    pub fn unavailable() -> Self {
        Self {
            configured: false,
            subscription_plan: None,
            subscription_expires_at: None,
            lots: Vec::new(),
            entries: Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn unavailable_snapshot_has_no_client_side_balance() {
        let snapshot = CreditProductSnapshot::unavailable();
        assert!(!snapshot.configured);
        assert!(snapshot.lots.is_empty());
        assert!(snapshot.entries.is_empty());
    }

    #[test]
    fn credit_sources_are_distinct_for_ledger_audit() {
        assert_ne!(CreditSource::SubscriptionGrant, CreditSource::Purchase);
        assert_ne!(CreditSource::Purchase, CreditSource::Promotion);
    }
}
