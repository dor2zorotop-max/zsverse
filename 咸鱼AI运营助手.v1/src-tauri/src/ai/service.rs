use crate::{
    ai::{
        domain::{
            GeneratedPackage, GenerationDetail, ProductContentPackage, ProductGenerationInput,
            StructuredTextRequest,
        },
        prompts::product_content,
        repository::GenerationRepository,
    },
    error::AppError,
    providers::{channel::ProviderChannel, TextProvider},
    repositories::ProductRepository,
};
use rusqlite::Connection;
use uuid::Uuid;

pub struct GenerationPlan {
    pub id: String,
    pub input: ProductGenerationInput,
    pub request: StructuredTextRequest,
}

pub fn prepare_generation(
    connection: &Connection,
    input: ProductGenerationInput,
    model: &str,
    channel: &ProviderChannel,
) -> Result<GenerationPlan, AppError> {
    input.validate()?;
    let existing_product = input
        .source_product_id
        .as_deref()
        .map(|id| ProductRepository::new(connection).get(id))
        .transpose()?;
    let request = product_content::build_request(model, &input, existing_product.as_ref())?;
    let id = Uuid::new_v4().to_string();
    GenerationRepository::new(connection).create_running(
        &id,
        &input,
        model,
        &channel.display_name,
        &channel.id,
    )?;
    Ok(GenerationPlan { id, input, request })
}

pub async fn request_package(
    provider: &dyn TextProvider,
    plan: &GenerationPlan,
) -> Result<GeneratedPackage, AppError> {
    let response = provider.generate_structured(&plan.request).await?;
    let mut package: ProductContentPackage =
        serde_json::from_value(response.output).map_err(|error| {
            AppError::new(
                "INVALID_STRUCTURED_OUTPUT",
                "m2.errors.aiStructuredOutputInvalid",
                Some(error.to_string()),
            )
        })?;
    package.enforce_local_compliance(&plan.input);
    package.validate()?;
    Ok(GeneratedPackage {
        package,
        usage: response.usage,
        request_id: response.request_id,
    })
}

pub fn complete_generation(
    connection: &Connection,
    plan: &GenerationPlan,
    generated: &GeneratedPackage,
) -> Result<GenerationDetail, AppError> {
    GenerationRepository::new(connection).complete(
        &plan.id,
        &generated.package,
        &generated.usage,
        generated.request_id.as_deref(),
    )
}

pub fn fail_generation(
    connection: &Connection,
    generation_id: &str,
    error: &AppError,
) -> Result<(), AppError> {
    GenerationRepository::new(connection).fail(generation_id, error)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        ai::domain::{
            valid_test_package, GenerationMode, ModelMode, ServiceType, StructuredTextResult,
            TokenUsage,
        },
        providers::TextProvider,
    };
    use async_trait::async_trait;

    struct MockTextProvider {
        output: serde_json::Value,
    }

    #[async_trait]
    impl TextProvider for MockTextProvider {
        async fn test_connection(&self) -> Result<crate::models::ProviderTestResult, AppError> {
            unreachable!()
        }

        async fn test_text(
            &self,
            _prompt: &str,
        ) -> Result<crate::models::ProviderTestResult, AppError> {
            unreachable!()
        }

        async fn generate_structured(
            &self,
            _request: &StructuredTextRequest,
        ) -> Result<StructuredTextResult, AppError> {
            Ok(StructuredTextResult {
                output: self.output.clone(),
                usage: TokenUsage::default(),
                request_id: Some("mock-request".to_owned()),
            })
        }
    }

    #[test]
    fn mock_provider_returns_a_valid_typed_package() {
        let input = ProductGenerationInput {
            mode: GenerationMode::Create,
            service_type: ServiceType::StorePoster,
            brief: "制作门店活动海报商品".to_owned(),
            target_customer: String::new(),
            selling_points: vec![],
            tone: "专业".to_owned(),
            seed_keywords: vec![],
            expected_price_min: None,
            expected_price_max: None,
            notes: String::new(),
            model_mode: ModelMode::Standard,
            source_product_id: None,
        };
        let plan = GenerationPlan {
            id: "test".to_owned(),
            input,
            request: StructuredTextRequest {
                model: "mock".to_owned(),
                instructions: String::new(),
                input: String::new(),
                schema_name: "mock".to_owned(),
                schema: serde_json::json!({}),
                max_output_tokens: 100,
            },
        };
        let provider = MockTextProvider {
            output: serde_json::to_value(valid_test_package()).unwrap(),
        };
        let generated = tauri::async_runtime::block_on(request_package(&provider, &plan)).unwrap();
        assert_eq!(generated.package.titles.len(), 3);
    }
}
