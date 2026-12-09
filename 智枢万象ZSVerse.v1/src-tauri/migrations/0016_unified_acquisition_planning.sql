-- Extend the existing daily plan without changing M4 items or their production pipeline.
CREATE TABLE acquisition_plan_candidates (
  id TEXT PRIMARY KEY,
  daily_plan_id TEXT NOT NULL REFERENCES daily_plans(id),
  platform TEXT NOT NULL CHECK(platform IN ('xianyu','xiaohongshu')),
  topic TEXT NOT NULL CHECK(length(trim(topic)) BETWEEN 1 AND 500),
  service_type TEXT,
  source_type TEXT NOT NULL CHECK(source_type IN ('daily_plan','manual_topic','trend_research','performance_feedback','ai_expansion','existing_content')),
  research_session_id TEXT REFERENCES research_sessions(id),
  content_goal TEXT,
  product_id TEXT REFERENCES products(id),
  created_at TEXT NOT NULL,
  CHECK((source_type = 'trend_research' AND research_session_id IS NOT NULL) OR (source_type <> 'trend_research' AND research_session_id IS NULL))
);
CREATE INDEX idx_acquisition_candidates_plan ON acquisition_plan_candidates(daily_plan_id, created_at);
CREATE TABLE acquisition_candidate_sources (
  candidate_id TEXT NOT NULL REFERENCES acquisition_plan_candidates(id),
  research_result_id TEXT NOT NULL REFERENCES research_results(id),
  PRIMARY KEY(candidate_id, research_result_id)
);
-- One shared workflow store supports both manual and research input. Preserve B2 tables
-- as migration history and copy every existing draft/source into the unified store.
CREATE TABLE acquisition_drafts (
  id TEXT PRIMARY KEY,
  research_session_id TEXT REFERENCES research_sessions(id),
  kind TEXT NOT NULL CHECK(kind IN ('xiaohongshu','xianyu','private_circle')),
  content_json TEXT NOT NULL CHECK(json_valid(content_json)),
  source_product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  product_id TEXT UNIQUE REFERENCES products(id) ON DELETE SET NULL,
  social_post_id TEXT UNIQUE REFERENCES social_posts(id) ON DELETE SET NULL,
  provider_name TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  topic TEXT NOT NULL DEFAULT '',
  content_goal TEXT,
  candidate_id TEXT REFERENCES acquisition_plan_candidates(id),
  CHECK(product_id IS NULL OR kind='xianyu'),
  CHECK(social_post_id IS NULL OR kind='xiaohongshu')
);
INSERT INTO acquisition_drafts(id,research_session_id,kind,content_json,source_product_id,product_id,social_post_id,provider_name,model,created_at,updated_at,topic,content_goal)
 SELECT d.id,d.research_session_id,d.kind,d.content_json,d.source_product_id,d.product_id,d.social_post_id,d.provider_name,d.model,d.created_at,d.updated_at,s.topic, (SELECT CASE WHEN json_valid(value) THEN json_extract(value,'$.userIntent') END FROM app_settings WHERE key='research_request:' || s.id)
 FROM research_content_drafts d JOIN research_sessions s ON s.id=d.research_session_id;
CREATE TABLE acquisition_draft_sources (
  draft_id TEXT NOT NULL REFERENCES acquisition_drafts(id),
  research_result_id TEXT NOT NULL REFERENCES research_results(id),
  PRIMARY KEY(draft_id, research_result_id)
);
INSERT INTO acquisition_draft_sources SELECT * FROM research_content_sources;
CREATE INDEX idx_acquisition_drafts_session ON acquisition_drafts(research_session_id, created_at DESC);
CREATE INDEX idx_acquisition_drafts_candidate ON acquisition_drafts(candidate_id);
CREATE TABLE social_post_assets (
  social_post_id TEXT NOT NULL REFERENCES social_posts(id),
  asset_id TEXT NOT NULL REFERENCES assets(id),
  PRIMARY KEY(social_post_id, asset_id)
);
