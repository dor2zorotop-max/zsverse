use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MetricSource {
    Manual,
    XianyuWeb,
    Import,
}

impl MetricSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Manual => "manual",
            Self::XianyuWeb => "xianyu_web",
            Self::Import => "import",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ListingStatus {
    Active,
    Sold,
    Delisted,
    Deleted,
    Unknown,
}

impl ListingStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Active => "active",
            Self::Sold => "sold",
            Self::Delisted => "delisted",
            Self::Deleted => "deleted",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateMetricSnapshotInput {
    pub product_id: String,
    pub captured_at: Option<String>,
    pub views: Option<i64>,
    pub wants: Option<i64>,
    pub inquiries: Option<i64>,
    pub valid_inquiries: Option<i64>,
    pub orders: Option<i64>,
    pub revenue_cumulative: Option<f64>,
    pub listing_status: Option<ListingStatus>,
    pub notes: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishedMetricSnapshot {
    pub id: String,
    pub product_id: String,
    pub publish_job_id: Option<String>,
    pub item_id: Option<String>,
    pub captured_at: String,
    pub source: MetricSource,
    pub adapter_version: Option<String>,
    pub views: Option<i64>,
    pub wants: Option<i64>,
    pub inquiries: Option<i64>,
    pub valid_inquiries: Option<i64>,
    pub orders: Option<i64>,
    pub revenue_cumulative: Option<f64>,
    pub listing_status: Option<ListingStatus>,
    pub notes: Option<String>,
    pub anomaly_fields: Vec<String>,
    pub created_at: String,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricDelta {
    pub views: Option<i64>,
    pub wants: Option<i64>,
    pub inquiries: Option<i64>,
    pub valid_inquiries: Option<i64>,
    pub orders: Option<i64>,
    pub revenue_cumulative: Option<f64>,
}

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DerivedMetrics {
    pub listing_age_days: Option<f64>,
    pub views_per_day: Option<f64>,
    pub wants_per_view: Option<f64>,
    pub inquiries_per_view: Option<f64>,
    pub orders_per_view: Option<f64>,
    pub orders_per_inquiry: Option<f64>,
    pub revenue_per_view: Option<f64>,
    pub revenue_per_order: Option<f64>,
    pub recent_delta: MetricDelta,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishedProductPerformance {
    pub product_id: String,
    pub title: String,
    pub service_type: Option<String>,
    pub search_intent: Option<String>,
    pub concept: Option<String>,
    pub differentiation_angle: Option<String>,
    pub theme_key: Option<String>,
    pub published_at: String,
    pub published_url: Option<String>,
    pub latest: Option<PublishedMetricSnapshot>,
    pub snapshot_count: usize,
    pub derived: DerivedMetrics,
    pub performance_score: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AnalyticsWindow {
    Days7,
    Days14,
    Days30,
    Days90,
    All,
}

impl AnalyticsWindow {
    pub fn days(self) -> Option<i64> {
        match self {
            Self::Days7 => Some(7),
            Self::Days14 => Some(14),
            Self::Days30 => Some(30),
            Self::Days90 => Some(90),
            Self::All => None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ScoreGoal {
    Balanced,
    Traffic,
    Inquiry,
    Orders,
    Revenue,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoreWeights {
    pub views_per_day: f64,
    pub wants_per_view: f64,
    pub inquiries_per_view: f64,
    pub orders_per_view: f64,
    pub revenue_cumulative: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceOverview {
    pub published_count: usize,
    pub active_count: usize,
    pub known_views: Option<i64>,
    pub known_wants: Option<i64>,
    pub known_inquiries: Option<i64>,
    pub known_orders: Option<i64>,
    pub known_revenue: Option<f64>,
    pub published_last_7_days: usize,
    pub view_growth_last_7_days: Option<i64>,
    pub missing_inquiries_count: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceAggregate {
    pub key: String,
    pub published_count: usize,
    pub known_metric_count: usize,
    pub mean_views: Option<f64>,
    pub median_views: Option<f64>,
    pub mean_views_per_day: Option<f64>,
    pub mean_inquiries: Option<f64>,
    pub orders: Option<i64>,
    pub revenue: Option<f64>,
    pub confidence: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecommendationEvidence {
    pub window: AnalyticsWindow,
    pub metric: String,
    pub sample_size: usize,
    pub comparison: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlannerRatioRecommendation {
    pub target_count: u8,
    pub store_poster_ratio: u8,
    pub pdf_ratio: u8,
    pub portrait_ratio: u8,
    pub reason: String,
    pub increase_service_type: Option<String>,
    pub decrease_service_type: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceRecommendation {
    pub id: String,
    pub kind: String,
    pub status: String,
    pub evidence: RecommendationEvidence,
    pub recommendation: PlannerRatioRecommendation,
    pub created_at: String,
    pub applied_at: Option<String>,
    pub dismissed_at: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PerformanceDashboard {
    pub window: AnalyticsWindow,
    pub score_goal: ScoreGoal,
    pub score_weights: ScoreWeights,
    pub overview: PerformanceOverview,
    pub products: Vec<PublishedProductPerformance>,
    pub service_types: Vec<PerformanceAggregate>,
    pub themes: Vec<PerformanceAggregate>,
    pub recommendations: Vec<PerformanceRecommendation>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ApplyRecommendationInput {
    pub recommendation_id: String,
    pub confirmed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricsExportResult {
    pub path: String,
    pub row_count: usize,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SyncMetricsInput {
    pub product_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncMetricItemResult {
    pub product_id: String,
    pub status: String,
    pub snapshot: Option<PublishedMetricSnapshot>,
    pub error_code: Option<String>,
    pub error_message_key: Option<String>,
}
