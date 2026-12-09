use super::domain::{AnalyticsWindow, MetricSource};
use crate::acquisition::domain::TargetPlatform;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", content = "id", rename_all = "snake_case")]
pub enum MetricSubject {
    XianyuProduct(String),
    XiaohongshuPost(String),
}
impl MetricSubject {
    pub fn id(&self) -> &str {
        match self {
            Self::XianyuProduct(id) | Self::XiaohongshuPost(id) => id,
        }
    }
    pub fn platform(&self) -> TargetPlatform {
        match self {
            Self::XianyuProduct(_) => TargetPlatform::Xianyu,
            Self::XiaohongshuPost(_) => TargetPlatform::Xiaohongshu,
        }
    }
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RawMetrics {
    pub impressions: Option<i64>,
    pub views: Option<i64>,
    pub wants: Option<i64>,
    pub likes: Option<i64>,
    pub favorites: Option<i64>,
    pub comments: Option<i64>,
    pub inquiries: Option<i64>,
    pub orders: Option<i64>,
    pub revenue: Option<f64>,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SocialMetricInput {
    pub social_post_id: String,
    pub captured_at: String,
    pub metrics: RawMetrics,
    pub notes: Option<String>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubjectSnapshot {
    pub id: String,
    pub subject: MetricSubject,
    pub captured_at: String,
    pub source: MetricSource,
    pub metrics: RawMetrics,
    pub notes: Option<String>,
}
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Funnel {
    pub exposure: Option<i64>,
    pub exposure_basis: Option<String>,
    pub engagement: Option<i64>,
    pub inquiries: Option<i64>,
    pub orders: Option<i64>,
    pub revenue: Option<f64>,
    pub engagement_rate: Option<f64>,
    pub inquiry_rate: Option<f64>,
    pub conversion_rate: Option<f64>,
}
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubjectPerformance {
    pub subject: MetricSubject,
    pub platform: TargetPlatform,
    pub title: String,
    pub published_at: String,
    pub service_type: Option<String>,
    pub topic: Option<String>,
    pub content_goal: Option<String>,
    pub content_style: Option<String>,
    pub source_type: String,
    pub research_sessions: Vec<String>,
    pub research_results: Vec<String>,
    pub trend_clusters: Vec<String>,
    pub snapshots: Vec<SubjectSnapshot>,
    pub funnel: Funnel,
    pub previous_funnel: Option<Funnel>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownTotal {
    pub value: Option<f64>,
    pub known: usize,
    pub total: usize,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FunnelTotals {
    pub exposure: KnownTotal,
    pub inquiries: KnownTotal,
    pub orders: KnownTotal,
    pub revenue: KnownTotal,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalyticsGroup {
    pub dimension: String,
    pub key: String,
    pub platform: TargetPlatform,
    pub published_count: usize,
    pub totals: FunnelTotals,
    pub known_rate_count: usize,
    pub mean_inquiry_rate: Option<f64>,
    pub confidence: String,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackRecommendation {
    pub id: String,
    pub platform: TargetPlatform,
    pub dimension: String,
    pub key: String,
    pub topic: String,
    pub action: String,
    pub reason: String,
    pub window: AnalyticsWindow,
    pub published_count: usize,
    pub known_rate_count: usize,
    pub stable_count: usize,
    pub confidence: String,
    pub mean_inquiry_rate: Option<f64>,
    pub platform_median: Option<f64>,
    pub totals: FunnelTotals,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnifiedDashboard {
    pub window: AnalyticsWindow,
    pub published_count: usize,
    pub totals: FunnelTotals,
    pub subjects: Vec<SubjectPerformance>,
    pub groups: Vec<AnalyticsGroup>,
    pub recommendations: Vec<FeedbackRecommendation>,
}
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackAddition {
    pub platform: TargetPlatform,
    pub topic: String,
    pub exploration: bool,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackPreview {
    pub recommendation: FeedbackRecommendation,
    pub additions: Vec<FeedbackAddition>,
    pub remove_count: usize,
    pub locked_skipped: usize,
    pub existing_count: usize,
    pub exploration_target_percent: u8,
    pub token: String,
}
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplyFeedbackInput {
    pub recommendation_id: String,
    pub window: AnalyticsWindow,
    pub preview_token: String,
    pub confirmed: bool,
}
