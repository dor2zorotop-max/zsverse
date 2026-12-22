use super::{
    channel::{
        endpoint_url, is_dasein_channel, ChannelRole, ProviderChannel, ProviderFamily,
        DASEIN_BASE_URL, DASEIN_HOSTED_IMAGE_PATH, DASEIN_HOSTED_MODEL, DASEIN_IMAGE_MODEL,
        DASEIN_IMAGE_PATH, DASEIN_IMAGE_RESPONSE_MODE, DASEIN_IMAGE_TOOL_MODEL,
    },
    AIProviderConfig, DaseinImageProvider, ImageGenerationProvider, OpenAICompatibleImageProvider,
    OpenAIProvider, TextProvider,
};
use crate::{
    error::AppError,
    image_generation::domain::{ImageOutputFormat, ImageProviderRequest, ImageQuality},
    models::ProviderTestResult,
};

pub struct AIProviderRegistry;

impl AIProviderRegistry {
    pub fn validate_research_configuration(
        channel: &ProviderChannel,
        credential_configured: bool,
    ) -> Result<ProviderTestResult, AppError> {
        let resolved = crate::research::engine::ResolvedResearchChannel::from_channel(
            channel,
            credential_configured,
        )?;
        if !credential_configured {
            return Err(crate::research::engine::research_error(
                "API_KEY_NOT_CONFIGURED",
            ));
        }
        let final_url = resolved.final_url;
        Ok(ProviderTestResult {
            success: true,
            message: "Research channel configuration is valid; no network request was made"
                .to_owned(),
            output: Some(final_url),
        })
    }

    pub fn text(
        channel: &ProviderChannel,
        api_key: String,
    ) -> Result<Box<dyn TextProvider>, AppError> {
        require_role(channel, ChannelRole::Text)?;
        if !channel.is_enabled
            || !channel.capabilities.supports_structured_text
            || !channel.capabilities.supports_strict_json_schema
        {
            return Err(capability_error());
        }
        match channel.provider_family {
            ProviderFamily::OpenaiOfficial
            | ProviderFamily::OpenaiCompatibleCustom
            | ProviderFamily::DaseinAi => {
                let text_endpoint_path = channel
                    .text_endpoint_path
                    .clone()
                    .ok_or_else(capability_error)?;
                let models_path = channel
                    .config
                    .connection_test_path
                    .clone()
                    .unwrap_or_else(|| "/v1/models".to_owned());
                Ok(Box::new(OpenAIProvider::new(
                    AIProviderConfig {
                        provider: channel.provider_family.as_str().to_owned(),
                        operations_model: channel.default_model.clone(),
                        advanced_model: channel
                            .config
                            .advanced_model
                            .clone()
                            .unwrap_or_else(|| channel.default_model.clone()),
                        image_model: String::new(),
                        base_url: channel.base_url.clone(),
                        text_endpoint_path,
                        models_path,
                        api_protocol: channel
                            .config
                            .api_protocol
                            .clone()
                            .unwrap_or_else(|| "responses".to_owned()),
                        auth_header_name: match channel.auth_type {
                            crate::providers::channel::AuthType::Bearer => None,
                            crate::providers::channel::AuthType::ApiKeyHeader => Some(
                                channel
                                    .config
                                    .auth_header_name
                                    .clone()
                                    .unwrap_or_else(|| "x-api-key".to_owned()),
                            ),
                        },
                    },
                    api_key,
                )?))
            }
            ProviderFamily::GeminiOfficial => Err(capability_error()),
        }
    }

    pub fn image(
        channel: &ProviderChannel,
        api_key: String,
    ) -> Result<Box<dyn ImageGenerationProvider>, AppError> {
        require_role(channel, ChannelRole::Image)?;
        if !channel.is_enabled || !channel.capabilities.supports_image_generation {
            return Err(capability_error());
        }
        if is_dasein_channel(channel) {
            return Ok(Box::new(DaseinImageProvider::new(
                channel.clone(),
                api_key,
            )?));
        }
        match channel.provider_family {
            ProviderFamily::OpenaiOfficial
            | ProviderFamily::OpenaiCompatibleCustom
            | ProviderFamily::DaseinAi => Ok(Box::new(OpenAICompatibleImageProvider::new(
                channel.clone(),
                api_key,
            )?)),
            ProviderFamily::GeminiOfficial => Err(capability_error()),
        }
    }

    pub fn validate_image_configuration(
        channel: &ProviderChannel,
        credential_configured: bool,
    ) -> Result<ProviderTestResult, AppError> {
        require_role(channel, ChannelRole::Image)?;
        if !channel.is_enabled || !channel.capabilities.supports_image_generation {
            return Err(capability_error());
        }
        if !credential_configured {
            return Err(AppError::new(
                "API_KEY_NOT_CONFIGURED",
                "errors.apiNotConfigured",
                None,
            ));
        }
        if channel.default_model.trim().is_empty() {
            return Err(invalid_image_configuration("Default model is required"));
        }
        let path = channel
            .image_generation_path
            .as_deref()
            .ok_or_else(|| invalid_image_configuration("Image generation endpoint is required"))?;
        if is_dasein_channel(channel)
            && (channel.base_url.trim_end_matches('/') != DASEIN_BASE_URL
                || path != DASEIN_IMAGE_PATH)
        {
            return Err(invalid_image_configuration(
                "DaseinAI Image requires base URL https://api.daseinai.xyz and primary endpoint /images/generations",
            ));
        }
        if is_dasein_channel(channel)
            && (channel.default_model.trim() != DASEIN_IMAGE_MODEL
                || channel.config.image_tool_model.as_deref() != Some(DASEIN_IMAGE_TOOL_MODEL)
                || channel.config.hosted_host_model.as_deref() != Some(DASEIN_HOSTED_MODEL)
                || channel.config.hosted_image_path.as_deref() != Some(DASEIN_HOSTED_IMAGE_PATH)
                || channel.config.response_mode.as_deref() != Some(DASEIN_IMAGE_RESPONSE_MODE))
        {
            return Err(invalid_image_configuration(
                "DaseinAI Image requires gpt-image-2 Direct generation and an explicitly confirmed gpt-5.6-terra Hosted Responses route",
            ));
        }
        let endpoint = endpoint_url(&channel.base_url, path)?;
        Ok(ProviderTestResult {
            success: true,
            message: "Image channel configuration is valid; no real image was generated".to_owned(),
            output: Some(endpoint),
        })
    }

    pub async fn test_image_generation(
        provider: &dyn ImageGenerationProvider,
        channel: &ProviderChannel,
    ) -> Result<ProviderTestResult, AppError> {
        require_role(channel, ChannelRole::Image)?;
        Self::validate_image_configuration(channel, true)?;
        let result = provider
            .generate(&ImageProviderRequest {
                model: channel.default_model.clone(),
                prompt: "simple geometric test image".to_owned(),
                size: "1024x1024".to_owned(),
                quality: ImageQuality::Low,
                output_format: ImageOutputFormat::Auto,
                count: 1,
                send_output_format: false,
                route_policy: crate::image_generation::domain::ImageRoutePolicy::DirectOnly,
                references: Vec::new(),
            })
            .await?;
        Ok(ProviderTestResult {
            success: true,
            message: "Real image generation test completed".to_owned(),
            output: Some(result.response_json_sanitized),
        })
    }
}

fn require_role(channel: &ProviderChannel, expected: ChannelRole) -> Result<(), AppError> {
    if channel.role == expected {
        Ok(())
    } else {
        Err(capability_error())
    }
}

fn capability_error() -> AppError {
    AppError::new(
        "CAPABILITY_NOT_SUPPORTED",
        "m3.errors.capabilityNotSupported",
        None,
    )
}

fn invalid_image_configuration(detail: &str) -> AppError {
    AppError::new(
        "INVALID_PROVIDER_CHANNEL",
        "m3.errors.invalidProviderChannel",
        Some(detail.to_owned()),
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::image_generation::domain::{
        ImageDelivery, ImageProviderOutput, ImageProviderResult,
    };
    use crate::providers::channel::{channel_templates, DASEIN_IMAGE_MODEL};
    use async_trait::async_trait;
    use std::sync::atomic::{AtomicUsize, Ordering};

    fn from_template(id: &str) -> ProviderChannel {
        let template = channel_templates()
            .into_iter()
            .find(|template| template.id == id)
            .unwrap()
            .channel;
        ProviderChannel {
            id: id.to_owned(),
            role: template.role,
            provider_family: template.provider_family,
            channel_kind: crate::providers::channel::ChannelKind::Custom,
            preset_id: None,
            display_name: template.display_name,
            is_default: false,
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
    fn dasein_text_is_a_valid_m2_provider() {
        let channel = from_template("daseinai_text");
        assert!(AIProviderRegistry::text(&channel, "test-secret".to_owned()).is_ok());
    }

    #[test]
    fn editable_custom_text_is_constructible_when_capable() {
        let channel = from_template("openai_compatible_text");
        assert!(AIProviderRegistry::text(&channel, "test-secret".to_owned()).is_ok());
    }

    #[test]
    fn image_configuration_test_is_local_contract_validation() {
        let channel = from_template("daseinai_image");
        let result = AIProviderRegistry::validate_image_configuration(&channel, true).unwrap();
        assert_eq!(
            result.output.as_deref(),
            Some("https://api.daseinai.xyz/images/generations")
        );

        let error = AIProviderRegistry::validate_image_configuration(&channel, false).unwrap_err();
        assert_eq!(error.code, "API_KEY_NOT_CONFIGURED");

        let mut invalid = channel;
        invalid.base_url = "https://api.daseinai.xyz/v1".to_owned();
        let error = AIProviderRegistry::validate_image_configuration(&invalid, true).unwrap_err();
        assert_eq!(error.code, "INVALID_PROVIDER_CHANNEL");

        let mut invalid = from_template("daseinai_image");
        invalid.config.hosted_host_model = Some("gpt-5.5".to_owned());
        let error = AIProviderRegistry::validate_image_configuration(&invalid, true).unwrap_err();
        assert_eq!(error.code, "INVALID_PROVIDER_CHANNEL");

        let mut invalid = from_template("daseinai_image");
        invalid.default_model = "gpt-5.6-terra".to_owned();
        let error = AIProviderRegistry::validate_image_configuration(&invalid, true).unwrap_err();
        assert_eq!(error.code, "INVALID_PROVIDER_CHANNEL");
    }

    struct RecordingImageProvider {
        calls: AtomicUsize,
    }

    #[async_trait]
    impl ImageGenerationProvider for RecordingImageProvider {
        async fn generate(
            &self,
            request: &ImageProviderRequest,
        ) -> Result<ImageProviderResult, AppError> {
            self.calls.fetch_add(1, Ordering::SeqCst);
            assert_eq!(request.model, DASEIN_IMAGE_MODEL);
            assert_eq!(request.prompt, "simple geometric test image");
            assert_eq!(request.count, 1);
            Ok(ImageProviderResult {
                images: vec![ImageProviderOutput {
                    bytes: vec![1],
                    delivery: ImageDelivery::Base64,
                }],
                response_json_sanitized: "{\"httpStatus\":200}".to_owned(),
            })
        }
    }

    #[test]
    fn real_image_test_is_the_explicit_request_boundary() {
        let channel = from_template("daseinai_image");
        let provider = RecordingImageProvider {
            calls: AtomicUsize::new(0),
        };
        let result = tauri::async_runtime::block_on(AIProviderRegistry::test_image_generation(
            &provider, &channel,
        ))
        .unwrap();
        assert!(result.success);
        assert_eq!(provider.calls.load(Ordering::SeqCst), 1);
    }
}
