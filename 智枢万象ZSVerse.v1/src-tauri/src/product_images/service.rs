use crate::{
    error::AppError,
    image_generation::{
        domain::{
            ImageFitMode, ImageGenerationInput, ImageOutputFormat, ImagePostProcessOptions,
            ImageRoutePolicy,
        },
        service::{self as image_service, ImageGenerationPlan},
    },
    paths::AppPaths,
    product_images::{
        domain::{ProductImagePlan, ProductImagePlanItem, ProductImageSetRecord},
        repository::ProductImageRepository,
    },
    providers::{channel::ProviderChannel, ImageGenerationProvider},
};
use rusqlite::Connection;

pub fn create_execution(
    connection: &Connection,
    plan: &ProductImagePlan,
    confirmed: bool,
) -> Result<ProductImageSetRecord, AppError> {
    if !confirmed {
        return Err(AppError::new(
            "PAID_REQUEST_CONFIRMATION_REQUIRED",
            "m3d.errors.confirmationRequired",
            None,
        ));
    }
    plan.validate()?;
    ProductImageRepository::new(connection).create_set(plan)
}

pub fn prepare_item(
    connection: &Connection,
    plan: &ProductImagePlan,
    item: &ProductImagePlanItem,
    channel: &ProviderChannel,
    route_policy: ImageRoutePolicy,
) -> Result<ImageGenerationPlan, AppError> {
    let generation = image_service::prepare_generation(
        connection,
        ImageGenerationInput {
            provider_channel_id: Some(channel.id.clone()),
            source_product_id: Some(plan.product_id.clone()),
            source_generation_id: Some(plan.source_image_brief_generation_id.clone()),
            prompt: item.prompt.clone(),
            avoid_elements: item.avoid_elements.clone(),
            size: item.recommended_size.clone(),
            quality: item.quality,
            output_format: ImageOutputFormat::Png,
            count: 1,
            route_policy,
            references: plan.references.clone(),
            post_process: ImagePostProcessOptions {
                enforce_target_size: true,
                fit_mode: ImageFitMode::Contain,
                upscale_if_smaller: true,
                output_format: ImageOutputFormat::Png,
            },
        },
        channel,
    )?;
    ProductImageRepository::new(connection).mark_item_running(&item.id, &generation.id)?;
    Ok(generation)
}

pub async fn request_item(
    provider: &dyn ImageGenerationProvider,
    generation: &ImageGenerationPlan,
) -> Result<crate::image_generation::domain::ImageProviderResult, AppError> {
    image_service::request_images(provider, generation).await
}

pub fn complete_item(
    connection: &Connection,
    paths: &AppPaths,
    item_id: &str,
    generation: &ImageGenerationPlan,
    result: &crate::image_generation::domain::ImageProviderResult,
) -> Result<(), AppError> {
    let record = image_service::persist_images(connection, paths, generation, result)?;
    ProductImageRepository::new(connection).complete_item(item_id, &record)
}

pub fn fail_item(
    connection: &Connection,
    item_id: &str,
    generation_id: &str,
    error: &AppError,
) -> Result<(), AppError> {
    image_service::fail_generation(connection, generation_id, error)?;
    ProductImageRepository::new(connection).fail_item(item_id, error)
}

pub fn retry_plan_item(
    connection: &Connection,
    item_id: &str,
    channel: &ProviderChannel,
    route_policy: ImageRoutePolicy,
) -> Result<(ProductImagePlanItem, ImageGenerationPlan), AppError> {
    let item = ProductImageRepository::new(connection).get_item(item_id)?;
    if item.status != "failed" {
        return Err(AppError::new(
            "PRODUCT_IMAGE_NOT_RETRYABLE",
            "m3d.errors.imageNotRetryable",
            None,
        ));
    }
    let image_set = ProductImageRepository::new(connection).get_set(&item.image_set_id)?;
    let source_generation_id = image_set.source_image_brief_generation_id.ok_or_else(|| {
        AppError::new(
            "IMAGE_BRIEF_REQUIRED",
            "m3d.errors.imageBriefRequired",
            None,
        )
    })?;
    let plan_item = ProductImagePlanItem {
        id: item.id.clone(),
        role: item.role,
        purpose: item.purpose,
        visual_angle: item.visual_angle,
        prompt: item.prompt,
        avoid_elements: item.avoid_elements,
        recommended_size: item.requested_size,
        quality: parse_quality(&item.quality)?,
        text_overlay_strategy: item.text_overlay_strategy,
    };
    let input = ImageGenerationInput {
        provider_channel_id: Some(channel.id.clone()),
        source_product_id: Some(item.product_id),
        source_generation_id: Some(source_generation_id),
        prompt: plan_item.prompt.clone(),
        avoid_elements: plan_item.avoid_elements.clone(),
        size: plan_item.recommended_size.clone(),
        quality: plan_item.quality,
        output_format: ImageOutputFormat::Png,
        count: 1,
        route_policy,
        references: image_set
            .references
            .iter()
            .map(
                |reference| crate::image_generation::domain::ReferenceImageInput {
                    asset_id: reference.asset_id.clone(),
                    role: reference.role,
                    sort_order: reference.sort_order,
                    note: reference.note.clone(),
                },
            )
            .collect(),
        post_process: ImagePostProcessOptions {
            enforce_target_size: true,
            fit_mode: ImageFitMode::Contain,
            upscale_if_smaller: true,
            output_format: ImageOutputFormat::Png,
        },
    };
    let generation = image_service::prepare_generation(connection, input, channel)?;
    ProductImageRepository::new(connection).mark_item_running(item_id, &generation.id)?;
    Ok((plan_item, generation))
}

fn parse_quality(value: &str) -> Result<crate::image_generation::domain::ImageQuality, AppError> {
    match value {
        "auto" => Ok(crate::image_generation::domain::ImageQuality::Auto),
        "low" => Ok(crate::image_generation::domain::ImageQuality::Low),
        "medium" => Ok(crate::image_generation::domain::ImageQuality::Medium),
        "high" => Ok(crate::image_generation::domain::ImageQuality::High),
        _ => Err(AppError::new(
            "VALIDATION_ERROR",
            "m3.errors.imageValidationFailed",
            Some("Unknown image quality".to_owned()),
        )),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paid_execution_requires_confirmation_before_database_work() {
        let connection = Connection::open_in_memory().unwrap();
        let plan = ProductImagePlan {
            id: "plan".to_owned(),
            product_id: "product".to_owned(),
            source_image_brief_generation_id: "generation".to_owned(),
            provider_channel_id: "channel".to_owned(),
            provider_name: "provider".to_owned(),
            model: "model".to_owned(),
            prompt_mode: crate::product_images::domain::PromptCompilationMode::Template,
            items: vec![],
            references: Vec::new(),
            created_at: String::new(),
        };
        let error = create_execution(&connection, &plan, false).unwrap_err();
        assert_eq!(error.code, "PAID_REQUEST_CONFIRMATION_REQUIRED");
    }
}
