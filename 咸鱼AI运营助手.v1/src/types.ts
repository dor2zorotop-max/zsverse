export type Language = 'zh-CN' | 'en-US'
export type PageId =
  | 'discovery'
  | 'today'
  | 'templates'
  | 'center'
  | 'assistant'
  | 'products'
  | 'ai'
  | 'research'
  | 'assets'
  | 'publish'
  | 'analytics'
  | 'privacy'
  | 'settings'

export interface ContentTemplate {
  id: string
  title: string
  platform: 'xiaohongshu' | 'xianyu' | 'private_circle'
  body: string
  libraryId: string | null
  createdAt: string
  updatedAt: string
}

export interface ContentTemplateInput {
  id: string | null
  title: string
  platform: ContentTemplate['platform']
  body: string
  libraryId?: string | null
}
export interface TemplateLibrary { id: string; name: string; sortOrder: number; createdAt: string; updatedAt: string }

export interface ChatSession { id: string; title: string; researchEnabled: boolean; createdAt: string; updatedAt: string }
export interface ChatMessage { id: string; sessionId: string; role: 'user' | 'assistant' | 'system'; content: string; createdAt: string }
export interface ChatAttachment { id: string; sessionId: string; messageId: string | null; fileName: string; mimeType: string; sizeBytes: number; storagePath: string; createdAt: string }
export interface ChatSessionDetail { session: ChatSession; messages: ChatMessage[]; attachments: ChatAttachment[] }

export type SettingsSection =
  | 'general'
  | 'appearance'
  | 'storage'
  | 'api'
  | 'platforms'
  | 'safety'
  | 'advanced'

export interface AppErrorPayload {
  code: string
  messageKey: string
  detail?: string
}
export interface BootstrapStatus {
  dataRoot: string | null
  firstRunComplete: boolean
  language: Language
  recommendedDataRoot: string | null
  startupErrorKey: string | null
}

export interface PathValidation {
  valid: boolean
  writable: boolean
  availableBytes: number
  warnings: string[]
  errorKey: string | null
}

export interface ModelSettings {
  operationsModel: string
  advancedModel: string
  imageModel: string
}

export interface ModelSettingsInput extends ModelSettings {}

export interface AppSettings {
  language: Language
  dataRoot: string
  databasePath: string
  assetPath: string
  generatedPath: string
  browserProfilePath: string
  browserBinariesPath: string
  logPath: string
  backupPath: string
  dataSizeBytes: number
  freeSpaceBytes: number
  schemaVersion: number
  appVersion: string
  models: ModelSettings
  launchMinimized: boolean
  defaultResearchChannelId: string | null
}

export type ProductStatus = 'draft' | 'active' | 'archived'

export type TargetPlatform = 'xianyu' | 'xiaohongshu'
export type ContentSourceType =
  | 'daily_plan'
  | 'manual_topic'
  | 'trend_research'
  | 'performance_feedback'
  | 'ai_expansion'
  | 'existing_content'
export type SocialPostStatus = 'draft' | 'reviewed' | 'ready' | 'published' | 'archived'
export type SocialPostVariantType = 'title'

export interface SocialPost {
  id: string
  platform: TargetPlatform
  title: string
  body: string
  cta: string | null
  topic: string | null
  contentGoal: string | null
  style: string | null
  sourceType: ContentSourceType
  status: SocialPostStatus
  createdAt: string
  updatedAt: string
  publishedAt: string | null
}

export interface SocialPostVariant {
  id: string
  socialPostId: string
  variantType: SocialPostVariantType
  content: string
  sortOrder: number
  isSelected: boolean
  createdAt: string
}

export interface SocialPostDetail {
  post: SocialPost
  variants: SocialPostVariant[]
}

export interface CreateSocialPostInput {
  platform: TargetPlatform
  title: string
  body: string
  cta: string | null
  topic: string | null
  contentGoal: string | null
  style: string | null
  sourceType: ContentSourceType
}

export interface UpdateSocialPostInput extends Omit<CreateSocialPostInput, 'platform'> {
  id: string
}

export type AcquisitionContentKind = 'product' | 'social_post'
export interface AcquisitionContentItem {
  id: string
  platform: TargetPlatform
  contentKind: AcquisitionContentKind
  title: string
  topic: string | null
  serviceType: ServiceType | null
  sourceType: ContentSourceType
  status: string
  createdAt: string
  updatedAt: string
}

export type ResearchTimeWindow = 'last_24_hours' | 'last_3_days' | 'last_7_days' | 'last_15_days' | 'last_30_days'
export type ResearchProtocol = 'responses_web_search' | 'generic_search_endpoint' | 'manual_sources'
export type ResearchSessionStatus = 'draft' | 'running' | 'completed' | 'failed' | 'cancelled'
export type ResearchSourceType = 'official' | 'major_media' | 'professional_site' | 'community' | 'unknown'
export type TrendClusterStatus = 'unused' | 'saved' | 'used' | 'ignored'
export type Freshness = 'fresh' | 'aging' | 'stale' | 'unknown'

export interface ResearchRequest {
  topic: string
  targetPlatform: TargetPlatform
  timeWindow: ResearchTimeWindow
  language: string
  region: string
  maxQueries: number
  userIntent: string | null
}

export interface CreateResearchSessionInput {
  request: ResearchRequest
  providerChannelId: string | null
}

export interface ResearchResponse {
  providerChannelId: string | null
  providerFamily: ProviderFamily
  queries: string[]
  results: ResearchResultDraft[]
  startedAt: string
  completedAt: string
  requestCount: number
  queryCount: number
  requestId: string | null
  citations: ResearchCitation[]
}

export interface ResearchResultDraft {
  title: string
  canonicalUrl: string
  sourceDomain: string
  publishedAt: string | null
  retrievedAt: string
  snippet: string | null
  query: string
  relevance: number | null
  sourceType: ResearchSourceType
}

export interface ResearchResult extends ResearchResultDraft {
  id: string
  researchSessionId: string
  createdAt: string
}

export interface ResearchSession {
  id: string
  topic: string
  targetPlatform: TargetPlatform
  timeWindow: ResearchTimeWindow
  language: string
  region: string
  providerChannelId: string | null
  status: ResearchSessionStatus
  queryCount: number
  createdAt: string
  startedAt: string | null
  completedAt: string | null
  errorCode: string | null
}

export interface TrendCluster {
  id: string
  researchSessionId: string
  title: string
  summary: string
  freshness: Freshness | null
  relevance: number | null
  status: TrendClusterStatus
  createdAt: string
  updatedAt: string
}

export interface Product {
  id: string
  sku: string
  category: string
  title: string
  description: string
  price: number
  status: ProductStatus
  serviceType: ServiceType | null
  publishStatus: 'unpublished' | 'published'
  publishedAt: string | null
  publishedUrl: string | null
  createdAt: string
  updatedAt: string
}

export interface ProductInput {
  id: string | null
  sku: string
  category: string
  title: string
  description: string
  price: number
  status: ProductStatus
}

export interface DashboardSummary {
  planned: number
  planTarget: number
  pending: number
  published: number
  aiAssets: number
}

export type MetricSource = 'manual' | 'xianyu_web' | 'import'
export type ListingStatus = 'active' | 'sold' | 'delisted' | 'deleted' | 'unknown'
export type AnalyticsWindow = 'days7' | 'days14' | 'days30' | 'days90' | 'all'
export type ScoreGoal = 'balanced' | 'traffic' | 'inquiry' | 'orders' | 'revenue'

export interface CreateMetricSnapshotInput {
  productId: string
  capturedAt: string | null
  views: number | null
  wants: number | null
  inquiries: number | null
  validInquiries: number | null
  orders: number | null
  revenueCumulative: number | null
  listingStatus: ListingStatus | null
  notes: string | null
}

export interface PublishedMetricSnapshot {
  id: string
  productId: string
  publishJobId: string | null
  itemId: string | null
  capturedAt: string
  source: MetricSource
  adapterVersion: string | null
  views: number | null
  wants: number | null
  inquiries: number | null
  validInquiries: number | null
  orders: number | null
  revenueCumulative: number | null
  listingStatus: ListingStatus | null
  notes: string | null
  anomalyFields: string[]
  createdAt: string
}

export interface MetricDelta {
  views: number | null
  wants: number | null
  inquiries: number | null
  validInquiries: number | null
  orders: number | null
  revenueCumulative: number | null
}

export interface DerivedMetrics {
  listingAgeDays: number | null
  viewsPerDay: number | null
  wantsPerView: number | null
  inquiriesPerView: number | null
  ordersPerView: number | null
  ordersPerInquiry: number | null
  revenuePerView: number | null
  revenuePerOrder: number | null
  recentDelta: MetricDelta
}

export interface PublishedProductPerformance {
  productId: string
  title: string
  serviceType: string | null
  searchIntent: string | null
  concept: string | null
  differentiationAngle: string | null
  themeKey: string | null
  publishedAt: string
  publishedUrl: string | null
  latest: PublishedMetricSnapshot | null
  snapshotCount: number
  derived: DerivedMetrics
  performanceScore: number | null
}

export interface PerformanceOverview {
  publishedCount: number
  activeCount: number
  knownViews: number | null
  knownWants: number | null
  knownInquiries: number | null
  knownOrders: number | null
  knownRevenue: number | null
  publishedLast7Days: number
  viewGrowthLast7Days: number | null
  missingInquiriesCount: number
}

export interface PerformanceAggregate {
  key: string
  publishedCount: number
  knownMetricCount: number
  meanViews: number | null
  medianViews: number | null
  meanViewsPerDay: number | null
  meanInquiries: number | null
  orders: number | null
  revenue: number | null
  confidence: 'insufficient_data' | 'low_confidence' | 'preliminary'
}

export interface RecommendationEvidence {
  window: AnalyticsWindow
  metric: string
  sampleSize: number
  comparison: string
}

export interface PlannerRatioRecommendation {
  targetCount: number
  storePosterRatio: number
  pdfRatio: number
  portraitRatio: number
  reason: string
  increaseServiceType: string | null
  decreaseServiceType: string | null
}

export interface ApplyRecommendationInput {
  recommendationId: string
  confirmed: boolean
}

export interface PerformanceRecommendation {
  id: string
  kind: string
  status: 'pending' | 'applied' | 'dismissed'
  evidence: RecommendationEvidence
  recommendation: PlannerRatioRecommendation
  createdAt: string
  appliedAt: string | null
  dismissedAt: string | null
}

export interface PerformanceDashboard {
  window: AnalyticsWindow
  scoreGoal: ScoreGoal
  scoreWeights: Record<string, number>
  overview: PerformanceOverview
  products: PublishedProductPerformance[]
  serviceTypes: PerformanceAggregate[]
  themes: PerformanceAggregate[]
  recommendations: PerformanceRecommendation[]
}

export interface SyncMetricItemResult {
  productId: string
  status: 'success' | 'failed'
  snapshot: PublishedMetricSnapshot | null
  errorCode: string | null
  errorMessageKey: string | null
}

export interface MetricsExportResult {
  path: string
  rowCount: number
}

export interface Asset {
  id: string
  productId: string | null
  productSku: string | null
  productTitle: string | null
  localPath: string
  originalName: string
  assetType: 'image' | 'document'
  mimeType: string
  origin: string
  sizeBytes: number
  createdAt: string
  provider: string | null
  model: string | null
  productImageRole: ProductImageRole | null
  actualSize: string | null
  finalSize: string | null
  rawPath: string | null
  finalPath: string | null
  postProcessed: boolean
}

export interface CredentialStatus {
  configured: boolean
  maskedPreview: string | null
}

export interface ProviderTestResult {
  success: boolean
  message: string
  output: string | null
}

export interface BrowserStatus {
  available: boolean
  state: string
  engine: 'system_edge'
  executablePath: string | null
  profilePath: string
  binariesPath: string
  downloadsPath: string
  diagnosticsPath: string
  tempPath: string
  publishMode: string
  adapterVersion: string
  connected: boolean
  processRunning: boolean
  processId: number | null
  launchTimestamp: string | null
  cdpHost: '127.0.0.1'
  cdpPort: number | null
  cdpReachable: boolean
  pageCount: number
  currentUrl: string | null
  adapterDetectable: boolean
  canReconnect: boolean
  errorCode: string | null
}

export type XianyuLoginState = 'unknown' | 'logged_out' | 'login_required' | 'logged_in' | 'security_verification_required'
export type XianyuPageState = 'unknown' | 'home' | 'login' | 'publish_form' | 'publish_success' | 'security_verification' | 'unsupported' | 'network_error' | 'browser_closed'

export interface FieldDetection {
  detected: boolean
  selectorType: string | null
  accessibleName: string | null
}

export interface PageInspection {
  adapterVersion: string
  pageState: XianyuPageState
  loginState: XianyuLoginState
  url: string
  title: string
  titleField: FieldDetection
  descriptionField: FieldDetection
  priceField: FieldDetection
  imageUpload: FieldDetection
  finalSubmit: FieldDetection
  fingerprint: {
    pathMatches: boolean
    imageSignal: boolean
    descriptionSignal: boolean
    priceSignal: boolean
    finalSubmitSignal: boolean
    matched: boolean
  }
  structureChanged: boolean
  securityChallenge: boolean
}

export interface BrowserDetectionResult {
  browser: BrowserStatus
  inspection: PageInspection
}

export interface DiagnosticResult {
  directory: string
  screenshotPath: string
  snapshotPath: string
  browser: BrowserStatus
  inspection: PageInspection
}

export interface MigrationResult {
  dataRoot: string
  oldRootRetained: string
  copiedFiles: number
  copiedBytes: number
}
export interface TemplateStoragePreview { currentPath: string; destination: string; availableBytes: number; requiredBytes: number; fileCount: number; verified: boolean }

export type ServiceType = 'store_poster' | 'pdf_image_editing' | 'ai_portrait' | 'custom'
export type ProductionReadiness = 'ready' | 'needs_reference' | 'content_only' | 'manual_only' | 'blocked'
export type PlanItemStatus = 'planned' | 'content_generated' | 'image_planned' | 'product_created' | 'queued_for_publish' | 'skipped' | 'failed'
export type CandidateSource = 'template_seed' | 'historical_gap_fill' | 'rotation_pool' | 'manual_added' | 'ai_suggested'

export interface DailyStrategy {
  targetCount: number
  storePosterRatio: number
  pdfRatio: number
  portraitRatio: number
  cooldownDays: number
  autoGenerateImages: boolean
  pdfSkipImages: boolean
  portraitRequiresReference: boolean
  allowAiExpansion: boolean
  historicalSimilarityEnabled: boolean
}

export interface DailyPlanItem {
  id: string
  dailyPlanId: string
  serviceType: Exclude<ServiceType, 'custom'>
  titleSeed: string
  searchIntent: string
  targetCustomer: string
  differentiationAngle: string
  requiresReferenceImages: boolean
  productionReadiness: ProductionReadiness
  generationStatus: PlanItemStatus
  publishStatus: 'not_queued' | 'queued' | 'published_confirmed' | 'cancelled' | 'needs_attention'
  sourceStrategy: CandidateSource
  sortOrder: number
  locked: boolean
  productId: string | null
  lastErrorCode: string | null
  lastErrorMessage: string | null
  similarityWarning: boolean
  similarityWarningMessage: string | null
  createdAt: string
  updatedAt: string
}

export interface DailyPlan {
  id: string
  date: string
  targetCount: number
  status: 'draft' | 'in_progress' | 'completed'
  notes: string
  createdAt: string
  updatedAt: string
  items: DailyPlanItem[]
}

export interface GeneratePlanInput {
  storePosterCount: number
  pdfCount: number
  portraitCount: number
  themePreferences: string
}

export interface ManualPlanItemInput {
  planId: string
  serviceType: Exclude<ServiceType, 'custom'>
  titleSeed: string
  searchIntent: string
  targetCustomer: string
  differentiationAngle: string
  productionReadiness: ProductionReadiness
}

export interface UpdatePlanItemInput {
  id: string
  titleSeed: string
  searchIntent: string
  targetCustomer: string
  differentiationAngle: string
  productionReadiness: ProductionReadiness
  locked: boolean
}

export interface BatchProductionInput {
  planId: string
  itemIds: string[]
  confirmed: boolean
}

export interface BatchProductionPreview {
  readyCount: number
  contentOnlyCount: number
  needsReferenceCount: number
  manualCount: number
  textTaskCount: number
  imageTaskCount: number
  hostedTaskCount: number
  textProvider: string | null
  imageProvider: string | null
  textConfigured: boolean
  imageConfigured: boolean
  autoGenerateImages: boolean
}

export interface BatchItemResult {
  itemId: string
  status: string
  productId: string | null
  imageStatus: string | null
  errorCode: string | null
  errorMessage: string | null
}

export interface BatchProductionResult {
  plan: DailyPlan
  items: BatchItemResult[]
}

export interface PublishQueueItem {
  jobId: string
  productId: string
  title: string
  serviceType: string | null
  hasCover: boolean
  hasDetail: boolean
  readyToPublish: boolean
  sourceType: 'manual' | 'daily_plan'
  status: string
  createdAt: string
}

export type PublishWorkflowStatus =
  | 'queued'
  | 'preflight_failed'
  | 'waiting_for_browser'
  | 'login_required'
  | 'browser_ready'
  | 'filling'
  | 'filled'
  | 'awaiting_manual_review'
  | 'security_verification_required'
  | 'awaiting_manual_publish'
  | 'awaiting_user_confirmation'
  | 'published_confirmed'
  | 'browser_closed'
  | 'network_error'
  | 'failed'
  | 'cancelled'

export interface PublishSnapshotImage {
  assetId: string
  path: string
  mimeType: string
  role: string
  sortOrder: number
  primary: boolean
}

export interface PublishSnapshot {
  id: string
  jobId: string
  productId: string
  sku: string
  serviceType: string
  title: string
  description: string
  price: number
  images: PublishSnapshotImage[]
  primaryCoverAssetId: string | null
  sourceProductUpdatedAt: string
  createdAt: string
}

export interface PublishJobDetail {
  jobId: string
  productId: string
  sku: string
  title: string
  serviceType: string
  sourceType: 'manual' | 'daily_plan'
  workflowStatus: PublishWorkflowStatus
  imageCount: number
  readyToPublish: boolean
  snapshot: PublishSnapshot | null
  productChangedAfterSnapshot: boolean
  lastErrorCode: string | null
  lastErrorMessage: string | null
  publishedAt: string | null
  publishedUrl: string | null
  confirmationSource: 'auto_detected' | 'user_confirmed' | null
  createdAt: string
  updatedAt: string
}

export interface PublishResultDetection {
  job: PublishJobDetail
  evidence: {
    state: 'success' | 'failure' | 'ambiguous' | 'security_verification_required'
    pageUrl: string
    publishedUrl: string | null
    signal: string | null
    securityChallenge: boolean
    trustedItemPage: boolean
    detailLoaded: boolean
    snapshotMatches: boolean
    titleMatches: boolean
    descriptionMatches: boolean
    priceMatches: boolean
    sellerControls: boolean
    publishSource: boolean
  }
}

export interface PublishPreflight {
  status: 'ready' | 'needs_attention' | 'blocked'
  issues: string[]
  imageCount: number
}

export interface PageDraftValidation {
  titleSupported: boolean
  titleMatches: boolean
  descriptionMatches: boolean
  priceMatches: boolean
  imagesUploaded: number
  imagePreviewCount: number
  imagePreviewDetected: boolean
  securityChallengeAbsent: boolean
  finalSubmitDetected: boolean
  finalSubmitClickCount: number
  manualFields: string[]
}

export interface AssistedPublishResult {
  job: PublishJobDetail
  preflight: PublishPreflight
  validation: PageDraftValidation | null
}
export type GenerationMode = 'create' | 'optimize'
export type ModelMode = 'standard' | 'advanced'
export type RiskLevel = 'low' | 'medium' | 'high'

export interface ProductGenerationInput {
  mode: GenerationMode
  serviceType: ServiceType
  brief: string
  targetCustomer: string
  sellingPoints: string[]
  tone: string
  seedKeywords: string[]
  expectedPriceMin: number | null
  expectedPriceMax: number | null
  notes: string
  modelMode: ModelMode
  sourceProductId: string | null
}

export interface ProductConcept {
  name: string
  category: string
  serviceType: ServiceType
  positioning: string
  targetCustomer: string
}

export interface ProductKeywords {
  core: string[]
  longTail: string[]
  scene: string[]
}

export interface TitleVariant {
  text: string
  angle: string
  primaryKeywords: string[]
}

export interface ProductDescription {
  summary: string
  serviceScope: string[]
  deliverables: string[]
  workflow: string[]
  revisionNotes: string
  buyerNotes: string[]
  body: string
}

export interface PricingSuggestion {
  currency: 'CNY'
  suggestedEntryPrice: number
  suggestedMin: number
  suggestedMax: number
  note: string
}

export interface ImageBrief {
  purpose: string
  recommendedAspectRatio: string
  visualDirection: string
  mainSubject: string
  composition: string
  environment: string
  lighting: string
  textOverlaySuggestions: string[]
  requiredAssets: string[]
  avoidElements: string[]
}

export interface ComplianceReview {
  needsReview: boolean
  riskLevel: RiskLevel
  notes: string[]
}

export interface ProductContentPackage {
  concept: ProductConcept
  keywords: ProductKeywords
  titles: TitleVariant[]
  description: ProductDescription
  pricing: PricingSuggestion
  imageBrief: ImageBrief
  compliance: ComplianceReview
}

export interface TokenUsage {
  inputTokens: number | null
  outputTokens: number | null
  totalTokens: number | null
}

export interface GenerationSummary {
  id: string
  productId: string | null
  sourceProductId: string | null
  provider: string
  model: string
  mode: GenerationMode
  serviceType: ServiceType
  promptVersion: string
  status: string
  conceptName: string | null
  createdAt: string
  completedAt: string | null
}

export interface GenerationDetail extends GenerationSummary {
  requestData: ProductGenerationInput
  package: ProductContentPackage | null
  usage: TokenUsage
  openaiRequestId: string | null
  errorCode: string | null
  errorMessage: string | null
}

export interface SaveGenerationProductInput {
  candidateId?: string | null
  generationId: string
  selectedTitleIndex: number
  finalPackage: ProductContentPackage
}

export interface ProductVariantRecord {
  id: string
  label: string
  content: string
  isSelected: boolean
  sortOrder: number
  sourceGenerationId: string | null
}

export interface ProductKeywordRecord {
  id: string
  keyword: string
  keywordType: 'core' | 'long_tail' | 'scene'
  sortOrder: number
  sourceGenerationId: string | null
}

export interface ProductAiContent {
  sourceGenerationId: string
  promptVersion: string
  imageBrief: ImageBrief
  userEdited: boolean
}

export interface ProductDetail {
  product: Product
  variants: ProductVariantRecord[]
  keywords: ProductKeywordRecord[]
  aiContent: ProductAiContent | null
}

export type ChannelRole = 'text' | 'image' | 'research'
export type ProviderFamily = 'openai_official' | 'gemini_official' | 'openai_compatible_custom' | 'dasein_ai'
export type AuthType = 'bearer' | 'api_key_header'
export type ChannelKind = 'preset' | 'custom'

export interface ChannelCapabilities {
  supportsStructuredText: boolean
  supportsImageGeneration: boolean
  supportsImageEditing: boolean
  supportsReferenceImages: boolean
  maxReferenceImages: number
  supportedReferenceMimeTypes: string[]
  supportsStrictJsonSchema: boolean
  supportsCustomBaseUrl: boolean
  acceptsB64Json: boolean
  acceptsUrl: boolean
  verification: string
  supportsWebSearch: boolean
  researchProtocol: ResearchProtocol | null
  researchCapabilityStatus?: ResearchCapabilityStatus
  lastVerifiedAt?: string | null
  lastTestStatus?: string | null
  lastHttpStatus?: number | null
  lastErrorCode?: string | null
  requestId?: string | null
}

export interface ChannelConfig {
  channelRole?: ChannelRole | null
  researchSendStore?: boolean | null
  apiProtocol: 'responses' | 'chat_completions' | string | null
  authHeaderName: string | null
  timeoutMs: number | null
  advancedModel: string | null
  imageToolModel: string | null
  hostedHostModel: string | null
  hostedImagePath: string | null
  connectionTestPath: string | null
  responseMode: string | null
  outputFormat: string | null
  sizeEnforcement: string | null
  qualityMapping: string | null
  sendOutputFormat: boolean
}

export interface ProviderChannelInput {
  id: string | null
  role: ChannelRole
  providerFamily: ProviderFamily
  channelKind?: ChannelKind
  presetId?: string | null
  displayName: string
  isEnabled: boolean
  baseUrl: string
  textEndpointPath: string | null
  imageGenerationPath: string | null
  imageEditPath: string | null
  authType: AuthType
  defaultModel: string
  capabilities: ChannelCapabilities
  config: ChannelConfig
}

export interface ProviderChannel extends Omit<ProviderChannelInput, 'id'> {
  id: string
  channelKind: ChannelKind
  presetId: string | null
  isDefault: boolean
  createdAt: string
  updatedAt: string
  runtimeStatus: ChannelRuntimeStatus[]
}

export interface ChannelRuntimeStatus {
  route: 'direct' | 'hosted' | 'connection' | 'text' | 'research'
  lastSuccessAt: string | null
  lastFailureAt: string | null
  lastHttpStatus: number | null
  lastErrorCode: string | null
  consecutiveFailures: number
  lastRequestId: string | null
}

export interface ProviderChannelTemplate {
  id: string
  displayName: string
  descriptionKey: string
  channel: Omit<ProviderChannelInput, 'id' | 'isEnabled'>
}

export type ImageQuality = 'auto' | 'low' | 'medium' | 'high'
export type ImageOutputFormat = 'auto' | 'png' | 'jpeg' | 'webp'
export type ImageFitMode = 'none' | 'contain' | 'cover_center_crop'
export type ImageRoutePolicy = 'direct_only' | 'direct_then_hosted' | 'hosted_only'
export type ReferenceRole = 'subject' | 'style' | 'clothing' | 'scene' | 'composition' | 'product' | 'other'

export interface ReferenceImageInput {
  assetId: string
  role: ReferenceRole
  sortOrder: number
  note: string
}

export interface ReferenceImage extends ReferenceImageInput {
  managedPath: string
  displayName: string
  mimeType: string
  sizeBytes: number
  createdAt: string
}

export interface ImagePostProcessOptions {
  enforceTargetSize: boolean
  fitMode: ImageFitMode
  upscaleIfSmaller: boolean
  outputFormat: ImageOutputFormat
}

export interface ImageGenerationInput {
  providerChannelId: string | null
  sourceProductId: string | null
  sourceGenerationId: string | null
  prompt: string
  avoidElements: string
  size: string
  quality: ImageQuality
  outputFormat: ImageOutputFormat
  count: number
  routePolicy: ImageRoutePolicy
  references: ReferenceImageInput[]
  postProcess: ImagePostProcessOptions
}

export interface ImageGenerationAsset {
  id: string
  localPath: string
  originalName: string
  mimeType: string
  sizeBytes: number
  actualSize: string
  outputSize: string
  postprocessed: boolean
  rawPath: string
  finalPath: string
  requestedSize: string
  fitMode: ImageFitMode
}

export interface ImageGenerationRecord {
  id: string
  providerChannelId: string | null
  providerName: string
  sourceProductId: string | null
  sourceGenerationId: string | null
  prompt: string
  requestData: ImageGenerationInput
  model: string
  requestedSize: string
  actualSize: string | null
  outputSize: string | null
  quality: string
  outputFormat: string
  status: string
  errorCode: string | null
  errorMessage: string | null
  createdAt: string
  completedAt: string | null
  assets: ImageGenerationAsset[]
  references: ReferenceImage[]
}

export interface ImageStudioSeed {
  sourceProductId: string | null
  sourceGenerationId: string | null
  productTitle: string
  imageBrief: ImageBrief
}

export type ProductImageRole = 'cover' | 'detail' | 'showcase'
export type PromptCompilationMode = 'template' | 'ai_optimized'
export type TextOverlayStrategy = 'none' | 'model_generated' | 'local_post_overlay'

export interface ProductImagePlanInput {
  productId: string
  providerChannelId: string | null
  coverCount: number
  detailCount: number
  promptMode: PromptCompilationMode
  textOverlayStrategy: TextOverlayStrategy
  userRequirements: string
  confirmTextCost: boolean
  references: ReferenceImageInput[]
}

export interface ProductImagePlanItem {
  id: string
  role: ProductImageRole
  purpose: string
  visualAngle: string
  prompt: string
  avoidElements: string
  recommendedSize: string
  quality: ImageQuality
  textOverlayStrategy: TextOverlayStrategy
}

export interface ProductImagePlan {
  id: string
  productId: string
  sourceImageBriefGenerationId: string
  providerChannelId: string
  providerName: string
  model: string
  promptMode: PromptCompilationMode
  items: ProductImagePlanItem[]
  references: ReferenceImageInput[]
  createdAt: string
}

export interface ProductImageItemRecord {
  id: string
  imageSetId: string
  productId: string
  assetId: string | null
  imageGenerationId: string | null
  role: ProductImageRole
  sortOrder: number
  isSelected: boolean
  isPrimaryCover: boolean
  purpose: string
  visualAngle: string
  prompt: string
  avoidElements: string
  requestedSize: string
  quality: string
  textOverlayStrategy: TextOverlayStrategy
  status: 'planned' | 'running' | 'completed' | 'failed'
  errorCode: string | null
  errorMessage: string | null
  rawPath: string | null
  finalPath: string | null
  actualSize: string | null
  finalSize: string | null
  postProcessed: boolean
  fitMode: ImageFitMode
  createdAt: string
  updatedAt: string
}

export interface ProductImageSetRecord {
  id: string
  productId: string
  sourceImageBriefGenerationId: string | null
  providerChannelId: string | null
  providerName: string
  model: string
  promptMode: PromptCompilationMode
  status: 'planned' | 'running' | 'partial' | 'completed' | 'failed'
  plannedCount: number
  completedCount: number
  failedCount: number
  createdAt: string
  updatedAt: string
  items: ProductImageItemRecord[]
  references: ReferenceImage[]
}

export type ResearchCapabilityStatus = 'unsupported' | 'configured' | 'verified' | 'failed'
export interface ResearchCitation {
  url: string; title: string; query: string; outputIndex: number; contentIndex: number
  startIndex: number | null; endIndex: number | null; citedText: string | null
}
export interface ResearchExecutionPreview {
  provider: string; model: string; queryCount: number; timeWindow: ResearchTimeWindow
  mayIncurCost: boolean; recentSessionId: string | null
}
export interface ExecuteResearchInput {
  sessionId: string; confirmedCost: boolean; confirmedUnverified: boolean
}
export interface ResearchExecutionOutput {
  session: ResearchSession; results: ResearchResult[]; requestId: string | null; citations: ResearchCitation[]
}

export type AcquisitionDraftKind = 'xiaohongshu' | 'xianyu' | 'private_circle'
export interface GenerateResearchContentInput {
  sessionId: string | null
  topic?: string | null
  contentGoal?: string | null
  candidateId?: string | null
  resultIds: string[]
  contentKind: AcquisitionDraftKind
  confirmedCost: boolean
  sourceProductId: string | null
  expectedChannelId: string | null
  expectedModel: string | null
}
export interface ResearchContentPreview {
  channelId: string
  provider: string
  model: string
  sourceCount: number
  mayIncurCost: boolean
}
export interface ResearchContentRecord {
  id: string
  draft: AcquisitionContentDraft
  sourceProductId: string | null
  productId: string | null
  socialPostId: string | null
  providerName: string
  model: string
  createdAt: string
  updatedAt: string
}
export interface SaveResearchContentInput {
  id: string
  draft: AcquisitionContentDraft
  materialize: boolean
  sku: string | null
  price: number | null
}
export interface AcquisitionContentDraft {
  kind: AcquisitionDraftKind
  title: string
  body: string
  tags: string[]
  keywords: string[]
  cta: string | null
  coverSuggestion: string | null
  imageBrief: ImageBrief | null
  sourceSessionId: string | null
  titles?: string[]
  hook?: string
  coverTitle?: string
  sourceResultIds: string[]
}

export interface AcquisitionCandidate {
  id: string; dailyPlanId: string; platform: TargetPlatform; topic: string
  serviceType: string | null; sourceType: ContentSourceType; researchSessionId: string | null
  resultIds: string[]; contentGoal: string | null; draftId: string | null; productId?: string | null; socialPostId?: string | null; socialPublishStatus?: SocialPublishStatus | null; feedbackRecommendationId?: string | null; isExploration?: boolean
}
export interface AddCandidateInput {
  platform: TargetPlatform; topic: string; contentGoal: string | null
  researchSessionId: string | null; resultIds: string[]
}
export interface SocialContentDetail {
  detail: SocialPostDetail; record: ResearchContentRecord; sources: ResearchResult[]; assetIds: string[]
}

export type SocialPublishStatus = 'draft' | 'ready' | 'queued' | 'published' | 'archived'
export type PublishPlatform = 'xianyu' | 'xiaohongshu'
export type PublishExecutionMode = 'manual_assisted' | 'approved_api'
export interface PlatformCapability {
  platform: PublishPlatform
  connected: boolean
  authorized: boolean
  automaticPublish: boolean
  executionMode: PublishExecutionMode
  reason: string
}
export type SocialAssetRole = 'xhs_cover' | 'xhs_carousel'
export type SocialPublishAction = 'prepare' | 'queue' | 'reopen_draft' | 'revert_publication'
export interface SocialPublishAsset { assetId: string; role: SocialAssetRole }
export interface SocialPublishEvent {
  id: string; eventType: 'prepared' | 'queued' | 'exported' | 'marked_published' | 'publication_corrected' | 'publication_reverted' | 'draft_reopened'
  eventAt: string; publishedUrl: string | null; metadata: Record<string, unknown> | null
}
export interface SocialPublishDetail {
  item: AcquisitionContentItem; status: SocialPublishStatus; body: string; hashtags: string
  publishedAt: string | null; publishedUrl: string | null; queuedAt: string | null
  lastExportedAt: string | null; exportOutdated: boolean
  assets: SocialPublishAsset[]; sources: ResearchResult[]; events: SocialPublishEvent[]
}
export interface PublicationInput { id: string; publishedAt: string; publishedUrl: string | null; confirmed: boolean }
export interface SocialExportResult { directory: string; exportedAt: string; assetCount: number; sourceCount: number }

export type MetricSubject = { kind: 'xianyu_product' | 'xiaohongshu_post'; id: string }
export interface RawMetrics { impressions: number | null; views: number | null; wants: number | null; likes: number | null; favorites: number | null; comments: number | null; inquiries: number | null; orders: number | null; revenue: number | null }
export interface SubjectSnapshot { id: string; subject: MetricSubject; capturedAt: string; source: MetricSource; metrics: RawMetrics; notes: string | null }
export interface SocialMetricInput { socialPostId: string; capturedAt: string; metrics: RawMetrics; notes: string | null }
export interface Funnel { exposure: number | null; exposureBasis: string | null; engagement: number | null; inquiries: number | null; orders: number | null; revenue: number | null; engagementRate: number | null; inquiryRate: number | null; conversionRate: number | null }
export interface SubjectPerformance { subject: MetricSubject; platform: TargetPlatform; title: string; publishedAt: string; serviceType: string | null; topic: string | null; contentGoal: string | null; contentStyle: string | null; sourceType: ContentSourceType; researchSessions: string[]; researchResults: string[]; trendClusters: string[]; snapshots: SubjectSnapshot[]; funnel: Funnel; previousFunnel: Funnel | null }
export interface KnownTotal { value: number | null; known: number; total: number }
export interface FunnelTotals { exposure: KnownTotal; inquiries: KnownTotal; orders: KnownTotal; revenue: KnownTotal }
export interface AnalyticsGroup { dimension: string; key: string; platform: TargetPlatform; publishedCount: number; totals: FunnelTotals; knownRateCount: number; meanInquiryRate: number | null; confidence: string }
export interface FeedbackRecommendation { id: string; platform: TargetPlatform; dimension: string; key: string; topic: string; action: 'observe' | 'increase' | 'adjust'; reason: string; window: AnalyticsWindow; publishedCount: number; knownRateCount: number; stableCount: number; confidence: string; meanInquiryRate: number | null; platformMedian: number | null; totals: FunnelTotals }
export interface UnifiedDashboard { window: AnalyticsWindow; publishedCount: number; totals: FunnelTotals; subjects: SubjectPerformance[]; groups: AnalyticsGroup[]; recommendations: FeedbackRecommendation[] }
export interface FeedbackPreview { recommendation: FeedbackRecommendation; additions: { platform: TargetPlatform; topic: string; exploration: boolean }[]; removeCount: number; lockedSkipped: number; existingCount: number; explorationTargetPercent: number; token: string }
export interface ApplyFeedbackInput { recommendationId: string; window: AnalyticsWindow; previewToken: string; confirmed: boolean }
