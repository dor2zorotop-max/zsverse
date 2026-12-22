use crate::{
    ai::domain::{ProductContentPackage, ServiceType, StructuredTextRequest},
    error::AppError,
    image_generation::domain::ImageQuality,
    models::Product,
    product_images::domain::{
        ProductImagePlan, ProductImagePlanInput, ProductImagePlanItem, ProductImageRole,
        PromptCompilationMode, TextOverlayStrategy,
    },
    providers::{channel::ProviderChannel, TextProvider},
};
use chrono::{SecondsFormat, Utc};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;
use uuid::Uuid;

pub struct ProductImageSource {
    pub product: Product,
    pub source_generation_id: String,
    pub content: ProductContentPackage,
}

pub struct ImagePromptCompilerService;

impl ImagePromptCompilerService {
    pub fn compile_template(
        source: &ProductImageSource,
        input: &ProductImagePlanInput,
        channel: &ProviderChannel,
    ) -> Result<ProductImagePlan, AppError> {
        input.validate()?;
        if source.content.concept.service_type != ServiceType::StorePoster {
            return Err(AppError::new(
                "IMAGE_TEMPLATE_NOT_CONFIGURED",
                "m3d.errors.templateNotConfigured",
                Some(source.content.concept.service_type.as_str().to_owned()),
            ));
        }

        let mut items = Vec::with_capacity((input.cover_count + input.detail_count) as usize);
        for index in 0..input.cover_count {
            items.push(Self::compile_item(
                source,
                ProductImageRole::Cover,
                index,
                input,
            ));
        }
        for index in 0..input.detail_count {
            items.push(Self::compile_item(
                source,
                ProductImageRole::Detail,
                index,
                input,
            ));
        }

        let plan = ProductImagePlan {
            id: Uuid::new_v4().to_string(),
            product_id: source.product.id.clone(),
            source_image_brief_generation_id: source.source_generation_id.clone(),
            provider_channel_id: channel.id.clone(),
            provider_name: channel.display_name.clone(),
            model: channel.default_model.clone(),
            prompt_mode: input.prompt_mode,
            items,
            references: input.references.clone(),
            created_at: Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true),
        };
        plan.validate()?;
        Ok(plan)
    }

    pub async fn optimize_with_provider(
        provider: &dyn TextProvider,
        model: &str,
        mut plan: ProductImagePlan,
    ) -> Result<ProductImagePlan, AppError> {
        let items = plan
            .items
            .iter()
            .map(|item| {
                json!({
                    "id": item.id,
                    "role": item.role.as_str(),
                    "purpose": item.purpose,
                    "visualAngle": item.visual_angle,
                    "prompt": item.prompt,
                    "avoidElements": item.avoid_elements,
                    "requestedSize": item.recommended_size,
                })
            })
            .collect::<Vec<_>>();
        let request = StructuredTextRequest {
            model: model.to_owned(),
            instructions: "Optimize each supplied product-image prompt for an image model. Preserve every item id, role, business fact, requested size, and distinct visual purpose. Do not invent prices, orders, credentials, endorsements, or unsupported product claims. Prefer strong visual direction over long text rendered inside the image. Return only the requested JSON object.".to_owned(),
            input: serde_json::to_string(&json!({ "items": items })).map_err(json_error)?,
            schema_name: "product_image_prompt_plan".to_owned(),
            schema: optimization_schema(),
            max_output_tokens: 8_000,
        };
        let generated = provider.generate_structured(&request).await?;
        let optimized: OptimizedPlan =
            serde_json::from_value(generated.output).map_err(json_error)?;
        if optimized.items.len() != plan.items.len() {
            return Err(invalid_optimization(
                "Optimized plan changed the item count",
            ));
        }
        let by_id = optimized
            .items
            .into_iter()
            .map(|item| (item.id.clone(), item))
            .collect::<HashMap<_, _>>();
        for item in &mut plan.items {
            let optimized = by_id
                .get(&item.id)
                .ok_or_else(|| invalid_optimization("Optimized plan changed item ids"))?;
            if optimized.prompt.trim().chars().count() < 3
                || optimized.prompt.chars().count() > 8_000
                || optimized.avoid_elements.chars().count() > 2_000
            {
                return Err(invalid_optimization(
                    "Optimized prompt exceeded application limits",
                ));
            }
            item.prompt = optimized.prompt.trim().to_owned();
            item.avoid_elements = optimized.avoid_elements.trim().to_owned();
        }
        plan.prompt_mode = PromptCompilationMode::AiOptimized;
        plan.validate()?;
        Ok(plan)
    }

    fn compile_item(
        source: &ProductImageSource,
        role: ProductImageRole,
        index: u8,
        input: &ProductImagePlanInput,
    ) -> ProductImagePlanItem {
        let brief = &source.content.image_brief;
        let (purpose, visual_angle) = role_direction(role, index);
        let overlay = overlay_instruction(input.text_overlay_strategy, brief);
        let requirements = if input.user_requirements.trim().is_empty() {
            String::new()
        } else {
            format!(
                " Additional user requirements: {}.",
                input.user_requirements.trim()
            )
        };
        let prompt = format!(
            "Create a polished product-listing {role_name} for the service '{title}'. Purpose: {purpose}. Visual angle: {visual_angle}. Positioning: {positioning}. Target customer: {target}. Main subject: {subject}. Art direction: {direction}. Composition: {composition}. Environment: {environment}. Lighting: {lighting}. {overlay}{requirements} Preserve truthful service scope; this is a design-service listing, not proof of real sales or endorsements. Output one finished commercial image with clean hierarchy and sufficient safe margins.",
            role_name = role.as_str(),
            title = source.product.title,
            positioning = source.content.concept.positioning,
            target = source.content.concept.target_customer,
            subject = brief.main_subject,
            direction = brief.visual_direction,
            composition = brief.composition,
            environment = brief.environment,
            lighting = brief.lighting,
        );
        ProductImagePlanItem {
            id: Uuid::new_v4().to_string(),
            role,
            purpose: purpose.to_owned(),
            visual_angle: visual_angle.to_owned(),
            prompt,
            avoid_elements: brief.avoid_elements.join(", "),
            recommended_size: size_for_ratio(&brief.recommended_aspect_ratio),
            quality: ImageQuality::High,
            text_overlay_strategy: input.text_overlay_strategy,
        }
    }
}

fn role_direction(role: ProductImageRole, index: u8) -> (&'static str, &'static str) {
    match role {
        ProductImageRole::Cover => match index {
            0 => (
                "Make the service immediately recognizable and premium at thumbnail size",
                "Hero composition with a clear central commercial visual",
            ),
            1 => (
                "Provide an alternative cover candidate focused on practical deliverables",
                "Structured editorial layout with a visible finished-poster mockup",
            ),
            _ => (
                "Provide a restrained alternative cover with strong category recognition",
                "Close commercial crop with generous negative space",
            ),
        },
        ProductImageRole::Detail => match index {
            0 => (
                "Demonstrate campaign and promotion poster capability",
                "Restaurant promotion scenario with a refined event-poster application",
            ),
            1 => (
                "Demonstrate food commercial photography and storefront adaptability",
                "Detail-rich food visual paired with a realistic shop display context",
            ),
            2 => (
                "Show the range of useful delivery formats without fake business metrics",
                "Organized set of menu, social post, and in-store display mockups",
            ),
            _ => (
                "Explain the design-service workflow through visual staging",
                "Three-stage concept-to-finished-poster presentation without dense text",
            ),
        },
        ProductImageRole::Showcase => (
            "Showcase a finished visual direction",
            "Portfolio-style presentation with one dominant artifact",
        ),
    }
}

fn overlay_instruction(
    strategy: TextOverlayStrategy,
    content: &crate::ai::domain::ImageBrief,
) -> String {
    match strategy {
        TextOverlayStrategy::None => {
            "Do not render logos, watermarks, prices, or legible copy; reserve clean space for later local typography.".to_owned()
        }
        TextOverlayStrategy::ModelGenerated => {
            let suggestions = content
                .text_overlay_suggestions
                .iter()
                .take(2)
                .cloned()
                .collect::<Vec<_>>()
                .join(" / ");
            format!("Use only this short Chinese copy if text is rendered: '{suggestions}'. Do not add other text, prices, logos, or watermarks.")
        }
        TextOverlayStrategy::LocalPostOverlay => {
            "Reserve clean space for a future local typography layer and render no text.".to_owned()
        }
    }
}

fn size_for_ratio(ratio: &str) -> String {
    let normalized = ratio.trim().replace('：', ":");
    match normalized.as_str() {
        "1:1" => "1024x1024",
        "4:3" | "3:2" | "16:9" => "1536x1152",
        _ => "1152x1536",
    }
    .to_owned()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OptimizedPlan {
    items: Vec<OptimizedPrompt>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct OptimizedPrompt {
    id: String,
    prompt: String,
    avoid_elements: String,
}

fn optimization_schema() -> Value {
    json!({
        "type": "object",
        "additionalProperties": false,
        "required": ["items"],
        "properties": {
            "items": {
                "type": "array",
                "items": {
                    "type": "object",
                    "additionalProperties": false,
                    "required": ["id", "prompt", "avoidElements"],
                    "properties": {
                        "id": { "type": "string" },
                        "prompt": { "type": "string" },
                        "avoidElements": { "type": "string" }
                    }
                }
            }
        }
    })
}

fn invalid_optimization(detail: &str) -> AppError {
    AppError::new(
        "INVALID_RESPONSE_FORMAT",
        "m3.errors.invalidResponseFormat",
        Some(detail.to_owned()),
    )
}

fn json_error(error: serde_json::Error) -> AppError {
    AppError::new(
        "JSON_ERROR",
        "errors.databaseFailed",
        Some(error.to_string()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{ai::domain::valid_test_package, providers::channel::channel_templates};

    fn source() -> ProductImageSource {
        ProductImageSource {
            product: Product {
                id: "product-1".to_owned(),
                sku: "SKU-1".to_owned(),
                category: "设计服务".to_owned(),
                title: "高端餐饮海报设计".to_owned(),
                description: String::new(),
                price: 99.0,
                status: "draft".to_owned(),
                service_type: Some("store_poster".to_owned()),
                publish_status: "unpublished".to_owned(),
                published_at: None,
                published_url: None,
                created_at: String::new(),
                updated_at: String::new(),
            },
            source_generation_id: "generation-1".to_owned(),
            content: valid_test_package(),
        }
    }

    fn channel() -> ProviderChannel {
        let template = channel_templates()
            .into_iter()
            .find(|template| template.id == "daseinai_image")
            .unwrap()
            .channel;
        ProviderChannel {
            id: "dasein-image".to_owned(),
            role: template.role,
            provider_family: template.provider_family,
            channel_kind: crate::providers::channel::ChannelKind::Custom,
            preset_id: None,
            display_name: template.display_name,
            is_default: true,
            is_enabled: true,
            base_url: template.base_url,
            text_endpoint_path: template.text_endpoint_path,
            image_generation_path: template.image_generation_path,
            image_edit_path: template.image_edit_path,
            auth_type: template.auth_type,
            default_model: template.default_model,
            capabilities: template.capabilities,
            config: template.config,
            created_at: String::new(),
            updated_at: String::new(),
            runtime_status: Vec::new(),
        }
    }

    #[test]
    fn template_plan_has_distinct_cover_and_detail_purposes() {
        let input = ProductImagePlanInput {
            product_id: "product-1".to_owned(),
            provider_channel_id: None,
            cover_count: 1,
            detail_count: 2,
            prompt_mode: PromptCompilationMode::Template,
            text_overlay_strategy: TextOverlayStrategy::None,
            user_requirements: String::new(),
            confirm_text_cost: false,
            references: Vec::new(),
        };
        let plan =
            ImagePromptCompilerService::compile_template(&source(), &input, &channel()).unwrap();
        assert_eq!(plan.items.len(), 3);
        assert_eq!(plan.items[0].role, ProductImageRole::Cover);
        assert_eq!(plan.items[1].role, ProductImageRole::Detail);
        assert_ne!(plan.items[1].purpose, plan.items[2].purpose);
        assert_ne!(plan.items[1].prompt, plan.items[2].prompt);
    }
}
