use crate::{
    error::AppError,
    providers::channel::{ChannelRepository, ProviderChannel},
    research::domain::{
        ResearchProviderCapabilities, ResearchProviderMetadata, ResearchRequest, ResearchResponse,
    },
};
use async_trait::async_trait;

#[cfg(test)]
use crate::{providers::channel::ProviderFamily, research::domain::ResearchResultDraft};

#[async_trait]
pub trait ResearchProvider: Send + Sync {
    fn capabilities(&self) -> ResearchProviderCapabilities;
    fn provider_metadata(&self) -> ResearchProviderMetadata;
    async fn search(&self, request: &ResearchRequest) -> Result<ResearchResponse, AppError>;
}

pub struct ResearchProviderRegistry;

impl ResearchProviderRegistry {
    pub fn resolve_default_channel(
        connection: &rusqlite::Connection,
    ) -> Result<ProviderChannel, AppError> {
        let channel = ChannelRepository::new(connection).resolve_default_ai_channel()?;
        if !channel.capabilities.supports_web_search
            || channel.capabilities.research_protocol.is_none()
        {
            return Err(capability_error());
        }
        Ok(channel)
    }

    pub fn capabilities_for_channel(channel: &ProviderChannel) -> ResearchProviderCapabilities {
        ResearchProviderCapabilities {
            supports_web_search: channel.capabilities.supports_web_search,
            research_protocol: channel.capabilities.research_protocol,
        }
    }

    pub fn require_configured() -> Result<(), AppError> {
        Err(not_configured())
    }
}

fn not_configured() -> AppError {
    AppError::new(
        "RESEARCH_PROVIDER_NOT_CONFIGURED",
        "research.errors.RESEARCH_PROVIDER_NOT_CONFIGURED",
        None,
    )
}

fn capability_error() -> AppError {
    AppError::new(
        "RESEARCH_CAPABILITY_NOT_ENABLED",
        "research.errors.RESEARCH_CAPABILITY_NOT_ENABLED",
        None,
    )
}

#[cfg(test)]
pub struct MockResearchProvider;

#[cfg(test)]
impl MockResearchProvider {
    pub fn new() -> Self {
        Self
    }
}

#[cfg(test)]
#[async_trait]
impl ResearchProvider for MockResearchProvider {
    fn capabilities(&self) -> ResearchProviderCapabilities {
        ResearchProviderCapabilities {
            supports_web_search: true,
            research_protocol: Some(crate::providers::channel::ResearchProtocol::ManualSources),
        }
    }

    fn provider_metadata(&self) -> ResearchProviderMetadata {
        ResearchProviderMetadata {
            provider_family: ProviderFamily::OpenaiCompatibleCustom,
            provider_channel_id: Some("mock-research".to_owned()),
            display_name: "Mock Research Provider".to_owned(),
        }
    }

    async fn search(&self, request: &ResearchRequest) -> Result<ResearchResponse, AppError> {
        request.validate()?;
        let started_at = "2026-09-24T00:00:00Z".to_owned();
        let completed_at = "2026-09-24T00:00:01Z".to_owned();
        Ok(ResearchResponse {
            provider_channel_id: Some("mock-research".to_owned()),
            provider_family: ProviderFamily::OpenaiCompatibleCustom,
            queries: vec![request.topic.clone()],
            results: vec![
                ResearchResultDraft {
                    title: "Result A".to_owned(),
                    canonical_url: "https://example.com/result-a?id=1&utm_source=mock".to_owned(),
                    source_domain: "example.com".to_owned(),
                    published_at: Some("2026-09-23T00:00:00Z".to_owned()),
                    retrieved_at: completed_at.clone(),
                    snippet: Some("Mock result A".to_owned()),
                    query: request.topic.clone(),
                    relevance: Some(0.9),
                    source_type: crate::research::domain::ResearchSourceType::ProfessionalSite,
                },
                ResearchResultDraft {
                    title: "Result B".to_owned(),
                    canonical_url: "https://example.org/result-b?id=2".to_owned(),
                    source_domain: "example.org".to_owned(),
                    published_at: None,
                    retrieved_at: completed_at.clone(),
                    snippet: Some("Mock result B".to_owned()),
                    query: request.topic.clone(),
                    relevance: Some(0.7),
                    source_type: crate::research::domain::ResearchSourceType::Community,
                },
                ResearchResultDraft {
                    title: "Duplicate Result A".to_owned(),
                    canonical_url: "https://example.com/result-a?id=1&utm_medium=mock".to_owned(),
                    source_domain: "example.com".to_owned(),
                    published_at: Some("2026-09-23T00:00:00Z".to_owned()),
                    retrieved_at: completed_at.clone(),
                    snippet: Some("Duplicate mock result A".to_owned()),
                    query: request.topic.clone(),
                    relevance: Some(0.8),
                    source_type: crate::research::domain::ResearchSourceType::ProfessionalSite,
                },
            ],
            started_at,
            completed_at,
            request_count: 1,
            query_count: 1,
            request_id: Some("mock-request".to_owned()),
            citations: Vec::new(),
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::providers::channel::{
        channel_templates, ChannelRole, ResearchCapabilityStatus, ResearchProtocol,
    };
    use crate::research::domain::{ResearchRequest, ResearchTimeWindow};

    #[test]
    fn mock_provider_returns_fixed_results_without_network() {
        let provider = MockResearchProvider::new();
        assert!(provider.capabilities().supports_web_search);
        let response = tauri::async_runtime::block_on(provider.search(&ResearchRequest {
            topic: "APP定制".to_owned(),
            target_platform: crate::acquisition::domain::TargetPlatform::Xiaohongshu,
            time_window: ResearchTimeWindow::Last7Days,
            language: "zh-CN".to_owned(),
            region: "CN".to_owned(),
            max_queries: 3,
            user_intent: None,
        }))
        .unwrap();
        assert_eq!(response.results.len(), 3);
    }

    #[test]
    fn no_configured_research_provider_returns_dedicated_error() {
        assert_eq!(
            ResearchProviderRegistry::require_configured()
                .unwrap_err()
                .code,
            "RESEARCH_PROVIDER_NOT_CONFIGURED"
        );
    }

    #[test]
    fn custom_relay_defaults_to_no_web_search_capability() {
        let template = channel_templates()
            .into_iter()
            .find(|template| template.id == "openai_compatible_text")
            .unwrap();
        assert!(!template.channel.capabilities.supports_web_search);
        assert!(template.channel.capabilities.research_protocol.is_none());
    }

    #[test]
    fn unified_default_text_channel_can_supply_verified_research_capability() {
        let connection = rusqlite::Connection::open_in_memory().unwrap();
        let mut connection = connection;
        crate::database::run_migrations(&mut connection).unwrap();
        let repository = ChannelRepository::new(&connection);
        let channel = repository
            .create_from_template("openai_compatible_text")
            .unwrap();
        let mut capabilities = channel.capabilities.clone();
        capabilities.supports_web_search = true;
        capabilities.research_protocol = Some(ResearchProtocol::OpenaiResponsesWebSearch);
        capabilities.research_capability_status = ResearchCapabilityStatus::Verified;
        connection
            .execute(
                "UPDATE provider_channels SET capabilities_json = ?2 WHERE id = ?1",
                rusqlite::params![channel.id, serde_json::to_string(&capabilities).unwrap()],
            )
            .unwrap();
        repository.set_default(&channel.id).unwrap();

        let resolved = ResearchProviderRegistry::resolve_default_channel(&connection).unwrap();
        assert_eq!(resolved.id, channel.id);
        assert_eq!(resolved.role, ChannelRole::Text);
    }
}
