use crate::{ai::domain::ServiceType, error::AppError};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProductionReadiness {
    Ready,
    NeedsReference,
    ContentOnly,
    ManualOnly,
    Blocked,
}

impl ProductionReadiness {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Ready => "ready",
            Self::NeedsReference => "needs_reference",
            Self::ContentOnly => "content_only",
            Self::ManualOnly => "manual_only",
            Self::Blocked => "blocked",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlanItemStatus {
    Planned,
    ContentGenerated,
    ImagePlanned,
    ProductCreated,
    QueuedForPublish,
    Skipped,
    Failed,
}

impl PlanItemStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Planned => "planned",
            Self::ContentGenerated => "content_generated",
            Self::ImagePlanned => "image_planned",
            Self::ProductCreated => "product_created",
            Self::QueuedForPublish => "queued_for_publish",
            Self::Skipped => "skipped",
            Self::Failed => "failed",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CandidateSource {
    TemplateSeed,
    HistoricalGapFill,
    RotationPool,
    ManualAdded,
    AiSuggested,
}

impl CandidateSource {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::TemplateSeed => "template_seed",
            Self::HistoricalGapFill => "historical_gap_fill",
            Self::RotationPool => "rotation_pool",
            Self::ManualAdded => "manual_added",
            Self::AiSuggested => "ai_suggested",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DailyStrategy {
    pub target_count: u8,
    pub store_poster_ratio: u8,
    pub pdf_ratio: u8,
    pub portrait_ratio: u8,
    pub cooldown_days: u8,
    pub auto_generate_images: bool,
    pub pdf_skip_images: bool,
    pub portrait_requires_reference: bool,
    pub allow_ai_expansion: bool,
    pub historical_similarity_enabled: bool,
}

impl Default for DailyStrategy {
    fn default() -> Self {
        Self {
            target_count: 10,
            store_poster_ratio: 40,
            pdf_ratio: 30,
            portrait_ratio: 30,
            cooldown_days: 7,
            auto_generate_images: false,
            pdf_skip_images: true,
            portrait_requires_reference: true,
            allow_ai_expansion: true,
            historical_similarity_enabled: true,
        }
    }
}

impl DailyStrategy {
    pub fn validate(&self) -> Result<(), AppError> {
        if !(1..=30).contains(&self.target_count) {
            return Err(validation("targetCount must be between 1 and 30"));
        }
        if u16::from(self.store_poster_ratio)
            + u16::from(self.pdf_ratio)
            + u16::from(self.portrait_ratio)
            != 100
        {
            return Err(validation("service ratios must total 100"));
        }
        if self.cooldown_days > 30 {
            return Err(validation("cooldownDays must be between 0 and 30"));
        }
        Ok(())
    }

    pub fn readiness_for(&self, service_type: ServiceType) -> ProductionReadiness {
        match service_type {
            ServiceType::StorePoster => ProductionReadiness::Ready,
            ServiceType::PdfImageEditing if self.pdf_skip_images => {
                ProductionReadiness::ContentOnly
            }
            ServiceType::PdfImageEditing => ProductionReadiness::Ready,
            ServiceType::AiPortrait if self.portrait_requires_reference => {
                ProductionReadiness::NeedsReference
            }
            ServiceType::AiPortrait => ProductionReadiness::Ready,
            ServiceType::Custom => ProductionReadiness::ManualOnly,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyPlanItem {
    pub id: String,
    pub daily_plan_id: String,
    pub service_type: ServiceType,
    pub title_seed: String,
    pub search_intent: String,
    pub target_customer: String,
    pub differentiation_angle: String,
    pub requires_reference_images: bool,
    pub production_readiness: ProductionReadiness,
    pub generation_status: PlanItemStatus,
    pub publish_status: String,
    pub source_strategy: CandidateSource,
    pub sort_order: i64,
    pub locked: bool,
    pub product_id: Option<String>,
    pub last_error_code: Option<String>,
    pub last_error_message: Option<String>,
    pub similarity_warning: bool,
    pub similarity_warning_message: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DailyPlan {
    pub id: String,
    pub date: String,
    pub target_count: u8,
    pub status: String,
    pub notes: String,
    pub created_at: String,
    pub updated_at: String,
    pub items: Vec<DailyPlanItem>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct GeneratePlanInput {
    pub store_poster_count: u8,
    pub pdf_count: u8,
    pub portrait_count: u8,
    pub theme_preferences: String,
}

impl GeneratePlanInput {
    pub fn strategy(&self) -> DailyStrategy {
        let target_count = self.total_count();
        let counts = [
            usize::from(self.store_poster_count),
            usize::from(self.pdf_count),
            usize::from(self.portrait_count),
        ];
        let ratios = ratios_for_counts(target_count, counts);
        DailyStrategy {
            target_count,
            store_poster_ratio: ratios[0],
            pdf_ratio: ratios[1],
            portrait_ratio: ratios[2],
            ..DailyStrategy::default()
        }
    }

    pub fn total_count(&self) -> u8 {
        let total = u16::from(self.store_poster_count)
            + u16::from(self.pdf_count)
            + u16::from(self.portrait_count);
        u8::try_from(total).unwrap_or(u8::MAX)
    }
}

fn ratios_for_counts(target: u8, counts: [usize; 3]) -> [u8; 3] {
    if target == 0 {
        return [0, 0, 0];
    }
    let mut ratios = [0_u8; 3];
    for (index, count) in counts.into_iter().enumerate() {
        ratios[index] = ((count * 100) / usize::from(target)) as u8;
    }
    let remainder = 100_u8.saturating_sub(ratios.iter().copied().sum());
    if remainder > 0 {
        let largest = counts
            .iter()
            .enumerate()
            .max_by_key(|(_, count)| *count)
            .map(|(index, _)| index)
            .unwrap_or(0);
        ratios[largest] = ratios[largest].saturating_add(remainder);
    }
    ratios
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ManualPlanItemInput {
    pub plan_id: String,
    pub service_type: ServiceType,
    pub title_seed: String,
    pub search_intent: String,
    pub target_customer: String,
    pub differentiation_angle: String,
    pub production_readiness: ProductionReadiness,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdatePlanItemInput {
    pub id: String,
    pub title_seed: String,
    pub search_intent: String,
    pub target_customer: String,
    pub differentiation_angle: String,
    pub production_readiness: ProductionReadiness,
    pub locked: bool,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct BatchProductionInput {
    pub plan_id: String,
    pub item_ids: Vec<String>,
    pub confirmed: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchProductionPreview {
    pub ready_count: usize,
    pub content_only_count: usize,
    pub needs_reference_count: usize,
    pub manual_count: usize,
    pub text_task_count: usize,
    pub image_task_count: usize,
    pub hosted_task_count: usize,
    pub text_provider: Option<String>,
    pub image_provider: Option<String>,
    pub text_configured: bool,
    pub image_configured: bool,
    pub auto_generate_images: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchItemResult {
    pub item_id: String,
    pub status: String,
    pub product_id: Option<String>,
    pub image_status: Option<String>,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BatchProductionResult {
    pub plan: DailyPlan,
    pub items: Vec<BatchItemResult>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishQueueItem {
    pub job_id: String,
    pub product_id: String,
    pub title: String,
    pub service_type: Option<String>,
    pub has_cover: bool,
    pub has_detail: bool,
    pub ready_to_publish: bool,
    pub source_type: String,
    pub status: String,
    pub created_at: String,
}

pub(crate) fn validate_candidate_text(value: &str, field: &str) -> Result<(), AppError> {
    let length = value.trim().chars().count();
    if length == 0 || length > 240 {
        return Err(validation(format!("{field} must contain 1-240 characters")));
    }
    Ok(())
}

fn validation(detail: impl Into<String>) -> AppError {
    AppError::new(
        "DAILY_PLAN_VALIDATION",
        "m4.errors.validation",
        Some(detail.into()),
    )
}
