use crate::browser::PublishResultEvidence;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishSnapshotImage {
    pub asset_id: String,
    pub path: String,
    pub mime_type: String,
    pub role: String,
    pub sort_order: i64,
    pub primary: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishSnapshot {
    pub id: String,
    pub job_id: String,
    pub product_id: String,
    pub sku: String,
    pub service_type: String,
    pub title: String,
    pub description: String,
    pub price: f64,
    pub images: Vec<PublishSnapshotImage>,
    pub primary_cover_asset_id: Option<String>,
    pub source_product_updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PreflightStatus {
    Ready,
    NeedsAttention,
    Blocked,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishPreflight {
    pub status: PreflightStatus,
    pub issues: Vec<String>,
    pub image_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageDraftValidation {
    pub title_supported: bool,
    pub title_matches: bool,
    pub description_matches: bool,
    pub price_matches: bool,
    pub images_uploaded: usize,
    pub image_preview_count: usize,
    pub image_preview_detected: bool,
    pub security_challenge_absent: bool,
    pub final_submit_detected: bool,
    pub final_submit_click_count: u8,
    pub manual_fields: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishJobDetail {
    pub job_id: String,
    pub product_id: String,
    pub sku: String,
    pub title: String,
    pub service_type: String,
    pub source_type: String,
    pub workflow_status: String,
    pub image_count: usize,
    pub ready_to_publish: bool,
    pub snapshot: Option<PublishSnapshot>,
    pub product_changed_after_snapshot: bool,
    pub last_error_code: Option<String>,
    pub last_error_message: Option<String>,
    pub published_at: Option<String>,
    pub published_url: Option<String>,
    pub confirmation_source: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishResultDetection {
    pub job: PublishJobDetail,
    pub evidence: PublishResultEvidence,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AssistedPublishResult {
    pub job: PublishJobDetail,
    pub preflight: PublishPreflight,
    pub validation: Option<PageDraftValidation>,
}
