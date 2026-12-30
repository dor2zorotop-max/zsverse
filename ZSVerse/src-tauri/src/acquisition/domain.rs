use crate::{error::AppError, models::Product};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TargetPlatform {
    Xianyu,
    Xiaohongshu,
}

impl TargetPlatform {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Xianyu => "xianyu",
            Self::Xiaohongshu => "xiaohongshu",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ContentSourceType {
    DailyPlan,
    ManualTopic,
    TrendResearch,
    PerformanceFeedback,
    AiExpansion,
    ExistingContent,
}

impl ContentSourceType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::DailyPlan => "daily_plan",
            Self::ManualTopic => "manual_topic",
            Self::TrendResearch => "trend_research",
            Self::PerformanceFeedback => "performance_feedback",
            Self::AiExpansion => "ai_expansion",
            Self::ExistingContent => "existing_content",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SocialPostStatus {
    Draft,
    Reviewed,
    Ready,
    Published,
    Archived,
}

impl SocialPostStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Draft => "draft",
            Self::Reviewed => "reviewed",
            Self::Ready => "ready",
            Self::Published => "published",
            Self::Archived => "archived",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SocialPostVariantType {
    Title,
}

impl SocialPostVariantType {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Title => "title",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AcquisitionContentKind {
    Product,
    SocialPost,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AcquisitionDraftKind {
    Xiaohongshu,
    Xianyu,
    PrivateCircle,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GenerateResearchContentInput {
    pub session_id: Option<String>,
    pub topic: Option<String>,
    pub content_goal: Option<String>,
    pub candidate_id: Option<String>,
    #[serde(default)]
    pub result_ids: Vec<String>,
    pub content_kind: AcquisitionDraftKind,
    pub confirmed_cost: bool,
    pub source_product_id: Option<String>,
    pub expected_channel_id: Option<String>,
    pub expected_model: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResearchContentPreview {
    pub channel_id: String,
    pub provider: String,
    pub model: String,
    pub source_count: usize,
    pub may_incur_cost: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResearchContentRecord {
    pub id: String,
    pub draft: AcquisitionContentDraft,
    pub source_product_id: Option<String>,
    pub product_id: Option<String>,
    pub social_post_id: Option<String>,
    pub provider_name: String,
    pub model: String,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SaveResearchContentInput {
    pub id: String,
    pub draft: AcquisitionContentDraft,
    pub materialize: bool,
    pub sku: Option<String>,
    pub price: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AcquisitionContentDraft {
    pub kind: AcquisitionDraftKind,
    pub title: String,
    pub body: String,
    pub tags: Vec<String>,
    pub keywords: Vec<String>,
    pub cta: Option<String>,
    pub cover_suggestion: Option<String>,
    pub image_brief: Option<crate::ai::domain::ImageBrief>,
    pub source_session_id: Option<String>,
    #[serde(default)]
    pub titles: Vec<String>,
    #[serde(default)]
    pub hook: String,
    #[serde(default)]
    pub cover_title: String,
    pub source_result_ids: Vec<String>,
}

impl AcquisitionContentDraft {
    pub fn validate(
        &self,
        expected: AcquisitionDraftKind,
        session_id: Option<&str>,
    ) -> Result<(), AppError> {
        if self.kind != expected || self.source_session_id.as_deref() != session_id {
            return Err(AppError::invalid_input("Generated content source mismatch"));
        }
        validate_text(&self.title, "title", true, 240)?;
        for title in &self.titles {
            validate_text(title, "title", true, 240)?;
        }
        if self.titles.len() > 3 {
            return Err(AppError::invalid_input("Too many titles"));
        }
        validate_text(&self.hook, "hook", false, 1000)?;
        validate_text(&self.cover_title, "coverTitle", false, 240)?;
        validate_text(&self.body, "body", true, 20_000)?;
        if self.tags.len() > 30 || self.keywords.len() > 30 {
            return Err(AppError::invalid_input("Too many tags or keywords"));
        }
        for tag in self.tags.iter().chain(self.keywords.iter()) {
            validate_text(tag, "tag/keyword", true, 120)?;
        }
        validate_text(self.cta.as_deref().unwrap_or_default(), "cta", false, 1000)?;
        validate_text(
            self.cover_suggestion.as_deref().unwrap_or_default(),
            "cover",
            false,
            2000,
        )?;
        if let Some(brief) = &self.image_brief {
            for value in [
                &brief.purpose,
                &brief.visual_direction,
                &brief.main_subject,
                &brief.composition,
                &brief.environment,
                &brief.lighting,
                &brief.recommended_aspect_ratio,
            ] {
                validate_text(value, "imageBrief", true, 1000)?;
            }
            for values in [
                &brief.text_overlay_suggestions,
                &brief.required_assets,
                &brief.avoid_elements,
            ] {
                if values.len() > 30 {
                    return Err(AppError::invalid_input("Image brief list is too long"));
                }
                for value in values {
                    validate_text(value, "imageBrief", true, 300)?;
                }
            }
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SocialPost {
    pub id: String,
    pub platform: TargetPlatform,
    pub title: String,
    pub body: String,
    pub cta: Option<String>,
    pub topic: Option<String>,
    pub content_goal: Option<String>,
    pub style: Option<String>,
    pub source_type: ContentSourceType,
    pub status: SocialPostStatus,
    pub created_at: String,
    pub updated_at: String,
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SocialPostVariant {
    pub id: String,
    pub social_post_id: String,
    pub variant_type: SocialPostVariantType,
    pub content: String,
    pub sort_order: i64,
    pub is_selected: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SocialPostDetail {
    pub post: SocialPost,
    pub variants: Vec<SocialPostVariant>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct CreateSocialPostInput {
    pub platform: TargetPlatform,
    pub title: String,
    pub body: String,
    pub cta: Option<String>,
    pub topic: Option<String>,
    pub content_goal: Option<String>,
    pub style: Option<String>,
    pub source_type: ContentSourceType,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UpdateSocialPostInput {
    pub id: String,
    pub title: String,
    pub body: String,
    pub cta: Option<String>,
    pub topic: Option<String>,
    pub content_goal: Option<String>,
    pub style: Option<String>,
    pub source_type: ContentSourceType,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AcquisitionContentItem {
    pub id: String,
    pub platform: TargetPlatform,
    pub content_kind: AcquisitionContentKind,
    pub title: String,
    pub topic: Option<String>,
    pub service_type: Option<String>,
    pub source_type: ContentSourceType,
    pub status: String,
    pub created_at: String,
    pub updated_at: String,
}

impl From<Product> for AcquisitionContentItem {
    fn from(product: Product) -> Self {
        Self {
            id: product.id,
            platform: TargetPlatform::Xianyu,
            content_kind: AcquisitionContentKind::Product,
            title: product.title,
            topic: Some(product.category),
            service_type: product.service_type,
            source_type: ContentSourceType::ExistingContent,
            status: product.status,
            created_at: product.created_at,
            updated_at: product.updated_at,
        }
    }
}

impl From<SocialPost> for AcquisitionContentItem {
    fn from(post: SocialPost) -> Self {
        Self {
            id: post.id,
            platform: post.platform,
            content_kind: AcquisitionContentKind::SocialPost,
            title: post.title,
            topic: post.topic,
            service_type: None,
            source_type: post.source_type,
            status: post.status.as_str().to_owned(),
            created_at: post.created_at,
            updated_at: post.updated_at,
        }
    }
}

pub fn validate_text(
    value: &str,
    field: &str,
    required: bool,
    max_chars: usize,
) -> Result<(), AppError> {
    if required && value.trim().is_empty() {
        return Err(AppError::invalid_input(format!("{field} is required")));
    }
    if value.chars().count() > max_chars {
        return Err(AppError::invalid_input(format!("{field} is too long")));
    }
    Ok(())
}

impl CreateSocialPostInput {
    pub fn validate(&self) -> Result<(), AppError> {
        if self.platform != TargetPlatform::Xiaohongshu {
            return Err(AppError::invalid_input(
                "Social posts currently support xiaohongshu only",
            ));
        }
        validate_text(&self.title, "title", true, 240)?;
        validate_text(&self.body, "body", true, 20_000)?;
        validate_text(self.cta.as_deref().unwrap_or_default(), "cta", false, 1_000)?;
        validate_text(
            self.topic.as_deref().unwrap_or_default(),
            "topic",
            false,
            500,
        )?;
        validate_text(
            self.content_goal.as_deref().unwrap_or_default(),
            "contentGoal",
            false,
            500,
        )?;
        validate_text(
            self.style.as_deref().unwrap_or_default(),
            "style",
            false,
            500,
        )
    }
}

impl UpdateSocialPostInput {
    pub fn validate(&self) -> Result<(), AppError> {
        if self.id.trim().is_empty() {
            return Err(AppError::invalid_input("id is required"));
        }
        validate_text(&self.title, "title", true, 240)?;
        validate_text(&self.body, "body", true, 20_000)?;
        validate_text(self.cta.as_deref().unwrap_or_default(), "cta", false, 1_000)?;
        validate_text(
            self.topic.as_deref().unwrap_or_default(),
            "topic",
            false,
            500,
        )?;
        validate_text(
            self.content_goal.as_deref().unwrap_or_default(),
            "contentGoal",
            false,
            500,
        )?;
        validate_text(
            self.style.as_deref().unwrap_or_default(),
            "style",
            false,
            500,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn target_platform_uses_frontend_names() {
        assert_eq!(
            serde_json::to_string(&TargetPlatform::Xianyu).unwrap(),
            "\"xianyu\""
        );
        assert_eq!(
            serde_json::to_string(&TargetPlatform::Xiaohongshu).unwrap(),
            "\"xiaohongshu\""
        );
        let parsed: TargetPlatform = serde_json::from_str("\"xiaohongshu\"").unwrap();
        assert_eq!(parsed, TargetPlatform::Xiaohongshu);
    }

    #[test]
    fn product_and_social_post_map_to_acquisition_items() {
        let product = Product {
            id: "product-1".to_owned(),
            sku: "SKU-1".to_owned(),
            category: "design".to_owned(),
            title: "Product".to_owned(),
            description: String::new(),
            price: 10.0,
            status: "active".to_owned(),
            service_type: Some("store_poster".to_owned()),
            publish_status: "unpublished".to_owned(),
            published_at: None,
            published_url: None,
            created_at: "created".to_owned(),
            updated_at: "updated".to_owned(),
        };
        let product_item = AcquisitionContentItem::from(product);
        assert_eq!(product_item.platform, TargetPlatform::Xianyu);
        assert_eq!(product_item.content_kind, AcquisitionContentKind::Product);
        assert_eq!(product_item.source_type, ContentSourceType::ExistingContent);

        let post = SocialPost {
            id: "post-1".to_owned(),
            platform: TargetPlatform::Xiaohongshu,
            title: "Post".to_owned(),
            body: "Body".to_owned(),
            cta: None,
            topic: Some("topic".to_owned()),
            content_goal: None,
            style: None,
            source_type: ContentSourceType::ManualTopic,
            status: SocialPostStatus::Draft,
            created_at: "created".to_owned(),
            updated_at: "updated".to_owned(),
            published_at: None,
        };
        let post_item = AcquisitionContentItem::from(post);
        assert_eq!(post_item.platform, TargetPlatform::Xiaohongshu);
        assert_eq!(post_item.content_kind, AcquisitionContentKind::SocialPost);
        assert_eq!(post_item.topic.as_deref(), Some("topic"));
    }

    #[test]
    fn acquisition_draft_kind_and_draft_schema_are_stable() {
        let value = serde_json::json!({
            "kind": "xiaohongshu",
            "title": "标题",
            "body": "正文",
            "tags": ["美妆"],
            "keywords": ["杭州"],
            "cta": null,
            "coverSuggestion": null,
            "imageBrief": null,
            "sourceSessionId": "session-1",
            "sourceResultIds": ["result-1"]
        });
        let draft: AcquisitionContentDraft = serde_json::from_value(value).unwrap();
        draft
            .validate(AcquisitionDraftKind::Xiaohongshu, Some("session-1"))
            .unwrap();
        assert_eq!(
            serde_json::to_string(&AcquisitionDraftKind::PrivateCircle).unwrap(),
            "\"private_circle\""
        );
    }

    #[test]
    fn acquisition_draft_rejects_forged_source() {
        let draft = AcquisitionContentDraft {
            kind: AcquisitionDraftKind::Xianyu,
            title: "标题".to_owned(),
            body: "正文".to_owned(),
            tags: vec![],
            keywords: vec![],
            cta: None,
            cover_suggestion: None,
            image_brief: None,
            source_session_id: Some("other".to_owned()),
            titles: vec![],
            hook: String::new(),
            cover_title: String::new(),
            source_result_ids: vec![],
        };
        assert!(draft
            .validate(AcquisitionDraftKind::Xianyu, Some("session-1"))
            .is_err());
    }
}
