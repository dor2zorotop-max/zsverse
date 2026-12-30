use crate::{
    error::AppError,
    research::{
        domain::{
            CreateTrendClusterInput, ResearchRequest, ResearchResult, ResearchResultDraft,
            ResearchSession, SocialPostSource, TrendCluster, TrendClusterStatus,
        },
        provider::ResearchProvider,
        repository::ResearchRepository,
        url::{canonicalize_research_url, normalized_title_domain},
    },
};
use crate::{
    providers::channel::ChannelRepository,
    research::{
        domain::ResearchExecutionPreview, planner::ResearchQueryPlanner,
        provider::ResearchProviderRegistry,
    },
};
use rusqlite::Connection;
use std::collections::HashSet;

pub struct ResearchService;

impl ResearchService {
    pub fn require_execution_confirmation(
        confirmed_cost: bool,
        confirmed_unverified: bool,
        status: crate::providers::channel::ResearchCapabilityStatus,
    ) -> Result<(), AppError> {
        if !confirmed_cost {
            return Err(crate::research::engine::research_error(
                "RESEARCH_CONFIRMATION_REQUIRED",
            ));
        }
        if status != crate::providers::channel::ResearchCapabilityStatus::Verified
            && !confirmed_unverified
        {
            return Err(crate::research::engine::research_error(
                "RESEARCH_CAPABILITY_UNVERIFIED",
            ));
        }
        Ok(())
    }
    pub fn preview_execution(
        connection: &Connection,
        session_id: &str,
    ) -> Result<ResearchExecutionPreview, AppError> {
        let session = ResearchRepository::new(connection).get_session(session_id)?;
        let channel_id = session
            .provider_channel_id
            .as_deref()
            .ok_or_else(|| ResearchProviderRegistry::require_configured().unwrap_err())?;
        let channel = ChannelRepository::new(connection).get(channel_id)?;
        crate::research::engine::ResolvedResearchChannel::from_channel(&channel, false)?;
        let repository = ResearchRepository::new(connection);
        let request = repository.request(session_id)?;
        let queries = ResearchQueryPlanner::plan(&request)?;
        let normalized = request
            .topic
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase();
        let recent = repository.list_sessions()?.into_iter().find(|candidate| {
            candidate.status == crate::research::domain::ResearchSessionStatus::Completed
                && candidate.target_platform == request.target_platform
                && candidate.time_window == request.time_window
                && candidate
                    .topic
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
                    .to_lowercase()
                    == normalized
                && chrono::DateTime::parse_from_rfc3339(&candidate.created_at)
                    .is_ok_and(|time| time >= chrono::Utc::now() - chrono::Duration::hours(1))
        });
        Ok(ResearchExecutionPreview {
            provider: channel.display_name,
            model: channel.default_model,
            query_count: queries.len() as u8,
            time_window: session.time_window,
            may_incur_cost: true,
            recent_session_id: recent.map(|session| session.id),
        })
    }

    pub fn create_session(
        connection: &Connection,
        request: ResearchRequest,
        provider_channel_id: Option<String>,
    ) -> Result<ResearchSession, AppError> {
        request.validate()?;
        let transaction = connection.unchecked_transaction()?;
        let session = ResearchRepository::new(&transaction).create_session(
            &request.topic,
            request.target_platform,
            request.time_window,
            &request.language,
            &request.region,
            provider_channel_id.as_deref(),
        )?;
        crate::repositories::SettingsRepository::new(&transaction).set(
            &format!("research_request:{}", session.id),
            &serde_json::to_string(&request)
                .map_err(|_| AppError::invalid_input("Invalid research request"))?,
        )?;
        transaction.commit()?;
        Ok(session)
    }

    pub fn start_session(connection: &Connection, id: &str) -> Result<ResearchSession, AppError> {
        ResearchRepository::new(connection).start_session(id)
    }

    pub fn complete_session(
        connection: &Connection,
        id: &str,
    ) -> Result<ResearchSession, AppError> {
        ResearchRepository::new(connection).complete_session(id)
    }

    pub fn fail_session(
        connection: &Connection,
        id: &str,
        error_code: &str,
    ) -> Result<ResearchSession, AppError> {
        if error_code.trim().is_empty() || error_code.len() > 80 || error_code.contains('\n') {
            return Err(AppError::invalid_input("errorCode is invalid"));
        }
        ResearchRepository::new(connection).fail_session(id, error_code)
    }

    pub fn save_results_with_dedup(
        connection: &Connection,
        session_id: &str,
        candidates: Vec<ResearchResultDraft>,
    ) -> Result<Vec<ResearchResult>, AppError> {
        let repository = ResearchRepository::new(connection);
        let existing = repository.list_results(session_id)?;
        let mut canonical_urls = existing
            .iter()
            .map(|result| result.canonical_url.clone())
            .collect::<HashSet<_>>();
        let mut title_domains = existing
            .iter()
            .map(|result| normalized_title_domain(&result.title, &result.source_domain))
            .collect::<HashSet<_>>();
        let mut deduplicated = Vec::new();
        for mut candidate in candidates {
            candidate.validate()?;
            candidate.canonical_url = canonicalize_research_url(&candidate.canonical_url)?;
            let title_domain = normalized_title_domain(&candidate.title, &candidate.source_domain);
            if canonical_urls.contains(&candidate.canonical_url)
                || title_domains.contains(&title_domain)
            {
                continue;
            }
            canonical_urls.insert(candidate.canonical_url.clone());
            title_domains.insert(title_domain);
            deduplicated.push(candidate);
        }
        repository.insert_results(session_id, &deduplicated)
    }

    pub fn complete_execution(
        connection: &Connection,
        session_id: &str,
        response: crate::research::domain::ResearchResponse,
    ) -> Result<crate::research::domain::ResearchExecutionOutput, AppError> {
        let transaction = connection.unchecked_transaction()?;
        let metadata = serde_json::json!({"queries":response.queries,"citations":response.citations,"queryCount":response.query_count,"requestCount":response.request_count,"requestId":response.request_id});
        crate::repositories::SettingsRepository::new(&transaction).set(
            &format!("research_response:{session_id}"),
            &metadata.to_string(),
        )?;
        let results = Self::save_results_with_dedup(&transaction, session_id, response.results)?;
        let mut completed = Self::complete_session(&transaction, session_id)?;
        transaction.execute(
            "UPDATE research_sessions SET query_count = ?2 WHERE id = ?1",
            rusqlite::params![session_id, response.query_count],
        )?;
        completed.query_count = response.query_count as i64;
        transaction.commit()?;
        Ok(crate::research::domain::ResearchExecutionOutput {
            session: completed,
            results,
            request_id: response.request_id,
            citations: response.citations,
        })
    }

    pub fn create_clusters(
        connection: &Connection,
        session_id: &str,
        inputs: Vec<CreateTrendClusterInput>,
    ) -> Result<Vec<TrendCluster>, AppError> {
        let repository = ResearchRepository::new(connection);
        inputs
            .into_iter()
            .map(|input| {
                validate_cluster(&input)?;
                repository.create_cluster(
                    session_id,
                    &input.title,
                    &input.summary,
                    input.freshness,
                    input.relevance,
                )
            })
            .collect()
    }

    pub fn mark_cluster_saved(connection: &Connection, id: &str) -> Result<TrendCluster, AppError> {
        ResearchRepository::new(connection).update_cluster_status(id, TrendClusterStatus::Saved)
    }

    pub fn mark_cluster_used(connection: &Connection, id: &str) -> Result<TrendCluster, AppError> {
        ResearchRepository::new(connection).update_cluster_status(id, TrendClusterStatus::Used)
    }

    pub fn mark_cluster_ignored(
        connection: &Connection,
        id: &str,
    ) -> Result<TrendCluster, AppError> {
        ResearchRepository::new(connection).update_cluster_status(id, TrendClusterStatus::Ignored)
    }

    pub async fn execute_with_provider(
        connection: &Connection,
        session_id: &str,
        request: &ResearchRequest,
        provider: &dyn ResearchProvider,
    ) -> Result<Vec<ResearchResult>, AppError> {
        Self::start_session(connection, session_id)?;
        match provider.search(request).await {
            Ok(response) => {
                let results =
                    Self::save_results_with_dedup(connection, session_id, response.results)?;
                Self::complete_session(connection, session_id)?;
                Ok(results)
            }
            Err(error) => {
                let code = error.code.clone();
                let _ = Self::fail_session(connection, session_id, &code);
                Err(error)
            }
        }
    }

    pub fn link_social_post_source(
        connection: &Connection,
        social_post_id: &str,
        research_result_id: &str,
    ) -> Result<SocialPostSource, AppError> {
        ResearchRepository::new(connection)
            .link_social_post_source(social_post_id, research_result_id)
    }
}

fn validate_cluster(input: &CreateTrendClusterInput) -> Result<(), AppError> {
    if input.title.trim().is_empty() || input.title.chars().count() > 240 {
        return Err(AppError::invalid_input("cluster title is invalid"));
    }
    if input.summary.trim().is_empty() || input.summary.chars().count() > 2_000 {
        return Err(AppError::invalid_input("cluster summary is invalid"));
    }
    if let Some(relevance) = input.relevance {
        if !relevance.is_finite() || !(0.0..=1.0).contains(&relevance) {
            return Err(AppError::invalid_input(
                "cluster relevance must be between 0 and 1",
            ));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        acquisition::domain::{ContentSourceType, CreateSocialPostInput, TargetPlatform},
        database::run_migrations,
        research::{
            domain::{ResearchRequest, ResearchSessionStatus, ResearchTimeWindow},
            provider::MockResearchProvider,
        },
    };

    fn connection() -> Connection {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        connection
    }

    fn request() -> ResearchRequest {
        ResearchRequest {
            topic: "APP定制".to_owned(),
            target_platform: TargetPlatform::Xiaohongshu,
            time_window: ResearchTimeWindow::Last7Days,
            language: "zh-CN".to_owned(),
            region: "CN".to_owned(),
            max_queries: 3,
            user_intent: Some("find current demand".to_owned()),
        }
    }

    #[test]
    fn preview_reports_cost_and_offers_recent_session_without_executing() {
        let connection = connection();
        let channel = ChannelRepository::new(&connection)
            .create_from_template("openai_compatible_research")
            .unwrap();
        let session =
            ResearchService::create_session(&connection, request(), Some(channel.id.clone()))
                .unwrap();
        let preview = ResearchService::preview_execution(&connection, &session.id).unwrap();
        assert!(preview.may_incur_cost);
        assert_eq!(preview.query_count, 3);
        assert_eq!(preview.model, channel.default_model);
        assert!(preview.recent_session_id.is_none());
        assert_eq!(
            ResearchRepository::new(&connection)
                .get_session(&session.id)
                .unwrap()
                .status,
            ResearchSessionStatus::Draft
        );
        ResearchService::start_session(&connection, &session.id).unwrap();
        ResearchService::complete_session(&connection, &session.id).unwrap();
        let mut repeated = request();
        repeated.topic = " APP定制 ".into();
        repeated.max_queries = 1;
        let next =
            ResearchService::create_session(&connection, repeated, Some(channel.id)).unwrap();
        let preview = ResearchService::preview_execution(&connection, &next.id).unwrap();
        assert_eq!(preview.query_count, 1);
        assert_eq!(preview.recent_session_id, Some(session.id));
        assert_eq!(
            ResearchRepository::new(&connection)
                .get_session(&next.id)
                .unwrap()
                .status,
            ResearchSessionStatus::Draft
        );
        use crate::providers::channel::ResearchCapabilityStatus::*;
        assert_eq!(
            ResearchService::require_execution_confirmation(false, true, Verified)
                .unwrap_err()
                .code,
            "RESEARCH_CONFIRMATION_REQUIRED"
        );
        assert_eq!(
            ResearchService::require_execution_confirmation(true, false, Configured)
                .unwrap_err()
                .code,
            "RESEARCH_CAPABILITY_UNVERIFIED"
        );
        assert!(ResearchService::require_execution_confirmation(true, true, Configured).is_ok());
        assert!(ResearchService::require_execution_confirmation(true, false, Verified).is_ok());
    }

    #[test]
    fn saved_request_execution_guard_and_atomic_completion() {
        let connection = connection();
        let mut requested = request();
        requested.max_queries = 5;
        let session =
            ResearchService::create_session(&connection, requested.clone(), None).unwrap();
        let repository = ResearchRepository::new(&connection);
        let saved = repository.request(&session.id).unwrap();
        assert_eq!(saved.max_queries, 5);
        assert_eq!(saved.user_intent, requested.user_intent);
        ResearchService::start_session(&connection, &session.id).unwrap();
        assert_eq!(
            ResearchService::start_session(&connection, &session.id)
                .unwrap_err()
                .code,
            "RESEARCH_ALREADY_RUNNING"
        );
        let mut response =
            tauri::async_runtime::block_on(MockResearchProvider::new().search(&requested)).unwrap();
        response.query_count = 5;
        response.request_count = 5;
        let outcome =
            ResearchService::complete_execution(&connection, &session.id, response).unwrap();
        assert_eq!(outcome.session.status, ResearchSessionStatus::Completed);
        assert_eq!(outcome.session.query_count, 5);
        assert_eq!(outcome.results.len(), 2);
        assert!(crate::repositories::SettingsRepository::new(&connection)
            .get(&format!("research_response:{}", session.id))
            .unwrap()
            .is_some());
        let failed = ResearchService::create_session(&connection, request(), None).unwrap();
        ResearchService::start_session(&connection, &failed.id).unwrap();
        let mut response =
            tauri::async_runtime::block_on(MockResearchProvider::new().search(&requested)).unwrap();
        response.results[0].canonical_url = "not-a-url".into();
        assert!(ResearchService::complete_execution(&connection, &failed.id, response).is_err());
        assert!(repository.list_results(&failed.id).unwrap().is_empty());
        assert!(crate::repositories::SettingsRepository::new(&connection)
            .get(&format!("research_response:{}", failed.id))
            .unwrap()
            .is_none());
        ResearchService::fail_session(&connection, &failed.id, "INVALID_RESPONSE").unwrap();
        assert_eq!(
            repository.get_session(&failed.id).unwrap().status,
            ResearchSessionStatus::Failed
        );
    }

    #[test]
    fn session_lifecycle_and_dedup_persist() {
        let connection = connection();
        let session = ResearchService::create_session(&connection, request(), None).unwrap();
        assert_eq!(session.status, ResearchSessionStatus::Draft);
        let provider = MockResearchProvider::new();
        let results = tauri::async_runtime::block_on(ResearchService::execute_with_provider(
            &connection,
            &session.id,
            &request(),
            &provider,
        ))
        .unwrap();
        assert_eq!(results.len(), 2);
        let completed = ResearchRepository::new(&connection)
            .get_session(&session.id)
            .unwrap();
        assert_eq!(completed.status, ResearchSessionStatus::Completed);
        assert_eq!(completed.query_count, 1);
    }

    #[test]
    fn cluster_and_social_post_source_trace_persist() {
        let connection = connection();
        let session = ResearchService::create_session(&connection, request(), None).unwrap();
        let provider = MockResearchProvider::new();
        let results = tauri::async_runtime::block_on(ResearchService::execute_with_provider(
            &connection,
            &session.id,
            &request(),
            &provider,
        ))
        .unwrap();
        let clusters = ResearchService::create_clusters(
            &connection,
            &session.id,
            vec![CreateTrendClusterInput {
                title: "Demand cluster".to_owned(),
                summary: "Summary".to_owned(),
                freshness: Some(crate::research::domain::Freshness::Fresh),
                relevance: Some(0.8),
            }],
        )
        .unwrap();
        ResearchRepository::new(&connection)
            .link_cluster_result(&clusters[0].id, &results[0].id)
            .unwrap();
        ResearchService::mark_cluster_saved(&connection, &clusters[0].id).unwrap();
        let post = crate::acquisition::service::SocialPostService::create_draft(
            &connection,
            CreateSocialPostInput {
                platform: TargetPlatform::Xiaohongshu,
                title: "Post".to_owned(),
                body: "A body that is long enough for validation".to_owned(),
                cta: None,
                topic: None,
                content_goal: None,
                style: None,
                source_type: ContentSourceType::ManualTopic,
            },
        )
        .unwrap();
        ResearchService::link_social_post_source(&connection, &post.post.id, &results[0].id)
            .unwrap();
        let sources = ResearchRepository::new(&connection)
            .list_social_post_sources(&post.post.id)
            .unwrap();
        assert_eq!(sources.len(), 1);
        assert_eq!(sources[0].id, results[0].id);
    }
}
