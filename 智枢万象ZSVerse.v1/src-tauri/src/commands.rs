use crate::{
    acquisition::{
        domain::{
            AcquisitionContentItem, CreateSocialPostInput, GenerateResearchContentInput,
            ResearchContentPreview, ResearchContentRecord, SaveResearchContentInput,
            SocialPostDetail, UpdateSocialPostInput,
        },
        service::SocialPostService,
        workflow as content_workflow,
    },
    ai::{
        domain::{
            GenerationDetail, GenerationSummary, ModelMode, ProductDetail, ProductGenerationInput,
            SaveGenerationProductInput,
        },
        repository::{get_product_detail as load_product_detail, save_generation_product},
        service,
    },
    assets,
    bootstrap::{BootstrapStatus, BootstrapStore},
    browser::{
        BrowserAutomationService, BrowserDetectionResult, BrowserStatus, DiagnosticResult,
        PageInspection,
    },
    chat::{self, ChatSession, ChatSessionDetail, CreateChatSessionInput, SendChatMessageInput},
    daily_operations::{
        domain::{
            BatchItemResult, BatchProductionInput, BatchProductionPreview, BatchProductionResult,
            DailyPlan, DailyPlanItem, DailyStrategy, GeneratePlanInput, ManualPlanItemInput,
            PlanItemStatus, ProductionReadiness, PublishQueueItem, UpdatePlanItemInput,
        },
        expansion as daily_expansion,
        repository::DailyPlanRepository,
        service as daily_service,
    },
    error::AppError,
    image_generation::{
        domain::{
            ImageGenerationInput, ImageGenerationRecord, ImageProviderResult, ImageRoutePolicy,
        },
        repository::ImageGenerationRepository,
        service as image_service,
    },
    models::{
        AppSettings, Asset, CredentialStatus, DashboardSummary, MigrationResult, ModelSettings,
        ModelSettingsInput, Product, ProductInput, ProviderTestResult, TemplateStoragePreview,
    },
    paths::{recommended_data_root, validate_root, PathValidation},
    performance::{
        domain::{
            AnalyticsWindow, ApplyRecommendationInput, CreateMetricSnapshotInput,
            MetricsExportResult, PerformanceDashboard, PerformanceRecommendation,
            PublishedMetricSnapshot, ScoreGoal, SyncMetricItemResult, SyncMetricsInput,
        },
        repository::PerformanceRepository,
        service as performance_service,
    },
    product_images::{
        compiler::ImagePromptCompilerService,
        domain::{
            AttachProductAssetInput, ExecuteProductImagePlanInput, ProductImagePlan,
            ProductImagePlanInput, ProductImageSetRecord, PromptCompilationMode,
            RetryProductImageInput, TextOverlayStrategy,
        },
        repository::ProductImageRepository,
        service as product_image_service,
    },
    providers::{
        channel::{
            channel_templates, ChannelRepository, ChannelRole, ProviderChannel,
            ProviderChannelInput, ProviderChannelTemplate,
        },
        AIProviderRegistry, ImageGenerationProvider, TextProvider,
    },
    publishing::{
        domain::{AssistedPublishResult, PublishJobDetail},
        repository::PublishingRepository,
        service as publishing_service,
    },
    repositories::{self, ProductRepository, SettingsRepository},
    research::{
        domain::{
            CreateResearchSessionInput, ExecuteResearchInput, ResearchExecutionOutput,
            ResearchExecutionPreview, ResearchRequest, ResearchResult, ResearchSession,
            ResearchTimeWindow, TrendCluster,
        },
        engine::ResponsesWebSearchEngine,
        provider::{ResearchProvider, ResearchProviderRegistry},
        repository::ResearchRepository,
        service::ResearchService,
    },
    state::AppState,
    storage,
    templates::{
        self, ContentTemplate, ContentTemplateInput, TemplateLibrary, TemplateLibraryInput,
    },
};
use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::params;
use std::{
    fs,
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
    time::Instant,
};
use tauri::State;

static DAILY_BATCH_RUNNING: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn bootstrap_status(state: State<'_, AppState>) -> Result<BootstrapStatus, AppError> {
    let config = state.bootstrap.load()?;
    Ok(BootstrapStatus {
        data_root: config
            .data_root
            .map(|path| path.to_string_lossy().into_owned()),
        first_run_complete: config.first_run_complete,
        language: config.language,
        recommended_data_root: recommended_data_root()
            .map(|path| path.to_string_lossy().into_owned()),
        startup_error_key: state
            .startup_error
            .lock()
            .as_ref()
            .map(|error| error.message_key.clone()),
    })
}

#[tauri::command]
pub fn validate_data_root(path: String) -> PathValidation {
    validate_root(PathBuf::from(path.trim()).as_path())
}

#[tauri::command]
pub fn initialize_app(
    data_root: String,
    language: String,
    state: State<'_, AppState>,
) -> Result<AppSettings, AppError> {
    state.initialize(PathBuf::from(data_root.trim()).as_path(), &language)?;
    state.settings()
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, AppError> {
    state.settings()
}

#[tauri::command]
pub fn set_language(language: String, state: State<'_, AppState>) -> Result<String, AppError> {
    state.set_language(&language)
}

#[tauri::command]
pub fn update_models(
    input: ModelSettingsInput,
    state: State<'_, AppState>,
) -> Result<ModelSettings, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    SettingsRepository::new(&context.connection).set_models(&input)
}

#[tauri::command]
pub fn set_launch_minimized(enabled: bool, state: State<'_, AppState>) -> Result<(), AppError> {
    state.set_launch_minimized(enabled)
}

#[tauri::command]
pub fn create_chat_session(
    input: CreateChatSessionInput,
    state: State<'_, AppState>,
) -> Result<ChatSessionDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::create_session(&context.connection, input)
}

#[tauri::command]
pub fn list_chat_sessions(state: State<'_, AppState>) -> Result<Vec<ChatSession>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::list_sessions(&context.connection)
}

#[tauri::command]
pub fn get_chat_session(
    id: String,
    state: State<'_, AppState>,
) -> Result<ChatSessionDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::get_session(&context.connection, &id)
}

#[tauri::command]
pub fn rename_chat_session(
    id: String,
    title: String,
    state: State<'_, AppState>,
) -> Result<ChatSession, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::rename_session(&context.connection, &id, title)
}

#[tauri::command]
pub fn archive_chat_session(id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::archive_session(&context.connection, &id)
}

#[tauri::command]
pub fn list_archived_chat_sessions(
    state: State<'_, AppState>,
) -> Result<Vec<ChatSession>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::list_archived_sessions(&context.connection)
}

#[tauri::command]
pub fn restore_chat_session(
    id: String,
    state: State<'_, AppState>,
) -> Result<ChatSession, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::restore_session(&context.connection, &id)
}

#[tauri::command]
pub fn delete_chat_session(id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::delete_session(&context.connection, &id)
}

#[tauri::command]
pub fn send_chat_message(
    input: SendChatMessageInput,
    state: State<'_, AppState>,
) -> Result<ChatSessionDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::send_message(&context.connection, &state.credentials, input)
}

#[tauri::command]
pub fn regenerate_chat_message(
    session_id: String,
    model: Option<String>,
    research_enabled: Option<bool>,
    state: State<'_, AppState>,
) -> Result<ChatSessionDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::regenerate_last(
        &context.connection,
        &state.credentials,
        &session_id,
        model,
        research_enabled,
    )
}

#[tauri::command]
pub fn add_chat_attachment(
    input: crate::chat::AddChatAttachmentInput,
    state: State<'_, AppState>,
) -> Result<ChatSessionDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    chat::add_attachment(&context.connection, context.paths.root(), input)
}

#[tauri::command]
pub fn list_products(state: State<'_, AppState>) -> Result<Vec<Product>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ProductRepository::new(&context.connection).list()
}

#[tauri::command]
pub fn get_product(id: String, state: State<'_, AppState>) -> Result<Product, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ProductRepository::new(&context.connection).get(&id)
}

#[tauri::command]
pub fn save_product(input: ProductInput, state: State<'_, AppState>) -> Result<Product, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let product = ProductRepository::new(&context.connection).save(input)?;
    context.logger.event("INFO", "product saved");
    Ok(product)
}

#[tauri::command]
pub fn create_social_post(
    input: CreateSocialPostInput,
    state: State<'_, AppState>,
) -> Result<SocialPostDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    SocialPostService::create_draft(&context.connection, input)
}

#[tauri::command]
pub fn get_social_post(
    id: String,
    state: State<'_, AppState>,
) -> Result<SocialPostDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    SocialPostService::get(&context.connection, &id)
}

#[tauri::command]
pub fn list_social_posts(
    state: State<'_, AppState>,
) -> Result<Vec<crate::acquisition::domain::SocialPost>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    SocialPostService::list(&context.connection)
}

#[tauri::command]
pub fn update_social_post(
    input: UpdateSocialPostInput,
    state: State<'_, AppState>,
) -> Result<SocialPostDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    SocialPostService::save_draft(&context.connection, input)
}

#[tauri::command]
pub fn select_social_post_title_variant(
    social_post_id: String,
    variant_id: String,
    state: State<'_, AppState>,
) -> Result<SocialPostDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    SocialPostService::select_title_variant(&context.connection, &social_post_id, &variant_id)
}

#[tauri::command]
pub fn add_social_post_title_variant(
    social_post_id: String,
    content: String,
    state: State<'_, AppState>,
) -> Result<SocialPostDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    SocialPostService::add_title_variant(&context.connection, &social_post_id, &content)
}

#[tauri::command]
pub fn list_acquisition_content_items(
    state: State<'_, AppState>,
) -> Result<Vec<AcquisitionContentItem>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::acquisition::library::list(&context.connection)
}

#[tauri::command]
pub fn list_content_templates(
    state: State<'_, AppState>,
) -> Result<Vec<ContentTemplate>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    templates::list(&context.connection)
}

#[tauri::command]
pub fn save_content_template(
    input: ContentTemplateInput,
    state: State<'_, AppState>,
) -> Result<ContentTemplate, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    templates::save(&context.connection, input)
}

#[tauri::command]
pub fn delete_content_template(id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    templates::delete(&context.connection, &id)
}

#[tauri::command]
pub fn list_template_libraries(
    state: State<'_, AppState>,
) -> Result<Vec<TemplateLibrary>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    templates::list_libraries(&context.connection)
}

#[tauri::command]
pub fn save_template_library(
    input: TemplateLibraryInput,
    state: State<'_, AppState>,
) -> Result<TemplateLibrary, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    templates::save_library(&context.connection, input)
}

#[tauri::command]
pub fn delete_template_library(id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    templates::delete_library(&context.connection, &id)
}

#[tauri::command]
pub fn copy_content_template(
    id: String,
    target_library_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<ContentTemplate, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    templates::copy(&context.connection, &id, target_library_id)
}

#[tauri::command]
pub async fn read_discovery_source(
    input: crate::discovery::search::DiscoveryRequest,
    workflow_id: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<crate::discovery::search::SearchOutput, AppError> {
    use tauri::Emitter;
    let research_available = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        ResearchProviderRegistry::resolve_default_channel(&context.connection)
            .ok()
            .is_some_and(|channel| {
                state
                    .credentials
                    .status_for_channel(&channel.id)
                    .is_ok_and(|s| s.configured)
            })
    };
    tauri::async_runtime::spawn_blocking(move || {
        let mut emit = |stage: &str| {
            let _ = app.emit(
                "research-progress",
                serde_json::json!({"workflowId":workflow_id,"stage":stage}),
            );
        };
        let result = crate::discovery::search::execute(
            &input,
            research_available,
            &mut crate::discovery::active_browser::EdgeSearch::default(),
            &mut emit,
        );
        if result.is_err() {
            emit("failed");
        }
        result
    })
    .await
    .map_err(|_| AppError::new("DISCOVERY_INTERRUPTED", "discoverySearch.interrupted", None))?
}

#[tauri::command]
pub fn resolve_default_ai_channel(
    state: State<'_, AppState>,
) -> Result<serde_json::Value, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let channel = ChannelRepository::new(&context.connection).resolve_default_ai_channel()?;
    let credential = state.credentials.status_for_channel(&channel.id)?;
    Ok(
        serde_json::json!({"channel": channel, "credentialAvailable": credential.configured,
        "capabilities": {"text": channel.capabilities.supports_structured_text,
            "research": channel.capabilities.supports_web_search,
            "image": channel.capabilities.supports_image_generation}}),
    )
}

#[tauri::command]
pub fn create_research_session(
    input: CreateResearchSessionInput,
    workflow_id: Option<String>,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<ResearchSession, AppError> {
    use tauri::Emitter;
    let _ = app.emit(
        "research-progress",
        serde_json::json!({"workflowId":workflow_id,"stage":"understanding_topic"}),
    );
    let outcome = (|| {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        let channel = match input.provider_channel_id {
            Some(id) => ChannelRepository::new(&context.connection).get(&id)?,
            None => ResearchProviderRegistry::resolve_default_channel(&context.connection)?,
        };
        if !state
            .credentials
            .status_for_channel(&channel.id)?
            .configured
        {
            return Err(AppError::new(
                "API_KEY_NOT_CONFIGURED",
                "fresh.missingCredential",
                None,
            ));
        }
        ResearchService::create_session(&context.connection, input.request, Some(channel.id))
    })();
    match &outcome {
        Ok(session) => {
            let _ = app.emit("research-progress", serde_json::json!({"workflowId":workflow_id,"sessionId":session.id,"stage":"planning_queries"}));
        }
        Err(error) => {
            let _ = app.emit("research-progress", serde_json::json!({"workflowId":workflow_id,"stage":"failed","errorCode":error.code}));
        }
    }
    outcome
}

#[tauri::command]
pub fn get_research_session(
    id: String,
    state: State<'_, AppState>,
) -> Result<ResearchSession, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ResearchRepository::new(&context.connection).get_session(&id)
}

#[tauri::command]
pub fn list_research_sessions(
    state: State<'_, AppState>,
) -> Result<Vec<ResearchSession>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ResearchRepository::new(&context.connection).list_sessions()
}

#[tauri::command]
pub fn preview_research_execution(
    session_id: String,
    state: State<'_, AppState>,
) -> Result<ResearchExecutionPreview, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ResearchService::preview_execution(&context.connection, &session_id)
}

#[tauri::command]
pub async fn execute_research(
    input: ExecuteResearchInput,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<ResearchExecutionOutput, AppError> {
    use tauri::Emitter;
    let emit_progress = |stage: &str, detail: &str, discovered: usize| {
        let _ = app.emit(
            "research-progress",
            serde_json::json!({ "sessionId": input.session_id, "stage": stage, "detail": detail, "discovered": discovered }),
        );
    };
    if !input.confirmed_cost {
        return Err(crate::research::engine::research_error(
            "RESEARCH_CONFIRMATION_REQUIRED",
        ));
    }
    let (session, channel, request) = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        let repository = ResearchRepository::new(&context.connection);
        let session = repository.get_session(&input.session_id)?;
        let channel_id = session
            .provider_channel_id
            .as_deref()
            .ok_or_else(|| ResearchProviderRegistry::require_configured().unwrap_err())?;
        let channel = ChannelRepository::new(&context.connection).get(channel_id)?;
        ResearchService::require_execution_confirmation(
            input.confirmed_cost,
            input.confirmed_unverified,
            channel.capabilities.research_capability_status,
        )?;
        crate::research::engine::ResolvedResearchChannel::from_channel(&channel, false)?;
        let request = repository.request(&session.id)?;
        let started = ResearchService::start_session(&context.connection, &session.id)?;
        (started, channel, request)
    };

    let api_key = match state.credentials.channel_secret(&channel.id) {
        Ok(value) => value,
        Err(error) => {
            let guard = state.runtime.lock();
            if let Some(context) = guard.as_ref() {
                let _ =
                    ResearchService::fail_session(&context.connection, &session.id, &error.code);
            }
            return Err(error);
        }
    };
    let engine = match ResponsesWebSearchEngine::new(&channel, api_key, true) {
        Ok(engine) => engine,
        Err(error) => {
            let guard = state.runtime.lock();
            if let Some(context) = guard.as_ref() {
                let _ =
                    ResearchService::fail_session(&context.connection, &session.id, &error.code);
            }
            return Err(error);
        }
    };
    emit_progress("searching", "正在检索来源", 0);
    let response = engine.search(&request).await;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    match response {
        Ok(response) => {
            emit_progress(
                "collecting_sources",
                "正在整理已返回来源",
                response.results.len(),
            );
            emit_progress(
                "deduplicating",
                "正在去重并分析共同角度",
                response.results.len(),
            );
            let outcome =
                ResearchService::complete_execution(&context.connection, &session.id, response);
            if outcome.is_ok() {
                emit_progress(
                    "analysing",
                    "来源摘要已整理",
                    outcome.as_ref().map(|v| v.results.len()).unwrap_or(0),
                );
                emit_progress(
                    "completed",
                    "研究完成",
                    outcome
                        .as_ref()
                        .map(|value| value.results.len())
                        .unwrap_or(0),
                );
            }
            if let Err(ref error) = outcome {
                emit_progress("failed", "研究未完成", 0);
                let error: &AppError = error;
                let _ =
                    ResearchService::fail_session(&context.connection, &session.id, &error.code);
            }
            outcome
        }

        Err(error) => {
            emit_progress("failed", "搜索失败", 0);
            let _ = ResearchService::fail_session(&context.connection, &session.id, &error.code);
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn test_research_channel_live(
    channel_id: String,
    confirmed: bool,
    state: State<'_, AppState>,
) -> Result<ProviderTestResult, AppError> {
    if !confirmed {
        return Err(crate::research::engine::research_error(
            "RESEARCH_CONFIRMATION_REQUIRED",
        ));
    }
    let _test_guard = ResearchTestGuard::acquire(&channel_id)?;
    let channel = channel_by_id(&state, &channel_id)?;
    if !matches!(channel.role, ChannelRole::Text | ChannelRole::Research) {
        return Err(crate::research::engine::research_error(
            "RESEARCH_CAPABILITY_NOT_ENABLED",
        ));
    }
    let engine = state
        .credentials
        .channel_secret(&channel.id)
        .and_then(|credential| ResponsesWebSearchEngine::new(&channel, credential, true));
    let request = ResearchRequest {
        topic: "AI 应用趋势".to_owned(),
        target_platform: crate::acquisition::domain::TargetPlatform::Xiaohongshu,
        time_window: ResearchTimeWindow::Last7Days,
        language: "zh-CN".to_owned(),
        region: "CN".to_owned(),
        max_queries: 1,
        user_intent: None,
    };
    let result = match engine {
        Ok(engine) => engine.search(&request).await,
        Err(error) => Err(error),
    };
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    match result {
        Ok(response) => {
            ChannelRepository::new(&context.connection).record_research_verification(
                &channel.id,
                crate::providers::channel::ResearchCapabilityStatus::Verified,
                Some(200),
                None,
                response.request_id.as_deref(),
            )?;
            Ok(ProviderTestResult {
                success: true,
                message: "Live research test completed".to_owned(),
                output: response.request_id,
            })
        }
        Err(error) => {
            let metadata: serde_json::Value = error
                .diagnostic
                .as_deref()
                .and_then(|value| serde_json::from_str(value).ok())
                .unwrap_or_default();
            ChannelRepository::new(&context.connection).record_research_verification(
                &channel.id,
                crate::providers::channel::ResearchCapabilityStatus::Failed,
                metadata["httpStatus"].as_u64().map(|n| n as u16),
                Some(&error.code),
                metadata["requestId"].as_str(),
            )?;
            Err(error)
        }
    }
}

#[tauri::command]
pub fn get_research_results(
    session_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<ResearchResult>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ResearchRepository::new(&context.connection).list_results(&session_id)
}

#[tauri::command]
pub fn get_research_request(
    session_id: String,
    state: State<'_, AppState>,
) -> Result<ResearchRequest, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ResearchRepository::new(&context.connection).request(&session_id)
}

#[tauri::command]
pub fn preview_research_content(
    input: GenerateResearchContentInput,
    state: State<'_, AppState>,
) -> Result<ResearchContentPreview, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    Ok(content_workflow::preview(&content_workflow::prepare(
        &context.connection,
        input,
    )?))
}

#[tauri::command]
pub async fn generate_research_content(
    input: GenerateResearchContentInput,
    state: State<'_, AppState>,
) -> Result<ResearchContentRecord, AppError> {
    content_workflow::require_confirmation(&input)?;
    let plan = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        content_workflow::prepare(&context.connection, input)?
    };
    let api_key = state.credentials.channel_secret(&plan.channel.id)?;
    let provider = AIProviderRegistry::text(&plan.channel, api_key)?;
    let draft = content_workflow::generate(provider.as_ref(), &plan).await?;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    content_workflow::persist(&context.connection, &plan, draft)
}

#[tauri::command]
pub fn list_research_content(
    session_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<ResearchContentRecord>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    content_workflow::list(&context.connection, &session_id)
}

#[tauri::command]
pub fn save_research_content(
    input: SaveResearchContentInput,
    state: State<'_, AppState>,
) -> Result<ResearchContentRecord, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    content_workflow::save(&context.connection, input)
}

#[tauri::command]
pub fn list_trend_clusters(
    session_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<TrendCluster>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ResearchRepository::new(&context.connection).list_clusters(session_id.as_deref())
}

#[tauri::command]
pub fn dashboard_summary(state: State<'_, AppState>) -> Result<DashboardSummary, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    repositories::dashboard_summary(&context.connection)
}

#[tauri::command]
pub fn get_daily_strategy(state: State<'_, AppState>) -> Result<DailyStrategy, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    DailyPlanRepository::new(&context.connection).strategy()
}

#[tauri::command]
pub fn save_daily_strategy(
    input: DailyStrategy,
    state: State<'_, AppState>,
) -> Result<DailyStrategy, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    DailyPlanRepository::new(&context.connection).save_strategy(&input)
}

#[tauri::command]
pub fn get_today_plan(state: State<'_, AppState>) -> Result<Option<DailyPlan>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    DailyPlanRepository::new(&context.connection).today()
}

#[tauri::command]
pub async fn generate_daily_plan(
    input: GeneratePlanInput,
    state: State<'_, AppState>,
) -> Result<DailyPlan, AppError> {
    let (plan, strategy) = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        let plan = daily_service::generate_plan(&context.connection, input)?;
        let strategy = DailyPlanRepository::new(&context.connection).strategy()?;
        context.logger.event(
            "INFO",
            &format!(
                "daily plan generated id={} count={}",
                plan.id,
                plan.items.len()
            ),
        );
        (plan, strategy)
    };
    let warnings = plan
        .items
        .iter()
        .filter(|item| {
            item.similarity_warning
                && item.generation_status == PlanItemStatus::Planned
                && !item.locked
        })
        .cloned()
        .collect::<Vec<_>>();
    if warnings.is_empty() || !strategy.allow_ai_expansion {
        return Ok(plan);
    }
    let channel = match default_channel(&state, ChannelRole::Text) {
        Ok(value) => value,
        Err(_) => return Ok(plan),
    };
    let secret = match state.credentials.channel_secret(&channel.id) {
        Ok(value) => value,
        Err(_) => return Ok(plan),
    };
    let provider = match AIProviderRegistry::text(&channel, secret) {
        Ok(value) => value,
        Err(_) => return Ok(plan),
    };
    let requested_services = warnings
        .iter()
        .map(|item| item.service_type)
        .collect::<Vec<_>>();
    let recent = plan
        .items
        .iter()
        .map(|item| item.title_seed.clone())
        .collect::<Vec<_>>();
    let expanded = match daily_expansion::request_candidates(
        provider.as_ref(),
        &channel.default_model,
        warnings.len(),
        &requested_services,
        &plan.notes,
        &recent,
    )
    .await
    {
        Ok(value) => value
            .into_iter()
            .map(|mut candidate| {
                candidate.production_readiness = strategy.readiness_for(candidate.service_type);
                candidate.requires_reference_images =
                    candidate.production_readiness == ProductionReadiness::NeedsReference;
                candidate
            })
            .collect::<Vec<_>>(),
        Err(error) => {
            let guard = state.runtime.lock();
            if let Some(context) = guard.as_ref() {
                context.logger.event(
                    "WARN",
                    &format!("daily candidate AI expansion skipped code={}", error.code),
                );
            }
            return Ok(plan);
        }
    };
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let repository = DailyPlanRepository::new(&context.connection);
    repository.upsert_candidate_concepts(&expanded)?;
    let mut remaining = expanded;
    for item in warnings {
        if let Some(index) = remaining
            .iter()
            .position(|candidate| candidate.service_type == item.service_type)
        {
            let candidate = remaining.remove(index);
            let current = repository.get(&plan.id)?;
            if !daily_service::candidate_conflicts_with_plan(&candidate, &current, &item.id) {
                repository.replace_item(&item.id, &candidate)?;
            }
        }
    }
    repository.get(&plan.id)
}

#[tauri::command]
pub fn add_daily_plan_item(
    input: ManualPlanItemInput,
    state: State<'_, AppState>,
) -> Result<DailyPlan, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    daily_service::add_manual_item(&context.connection, input)
}

#[tauri::command]
pub fn update_daily_plan_item(
    input: UpdatePlanItemInput,
    state: State<'_, AppState>,
) -> Result<DailyPlan, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    daily_service::update_item(&context.connection, input)
}

#[tauri::command]
pub fn delete_daily_plan_item(
    id: String,
    state: State<'_, AppState>,
) -> Result<DailyPlan, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    DailyPlanRepository::new(&context.connection).delete_item(&id)
}

#[tauri::command]
pub fn replace_daily_plan_item(
    id: String,
    state: State<'_, AppState>,
) -> Result<DailyPlan, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    daily_service::replace_item(&context.connection, &id)
}

#[tauri::command]
pub fn move_daily_plan_item(
    id: String,
    direction: i8,
    state: State<'_, AppState>,
) -> Result<DailyPlan, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    DailyPlanRepository::new(&context.connection).move_item(&id, direction)
}

#[tauri::command]
pub fn preview_daily_batch(
    input: BatchProductionInput,
    state: State<'_, AppState>,
) -> Result<BatchProductionPreview, AppError> {
    let (items, strategy, text_channel, image_channel) = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        let repository = DailyPlanRepository::new(&context.connection);
        let plan = repository.get(&input.plan_id)?;
        let selected = selected_plan_items(plan.items, &input.item_ids)?;
        let channels = ChannelRepository::new(&context.connection);
        (
            selected,
            repository.strategy()?,
            channels.default_for_role(ChannelRole::Text).ok(),
            channels.default_for_role(ChannelRole::Image).ok(),
        )
    };
    let text_configured = text_channel.as_ref().is_some_and(|channel| {
        state
            .credentials
            .status_for_channel(&channel.id)
            .is_ok_and(|status| status.configured)
    });
    let image_configured = image_channel.as_ref().is_some_and(|channel| {
        state
            .credentials
            .status_for_channel(&channel.id)
            .is_ok_and(|status| status.configured)
    });
    Ok(daily_service::batch_preview(
        &items,
        &strategy,
        text_channel.map(|channel| channel.display_name),
        image_channel.map(|channel| channel.display_name),
        text_configured,
        image_configured,
    ))
}

#[tauri::command]
pub async fn execute_daily_batch(
    input: BatchProductionInput,
    state: State<'_, AppState>,
) -> Result<BatchProductionResult, AppError> {
    daily_service::require_batch_confirmation(input.confirmed)?;
    let _batch_guard = DailyBatchGuard::acquire()?;
    let (items, strategy, text_channel) = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        let repository = DailyPlanRepository::new(&context.connection);
        let plan = repository.get(&input.plan_id)?;
        (
            selected_plan_items(plan.items, &input.item_ids)?,
            repository.strategy()?,
            ChannelRepository::new(&context.connection).default_for_role(ChannelRole::Text)?,
        )
    };
    let text_secret = state.credentials.channel_secret(&text_channel.id)?;
    let text_provider = AIProviderRegistry::text(&text_channel, text_secret)?;
    let image_channel = if strategy.auto_generate_images {
        Some(default_channel(&state, ChannelRole::Image)?)
    } else {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        ChannelRepository::new(&context.connection)
            .default_for_role(ChannelRole::Image)
            .ok()
    };
    let image_provider = match (&image_channel, strategy.auto_generate_images) {
        (Some(channel), true) => Some(AIProviderRegistry::image(
            channel,
            state.credentials.channel_secret(&channel.id)?,
        )?),
        _ => None,
    };
    let mut results = Vec::with_capacity(items.len());
    for item in items {
        if matches!(
            item.production_readiness,
            ProductionReadiness::ManualOnly | ProductionReadiness::Blocked
        ) {
            let guard = state.runtime.lock();
            let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
            DailyPlanRepository::new(&context.connection)
                .mark_status(&item.id, PlanItemStatus::Skipped)?;
            results.push(BatchItemResult {
                item_id: item.id,
                status: "skipped".to_owned(),
                product_id: None,
                image_status: None,
                error_code: None,
                error_message: None,
            });
            continue;
        }
        let result = produce_daily_item(
            &state,
            &item,
            &text_channel,
            text_provider.as_ref(),
            image_channel.as_ref(),
            image_provider.as_deref(),
            strategy.auto_generate_images,
        )
        .await;
        results.push(match result {
            Ok(result) => result,
            Err(error) => {
                let guard = state.runtime.lock();
                let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
                DailyPlanRepository::new(&context.connection).mark_failed(&item.id, &error)?;
                BatchItemResult {
                    item_id: item.id,
                    status: "failed".to_owned(),
                    product_id: None,
                    image_status: None,
                    error_code: Some(error.code),
                    error_message: error.detail,
                }
            }
        });
    }
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let repository = DailyPlanRepository::new(&context.connection);
    repository.refresh_plan_status(&input.plan_id)?;
    let plan = repository.get(&input.plan_id)?;
    context.logger.event(
        "INFO",
        &format!(
            "daily batch finished plan_id={} items={}",
            plan.id,
            results.len()
        ),
    );
    Ok(BatchProductionResult {
        plan,
        items: results,
    })
}

#[tauri::command]
pub fn list_publish_queue(state: State<'_, AppState>) -> Result<Vec<PublishQueueItem>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    DailyPlanRepository::new(&context.connection).list_publish_queue()
}

#[tauri::command]
pub fn list_assets(state: State<'_, AppState>) -> Result<Vec<Asset>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    repositories::list_assets(&context.connection)
}

#[tauri::command]
pub fn read_asset_preview(
    asset_id: String,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let (local_path, mime_type): (String, String) = context
        .connection
        .query_row(
            "SELECT local_path, mime_type FROM assets WHERE id = ?1 AND asset_type = 'image'",
            params![asset_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )
        .map_err(|error| match error {
            rusqlite::Error::QueryReturnedNoRows => {
                AppError::new("ASSET_NOT_FOUND", "m3.errors.assetNotFound", None)
            }
            other => other.into(),
        })?;
    if !matches!(
        mime_type.as_str(),
        "image/png" | "image/jpeg" | "image/webp"
    ) {
        return Err(AppError::new(
            "ASSET_TYPE_UNSUPPORTED",
            "errors.assetTypeUnsupported",
            None,
        ));
    }
    let root = context.paths.root().canonicalize()?;
    let path = PathBuf::from(local_path).canonicalize()?;
    if !path.starts_with(root) {
        return Err(AppError::new(
            "ASSET_PATH_INVALID",
            "m3.errors.assetPathInvalid",
            None,
        ));
    }
    let metadata = path.metadata()?;
    if metadata.len() > 20 * 1024 * 1024 {
        return Err(AppError::new(
            "ASSET_PREVIEW_TOO_LARGE",
            "m3.errors.assetPreviewTooLarge",
            None,
        ));
    }
    Ok(format!(
        "data:{mime_type};base64,{}",
        STANDARD.encode(fs::read(path)?)
    ))
}

#[tauri::command]
pub fn import_assets(
    sources: Vec<String>,
    state: State<'_, AppState>,
) -> Result<Vec<Asset>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let imported = assets::import_files(&context.connection, &context.paths, sources)?;
    context.logger.event("INFO", "assets imported");
    Ok(imported)
}

#[tauri::command]
pub fn create_backup(state: State<'_, AppState>) -> Result<String, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let path = storage::create_database_backup(&context.connection, &context.paths.backups())?;
    context.logger.event("INFO", "database backup created");
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn create_metric_snapshot(
    input: CreateMetricSnapshotInput,
    state: State<'_, AppState>,
) -> Result<PublishedMetricSnapshot, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let snapshot = performance_service::create_manual_snapshot(&context.connection, input)?;
    context
        .logger
        .event("INFO", "manual performance snapshot created");
    Ok(snapshot)
}

#[tauri::command]
pub fn list_metric_snapshots(
    product_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<PublishedMetricSnapshot>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    PerformanceRepository::new(&context.connection).list_snapshots(&product_id)
}

#[tauri::command]
pub fn get_performance_dashboard(
    window: AnalyticsWindow,
    score_goal: ScoreGoal,
    state: State<'_, AppState>,
) -> Result<PerformanceDashboard, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    performance_service::dashboard(&context.connection, window, score_goal)
}

#[tauri::command]
pub fn sync_xianyu_metrics(
    input: SyncMetricsInput,
    state: State<'_, AppState>,
) -> Result<Vec<SyncMetricItemResult>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let results =
        performance_service::sync_metrics(&context.connection, &state.browser, input.product_ids)?;
    context.logger.event(
        "INFO",
        &format!(
            "read-only metrics sync completed items={} successes={}",
            results.len(),
            results
                .iter()
                .filter(|item| item.status == "success")
                .count()
        ),
    );
    Ok(results)
}

#[tauri::command]
pub fn apply_performance_recommendation(
    input: ApplyRecommendationInput,
    state: State<'_, AppState>,
) -> Result<PerformanceRecommendation, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    performance_service::apply_recommendation(&context.connection, input)
}

#[tauri::command]
pub fn dismiss_performance_recommendation(
    id: String,
    state: State<'_, AppState>,
) -> Result<PerformanceRecommendation, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    performance_service::dismiss_recommendation(&context.connection, &id)
}

#[tauri::command]
pub fn export_performance_csv(state: State<'_, AppState>) -> Result<MetricsExportResult, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let result = performance_service::export_csv(&context.connection, &context.paths)?;
    context
        .logger
        .event("INFO", "performance metrics CSV exported");
    Ok(result)
}

#[tauri::command]
pub fn migrate_data_root(
    destination: String,
    state: State<'_, AppState>,
) -> Result<MigrationResult, AppError> {
    state.migrate_data_root(PathBuf::from(destination.trim()).as_path())
}

#[tauri::command]
pub fn preview_template_storage(
    destination: String,
    state: State<'_, AppState>,
) -> Result<TemplateStoragePreview, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let source = SettingsRepository::new(&context.connection)
        .template_storage_path()?
        .map(PathBuf::from)
        .unwrap_or_else(|| context.paths.templates());
    storage::preview_template_directory(&source, PathBuf::from(destination.trim()).as_path())
}

#[tauri::command]
pub fn migrate_template_storage(
    destination: String,
    state: State<'_, AppState>,
) -> Result<TemplateStoragePreview, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let source = SettingsRepository::new(&context.connection)
        .template_storage_path()?
        .map(PathBuf::from)
        .unwrap_or_else(|| context.paths.templates());
    let destination_path = PathBuf::from(destination.trim());
    let result = storage::migrate_template_directory(&source, &destination_path)?;
    let previous_path = source.to_string_lossy().into_owned();
    let settings = SettingsRepository::new(&context.connection);
    settings.set("template_storage_previous_path", &previous_path)?;
    if let Err(error) =
        settings.set_template_storage_path(destination_path.to_string_lossy().as_ref())
    {
        let _ = fs::remove_dir_all(&destination_path);
        return Err(error);
    }
    Ok(result)
}

#[tauri::command]
pub fn rollback_template_storage(state: State<'_, AppState>) -> Result<String, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let settings = SettingsRepository::new(&context.connection);
    let previous = settings
        .get("template_storage_previous_path")?
        .ok_or_else(|| AppError::new("NOT_FOUND", "errors.templateNotFound", None))?;
    if !PathBuf::from(&previous).exists() {
        return Err(AppError::new("NOT_FOUND", "errors.templateNotFound", None));
    }
    settings.set_template_storage_path(&previous)?;
    Ok(previous)
}

#[tauri::command]
pub fn get_template_storage_path(state: State<'_, AppState>) -> Result<String, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    Ok(SettingsRepository::new(&context.connection)
        .template_storage_path()?
        .unwrap_or_else(|| context.paths.templates().to_string_lossy().into_owned()))
}

#[tauri::command]
pub fn credential_status(state: State<'_, AppState>) -> Result<CredentialStatus, AppError> {
    let channel = default_channel(&state, ChannelRole::Text)?;
    state.credentials.status_for_channel(&channel.id)
}

#[tauri::command]
pub fn save_openai_key(
    api_key: String,
    state: State<'_, AppState>,
) -> Result<CredentialStatus, AppError> {
    state.credentials.save_openai_key(&api_key)
}

#[tauri::command]
pub fn delete_openai_key(state: State<'_, AppState>) -> Result<CredentialStatus, AppError> {
    state.credentials.delete_openai_key()
}

#[tauri::command]
pub fn list_provider_channels(
    state: State<'_, AppState>,
) -> Result<Vec<ProviderChannel>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ChannelRepository::new(&context.connection).list()
}

#[tauri::command]
pub fn list_provider_channel_templates() -> Vec<ProviderChannelTemplate> {
    channel_templates()
}

#[tauri::command]
pub fn create_provider_channel_from_template(
    template_id: String,
    state: State<'_, AppState>,
) -> Result<ProviderChannel, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ChannelRepository::new(&context.connection).create_from_template(&template_id)
}

#[tauri::command]
pub fn copy_provider_channel_as_custom(
    channel_id: String,
    state: State<'_, AppState>,
) -> Result<ProviderChannel, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ChannelRepository::new(&context.connection).copy_as_custom(&channel_id)
}

#[tauri::command]
pub fn save_provider_channel(
    input: ProviderChannelInput,
    state: State<'_, AppState>,
) -> Result<ProviderChannel, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let _test_guard = input
        .id
        .as_deref()
        .map(ResearchTestGuard::acquire)
        .transpose()?;
    ChannelRepository::new(&context.connection).save(input)
}

#[tauri::command]
pub fn set_default_provider_channel(
    id: String,
    state: State<'_, AppState>,
) -> Result<ProviderChannel, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ChannelRepository::new(&context.connection).set_default(&id)
}

#[tauri::command]
pub fn delete_provider_channel(
    id: String,
    delete_credential: bool,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        let _test_guard = ResearchTestGuard::acquire(&id)?;
        ChannelRepository::new(&context.connection).delete(&id)?;
    }
    if delete_credential {
        state.credentials.delete_channel_secret(&id)?;
    }
    Ok(())
}

#[tauri::command]
pub fn provider_credential_status(
    channel_id: String,
    state: State<'_, AppState>,
) -> Result<CredentialStatus, AppError> {
    channel_by_id(&state, &channel_id)?;
    state.credentials.status_for_channel(&channel_id)
}

#[tauri::command]
pub fn save_provider_credential(
    channel_id: String,
    api_key: String,
    state: State<'_, AppState>,
) -> Result<CredentialStatus, AppError> {
    if api_key.trim().is_empty() {
        return state.credentials.status_for_channel(&channel_id);
    }
    let _test_guard = ResearchTestGuard::acquire(&channel_id)?;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ChannelRepository::new(&context.connection).invalidate_research_verification(&channel_id)?;
    state.credentials.save_channel_secret(&channel_id, &api_key)
}

#[tauri::command]
pub fn delete_provider_credential(
    channel_id: String,
    state: State<'_, AppState>,
) -> Result<CredentialStatus, AppError> {
    let _test_guard = ResearchTestGuard::acquire(&channel_id)?;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ChannelRepository::new(&context.connection).invalidate_research_verification(&channel_id)?;
    state.credentials.delete_channel_secret(&channel_id)
}

#[tauri::command]
pub async fn test_provider_channel(
    channel_id: String,
    state: State<'_, AppState>,
) -> Result<ProviderTestResult, AppError> {
    let channel = channel_by_id(&state, &channel_id)?;
    match channel.role {
        ChannelRole::Text => {
            let api_key = state.credentials.channel_secret(&channel.id)?;
            let result = AIProviderRegistry::text(&channel, api_key)?
                .test_connection()
                .await;
            let guard = state.runtime.lock();
            let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
            let repository = ChannelRepository::new(&context.connection);
            match &result {
                Ok(value) if value.success => {
                    repository.record_runtime_success(&channel.id, "connection", None, None)?
                }
                Ok(_) => repository.record_runtime_failure(
                    &channel.id,
                    "connection",
                    None,
                    "CONNECTION_TEST_FAILED",
                    None,
                )?,
                Err(error) => repository.record_runtime_failure(
                    &channel.id,
                    "connection",
                    error.http_status,
                    &error.code,
                    error.request_id.as_deref(),
                )?,
            }
            result
        }
        ChannelRole::Image => AIProviderRegistry::validate_image_configuration(
            &channel,
            state
                .credentials
                .status_for_channel(&channel.id)?
                .configured,
        ),
        ChannelRole::Research => AIProviderRegistry::validate_research_configuration(
            &channel,
            state
                .credentials
                .status_for_channel(&channel.id)?
                .configured,
        ),
    }
}

#[tauri::command]
pub async fn test_openai_connection(
    state: State<'_, AppState>,
) -> Result<ProviderTestResult, AppError> {
    let channel = default_channel(&state, ChannelRole::Text)?;
    let api_key = state.credentials.channel_secret(&channel.id)?;
    AIProviderRegistry::text(&channel, api_key)?
        .test_connection()
        .await
}

#[tauri::command]
pub async fn test_text_generation(
    prompt: String,
    state: State<'_, AppState>,
) -> Result<ProviderTestResult, AppError> {
    let channel = default_channel(&state, ChannelRole::Text)?;
    let api_key = state.credentials.channel_secret(&channel.id)?;
    let result = AIProviderRegistry::text(&channel, api_key)?
        .test_text(&prompt)
        .await;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let repository = ChannelRepository::new(&context.connection);
    match &result {
        Ok(value) if value.success => {
            repository.record_runtime_success(&channel.id, "text", None, None)?
        }
        Ok(_) => repository.record_runtime_failure(
            &channel.id,
            "text",
            None,
            "TEXT_TEST_FAILED",
            None,
        )?,
        Err(error) => repository.record_runtime_failure(
            &channel.id,
            "text",
            error.http_status,
            &error.code,
            error.request_id.as_deref(),
        )?,
    }
    result
}

#[tauri::command]
pub async fn test_image_configuration(
    state: State<'_, AppState>,
) -> Result<ProviderTestResult, AppError> {
    let channel = default_channel(&state, ChannelRole::Image)?;
    AIProviderRegistry::validate_image_configuration(
        &channel,
        state
            .credentials
            .status_for_channel(&channel.id)?
            .configured,
    )
}

#[tauri::command]
pub async fn test_image_generation(
    channel_id: String,
    state: State<'_, AppState>,
) -> Result<ProviderTestResult, AppError> {
    let channel = channel_by_id(&state, &channel_id)?;
    let api_key = state.credentials.channel_secret(&channel.id)?;
    let provider = AIProviderRegistry::image(&channel, api_key)?;
    let result = AIProviderRegistry::test_image_generation(provider.as_ref(), &channel).await;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let endpoint = channel
        .image_generation_path
        .as_deref()
        .unwrap_or("missing");
    match result {
        Ok(result) => {
            let metadata = result
                .output
                .as_deref()
                .and_then(|value| serde_json::from_str::<serde_json::Value>(value).ok())
                .unwrap_or_default();
            let http_status = metadata
                .get("httpStatus")
                .and_then(serde_json::Value::as_u64)
                .map(|value| value as u16)
                .or(Some(200));
            let request_id = metadata
                .get("requestId")
                .and_then(serde_json::Value::as_str);
            let repository = ChannelRepository::new(&context.connection);
            repository.record_runtime_success(&channel.id, "direct", http_status, request_id)?;
            repository.record_image_verification(
                &channel.id,
                true,
                "direct",
                http_status,
                None,
                request_id,
            )?;
            context.logger.event(
                "INFO",
                &format!(
                    "real image test completed channel={} role=image base_url={} endpoint={} model={} response={}",
                    channel.id,
                    channel.base_url,
                    endpoint,
                    channel.default_model,
                    result.output.as_deref().unwrap_or("unavailable")
                ),
            );
            Ok(result)
        }
        Err(error) => {
            let repository = ChannelRepository::new(&context.connection);
            repository.record_runtime_failure(
                &channel.id,
                "direct",
                error.http_status,
                &error.code,
                error.request_id.as_deref(),
            )?;
            repository.record_image_verification(
                &channel.id,
                false,
                "direct",
                error.http_status,
                Some(&error.code),
                error.request_id.as_deref(),
            )?;
            context.logger.event(
                "ERROR",
                &format!(
                    "real image test failed channel={} role=image base_url={} endpoint={} model={} code={} diagnostic={}",
                    channel.id,
                    channel.base_url,
                    endpoint,
                    channel.default_model,
                    error.code,
                    error.diagnostic.as_deref().unwrap_or("unavailable")
                ),
            );
            Err(error)
        }
    }
}

#[tauri::command]
pub fn mvp_status(
    state: State<'_, AppState>,
) -> Result<Option<crate::mvp::ConfigStatus>, AppError> {
    if !crate::app_mode::current().personal() {
        return Ok(None);
    }
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::mvp::status(&context.connection, &state.credentials)
}

#[tauri::command]
pub fn mvp_save_config(
    input: crate::mvp::ConfigInput,
    state: State<'_, AppState>,
) -> Result<crate::mvp::ConfigStatus, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::mvp::save_config(&context.connection, &state.credentials, input)
}

#[tauri::command]
pub async fn mvp_test_text(
    confirmed: bool,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    if !confirmed {
        return Err(AppError::invalid_input("请先确认可能产生的调用费用"));
    }
    let (channel, secret) = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        let channel = ChannelRepository::new(&context.connection).resolve_default_ai_channel()?;
        let secret = state.credentials.channel_secret(&channel.id)?;
        (channel, secret)
    };
    let result = crate::mvp::text_provider(&channel, secret)?
        .test_text("请仅回复：连接测试成功")
        .await;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let message = match &result {
        Ok(value)
            if value.success && value.output.as_ref().is_some_and(|s| !s.trim().is_empty()) =>
        {
            "成功"
        }
        _ => "失败",
    };
    SettingsRepository::new(&context.connection).set(
        "mvp_last_text_test",
        &format!("{} · {}", message, chrono::Utc::now().to_rfc3339()),
    )?;
    let response = result?;
    response
        .output
        .filter(|s| response.success && !s.trim().is_empty())
        .ok_or_else(|| AppError::new("INVALID_GENERATION_OUTPUT", "mvp.invalidOutput", None))
}

#[tauri::command]
pub async fn mvp_generate(
    mut input: crate::mvp::GenerateInput,
    managed: Option<bool>,
    image_references: Option<Vec<crate::mvp_library::workflow::ImageReference>>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::mvp::MvpDraft>, AppError> {
    if managed == Some(true) {
        crate::mvp::validate(&input)?;
        let (references, image_context) = {
            let guard = state.runtime.lock();
            let c = guard.as_ref().ok_or_else(AppError::runtime_required)?;
            let references = input.reference_context.as_ref()
                .map(|value| crate::mvp::references::resolve(&c.connection, value))
                .transpose()?;
            let image_context = image_references.as_ref().filter(|items| !items.is_empty())
                .map(|items| crate::mvp_library::workflow::reference_information(&c.connection, items))
                .transpose()?;
            (references, image_context)
        };
        let prompt = if references.is_some() || image_context.is_some() {
            serde_json::json!({"topic":input.topic.trim(),"referenceText":references,"imageReferences":image_context}).to_string()
        } else {
            input.topic.trim().to_owned()
        };
        let result=crate::billing::client::managed_execute("copywriting",&uuid::Uuid::new_v4().to_string(),serde_json::json!({"origin":"workbench","prompt":prompt,"count":input.count,"platform":input.platform,"style":input.style})).await?;
        return crate::mvp::parse_posts(&result, &input);
    }
    crate::app_mode::require_personal()?;
    let (channel, secret, image_context) = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        if let Some(value) = &input.reference_context {
            if !input.confirmed {
                return Err(AppError::invalid_input("请先确认文本调用费用"));
            }
            input.reference_context =
                Some(crate::mvp::references::resolve(&context.connection, value)?);
        }
        let channel = ChannelRepository::new(&context.connection).resolve_default_ai_channel()?;
        let secret = state.credentials.channel_secret(&channel.id)?;
        let image_context = if let Some(refs) = image_references.filter(|r| !r.is_empty()) {
            if !input.confirmed {
                return Err(AppError::invalid_input("请先确认文本调用费用"));
            }
            Some(crate::mvp_library::workflow::reference_information(
                &context.connection,
                &refs,
            )?)
        } else {
            None
        };
        (channel, secret, image_context)
    };
    let _request = crate::mvp::GenerationGuard::acquire(&channel.id)?;
    let started = std::time::Instant::now();
    let platform = input.platform.clone();
    let result = crate::mvp::generate_with_images(channel, secret, input, image_context).await;
    let outcome = match &result {
        Ok(_) => "success",
        Err(error) => error.code.as_str(),
    };
    if let Some(context) = state.runtime.lock().as_ref() {
        context.logger.event(
            "INFO",
            &format!(
                "mvp text generation platform={platform} outcome={outcome} elapsed_ms={}",
                started.elapsed().as_millis()
            ),
        );
    }
    result
}

#[tauri::command]
pub fn mvp_list_drafts(state: State<'_, AppState>) -> Result<Vec<crate::mvp::MvpDraft>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::mvp::list(&context.connection)
}

#[tauri::command]
pub fn mvp_save_draft(
    input: crate::mvp::DraftInput,
    image_ids: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> Result<crate::mvp::MvpDraft, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::mvp_library::workflow::save_with_images(&context.connection, input, image_ids)
}

#[tauri::command]
pub fn mvp_delete_draft(id: String, state: State<'_, AppState>) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::mvp::delete(&context.connection, &id)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MvpDiscoveryResult {
    run_id: String,
    output: crate::discovery::search::SearchOutput,
}

static MVP_SEARCH_RUNNING: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub async fn mvp_search_discovery(
    input: crate::discovery::search::DiscoveryRequest,
    workflow_id: String,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<MvpDiscoveryResult, AppError> {
    use tauri::Emitter;
    input.validate()?;
    // The UI cannot use this command to invoke a paid API or change platforms.
    if input.source != crate::discovery::search::Source::Auto || input.category != "all" {
        return Err(AppError::invalid_input("请选择自动只读搜索"));
    }
    if MVP_SEARCH_RUNNING
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(AppError::new(
            "DISCOVERY_BUSY",
            "discoverySearch.busy",
            None,
        ));
    }
    struct Running;
    impl Drop for Running {
        fn drop(&mut self) {
            MVP_SEARCH_RUNNING.store(false, Ordering::SeqCst);
        }
    }
    let log_dir = {
        let guard = state.runtime.lock();
        guard
            .as_ref()
            .ok_or_else(AppError::runtime_required)?
            .paths
            .logs()
    };
    let request = input.clone();
    let originating_log_dir = log_dir.clone();
    let output = tauri::async_runtime::spawn_blocking(move || {
        let _running = Running;
        let mut emit = |stage: &str| {
            let _ = app.emit(
                "research-progress",
                serde_json::json!({"workflowId":workflow_id,"stage":stage}),
            );
        };
        let mut browser = crate::discovery::active_browser::EdgeSearch::default();
        let result = crate::discovery::search::execute_with_time_policy(
            &request,
            false,
            &mut browser,
            &mut emit,
            true,
        );
        if let Ok(logger) = crate::logging::AppLogger::new(log_dir) {
            let details = match &result {
                Ok(output) => output.diagnostics.clone(),
                Err(e) => serde_json::json!({"errorCode":e.code,"browser":browser.diagnostics}),
            };
            logger.event("INFO", &format!("discovery_diagnostic {}", serde_json::json!({"topic":request.topic,"timeWindow":request.time_window,"details":details})));
        }
        if result.is_err() {
            emit("failed");
        }
        result
    })
    .await
    .map_err(|_| AppError::new("DISCOVERY_INTERRUPTED", "discoverySearch.interrupted", None))??;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    if context.paths.logs() != originating_log_dir {
        return Err(AppError::new(
            "BILLING_IDENTITY_CHANGED",
            "errors.unknown",
            Some("账户已切换，未将旧采集结果保存到新账户".into()),
        ));
    }
    let run_id = crate::mvp_discovery::save_run(
        &context.connection,
        &input.topic,
        input.platform.as_str(),
        input.time_window.as_str(),
        &output,
    )?;
    Ok(MvpDiscoveryResult { run_id, output })
}

#[tauri::command]
pub fn mvp_save_discovery_selection(
    run_id: String,
    post_indices: Vec<usize>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::mvp_discovery::SavedDiscoveryPost>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::mvp_discovery::save_selection(&context.connection, &run_id, &post_indices)
}

#[tauri::command]
pub fn mvp_list_discovery_selections(
    state: State<'_, AppState>,
) -> Result<Vec<crate::mvp_discovery::SavedDiscoveryPost>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::mvp_discovery::list_selections(&context.connection)
}

#[tauri::command]
pub async fn mvp_read_discovery_body(
    id: String,
    state: State<'_, AppState>,
) -> Result<serde_json::Value, AppError> {
    let url = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        crate::mvp_discovery::selection(&context.connection, &id)?
            .post
            .url
            .ok_or_else(|| AppError::invalid_input("暂无原文链接"))?
    };
    let visible = tauri::async_runtime::spawn_blocking(move || {
        crate::discovery::active_browser::read_note(&url)
    })
    .await
    .map_err(|_| AppError::invalid_input("正文读取已中断"))??;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let original = crate::mvp_discovery::selection(&context.connection, &id)?;
    let body = visible["body"].as_str().unwrap_or("").trim();
    let body_read = visible["state"] == "visible"
        && !body.is_empty()
        && body != visible["title"].as_str().unwrap_or("").trim()
        && body != original.post.title;
    let selection = crate::mvp_discovery::enrich(&context.connection, &id, &visible)?;
    Ok(serde_json::json!({"selection":selection,"bodyRead":body_read}))
}

#[tauri::command]
pub fn mvp_open_discovery_url(app: tauri::AppHandle, url: String) -> Result<(), AppError> {
    use tauri_plugin_opener::OpenerExt;
    let url = crate::mvp_discovery::validated_post_url(&url)?;
    app.opener()
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| AppError::invalid_input("无法打开系统浏览器，请复制链接后手动打开"))
}

#[tauri::command]
pub fn mvp_delete_discovery_selection(
    id: String,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::mvp_discovery::delete_selection(&context.connection, &id)
}

#[tauri::command]
pub fn mvp_data_directory(state: State<'_, AppState>) -> Result<String, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    Ok(context.paths.root().to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn generate_product_content(
    input: ProductGenerationInput,
    state: State<'_, AppState>,
) -> Result<GenerationDetail, AppError> {
    let channel = default_channel(&state, ChannelRole::Text)?;
    let model = match input.model_mode {
        ModelMode::Standard => channel.default_model.clone(),
        ModelMode::Advanced => channel
            .config
            .advanced_model
            .clone()
            .unwrap_or_else(|| channel.default_model.clone()),
    };
    let api_key = state.credentials.channel_secret(&channel.id)?;
    let provider = AIProviderRegistry::text(&channel, api_key)?;
    let plan = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        service::prepare_generation(&context.connection, input, &model, &channel)?
    };
    let started = Instant::now();
    let result = service::request_package(provider.as_ref(), &plan).await;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    match result {
        Ok(generated) => {
            let detail = service::complete_generation(&context.connection, &plan, &generated)?;
            context.logger.event(
                "INFO",
                &format!(
                    "ai generation completed id={} model={} service_type={} duration_ms={} input_tokens={} output_tokens={}",
                    detail.id,
                    detail.model,
                    detail.service_type.as_str(),
                    started.elapsed().as_millis(),
                    detail.usage.input_tokens.unwrap_or_default(),
                    detail.usage.output_tokens.unwrap_or_default()
                ),
            );
            Ok(detail)
        }
        Err(error) => {
            service::fail_generation(&context.connection, &plan.id, &error)?;
            context.logger.event(
                "ERROR",
                &format!(
                    "ai generation failed id={} model={} service_type={} duration_ms={} code={}",
                    plan.id,
                    model,
                    plan.input.service_type.as_str(),
                    started.elapsed().as_millis(),
                    error.code
                ),
            );
            Err(error)
        }
    }
}

#[tauri::command]
pub async fn generate_image(
    input: ImageGenerationInput,
    state: State<'_, AppState>,
) -> Result<ImageGenerationRecord, AppError> {
    let channel = match input.provider_channel_id.as_deref() {
        Some(id) => channel_by_id(&state, id)?,
        None => default_channel(&state, ChannelRole::Image)?,
    };
    let api_key = state.credentials.channel_secret(&channel.id)?;
    let provider = AIProviderRegistry::image(&channel, api_key)?;
    let plan = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        image_service::prepare_generation(&context.connection, input, &channel)?
    };
    let started = Instant::now();
    let result = image_service::request_images(provider.as_ref(), &plan).await;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    record_image_runtime(
        &context.connection,
        &channel,
        plan.input.route_policy,
        &result,
    )?;
    match result.and_then(|provider_result| {
        image_service::persist_images(&context.connection, &context.paths, &plan, &provider_result)
    }) {
        Ok(record) => {
            context.logger.event(
                "INFO",
                &format!(
                    "image generation completed id={} channel={} model={} count={} duration_ms={}",
                    record.id,
                    channel.id,
                    record.model,
                    record.assets.len(),
                    started.elapsed().as_millis()
                ),
            );
            Ok(record)
        }
        Err(error) => {
            image_service::fail_generation(&context.connection, &plan.id, &error)?;
            context.logger.event(
                "ERROR",
                &format!(
                    "image generation failed id={} channel={} model={} duration_ms={} code={}",
                    plan.id,
                    channel.id,
                    plan.request.model,
                    started.elapsed().as_millis(),
                    error.code
                ),
            );
            Err(error)
        }
    }
}

#[tauri::command]
pub fn list_image_generations(
    state: State<'_, AppState>,
) -> Result<Vec<ImageGenerationRecord>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ImageGenerationRepository::new(&context.connection).list(50)
}

#[tauri::command]
pub fn get_image_generation(
    id: String,
    state: State<'_, AppState>,
) -> Result<ImageGenerationRecord, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ImageGenerationRepository::new(&context.connection).get(&id)
}

#[tauri::command]
pub fn list_ai_generations(state: State<'_, AppState>) -> Result<Vec<GenerationSummary>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::ai::repository::GenerationRepository::new(&context.connection).list(50)
}

#[tauri::command]
pub fn get_ai_generation(
    id: String,
    state: State<'_, AppState>,
) -> Result<GenerationDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::ai::repository::GenerationRepository::new(&context.connection).get(&id)
}

#[tauri::command]
pub fn save_ai_generation_product(
    input: SaveGenerationProductInput,
    state: State<'_, AppState>,
) -> Result<ProductDetail, AppError> {
    let mut guard = state.runtime.lock();
    let context = guard.as_mut().ok_or_else(AppError::runtime_required)?;
    let detail = save_generation_product(&mut context.connection, input)?;
    context.logger.event(
        "INFO",
        &format!("ai generation saved product_id={}", detail.product.id),
    );
    Ok(detail)
}

#[tauri::command]
pub fn get_product_detail(
    id: String,
    state: State<'_, AppState>,
) -> Result<ProductDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    load_product_detail(&context.connection, &id)
}

#[tauri::command]
pub async fn prepare_product_image_plan(
    input: ProductImagePlanInput,
    state: State<'_, AppState>,
) -> Result<ProductImagePlan, AppError> {
    input.validate()?;
    let channel = match input.provider_channel_id.as_deref() {
        Some(id) => channel_by_id(&state, id)?,
        None => default_channel(&state, ChannelRole::Image)?,
    };
    AIProviderRegistry::validate_image_configuration(
        &channel,
        state
            .credentials
            .status_for_channel(&channel.id)?
            .configured,
    )?;
    let source = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        ProductImageRepository::new(&context.connection).load_source(&input.product_id)?
    };
    let plan = ImagePromptCompilerService::compile_template(&source, &input, &channel)?;
    if input.prompt_mode == PromptCompilationMode::Template {
        return Ok(plan);
    }
    if !input.confirm_text_cost {
        return Err(AppError::new(
            "TEXT_COST_CONFIRMATION_REQUIRED",
            "m3d.errors.textCostConfirmationRequired",
            None,
        ));
    }
    let text_channel = default_channel(&state, ChannelRole::Text)?;
    let api_key = state.credentials.channel_secret(&text_channel.id)?;
    let provider = AIProviderRegistry::text(&text_channel, api_key)?;
    ImagePromptCompilerService::optimize_with_provider(
        provider.as_ref(),
        &text_channel.default_model,
        plan,
    )
    .await
}

#[tauri::command]
pub async fn execute_product_image_plan(
    input: ExecuteProductImagePlanInput,
    state: State<'_, AppState>,
) -> Result<ProductImageSetRecord, AppError> {
    if input.route_policy == crate::image_generation::domain::ImageRoutePolicy::DirectThenHosted {
        return Err(AppError::new(
            "EXPLICIT_ROUTE_CONFIRMATION_REQUIRED",
            "m3e.errors.hostedConfirmationRequired",
            None,
        ));
    }
    input.plan.validate()?;
    let channel = channel_by_id(&state, &input.plan.provider_channel_id)?;
    if channel.default_model != input.plan.model {
        return Err(AppError::new(
            "PROVIDER_CONFIGURATION_CHANGED",
            "m3d.errors.providerChanged",
            None,
        ));
    }
    let api_key = state.credentials.channel_secret(&channel.id)?;
    let provider = AIProviderRegistry::image(&channel, api_key)?;
    {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        product_image_service::create_execution(&context.connection, &input.plan, input.confirmed)?;
    }

    let started = Instant::now();
    let mut abort_remaining = false;
    for item in &input.plan.items {
        if abort_remaining {
            let guard = state.runtime.lock();
            let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
            ProductImageRepository::new(&context.connection).fail_item(
                &item.id,
                &AppError::new("BATCH_ABORTED", "m3d.errors.batchAborted", None),
            )?;
            continue;
        }
        let generation = {
            let guard = state.runtime.lock();
            let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
            match product_image_service::prepare_item(
                &context.connection,
                &input.plan,
                item,
                &channel,
                input.route_policy,
            ) {
                Ok(generation) => generation,
                Err(error) => {
                    ProductImageRepository::new(&context.connection).fail_item(&item.id, &error)?;
                    continue;
                }
            }
        };
        let result = product_image_service::request_item(provider.as_ref(), &generation).await;
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        record_image_runtime(
            &context.connection,
            &channel,
            generation.input.route_policy,
            &result,
        )?;
        if let Err(error) = result.and_then(|result| {
            product_image_service::complete_item(
                &context.connection,
                &context.paths,
                &item.id,
                &generation,
                &result,
            )
        }) {
            product_image_service::fail_item(
                &context.connection,
                &item.id,
                &generation.id,
                &error,
            )?;
            abort_remaining = abort_batch_after(&error);
        }
    }
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let result = ProductImageRepository::new(&context.connection).get_set(&input.plan.id)?;
    context.logger.event(
        "INFO",
        &format!(
            "product image plan finished set_id={} product_id={} completed={} failed={} duration_ms={}",
            result.id,
            result.product_id,
            result.completed_count,
            result.failed_count,
            started.elapsed().as_millis()
        ),
    );
    Ok(result)
}

#[tauri::command]
pub async fn retry_product_image(
    input: RetryProductImageInput,
    state: State<'_, AppState>,
) -> Result<ProductImageSetRecord, AppError> {
    if !input.confirmed {
        return Err(AppError::new(
            "PAID_REQUEST_CONFIRMATION_REQUIRED",
            "m3d.errors.confirmationRequired",
            None,
        ));
    }
    let item = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        ProductImageRepository::new(&context.connection).get_item(&input.item_id)?
    };
    let set = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        ProductImageRepository::new(&context.connection).get_set(&item.image_set_id)?
    };
    let channel_id = set.provider_channel_id.ok_or_else(|| {
        AppError::new(
            "PROVIDER_NOT_CONFIGURED",
            "m3.errors.providerNotConfigured",
            None,
        )
    })?;
    let channel = channel_by_id(&state, &channel_id)?;
    let api_key = state.credentials.channel_secret(&channel.id)?;
    let provider = AIProviderRegistry::image(&channel, api_key)?;
    let generation = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        product_image_service::retry_plan_item(
            &context.connection,
            &input.item_id,
            &channel,
            input.route_policy,
        )?
        .1
    };
    let result = product_image_service::request_item(provider.as_ref(), &generation).await;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    record_image_runtime(
        &context.connection,
        &channel,
        generation.input.route_policy,
        &result,
    )?;
    match result.and_then(|result| {
        product_image_service::complete_item(
            &context.connection,
            &context.paths,
            &input.item_id,
            &generation,
            &result,
        )
    }) {
        Ok(()) => ProductImageRepository::new(&context.connection).get_set(&item.image_set_id),
        Err(error) => {
            product_image_service::fail_item(
                &context.connection,
                &input.item_id,
                &generation.id,
                &error,
            )?;
            Err(error)
        }
    }
}

#[tauri::command]
pub fn list_product_image_sets(
    product_id: String,
    state: State<'_, AppState>,
) -> Result<Vec<ProductImageSetRecord>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ProductImageRepository::new(&context.connection).list_for_product(&product_id)
}

#[tauri::command]
pub fn set_primary_product_image(
    item_id: String,
    state: State<'_, AppState>,
) -> Result<ProductImageSetRecord, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ProductImageRepository::new(&context.connection).set_primary(&item_id)
}

#[tauri::command]
pub fn move_product_image_item(
    item_id: String,
    direction: i8,
    state: State<'_, AppState>,
) -> Result<ProductImageSetRecord, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ProductImageRepository::new(&context.connection).move_item(&item_id, direction)
}

#[tauri::command]
pub fn unlink_product_image(
    item_id: String,
    state: State<'_, AppState>,
) -> Result<ProductImageSetRecord, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ProductImageRepository::new(&context.connection).unlink(&item_id)
}

#[tauri::command]
pub fn attach_product_asset(
    input: AttachProductAssetInput,
    state: State<'_, AppState>,
) -> Result<ProductImageSetRecord, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ProductImageRepository::new(&context.connection).attach_asset(
        &input.product_id,
        &input.asset_id,
        input.role,
    )
}

#[tauri::command]
pub fn browser_status(state: State<'_, AppState>) -> Result<BrowserStatus, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    Ok(state.browser.status(&context.paths))
}

#[tauri::command]
pub fn launch_xianyu_browser(state: State<'_, AppState>) -> Result<BrowserStatus, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    state.browser.launch(&context.paths)
}

#[tauri::command]
pub fn inspect_xianyu_page(state: State<'_, AppState>) -> Result<PageInspection, AppError> {
    state.browser.inspect()
}

#[tauri::command]
pub fn reconnect_xianyu_browser(
    state: State<'_, AppState>,
) -> Result<BrowserDetectionResult, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    state.browser.reconnect_and_inspect(&context.paths)
}

#[tauri::command]
pub fn create_xianyu_diagnostic(state: State<'_, AppState>) -> Result<DiagnosticResult, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    state.browser.diagnostic(&context.paths)
}

#[tauri::command]
pub fn close_xianyu_browser(state: State<'_, AppState>) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    state.browser.close(&context.paths)?;
    PublishingRepository::new(&context.connection).mark_latest_browser_closed()?;
    Ok(())
}

#[tauri::command]
pub fn list_assisted_publish_jobs(
    state: State<'_, AppState>,
) -> Result<Vec<PublishJobDetail>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    PublishingRepository::new(&context.connection).list_jobs()
}

#[tauri::command]
pub fn get_assisted_publish_job(
    job_id: String,
    state: State<'_, AppState>,
) -> Result<PublishJobDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    PublishingRepository::new(&context.connection).get_job(&job_id)
}

#[tauri::command]
pub fn enqueue_assisted_publish_job(
    product_id: String,
    state: State<'_, AppState>,
) -> Result<PublishJobDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    publishing_service::enqueue(&context.connection, &context.paths, &product_id)
}

#[tauri::command]
pub fn refresh_publish_snapshot(
    job_id: String,
    state: State<'_, AppState>,
) -> Result<PublishJobDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    publishing_service::refresh_snapshot(&context.connection, &context.paths, &job_id)
}

#[tauri::command]
pub fn start_assisted_publish(
    job_id: String,
    confirmed_snapshot: bool,
    state: State<'_, AppState>,
) -> Result<AssistedPublishResult, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    publishing_service::start_assisted_fill(
        &context.connection,
        &context.paths,
        &state.browser,
        &job_id,
        confirmed_snapshot,
    )
}

#[tauri::command]
pub fn revalidate_assisted_publish(
    job_id: String,
    state: State<'_, AppState>,
) -> Result<AssistedPublishResult, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    publishing_service::revalidate_assisted_fill(
        &context.connection,
        &context.paths,
        &state.browser,
        &job_id,
    )
}

#[tauri::command]
pub fn restore_assisted_publish(
    job_id: String,
    confirmed_snapshot: bool,
    state: State<'_, AppState>,
) -> Result<AssistedPublishResult, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    publishing_service::restore_assisted_fill(
        &context.connection,
        &context.paths,
        &state.browser,
        &job_id,
        confirmed_snapshot,
    )
}

#[tauri::command]
pub fn retry_assisted_publish(
    job_id: String,
    state: State<'_, AppState>,
) -> Result<PublishJobDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    PublishingRepository::new(&context.connection).retry_job(&job_id)
}

#[tauri::command]
pub fn mark_assisted_reviewed(
    job_id: String,
    state: State<'_, AppState>,
) -> Result<PublishJobDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    PublishingRepository::new(&context.connection).mark_manual_reviewed(&job_id)
}

#[tauri::command]
pub fn confirm_assisted_outcome(
    job_id: String,
    outcome: String,
    published_url: Option<String>,
    state: State<'_, AppState>,
) -> Result<PublishJobDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let repository = PublishingRepository::new(&context.connection);
    match outcome.as_str() {
        "published" => {
            repository.confirm_published(&job_id, "user_confirmed", published_url.as_deref())
        }
        "failed" => repository.record_result_state(
            &job_id,
            "failed",
            "manual_publish_failure_confirmed",
            Some((
                "PLATFORM_PUBLISH_FAILED",
                "User reported that publishing failed",
            )),
        ),
        _ => Err(AppError::invalid_input(
            "Publish outcome must be published or failed",
        )),
    }
}

#[tauri::command]
pub fn detect_assisted_publish_result(
    job_id: String,
    state: State<'_, AppState>,
) -> Result<crate::publishing::domain::PublishResultDetection, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    publishing_service::detect_publish_result(&context.connection, &state.browser, &job_id)
}

#[tauri::command]
pub fn cancel_assisted_publish(
    job_id: String,
    state: State<'_, AppState>,
) -> Result<PublishJobDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    PublishingRepository::new(&context.connection).cancel_job(&job_id)
}

fn selected_plan_items(
    items: Vec<DailyPlanItem>,
    selected_ids: &[String],
) -> Result<Vec<DailyPlanItem>, AppError> {
    let selected = if selected_ids.is_empty() {
        items
            .into_iter()
            .filter(|item| {
                item.generation_status == PlanItemStatus::Planned
                    && item.similarity_warning_message.as_deref() != Some("malformed_candidate")
            })
            .collect::<Vec<_>>()
    } else {
        let ids = selected_ids
            .iter()
            .collect::<std::collections::HashSet<_>>();
        let values = items
            .into_iter()
            .filter(|item| ids.contains(&item.id))
            .collect::<Vec<_>>();
        if values.len() != ids.len() {
            return Err(AppError::new(
                "DAILY_PLAN_ITEM_NOT_FOUND",
                "m4.errors.itemNotFound",
                None,
            ));
        }
        if values
            .iter()
            .any(|item| item.generation_status != PlanItemStatus::Planned)
        {
            return Err(AppError::new(
                "DAILY_PLAN_ITEM_ALREADY_PROCESSED",
                "m4.errors.itemAlreadyProcessed",
                None,
            ));
        }
        if values
            .iter()
            .any(|item| item.similarity_warning_message.as_deref() == Some("malformed_candidate"))
        {
            return Err(AppError::new(
                "MALFORMED_DAILY_CANDIDATE",
                "m4.errors.malformedCandidate",
                None,
            ));
        }
        values
    };
    Ok(selected)
}

#[derive(Debug)]
struct DailyBatchGuard;

impl DailyBatchGuard {
    fn acquire() -> Result<Self, AppError> {
        DAILY_BATCH_RUNNING
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .map(|_| Self)
            .map_err(|_| {
                AppError::new(
                    "DAILY_BATCH_ALREADY_RUNNING",
                    "m4.errors.batchAlreadyRunning",
                    None,
                )
            })
    }
}

impl Drop for DailyBatchGuard {
    fn drop(&mut self) {
        DAILY_BATCH_RUNNING.store(false, Ordering::Release);
    }
}

async fn produce_daily_item(
    state: &AppState,
    item: &DailyPlanItem,
    text_channel: &ProviderChannel,
    text_provider: &dyn TextProvider,
    image_channel: Option<&ProviderChannel>,
    image_provider: Option<&dyn ImageGenerationProvider>,
    auto_generate_images: bool,
) -> Result<BatchItemResult, AppError> {
    let generation_plan = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        service::prepare_generation(
            &context.connection,
            daily_service::production_input(item),
            &text_channel.default_model,
            text_channel,
        )?
    };
    let generated = match service::request_package(text_provider, &generation_plan).await {
        Ok(generated) => generated,
        Err(error) => {
            let guard = state.runtime.lock();
            let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
            service::fail_generation(&context.connection, &generation_plan.id, &error)?;
            return Err(error);
        }
    };
    let product = {
        let mut guard = state.runtime.lock();
        let context = guard.as_mut().ok_or_else(AppError::runtime_required)?;
        service::complete_generation(&context.connection, &generation_plan, &generated)?;
        let repository = DailyPlanRepository::new(&context.connection);
        repository.mark_status(&item.id, PlanItemStatus::ContentGenerated)?;
        let detail = save_generation_product(
            &mut context.connection,
            SaveGenerationProductInput {
                candidate_id: None,
                generation_id: generation_plan.id.clone(),
                selected_title_index: 0,
                final_package: generated.package.clone(),
            },
        )?;
        let repository = DailyPlanRepository::new(&context.connection);
        repository.associate_product(&item.id, &detail.product.id, &generation_plan.id)?;
        repository.mark_status(&item.id, PlanItemStatus::ProductCreated)?;
        detail.product
    };

    let image_result = produce_daily_images(
        state,
        item,
        &product.id,
        image_channel,
        image_provider,
        auto_generate_images,
    )
    .await;
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    let repository = DailyPlanRepository::new(&context.connection);
    repository.enqueue_product(&item.id, &product.id)?;
    match image_result {
        Ok(image_status) => Ok(BatchItemResult {
            item_id: item.id.clone(),
            status: if image_status.as_deref() == Some("partial") {
                "partial".to_owned()
            } else {
                "queued_for_publish".to_owned()
            },
            product_id: Some(product.id),
            image_status,
            error_code: None,
            error_message: None,
        }),
        Err(error) => {
            repository.record_nonfatal_error(&item.id, &error)?;
            Ok(BatchItemResult {
                item_id: item.id.clone(),
                status: "partial".to_owned(),
                product_id: Some(product.id),
                image_status: Some("failed".to_owned()),
                error_code: Some(error.code),
                error_message: error.detail,
            })
        }
    }
}

async fn produce_daily_images(
    state: &AppState,
    item: &DailyPlanItem,
    product_id: &str,
    image_channel: Option<&ProviderChannel>,
    image_provider: Option<&dyn ImageGenerationProvider>,
    auto_generate_images: bool,
) -> Result<Option<String>, AppError> {
    if item.production_readiness == ProductionReadiness::NeedsReference {
        return Ok(Some("needs_reference".to_owned()));
    }
    if item.production_readiness == ProductionReadiness::ContentOnly {
        return Ok(Some("content_only".to_owned()));
    }
    if item.production_readiness != ProductionReadiness::Ready
        || item.service_type != crate::ai::domain::ServiceType::StorePoster
    {
        return Ok(None);
    }
    let Some(channel) = image_channel else {
        return Ok(Some("provider_not_configured".to_owned()));
    };
    let plan = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        let source = ProductImageRepository::new(&context.connection).load_source(product_id)?;
        let input = ProductImagePlanInput {
            product_id: product_id.to_owned(),
            provider_channel_id: Some(channel.id.clone()),
            cover_count: 1,
            detail_count: 2,
            prompt_mode: PromptCompilationMode::Template,
            text_overlay_strategy: TextOverlayStrategy::None,
            user_requirements: String::new(),
            confirm_text_cost: false,
            references: Vec::new(),
        };
        ImagePromptCompilerService::compile_template(&source, &input, channel)?
    };
    {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        product_image_service::create_execution(&context.connection, &plan, true)?;
        DailyPlanRepository::new(&context.connection)
            .mark_status(&item.id, PlanItemStatus::ImagePlanned)?;
    }
    if !auto_generate_images {
        return Ok(Some("planned".to_owned()));
    }
    let provider = image_provider.ok_or_else(|| {
        AppError::new(
            "PROVIDER_NOT_CONFIGURED",
            "m3.errors.providerNotConfigured",
            None,
        )
    })?;
    let set = execute_daily_image_plan(state, &plan, channel, provider).await?;
    Ok(Some(set.status))
}

async fn execute_daily_image_plan(
    state: &AppState,
    plan: &ProductImagePlan,
    channel: &ProviderChannel,
    provider: &dyn ImageGenerationProvider,
) -> Result<ProductImageSetRecord, AppError> {
    let mut abort_remaining = false;
    for item in &plan.items {
        if abort_remaining {
            let guard = state.runtime.lock();
            let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
            ProductImageRepository::new(&context.connection).fail_item(
                &item.id,
                &AppError::new("BATCH_ABORTED", "m3d.errors.batchAborted", None),
            )?;
            continue;
        }
        let generation = {
            let guard = state.runtime.lock();
            let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
            product_image_service::prepare_item(
                &context.connection,
                plan,
                item,
                channel,
                ImageRoutePolicy::DirectOnly,
            )?
        };
        let result = product_image_service::request_item(provider, &generation).await;
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        record_image_runtime(
            &context.connection,
            channel,
            ImageRoutePolicy::DirectOnly,
            &result,
        )?;
        if let Err(error) = result.and_then(|response| {
            product_image_service::complete_item(
                &context.connection,
                &context.paths,
                &item.id,
                &generation,
                &response,
            )
        }) {
            product_image_service::fail_item(
                &context.connection,
                &item.id,
                &generation.id,
                &error,
            )?;
            abort_remaining = abort_batch_after(&error);
        }
    }
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ProductImageRepository::new(&context.connection).get_set(&plan.id)
}

fn default_channel(state: &AppState, role: ChannelRole) -> Result<ProviderChannel, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ChannelRepository::new(&context.connection).default_for_role(role)
}

fn channel_by_id(state: &AppState, id: &str) -> Result<ProviderChannel, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    ChannelRepository::new(&context.connection).get(id)
}

fn abort_batch_after(error: &AppError) -> bool {
    matches!(
        error.code.as_str(),
        "INVALID_API_KEY"
            | "UNAUTHORIZED"
            | "FORBIDDEN"
            | "RATE_LIMITED"
            | "TIMEOUT"
            | "NETWORK_ERROR"
            | "UPSTREAM_ACCESS_FORBIDDEN"
            | "UPSTREAM_UNAVAILABLE"
    )
}

fn record_image_runtime(
    connection: &rusqlite::Connection,
    channel: &ProviderChannel,
    route_policy: ImageRoutePolicy,
    result: &Result<ImageProviderResult, AppError>,
) -> Result<(), AppError> {
    let route = if route_policy == ImageRoutePolicy::HostedOnly {
        "hosted"
    } else {
        "direct"
    };
    let repository = ChannelRepository::new(connection);
    match result {
        Ok(result) => {
            let metadata =
                serde_json::from_str::<serde_json::Value>(&result.response_json_sanitized)
                    .unwrap_or_default();
            let status = metadata
                .get("httpStatus")
                .and_then(serde_json::Value::as_u64)
                .map(|value| value as u16);
            let request_id = metadata
                .get("requestId")
                .and_then(serde_json::Value::as_str);
            repository.record_runtime_success(&channel.id, route, status, request_id)
        }
        Err(error) => {
            let status = error
                .diagnostic
                .as_deref()
                .and_then(|value| diagnostic_value(value, "http_status"))
                .and_then(|value| value.parse::<u16>().ok());
            let request_id = error
                .detail
                .as_deref()
                .and_then(|value| value.strip_prefix("request id: "));
            repository.record_runtime_failure(&channel.id, route, status, &error.code, request_id)
        }
    }
}

fn diagnostic_value<'a>(diagnostic: &'a str, key: &str) -> Option<&'a str> {
    diagnostic
        .split_whitespace()
        .find_map(|part| part.strip_prefix(&format!("{key}=")))
}

#[allow(dead_code)]
fn _bootstrap_store_is_send_sync(_: &BootstrapStore) {}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::daily_operations::domain::CandidateSource;

    fn plan_item(status: PlanItemStatus) -> DailyPlanItem {
        DailyPlanItem {
            id: "item-1".to_owned(),
            daily_plan_id: "plan-1".to_owned(),
            service_type: crate::ai::domain::ServiceType::StorePoster,
            title_seed: "test".to_owned(),
            search_intent: "test".to_owned(),
            target_customer: "test".to_owned(),
            differentiation_angle: "test".to_owned(),
            requires_reference_images: false,
            production_readiness: ProductionReadiness::Ready,
            generation_status: status,
            publish_status: "not_queued".to_owned(),
            source_strategy: CandidateSource::ManualAdded,
            sort_order: 0,
            locked: false,
            product_id: None,
            last_error_code: None,
            last_error_message: None,
            similarity_warning: false,
            similarity_warning_message: None,
            created_at: String::new(),
            updated_at: String::new(),
        }
    }

    #[test]
    fn selected_batch_rejects_an_already_processed_item() {
        let error = selected_plan_items(
            vec![plan_item(PlanItemStatus::QueuedForPublish)],
            &["item-1".to_owned()],
        )
        .unwrap_err();
        assert_eq!(error.code, "DAILY_PLAN_ITEM_ALREADY_PROCESSED");
    }

    #[test]
    fn selected_batch_rejects_a_malformed_historical_candidate() {
        let mut item = plan_item(PlanItemStatus::Planned);
        item.similarity_warning = true;
        item.similarity_warning_message = Some("malformed_candidate".to_owned());
        let error = selected_plan_items(vec![item], &["item-1".to_owned()]).unwrap_err();
        assert_eq!(error.code, "MALFORMED_DAILY_CANDIDATE");
    }

    #[test]
    fn research_test_guard_is_channel_scoped_and_released() {
        let first = ResearchTestGuard::acquire("synthetic-research").unwrap();
        assert_eq!(
            ResearchTestGuard::acquire("synthetic-research")
                .err()
                .unwrap()
                .code,
            "RESEARCH_ALREADY_RUNNING"
        );
        let other = ResearchTestGuard::acquire("synthetic-other").unwrap();
        drop(first);
        assert!(ResearchTestGuard::acquire("synthetic-research").is_ok());
        drop(other);
    }

    #[test]
    fn daily_batch_guard_rejects_concurrent_execution_and_releases_on_drop() {
        let first = DailyBatchGuard::acquire().unwrap();
        assert_eq!(
            DailyBatchGuard::acquire().unwrap_err().code,
            "DAILY_BATCH_ALREADY_RUNNING"
        );
        drop(first);
        assert!(DailyBatchGuard::acquire().is_ok());
    }
}

static RESEARCH_TESTS: std::sync::LazyLock<parking_lot::Mutex<std::collections::HashSet<String>>> =
    std::sync::LazyLock::new(|| parking_lot::Mutex::new(std::collections::HashSet::new()));
struct ResearchTestGuard(String);
impl ResearchTestGuard {
    fn acquire(id: &str) -> Result<Self, AppError> {
        if !RESEARCH_TESTS.lock().insert(id.to_owned()) {
            return Err(crate::research::engine::research_error(
                "RESEARCH_ALREADY_RUNNING",
            ));
        }
        Ok(Self(id.to_owned()))
    }
}
impl Drop for ResearchTestGuard {
    fn drop(&mut self) {
        RESEARCH_TESTS.lock().remove(&self.0);
    }
}
#[tauri::command]
pub fn validate_research_channel(
    channel_id: String,
    state: State<'_, AppState>,
) -> Result<ProviderTestResult, AppError> {
    let channel = channel_by_id(&state, &channel_id)?;
    AIProviderRegistry::validate_research_configuration(
        &channel,
        state
            .credentials
            .status_for_channel(&channel_id)?
            .configured,
    )
}

#[tauri::command]
pub fn add_acquisition_candidate(
    input: crate::acquisition::planning::AddCandidateInput,
    state: State<'_, AppState>,
) -> Result<crate::acquisition::planning::AcquisitionCandidate, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::acquisition::planning::add(&context.connection, input)
}

#[tauri::command]
pub fn list_today_acquisition_candidates(
    state: State<'_, AppState>,
) -> Result<Vec<crate::acquisition::planning::AcquisitionCandidate>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::acquisition::planning::today(&context.connection)
}

#[tauri::command]
pub fn get_acquisition_draft(
    id: String,
    state: State<'_, AppState>,
) -> Result<ResearchContentRecord, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    content_workflow::get(&context.connection, &id)
}

#[tauri::command]
pub fn get_social_content_detail(
    id: String,
    state: State<'_, AppState>,
) -> Result<crate::acquisition::library::SocialContentDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::acquisition::library::social_detail(&context.connection, &id)
}

#[tauri::command]
pub fn save_social_content(
    id: String,
    draft: crate::acquisition::domain::AcquisitionContentDraft,
    state: State<'_, AppState>,
) -> Result<ResearchContentRecord, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::acquisition::library::save_social(&context.connection, &id, draft)
}

#[tauri::command]
pub fn link_social_post_asset(
    id: String,
    asset_id: String,
    linked: bool,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::acquisition::library::link_asset(&context.connection, &id, &asset_id, linked)
}

#[tauri::command]
pub fn list_acquisition_drafts(
    kind: crate::acquisition::domain::AcquisitionDraftKind,
    state: State<'_, AppState>,
) -> Result<Vec<ResearchContentRecord>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    content_workflow::list_all(&context.connection, kind)
}

#[tauri::command]
pub fn list_social_publish_posts(
    state: State<'_, AppState>,
) -> Result<Vec<crate::social_publishing::domain::SocialPublishDetail>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::social_publishing::service::list(&context.connection)
}

#[tauri::command]
pub fn publishing_capabilities() -> Vec<crate::publishing::adapter::PlatformCapability> {
    crate::publishing::adapter::capabilities()
}

#[tauri::command]
pub fn get_social_publish_post(
    id: String,
    state: State<'_, AppState>,
) -> Result<crate::social_publishing::domain::SocialPublishDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::social_publishing::service::get(&context.connection, &id)
}

#[tauri::command]
pub fn transition_social_publish(
    id: String,
    action: crate::social_publishing::domain::SocialPublishAction,
    confirmed: bool,
    state: State<'_, AppState>,
) -> Result<crate::social_publishing::domain::SocialPublishDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::social_publishing::service::transition(&context.connection, &id, action, confirmed)
}

#[tauri::command]
pub fn record_social_publication(
    input: crate::social_publishing::domain::PublicationInput,
    state: State<'_, AppState>,
) -> Result<crate::social_publishing::domain::SocialPublishDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::social_publishing::service::publication(&context.connection, input)
}

#[tauri::command]
pub fn set_social_publish_asset(
    id: String,
    asset_id: String,
    role: Option<crate::social_publishing::domain::SocialAssetRole>,
    state: State<'_, AppState>,
) -> Result<crate::social_publishing::domain::SocialPublishDetail, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::social_publishing::service::set_asset_role(&context.connection, &id, &asset_id, role)
}

#[tauri::command]
pub fn export_social_publish_package(
    id: String,
    state: State<'_, AppState>,
) -> Result<crate::social_publishing::domain::SocialExportResult, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::social_publishing::export::export(&context.connection, &context.paths, &id)
}

#[tauri::command]
pub fn get_social_export_directory(
    id: String,
    state: State<'_, AppState>,
) -> Result<String, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::social_publishing::export::existing_directory(&context.connection, &context.paths, &id)
}

#[tauri::command]
pub fn get_unified_analytics(
    window: AnalyticsWindow,
    state: State<'_, AppState>,
) -> Result<crate::performance::unified_domain::UnifiedDashboard, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::performance::unified::dashboard(&context.connection, window)
}
#[tauri::command]
pub fn create_social_metric_snapshot(
    input: crate::performance::unified_domain::SocialMetricInput,
    state: State<'_, AppState>,
) -> Result<crate::performance::unified_domain::SubjectSnapshot, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::performance::unified::create_social_snapshot(&context.connection, input)
}
#[tauri::command]
pub fn list_social_metric_snapshots(
    id: String,
    state: State<'_, AppState>,
) -> Result<Vec<crate::performance::unified_domain::SubjectSnapshot>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::performance::unified::social_snapshots(&context.connection, &id)
}
#[tauri::command]
pub fn preview_analytics_feedback(
    id: String,
    window: AnalyticsWindow,
    state: State<'_, AppState>,
) -> Result<crate::performance::unified_domain::FeedbackPreview, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::performance::feedback::preview(&context.connection, &id, window)
}
#[tauri::command]
pub fn apply_analytics_feedback(
    input: crate::performance::unified_domain::ApplyFeedbackInput,
    state: State<'_, AppState>,
) -> Result<Vec<crate::acquisition::planning::AcquisitionCandidate>, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::performance::feedback::apply(&context.connection, input)
}
#[tauri::command]
pub fn export_unified_analytics(
    window: AnalyticsWindow,
    scope: crate::performance::unified::CsvScope,
    state: State<'_, AppState>,
) -> Result<MetricsExportResult, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::performance::unified::export_csv(&context.connection, &context.paths, window, scope)
}

#[tauri::command]
pub fn open_local_folder(
    path: String,
    create: bool,
    state: State<'_, AppState>,
) -> Result<(), AppError> {
    let roots = {
        let guard = state.runtime.lock();
        let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
        vec![
            context.paths.root().to_path_buf(),
            context.paths.templates(),
        ]
    };
    crate::folders::open_with(
        std::path::Path::new(&path),
        create,
        &roots,
        crate::folders::explorer,
    )
}

#[tauri::command]
pub async fn detect_platform_status(
) -> Result<Vec<crate::platform_status::PlatformStatus>, AppError> {
    tauri::async_runtime::spawn_blocking(crate::platform_status::detect)
        .await
        .map_err(|_| AppError::new("PLATFORM_STATUS_FAILED", "errors.unknown", None))
}
#[tauri::command]
pub fn open_platform(id: String) -> Result<(), AppError> {
    crate::platform_status::open(&id)
}

#[tauri::command]
pub fn edit_acquisition_candidate(
    input: crate::acquisition::planning::EditCandidateInput,
    state: State<'_, AppState>,
) -> Result<crate::acquisition::planning::AcquisitionCandidate, AppError> {
    let guard = state.runtime.lock();
    let context = guard.as_ref().ok_or_else(AppError::runtime_required)?;
    crate::acquisition::planning::edit(&context.connection, input)
}
