use crate::{
    acquisition::domain::TargetPlatform, error::AppError, providers::channel::ProviderFamily,
};
use serde::{Deserialize, Serialize};

pub use crate::providers::channel::ResearchProtocol;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResearchTimeWindow {
    #[serde(rename = "last_24_hours")]
    Last24Hours,
    #[serde(rename = "last_3_days")]
    Last3Days,
    #[serde(rename = "last_7_days")]
    Last7Days,
    #[serde(rename = "last_15_days")]
    Last15Days,
    #[serde(rename = "last_30_days")]
    Last30Days,
    #[serde(rename = "last_2_months")]
    Last2Months,
    #[serde(rename = "last_3_months")]
    Last3Months,
    #[serde(rename = "last_4_months")]
    Last4Months,
    #[serde(rename = "last_6_months")]
    Last6Months,
}

impl ResearchTimeWindow {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Last24Hours => "last_24_hours",
            Self::Last3Days => "last_3_days",
            Self::Last7Days => "last_7_days",
            Self::Last15Days => "last_15_days",
            Self::Last30Days => "last_30_days",
            Self::Last2Months => "last_2_months",
            Self::Last3Months => "last_3_months",
            Self::Last4Months => "last_4_months",
            Self::Last6Months => "last_6_months",
        }
    }

    pub fn start(self, now: chrono::DateTime<chrono::Utc>) -> chrono::DateTime<chrono::Utc> {
        let months = match self {
            Self::Last2Months => Some(2),
            Self::Last3Months => Some(3),
            Self::Last4Months => Some(4),
            Self::Last6Months => Some(6),
            _ => None,
        };
        if let Some(months) = months {
            // Calendar subtraction in the source platform's China time zone, clamping month-end.
            return now
                .with_timezone(&chrono::FixedOffset::east_opt(8 * 3600).unwrap())
                .checked_sub_months(chrono::Months::new(months))
                .unwrap()
                .with_timezone(&chrono::Utc);
        }
        let days = match self {
            Self::Last24Hours => 1,
            Self::Last3Days => 3,
            Self::Last7Days => 7,
            Self::Last15Days => 15,
            Self::Last30Days => 30,
            _ => unreachable!(),
        };
        now - chrono::Duration::days(days)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResearchSessionStatus {
    Draft,
    Running,
    Completed,
    Failed,
    Cancelled,
}

impl ResearchSessionStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Running => "running",
            Self::Completed => "completed",
            Self::Failed => "failed",
            Self::Cancelled => "cancelled",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResearchSourceType {
    Official,
    MajorMedia,
    ProfessionalSite,
    Community,
    Unknown,
}

impl ResearchSourceType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Official => "official",
            Self::MajorMedia => "major_media",
            Self::ProfessionalSite => "professional_site",
            Self::Community => "community",
            Self::Unknown => "unknown",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrendClusterStatus {
    Unused,
    Saved,
    Used,
    Ignored,
}

impl TrendClusterStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Unused => "unused",
            Self::Saved => "saved",
            Self::Used => "used",
            Self::Ignored => "ignored",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Freshness {
    Fresh,
    Aging,
    Stale,
    Unknown,
}

impl Freshness {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Fresh => "fresh",
            Self::Aging => "aging",
            Self::Stale => "stale",
            Self::Unknown => "unknown",
        }
    }
}

pub fn calculate_freshness(
    published_at: Option<&str>,
    retrieved_at: &str,
    time_window: ResearchTimeWindow,
) -> Freshness {
    let Some(published_at) = published_at else {
        return Freshness::Unknown;
    };
    let Ok(published) = chrono::DateTime::parse_from_rfc3339(published_at) else {
        return Freshness::Unknown;
    };
    let Ok(retrieved) = chrono::DateTime::parse_from_rfc3339(retrieved_at) else {
        return Freshness::Unknown;
    };
    let age = retrieved.signed_duration_since(published).num_seconds();
    if age < 0 {
        return Freshness::Fresh;
    }
    let window = retrieved
        .signed_duration_since(time_window.start(retrieved.with_timezone(&chrono::Utc)))
        .num_seconds();
    if age <= window {
        Freshness::Fresh
    } else if age <= window * 2 {
        Freshness::Aging
    } else {
        Freshness::Stale
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ResearchRequest {
    pub topic: String,
    pub target_platform: TargetPlatform,
    pub time_window: ResearchTimeWindow,
    pub language: String,
    #[serde(default)]
    pub region: String,
    #[serde(default = "default_max_queries")]
    pub max_queries: u8,
    pub user_intent: Option<String>,
}

impl ResearchRequest {
    pub fn validate(&self) -> Result<(), AppError> {
        validate_text(&self.topic, "topic", 1, 500)?;
        validate_text(&self.language, "language", 2, 40)?;
        validate_text(&self.region, "region", 0, 80)?;
        if !(1..=5).contains(&self.max_queries) {
            return Err(AppError::invalid_input(
                "maxQueries must be between 1 and 5",
            ));
        }
        if let Some(user_intent) = &self.user_intent {
            validate_text(user_intent, "userIntent", 0, 500)?;
        }
        Ok(())
    }
}

pub fn default_max_queries() -> u8 {
    3
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResearchResultDraft {
    pub title: String,
    pub canonical_url: String,
    pub source_domain: String,
    pub published_at: Option<String>,
    pub retrieved_at: String,
    pub snippet: Option<String>,
    pub query: String,
    pub relevance: Option<f64>,
    pub source_type: ResearchSourceType,
}

impl ResearchResultDraft {
    pub fn validate(&self) -> Result<(), AppError> {
        validate_text(&self.title, "title", 1, 500)?;
        validate_text(&self.canonical_url, "canonicalUrl", 1, 2_000)?;
        validate_text(&self.source_domain, "sourceDomain", 1, 255)?;
        validate_text(&self.retrieved_at, "retrievedAt", 1, 80)?;
        validate_text(&self.query, "query", 1, 2000)?;
        if let Some(snippet) = &self.snippet {
            validate_text(snippet, "snippet", 0, 4_000)?;
        }
        if let Some(relevance) = self.relevance {
            if !relevance.is_finite() || !(0.0..=1.0).contains(&relevance) {
                return Err(AppError::invalid_input("relevance must be between 0 and 1"));
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResearchResult {
    pub id: String,
    pub research_session_id: String,
    pub title: String,
    pub canonical_url: String,
    pub source_domain: String,
    pub published_at: Option<String>,
    pub retrieved_at: String,
    pub snippet: Option<String>,
    pub query: String,
    pub relevance: Option<f64>,
    pub source_type: ResearchSourceType,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ResearchSession {
    pub id: String,
    pub topic: String,
    pub target_platform: TargetPlatform,
    pub time_window: ResearchTimeWindow,
    pub language: String,
    pub region: String,
    pub provider_channel_id: Option<String>,
    pub status: ResearchSessionStatus,
    pub query_count: i64,
    pub created_at: String,
    pub started_at: Option<String>,
    pub completed_at: Option<String>,
    pub error_code: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrendCluster {
    pub id: String,
    pub research_session_id: String,
    pub title: String,
    pub summary: String,
    pub freshness: Option<Freshness>,
    pub relevance: Option<f64>,
    pub status: TrendClusterStatus,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct TrendClusterResult {
    pub trend_cluster_id: String,
    pub research_result_id: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SocialPostSource {
    pub social_post_id: String,
    pub research_result_id: String,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ResearchResponse {
    pub provider_channel_id: Option<String>,
    pub provider_family: ProviderFamily,
    pub queries: Vec<String>,
    pub results: Vec<ResearchResultDraft>,
    pub started_at: String,
    pub completed_at: String,
    pub request_count: u32,
    pub query_count: u32,
    #[serde(default)]
    pub request_id: Option<String>,
    #[serde(default)]
    pub citations: Vec<crate::research::engine::ResearchCitation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ResearchProviderCapabilities {
    pub supports_web_search: bool,
    pub research_protocol: Option<ResearchProtocol>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ResearchProviderMetadata {
    pub provider_family: ProviderFamily,
    pub provider_channel_id: Option<String>,
    pub display_name: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateResearchSessionInput {
    pub request: ResearchRequest,
    pub provider_channel_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResearchExecutionPreview {
    pub provider: String,
    pub model: String,
    pub query_count: u8,
    pub time_window: ResearchTimeWindow,
    pub may_incur_cost: bool,
    pub recent_session_id: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExecuteResearchInput {
    pub session_id: String,
    #[serde(default)]
    pub confirmed_unverified: bool,
    #[serde(default)]
    pub confirmed_cost: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResearchExecutionOutput {
    pub session: ResearchSession,
    pub results: Vec<ResearchResult>,
    pub request_id: Option<String>,
    #[serde(default)]
    pub citations: Vec<crate::research::engine::ResearchCitation>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateTrendClusterInput {
    pub title: String,
    pub summary: String,
    pub freshness: Option<Freshness>,
    pub relevance: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ResearchProviderErrorCode {
    NotConfigured,
    CapabilityNotSupported,
}

fn validate_text(value: &str, field: &str, minimum: usize, maximum: usize) -> Result<(), AppError> {
    let length = value.trim().chars().count();
    if length < minimum || length > maximum {
        return Err(AppError::invalid_input(format!(
            "{field} must contain {minimum}-{maximum} characters"
        )));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn research_time_window_serde_is_stable() {
        let value = serde_json::to_string(&ResearchTimeWindow::Last7Days).unwrap();
        assert_eq!(value, "\"last_7_days\"");
        assert_eq!(
            serde_json::from_str::<ResearchTimeWindow>(&value).unwrap(),
            ResearchTimeWindow::Last7Days
        );
    }

    #[test]
    fn research_request_defaults_and_validates_query_bound() {
        let request: ResearchRequest = serde_json::from_value(serde_json::json!({
            "topic": "APP定制",
            "targetPlatform": "xiaohongshu",
            "timeWindow": "last_7_days",
            "language": "zh-CN",
            "region": "CN"
        }))
        .unwrap();
        assert_eq!(request.max_queries, 3);
        assert!(request.validate().is_ok());
        let mut invalid = request;
        invalid.max_queries = 6;
        assert!(invalid.validate().is_err());
    }

    #[test]
    fn unknown_published_date_does_not_get_a_fake_freshness() {
        assert_eq!(
            calculate_freshness(None, "2026-09-24T00:00:00Z", ResearchTimeWindow::Last7Days),
            Freshness::Unknown
        );
    }
}
