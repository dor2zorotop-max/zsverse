//! Commercial foundation, NOT a configured billing backend. No production payment or AI transport.
pub mod adapter;
pub mod domain;
pub mod ledger;
pub mod product;
#[cfg(test)]
mod simulator;

pub mod client;
use client::{test_mode, SESSION};
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BillingStatus {
    pub status: &'static str,
    pub balance: Option<u64>,
    pub payments_enabled: bool,
    pub test_mode: bool,
    pub email: Option<String>,
    pub cloud_configured: bool,
    pub remembered: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zs_card: Option<serde_json::Value>,
}

/// Fail closed. No database, credentials, network, environment toggle or synthetic balance.
#[tauri::command]
pub fn billing_status() -> BillingStatus {
    billing_status_with_remembered(false)
}

fn billing_status_with_remembered(remembered: bool) -> BillingStatus {
    billing_status_with_card(remembered, None)
}

fn billing_status_with_card(
    remembered: bool,
    zs_card: Option<serde_json::Value>,
) -> BillingStatus {
    let session = SESSION.lock();
    BillingStatus {
        status: if session.as_ref().is_some_and(|s| s.cloud) {
            "connected_cloud"
        } else if session.is_some() {
            "connected_test"
        } else {
            "not_configured"
        },
        balance: None,
        payments_enabled: session.as_ref().is_some_and(|s| !s.cloud) && test_mode(),
        test_mode: test_mode() && !session.as_ref().is_some_and(|s| s.cloud),
        email: session.as_ref().map(|s| s.email.clone()),
        cloud_configured: client::cloud_base().is_some(),
        remembered,
        zs_card,
    }
}
