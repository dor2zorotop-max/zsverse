use crate::{
    error::AppError,
    image_generation::domain::{
        ImageQuality, ImageRoutePolicy, ReferenceImage, ReferenceImageInput,
    },
};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProductImageRole {
    Cover,
    Detail,
    Showcase,
}

impl ProductImageRole {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Cover => "cover",
            Self::Detail => "detail",
            Self::Showcase => "showcase",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PromptCompilationMode {
    Template,
    AiOptimized,
}

impl PromptCompilationMode {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Template => "template",
            Self::AiOptimized => "ai_optimized",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TextOverlayStrategy {
    None,
    ModelGenerated,
    LocalPostOverlay,
}

impl TextOverlayStrategy {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::ModelGenerated => "model_generated",
            Self::LocalPostOverlay => "local_post_overlay",
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProductImagePlanInput {
    pub product_id: String,
    pub provider_channel_id: Option<String>,
    pub cover_count: u8,
    pub detail_count: u8,
    pub prompt_mode: PromptCompilationMode,
    pub text_overlay_strategy: TextOverlayStrategy,
    pub user_requirements: String,
    pub confirm_text_cost: bool,
    #[serde(default)]
    pub references: Vec<ReferenceImageInput>,
}

impl ProductImagePlanInput {
    pub fn validate(&self) -> Result<(), AppError> {
        if self.product_id.trim().is_empty() {
            return Err(validation_error("productId is required"));
        }
        if !(1..=3).contains(&self.cover_count) {
            return Err(validation_error("coverCount must be between 1 and 3"));
        }
        if self.detail_count > 4 || self.cover_count + self.detail_count > 5 {
            return Err(validation_error(
                "A product image plan cannot exceed 5 images",
            ));
        }
        if self.user_requirements.chars().count() > 2_000 {
            return Err(validation_error(
                "userRequirements must contain at most 2000 characters",
            ));
        }
        if self.references.len() > 8 {
            return Err(validation_error("at most 8 reference images are allowed"));
        }
        if self.text_overlay_strategy == TextOverlayStrategy::LocalPostOverlay {
            return Err(AppError::new(
                "CAPABILITY_NOT_SUPPORTED",
                "m3d.errors.localOverlayNotAvailable",
                None,
            ));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProductImagePlanItem {
    pub id: String,
    pub role: ProductImageRole,
    pub purpose: String,
    pub visual_angle: String,
    pub prompt: String,
    pub avoid_elements: String,
    pub recommended_size: String,
    pub quality: ImageQuality,
    pub text_overlay_strategy: TextOverlayStrategy,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ProductImagePlan {
    pub id: String,
    pub product_id: String,
    pub source_image_brief_generation_id: String,
    pub provider_channel_id: String,
    pub provider_name: String,
    pub model: String,
    pub prompt_mode: PromptCompilationMode,
    pub items: Vec<ProductImagePlanItem>,
    #[serde(default)]
    pub references: Vec<ReferenceImageInput>,
    pub created_at: String,
}

impl ProductImagePlan {
    pub fn validate(&self) -> Result<(), AppError> {
        if self.id.trim().is_empty()
            || self.product_id.trim().is_empty()
            || self.provider_channel_id.trim().is_empty()
            || self.source_image_brief_generation_id.trim().is_empty()
        {
            return Err(validation_error(
                "Product image plan identity is incomplete",
            ));
        }
        if self.items.is_empty() || self.items.len() > 5 {
            return Err(validation_error(
                "A product image plan must contain 1-5 items",
            ));
        }
        if !self
            .items
            .iter()
            .any(|item| item.role == ProductImageRole::Cover)
        {
            return Err(validation_error("A product image plan requires a cover"));
        }
        for item in &self.items {
            if item.id.trim().is_empty()
                || item.prompt.trim().chars().count() < 3
                || item.prompt.chars().count() > 8_000
                || item.avoid_elements.chars().count() > 2_000
            {
                return Err(validation_error("A planned image item is invalid"));
            }
            crate::image_generation::domain::parse_size(&item.recommended_size)?;
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ExecuteProductImagePlanInput {
    pub plan: ProductImagePlan,
    pub confirmed: bool,
    #[serde(default)]
    pub route_policy: ImageRoutePolicy,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RetryProductImageInput {
    pub item_id: String,
    pub confirmed: bool,
    #[serde(default)]
    pub route_policy: ImageRoutePolicy,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AttachProductAssetInput {
    pub product_id: String,
    pub asset_id: String,
    pub role: ProductImageRole,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductImageItemRecord {
    pub id: String,
    pub image_set_id: String,
    pub product_id: String,
    pub asset_id: Option<String>,
    pub image_generation_id: Option<String>,
    pub role: ProductImageRole,
    pub sort_order: i64,
    pub is_selected: bool,
    pub is_primary_cover: bool,
    pub purpose: String,
    pub visual_angle: String,
    pub prompt: String,
    pub avoid_elements: String,
    pub requested_size: String,
    pub quality: String,
    pub text_overlay_strategy: TextOverlayStrategy,
    pub status: String,
    pub error_code: Option<String>,
    pub error_message: Option<String>,
    pub raw_path: Option<String>,
    pub final_path: Option<String>,
    pub actual_size: Option<String>,
    pub final_size: Option<String>,
    pub post_processed: bool,
    pub fit_mode: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductImageSetRecord {
    pub id: String,
    pub product_id: String,
    pub source_image_brief_generation_id: Option<String>,
    pub provider_channel_id: Option<String>,
    pub provider_name: String,
    pub model: String,
    pub prompt_mode: PromptCompilationMode,
    pub status: String,
    pub planned_count: i64,
    pub completed_count: i64,
    pub failed_count: i64,
    pub created_at: String,
    pub updated_at: String,
    pub items: Vec<ProductImageItemRecord>,
    pub references: Vec<ReferenceImage>,
}

fn validation_error(detail: impl Into<String>) -> AppError {
    AppError::new(
        "VALIDATION_ERROR",
        "m3.errors.imageValidationFailed",
        Some(detail.into()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plan_count_is_limited_to_five() {
        let input = ProductImagePlanInput {
            product_id: "product".to_owned(),
            provider_channel_id: None,
            cover_count: 2,
            detail_count: 4,
            prompt_mode: PromptCompilationMode::Template,
            text_overlay_strategy: TextOverlayStrategy::None,
            user_requirements: String::new(),
            confirm_text_cost: false,
            references: Vec::new(),
        };
        assert_eq!(input.validate().unwrap_err().code, "VALIDATION_ERROR");
    }
}
