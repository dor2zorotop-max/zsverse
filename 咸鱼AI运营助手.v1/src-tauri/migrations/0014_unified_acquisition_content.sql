CREATE TABLE IF NOT EXISTS social_posts (
  id TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('xiaohongshu')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  cta TEXT,
  topic TEXT,
  content_goal TEXT,
  style TEXT,
  source_type TEXT NOT NULL CHECK (source_type IN (
    'daily_plan', 'manual_topic', 'trend_research', 'performance_feedback',
    'ai_expansion', 'existing_content'
  )),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reviewed', 'ready', 'published', 'archived')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  published_at TEXT
);

CREATE TABLE IF NOT EXISTS social_post_variants (
  id TEXT PRIMARY KEY,
  social_post_id TEXT NOT NULL,
  variant_type TEXT NOT NULL CHECK (variant_type IN ('title')),
  content TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_selected INTEGER NOT NULL DEFAULT 0 CHECK (is_selected IN (0, 1)),
  created_at TEXT NOT NULL,
  FOREIGN KEY (social_post_id) REFERENCES social_posts(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_social_posts_platform_status
  ON social_posts(platform, status);
CREATE INDEX IF NOT EXISTS idx_social_posts_updated_at
  ON social_posts(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_social_post_variants_post_sort
  ON social_post_variants(social_post_id, variant_type, sort_order);
CREATE UNIQUE INDEX IF NOT EXISTS idx_social_post_one_selected_title
  ON social_post_variants(social_post_id, variant_type)
  WHERE variant_type = 'title' AND is_selected = 1;

CREATE TABLE IF NOT EXISTS research_sessions (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  target_platform TEXT NOT NULL CHECK (target_platform IN ('xianyu', 'xiaohongshu')),
  time_window TEXT NOT NULL CHECK (time_window IN ('last_24_hours', 'last_3_days', 'last_7_days', 'last_30_days')),
  language TEXT NOT NULL,
  region TEXT NOT NULL,
  provider_channel_id TEXT REFERENCES provider_channels(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'running', 'completed', 'failed', 'cancelled')),
  query_count INTEGER NOT NULL DEFAULT 0 CHECK (query_count >= 0),
  created_at TEXT NOT NULL,
  started_at TEXT,
  completed_at TEXT,
  error_code TEXT
);

CREATE TABLE IF NOT EXISTS research_results (
  id TEXT PRIMARY KEY,
  research_session_id TEXT NOT NULL,
  title TEXT NOT NULL,
  canonical_url TEXT NOT NULL,
  source_domain TEXT NOT NULL,
  published_at TEXT,
  retrieved_at TEXT NOT NULL,
  snippet TEXT,
  query TEXT NOT NULL,
  relevance REAL CHECK (relevance IS NULL OR (relevance >= 0 AND relevance <= 1)),
  source_type TEXT NOT NULL CHECK (source_type IN ('official', 'major_media', 'professional_site', 'community', 'unknown')),
  normalized_title TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (research_session_id, canonical_url),
  FOREIGN KEY (research_session_id) REFERENCES research_sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS trend_clusters (
  id TEXT PRIMARY KEY,
  research_session_id TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  freshness TEXT CHECK (freshness IS NULL OR freshness IN ('fresh', 'aging', 'stale', 'unknown')),
  relevance REAL CHECK (relevance IS NULL OR (relevance >= 0 AND relevance <= 1)),
  status TEXT NOT NULL DEFAULT 'unused' CHECK (status IN ('unused', 'saved', 'used', 'ignored')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (research_session_id) REFERENCES research_sessions(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS trend_cluster_results (
  trend_cluster_id TEXT NOT NULL,
  research_result_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (trend_cluster_id, research_result_id),
  FOREIGN KEY (trend_cluster_id) REFERENCES trend_clusters(id) ON DELETE CASCADE,
  FOREIGN KEY (research_result_id) REFERENCES research_results(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS social_post_sources (
  social_post_id TEXT NOT NULL,
  research_result_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (social_post_id, research_result_id),
  FOREIGN KEY (social_post_id) REFERENCES social_posts(id) ON DELETE CASCADE,
  FOREIGN KEY (research_result_id) REFERENCES research_results(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_research_sessions_status_created
  ON research_sessions(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_research_results_session_created
  ON research_results(research_session_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_research_results_domain_title
  ON research_results(source_domain, normalized_title);
CREATE INDEX IF NOT EXISTS idx_trend_clusters_session_status
  ON trend_clusters(research_session_id, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_trend_cluster_results_result
  ON trend_cluster_results(research_result_id);
CREATE INDEX IF NOT EXISTS idx_social_post_sources_result
  ON social_post_sources(research_result_id);
