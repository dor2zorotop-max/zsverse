use crate::{acquisition::domain::AcquisitionContentItem, research::domain::ResearchResult};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SocialPublishStatus {
    Draft,
    Ready,
    Queued,
    Published,
    Archived,
}

impl SocialPublishStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Ready => "ready",
            Self::Queued => "queued",
            Self::Published => "published",
            Self::Archived => "archived",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SocialAssetRole {
    XhsCover,
    XhsCarousel,
}
impl SocialAssetRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::XhsCover => "xhs_cover",
            Self::XhsCarousel => "xhs_carousel",
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialPublishAsset {
    pub asset_id: String,
    pub role: SocialAssetRole,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialPublishEvent {
    pub id: String,
    pub event_type: String,
    pub event_at: String,
    pub published_url: Option<String>,
    pub metadata: serde_json::Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialPublishDetail {
    pub item: AcquisitionContentItem,
    pub status: SocialPublishStatus,
    pub body: String,
    pub hashtags: String,
    pub published_at: Option<String>,
    pub published_url: Option<String>,
    pub queued_at: Option<String>,
    pub last_exported_at: Option<String>,
    pub export_outdated: bool,
    pub assets: Vec<SocialPublishAsset>,
    pub sources: Vec<ResearchResult>,
    pub events: Vec<SocialPublishEvent>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PublicationInput {
    pub id: String,
    pub published_at: String,
    pub published_url: Option<String>,
    pub confirmed: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SocialPublishAction {
    Prepare,
    Queue,
    ReopenDraft,
    RevertPublication,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SocialExportResult {
    pub directory: String,
    pub exported_at: String,
    pub asset_count: usize,
    pub source_count: usize,
}
