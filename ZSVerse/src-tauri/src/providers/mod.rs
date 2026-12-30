pub mod channel;
mod dasein_responses;
mod errors;
pub(crate) mod image_edit;
mod openai;
mod openai_compatible;
mod registry;
pub(crate) mod vision;

use crate::{
    ai::domain::{StructuredTextRequest, StructuredTextResult},
    error::AppError,
    models::ProviderTestResult,
};
use async_trait::async_trait;
use serde::{Deserialize, Serialize};

pub use dasein_responses::DaseinImageProvider;
pub use dasein_responses::DaseinResponsesImageProvider;
pub use openai::OpenAIProvider;
pub(crate) use openai_compatible::image_request_body;
pub use openai_compatible::OpenAICompatibleImageProvider;
pub use registry::AIProviderRegistry;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AIProviderConfig {
    pub provider: String,
    pub operations_model: String,
    pub advanced_model: String,
    pub image_model: String,
    pub base_url: String,
    pub text_endpoint_path: String,
    pub models_path: String,
    #[serde(default)]
    pub api_protocol: String,
    #[serde(default)]
    pub auth_header_name: Option<String>,
}

#[async_trait]
pub trait TextProvider: Send + Sync {
    async fn test_connection(&self) -> Result<ProviderTestResult, AppError>;
    async fn test_text(&self, prompt: &str) -> Result<ProviderTestResult, AppError>;
    async fn generate_structured(
        &self,
        request: &StructuredTextRequest,
    ) -> Result<StructuredTextResult, AppError>;
}

#[async_trait]
pub trait ImageGenerationProvider: Send + Sync {
    async fn generate(
        &self,
        request: &crate::image_generation::domain::ImageProviderRequest,
    ) -> Result<crate::image_generation::domain::ImageProviderResult, AppError>;
}

#[cfg(test)]
mod unified_channel_tests;
