CREATE TABLE research_content_drafts (
  id TEXT PRIMARY KEY,
  research_session_id TEXT NOT NULL REFERENCES research_sessions(id),
  kind TEXT NOT NULL CHECK (kind IN ('xiaohongshu', 'xianyu', 'private_circle')),
  content_json TEXT NOT NULL CHECK (json_valid(content_json)),
  source_product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  product_id TEXT UNIQUE REFERENCES products(id) ON DELETE SET NULL,
  social_post_id TEXT UNIQUE REFERENCES social_posts(id) ON DELETE SET NULL,
  provider_name TEXT NOT NULL,
  model TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  CHECK (product_id IS NULL OR kind = 'xianyu'),
  CHECK (social_post_id IS NULL OR kind = 'xiaohongshu')
);
CREATE TABLE research_content_sources (
  draft_id TEXT NOT NULL REFERENCES research_content_drafts(id) ON DELETE CASCADE,
  research_result_id TEXT NOT NULL REFERENCES research_results(id),
  PRIMARY KEY (draft_id, research_result_id)
);
CREATE INDEX idx_research_content_session ON research_content_drafts(research_session_id, created_at DESC);
CREATE INDEX idx_research_content_sources_result ON research_content_sources(research_result_id);
