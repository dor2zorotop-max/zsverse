import { channelMutation } from './channelEvents'
import type { UnifiedDashboard, SocialMetricInput, SubjectSnapshot, FeedbackPreview, ApplyFeedbackInput } from '../types'
import { invoke } from '@tauri-apps/api/core'
import type {
  AppSettings,
  Asset,
  BootstrapStatus,
  BrowserStatus,
  BrowserDetectionResult,
  DiagnosticResult,
  CredentialStatus,
  DashboardSummary,
  DailyPlan,
  DailyStrategy,
  GeneratePlanInput,
  ManualPlanItemInput,
  UpdatePlanItemInput,
  BatchProductionInput,
  BatchProductionPreview,
  BatchProductionResult,
  PublishQueueItem,
  PublishJobDetail,
  AssistedPublishResult,
  PublishResultDetection,
  Language,
  GenerationDetail,
  GenerationSummary,
  ImageGenerationInput,
  ImageGenerationRecord,
  ImageRoutePolicy,
  MigrationResult,
  TemplateStoragePreview,
  ModelSettings,
  ModelSettingsInput,
  PathValidation,
  PageInspection,
  Product,
  ProductDetail,
  ProductGenerationInput,
  ProductInput,
  AcquisitionContentItem,
  SocialPublishDetail, SocialPublishAction, PublicationInput, SocialAssetRole, SocialExportResult, PlatformCapability,
  AcquisitionDraftKind, AcquisitionCandidate, AddCandidateInput, SocialContentDetail, AcquisitionContentDraft,
  CreateSocialPostInput,
  CreateResearchSessionInput,
  ResearchResult,
  ResearchExecutionPreview,
  ResearchExecutionOutput,
  ExecuteResearchInput,
  ResearchSession,
  GenerateResearchContentInput,
  ResearchContentRecord,
  ResearchContentPreview,
  SaveResearchContentInput,
  ResearchRequest,
  TrendCluster,
  ChatSession, ChatSessionDetail, TemplateLibrary,
  SocialPost,
  SocialPostDetail,
  UpdateSocialPostInput,
  ProductImagePlan,
  ProductImagePlanInput,
  ProductImageRole,
  ProductImageSetRecord,
  ProviderTestResult,
  ProviderChannel,
  ProviderChannelInput,
  ProviderChannelTemplate,
  SaveGenerationProductInput,
  AnalyticsWindow,
  ApplyRecommendationInput,
  CreateMetricSnapshotInput,
  MetricsExportResult,
  PerformanceDashboard,
  PerformanceRecommendation,
  PublishedMetricSnapshot,
  ScoreGoal,
  SyncMetricItemResult,
  ContentTemplate,
  ContentTemplateInput,
} from '../types'

export const api = {
  editAcquisitionCandidate: (input: { id: string; topic: string; contentGoal: string | null }) => invoke<AcquisitionCandidate>('edit_acquisition_candidate', { input }),
  detectPlatformStatus: () => invoke<Array<{ id: string; state: string }>>('detect_platform_status'),
  openPlatform: (id: string) => invoke<void>('open_platform', { id }),
  openLocalFolder: (path: string, create = false) => invoke<void>('open_local_folder', { path, create }),
  createChatSession: (input: { title?: string | null; researchEnabled?: boolean | null }) => invoke<ChatSessionDetail>('create_chat_session', { input }),
  listChatSessions: () => invoke<ChatSession[]>('list_chat_sessions'),
  listArchivedChatSessions: () => invoke<ChatSession[]>('list_archived_chat_sessions'),
  getChatSession: (id: string) => invoke<ChatSessionDetail>('get_chat_session', { id }),
  renameChatSession: (id: string, title: string) => invoke<ChatSession>('rename_chat_session', { id, title }),
  archiveChatSession: (id: string) => invoke<void>('archive_chat_session', { id }),
  restoreChatSession: (id: string) => invoke<ChatSession>('restore_chat_session', { id }),
  deleteChatSession: (id: string) => invoke<void>('delete_chat_session', { id }),
  sendChatMessage: (input: { sessionId: string; content: string; researchEnabled?: boolean | null; model?: string | null }) => invoke<ChatSessionDetail>('send_chat_message', { input }),
  regenerateChatMessage: (sessionId: string, model: string | null, researchEnabled: boolean) => invoke<ChatSessionDetail>('regenerate_chat_message', { sessionId, model, researchEnabled }),
  addChatAttachment: (input: { sessionId: string; sourcePath: string }) => invoke<ChatSessionDetail>('add_chat_attachment', { input }),
  getUnifiedAnalytics: (window: AnalyticsWindow) => invoke<UnifiedDashboard>('get_unified_analytics', { window }),
  createSocialMetricSnapshot: (input: SocialMetricInput) => invoke<SubjectSnapshot>('create_social_metric_snapshot', { input }),
  listSocialMetricSnapshots: (id: string) => invoke<SubjectSnapshot[]>('list_social_metric_snapshots', { id }),
  previewAnalyticsFeedback: (id: string, window: AnalyticsWindow) => invoke<FeedbackPreview>('preview_analytics_feedback', { id, window }),
  applyAnalyticsFeedback: (input: ApplyFeedbackInput) => invoke<AcquisitionCandidate[]>('apply_analytics_feedback', { input }),
  exportUnifiedAnalytics: (window: AnalyticsWindow, scope: 'xianyu' | 'xiaohongshu' | 'summary') => invoke<MetricsExportResult>('export_unified_analytics', { window, scope }),
  bootstrapStatus: () => invoke<BootstrapStatus>('bootstrap_status'),
  validateDataRoot: (path: string) =>
    invoke<PathValidation>('validate_data_root', { path }),
  initializeApp: (dataRoot: string, language: Language) =>
    invoke<AppSettings>('initialize_app', { dataRoot, language }),
  getSettings: () => invoke<AppSettings>('get_settings'),
  setLanguage: (language: Language) =>
    invoke<Language>('set_language', { language }),
  updateModels: (input: ModelSettingsInput) =>
    invoke<ModelSettings>('update_models', { input }),
  setLaunchMinimized: (enabled: boolean) =>
    invoke<void>('set_launch_minimized', { enabled }),
  listProducts: () => invoke<Product[]>('list_products'),
  getProduct: (id: string) => invoke<Product>('get_product', { id }),
  saveProduct: (input: ProductInput) =>
    invoke<Product>('save_product', { input }),
  addAcquisitionCandidate: (input: AddCandidateInput) => invoke<AcquisitionCandidate>('add_acquisition_candidate', { input }),
  listTodayAcquisitionCandidates: () => invoke<AcquisitionCandidate[]>('list_today_acquisition_candidates'),
  listAcquisitionDrafts: (kind: AcquisitionDraftKind) => invoke<ResearchContentRecord[]>('list_acquisition_drafts', { kind }),
  getAcquisitionDraft: (id: string) => invoke<ResearchContentRecord>('get_acquisition_draft', { id }),
  getSocialContentDetail: (id: string) => invoke<SocialContentDetail>('get_social_content_detail', { id }),
  saveSocialContent: (id: string, draft: AcquisitionContentDraft) => invoke<ResearchContentRecord>('save_social_content', { id, draft }),
  linkSocialPostAsset: (id: string, assetId: string, linked: boolean) => invoke<void>('link_social_post_asset', { id, assetId, linked }),
  createSocialPost: (input: CreateSocialPostInput) =>
    invoke<SocialPostDetail>('create_social_post', { input }),
  getSocialPost: (id: string) =>
    invoke<SocialPostDetail>('get_social_post', { id }),
  listSocialPublishPosts: () => invoke<SocialPublishDetail[]>('list_social_publish_posts'),
  publishingCapabilities: () => invoke<PlatformCapability[]>('publishing_capabilities'),
  getSocialPublishPost: (id: string) => invoke<SocialPublishDetail>('get_social_publish_post', { id }),
  transitionSocialPublish: (id: string, action: SocialPublishAction, confirmed: boolean) => invoke<SocialPublishDetail>('transition_social_publish', { id, action, confirmed }),
  recordSocialPublication: (input: PublicationInput) => invoke<SocialPublishDetail>('record_social_publication', { input }),
  setSocialPublishAsset: (id: string, assetId: string, role: SocialAssetRole | null) => invoke<SocialPublishDetail>('set_social_publish_asset', { id, assetId, role }),
  exportSocialPublishPackage: (id: string) => invoke<SocialExportResult>('export_social_publish_package', { id }),
  getSocialExportDirectory: (id: string) => invoke<string>('get_social_export_directory', { id }),
  listSocialPosts: () =>
    invoke<SocialPost[]>('list_social_posts'),
  updateSocialPost: (input: UpdateSocialPostInput) =>
    invoke<SocialPostDetail>('update_social_post', { input }),
  selectSocialPostTitleVariant: (socialPostId: string, variantId: string) =>
    invoke<SocialPostDetail>('select_social_post_title_variant', {
      socialPostId,
      variantId,
    }),
  addSocialPostTitleVariant: (socialPostId: string, content: string) =>
    invoke<SocialPostDetail>('add_social_post_title_variant', {
      socialPostId,
      content,
    }),
  listAcquisitionContentItems: () =>
    invoke<AcquisitionContentItem[]>('list_acquisition_content_items'),
  listContentTemplates: () => invoke<ContentTemplate[]>('list_content_templates'),
  saveContentTemplate: (input: ContentTemplateInput) => invoke<ContentTemplate>('save_content_template', { input }),
  deleteContentTemplate: (id: string) => invoke<void>('delete_content_template', { id }),
  listTemplateLibraries: () => invoke<TemplateLibrary[]>('list_template_libraries'),
  saveTemplateLibrary: (input: { id?: string | null; name: string }) => invoke<TemplateLibrary>('save_template_library', { input }),
  deleteTemplateLibrary: (id: string) => invoke<void>('delete_template_library', { id }),
  copyContentTemplate: (id: string, targetLibraryId?: string | null) => invoke<ContentTemplate>('copy_content_template', { id, targetLibraryId: targetLibraryId ?? null }),
  createResearchSession: (input: CreateResearchSessionInput, workflowId?: string) =>
    invoke<ResearchSession>('create_research_session', { input, workflowId }),
  previewResearchExecution: (sessionId: string) =>
    invoke<ResearchExecutionPreview>('preview_research_execution', { sessionId }),
  executeResearch: (input: ExecuteResearchInput) =>
    invoke<ResearchExecutionOutput>('execute_research', { input }),
  validateResearchChannel: (channelId: string) =>
    invoke<ProviderTestResult>('validate_research_channel', { channelId }),
  testResearchChannelLive: (channelId: string, confirmed: boolean) =>
    channelMutation(invoke<ProviderTestResult>('test_research_channel_live', { channelId, confirmed })),
  getResearchSession: (id: string) =>
    invoke<ResearchSession>('get_research_session', { id }),
  listResearchSessions: () =>
    invoke<ResearchSession[]>('list_research_sessions'),
  getResearchResults: (sessionId: string) =>
    invoke<ResearchResult[]>('get_research_results', { sessionId }),
  generateResearchContent: (input: GenerateResearchContentInput) =>
    invoke<ResearchContentRecord>('generate_research_content', { input }),
  previewResearchContent: (input: GenerateResearchContentInput) =>
    invoke<ResearchContentPreview>('preview_research_content', { input }),
  listResearchContent: (sessionId: string) =>
    invoke<ResearchContentRecord[]>('list_research_content', { sessionId }),
  saveResearchContent: (input: SaveResearchContentInput) =>
    invoke<ResearchContentRecord>('save_research_content', { input }),
  getResearchRequest: (sessionId: string) =>
    invoke<ResearchRequest>('get_research_request', { sessionId }),
  listTrendClusters: (sessionId?: string) =>
    invoke<TrendCluster[]>('list_trend_clusters', { sessionId: sessionId ?? null }),
  dashboardSummary: () => invoke<DashboardSummary>('dashboard_summary'),
  getDailyStrategy: () => invoke<DailyStrategy>('get_daily_strategy'),
  saveDailyStrategy: (input: DailyStrategy) =>
    invoke<DailyStrategy>('save_daily_strategy', { input }),
  getTodayPlan: () => invoke<DailyPlan | null>('get_today_plan'),
  generateDailyPlan: (input: GeneratePlanInput) =>
    invoke<DailyPlan>('generate_daily_plan', { input }),
  addDailyPlanItem: (input: ManualPlanItemInput) =>
    invoke<DailyPlan>('add_daily_plan_item', { input }),
  updateDailyPlanItem: (input: UpdatePlanItemInput) =>
    invoke<DailyPlan>('update_daily_plan_item', { input }),
  deleteDailyPlanItem: (id: string) =>
    invoke<DailyPlan>('delete_daily_plan_item', { id }),
  replaceDailyPlanItem: (id: string) =>
    invoke<DailyPlan>('replace_daily_plan_item', { id }),
  moveDailyPlanItem: (id: string, direction: -1 | 1) =>
    invoke<DailyPlan>('move_daily_plan_item', { id, direction }),
  previewDailyBatch: (input: BatchProductionInput) =>
    invoke<BatchProductionPreview>('preview_daily_batch', { input }),
  executeDailyBatch: (input: BatchProductionInput) =>
    invoke<BatchProductionResult>('execute_daily_batch', { input }),
  listPublishQueue: () => invoke<PublishQueueItem[]>('list_publish_queue'),
  listAssets: () => invoke<Asset[]>('list_assets'),
  readAssetPreview: (assetId: string) =>
    invoke<string>('read_asset_preview', { assetId }),
  importAssets: (sources: string[]) =>
    invoke<Asset[]>('import_assets', { sources }),
  createBackup: () => invoke<string>('create_backup'),
  createMetricSnapshot: (input: CreateMetricSnapshotInput) =>
    invoke<PublishedMetricSnapshot>('create_metric_snapshot', { input }),
  listMetricSnapshots: (productId: string) =>
    invoke<PublishedMetricSnapshot[]>('list_metric_snapshots', { productId }),
  getPerformanceDashboard: (window: AnalyticsWindow, scoreGoal: ScoreGoal) =>
    invoke<PerformanceDashboard>('get_performance_dashboard', { window, scoreGoal }),
  syncXianyuMetrics: (productIds: string[]) =>
    invoke<SyncMetricItemResult[]>('sync_xianyu_metrics', { input: { productIds } }),
  applyPerformanceRecommendation: (input: ApplyRecommendationInput) =>
    invoke<PerformanceRecommendation>('apply_performance_recommendation', { input }),
  dismissPerformanceRecommendation: (id: string) =>
    invoke<PerformanceRecommendation>('dismiss_performance_recommendation', { id }),
  exportPerformanceCsv: () =>
    invoke<MetricsExportResult>('export_performance_csv'),
  migrateDataRoot: (destination: string) =>
    invoke<MigrationResult>('migrate_data_root', { destination }),
  previewTemplateStorage: (destination: string) => invoke<TemplateStoragePreview>('preview_template_storage', { destination }),
  migrateTemplateStorage: (destination: string) => invoke<TemplateStoragePreview>('migrate_template_storage', { destination }),
  getTemplateStoragePath: () => invoke<string>('get_template_storage_path'),
  rollbackTemplateStorage: () => invoke<string>('rollback_template_storage'),
  credentialStatus: () => invoke<CredentialStatus>('credential_status'),
  saveOpenAIKey: (apiKey: string) =>
    invoke<CredentialStatus>('save_openai_key', { apiKey }),
  deleteOpenAIKey: () => invoke<CredentialStatus>('delete_openai_key'),
  readDiscoverySource: (input: import('../features/discovery/contracts').DiscoverySearchInput, workflowId: string) => invoke<import('../features/discovery/contracts').DiscoverySearchOutput>('read_discovery_source', { input, workflowId }),
  resolveDefaultAiChannel: () => invoke<{ channel: ProviderChannel; credentialAvailable: boolean; capabilities: { text: boolean; research: boolean; image: boolean } }>('resolve_default_ai_channel'),
  listProviderChannels: () =>
    invoke<ProviderChannel[]>('list_provider_channels'),
  listProviderChannelTemplates: () =>
    invoke<ProviderChannelTemplate[]>('list_provider_channel_templates'),
  createProviderChannelFromTemplate: (templateId: string) =>
    channelMutation(invoke<ProviderChannel>('create_provider_channel_from_template', { templateId })),
  copyProviderChannelAsCustom: (channelId: string) =>
    channelMutation(invoke<ProviderChannel>('copy_provider_channel_as_custom', { channelId })),
  saveProviderChannel: (input: ProviderChannelInput) =>
    channelMutation(invoke<ProviderChannel>('save_provider_channel', { input })),
  setDefaultProviderChannel: (id: string) =>
    channelMutation(invoke<ProviderChannel>('set_default_provider_channel', { id })),
  deleteProviderChannel: (id: string, deleteCredential: boolean) =>
    channelMutation(invoke<void>('delete_provider_channel', { id, deleteCredential })),
  providerCredentialStatus: (channelId: string) =>
    invoke<CredentialStatus>('provider_credential_status', { channelId }),
  saveProviderCredential: (channelId: string, apiKey: string) =>
    channelMutation(invoke<CredentialStatus>('save_provider_credential', { channelId, apiKey })),
  deleteProviderCredential: (channelId: string) =>
    channelMutation(invoke<CredentialStatus>('delete_provider_credential', { channelId })),
  testProviderChannel: (channelId: string) =>
    channelMutation(invoke<ProviderTestResult>('test_provider_channel', { channelId })),
  testOpenAIConnection: () =>
    invoke<ProviderTestResult>('test_openai_connection'),
  testTextGeneration: (prompt: string) =>
    invoke<ProviderTestResult>('test_text_generation', { prompt }),
  testImageConfiguration: () =>
    invoke<ProviderTestResult>('test_image_configuration'),
  testImageGeneration: (channelId: string) =>
    invoke<ProviderTestResult>('test_image_generation', { channelId }),
  generateProductContent: (input: ProductGenerationInput) =>
    invoke<GenerationDetail>('generate_product_content', { input }),
  listAiGenerations: () =>
    invoke<GenerationSummary[]>('list_ai_generations'),
  getAiGeneration: (id: string) =>
    invoke<GenerationDetail>('get_ai_generation', { id }),
  saveAiGenerationProduct: (input: SaveGenerationProductInput) =>
    invoke<ProductDetail>('save_ai_generation_product', { input }),
  getProductDetail: (id: string) =>
    invoke<ProductDetail>('get_product_detail', { id }),
  prepareProductImagePlan: (input: ProductImagePlanInput) =>
    invoke<ProductImagePlan>('prepare_product_image_plan', { input }),
  executeProductImagePlan: (plan: ProductImagePlan, routePolicy: ImageRoutePolicy) =>
    invoke<ProductImageSetRecord>('execute_product_image_plan', { input: { plan, confirmed: true, routePolicy } }),
  retryProductImage: (itemId: string, routePolicy: ImageRoutePolicy) =>
    invoke<ProductImageSetRecord>('retry_product_image', { input: { itemId, confirmed: true, routePolicy } }),
  listProductImageSets: (productId: string) =>
    invoke<ProductImageSetRecord[]>('list_product_image_sets', { productId }),
  setPrimaryProductImage: (itemId: string) =>
    invoke<ProductImageSetRecord>('set_primary_product_image', { itemId }),
  moveProductImageItem: (itemId: string, direction: -1 | 1) =>
    invoke<ProductImageSetRecord>('move_product_image_item', { itemId, direction }),
  unlinkProductImage: (itemId: string) =>
    invoke<ProductImageSetRecord>('unlink_product_image', { itemId }),
  attachProductAsset: (productId: string, assetId: string, role: ProductImageRole) =>
    invoke<ProductImageSetRecord>('attach_product_asset', { input: { productId, assetId, role } }),
  generateImage: (input: ImageGenerationInput) =>
    invoke<ImageGenerationRecord>('generate_image', { input }),
  listImageGenerations: () =>
    invoke<ImageGenerationRecord[]>('list_image_generations'),
  getImageGeneration: (id: string) =>
    invoke<ImageGenerationRecord>('get_image_generation', { id }),
  browserStatus: () => invoke<BrowserStatus>('browser_status'),
  launchXianyuBrowser: () => invoke<BrowserStatus>('launch_xianyu_browser'),
  inspectXianyuPage: () => invoke<PageInspection>('inspect_xianyu_page'),
  reconnectXianyuBrowser: () => invoke<BrowserDetectionResult>('reconnect_xianyu_browser'),
  createXianyuDiagnostic: () => invoke<DiagnosticResult>('create_xianyu_diagnostic'),
  closeXianyuBrowser: () => invoke<void>('close_xianyu_browser'),
  listAssistedPublishJobs: () => invoke<PublishJobDetail[]>('list_assisted_publish_jobs'),
  getAssistedPublishJob: (jobId: string) =>
    invoke<PublishJobDetail>('get_assisted_publish_job', { jobId }),
  enqueueAssistedPublishJob: (productId: string) =>
    invoke<PublishJobDetail>('enqueue_assisted_publish_job', { productId }),
  refreshPublishSnapshot: (jobId: string) =>
    invoke<PublishJobDetail>('refresh_publish_snapshot', { jobId }),
  startAssistedPublish: (jobId: string, confirmedSnapshot: boolean) =>
    invoke<AssistedPublishResult>('start_assisted_publish', { jobId, confirmedSnapshot }),
  revalidateAssistedPublish: (jobId: string) =>
    invoke<AssistedPublishResult>('revalidate_assisted_publish', { jobId }),
  restoreAssistedPublish: (jobId: string, confirmedSnapshot: boolean) =>
    invoke<AssistedPublishResult>('restore_assisted_publish', { jobId, confirmedSnapshot }),
  retryAssistedPublish: (jobId: string) =>
    invoke<PublishJobDetail>('retry_assisted_publish', { jobId }),
  markAssistedReviewed: (jobId: string) =>
    invoke<PublishJobDetail>('mark_assisted_reviewed', { jobId }),
  detectAssistedPublishResult: (jobId: string) =>
    invoke<PublishResultDetection>('detect_assisted_publish_result', { jobId }),
  confirmAssistedOutcome: (jobId: string, outcome: 'published' | 'failed', publishedUrl: string | null) =>
    invoke<PublishJobDetail>('confirm_assisted_outcome', { jobId, outcome, publishedUrl }),
  cancelAssistedPublish: (jobId: string) =>
    invoke<PublishJobDetail>('cancel_assisted_publish', { jobId }),
}
export function asAppError(error: unknown): {
  code?: string
  httpStatus?: number
  requestId?: string
  messageKey: string
  detail?: string
} {
  if (typeof error === 'object' && error !== null) {
    const candidate = error as Record<string, unknown>
    if (typeof candidate.messageKey === 'string') {
      const code = typeof candidate.code === 'string' ? candidate.code : undefined
      const rawKey = candidate.messageKey
      const safeKey = code && errorMessageKeys[code] ? errorMessageKeys[code] : rawKey
      return {
        ...(code ? { code } : {}),
        ...(typeof candidate.httpStatus === 'number' ? { httpStatus: candidate.httpStatus } : {}),
        ...(typeof candidate.requestId === 'string' ? { requestId: candidate.requestId } : {}),
        messageKey: safeKey,
        ...(typeof candidate.detail === 'string'
          ? { detail: candidate.detail }
          : {}),
      }
    }
  }
  if (typeof error === 'string') {
    try {
      return asAppError(JSON.parse(error) as unknown)
    } catch {
      return { messageKey: 'errors.unknown', detail: error }
    }
  }
  return { messageKey: 'errors.unknown' }
}

const errorMessageKeys: Record<string, string> = {
  RESEARCH_PROVIDER_NOT_CONFIGURED: 'fresh.required',
  PROVIDER_NOT_CONFIGURED: 'fresh.required',
  API_KEY_NOT_CONFIGURED: 'fresh.missingCredential',
  AI_CHANNEL_NOT_CONFIGURED: 'fresh.noChannel',
  AI_DEFAULT_CHANNEL_REQUIRED: 'fresh.selectDefault',
  RESEARCH_CAPABILITY_NOT_ENABLED: 'fresh.researchUnsupported',
  WEB_SEARCH_NOT_SUPPORTED: 'fresh.researchUnsupported',
  RESEARCH_CAPABILITY_UNVERIFIED: 'errors.researchProviderCapabilityNotSupported',
  RESEARCH_CONFIRMATION_REQUIRED: 'errors.unknown',
  NO_RESEARCH_RESULTS: 'errors.unknown',
  MIGRATION_SPACE_INSUFFICIENT: 'errors.migrationSpaceInsufficient',
  MIGRATION_DESTINATION_NOT_EMPTY: 'errors.migrationDestinationNotEmpty',
  MIGRATION_VERIFY_FAILED: 'errors.migrationVerifyFailed',
  NETWORK_ERROR: 'errors.unknown',
  NOT_FOUND: 'errors.unknown',
}
