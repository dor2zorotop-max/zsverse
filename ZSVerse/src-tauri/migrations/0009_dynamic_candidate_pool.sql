CREATE TABLE candidate_concepts (
  id TEXT PRIMARY KEY,
  service_type TEXT NOT NULL CHECK (service_type IN ('store_poster', 'pdf_image_editing', 'ai_portrait')),
  concept TEXT NOT NULL,
  search_intent TEXT NOT NULL,
  target_customer TEXT NOT NULL DEFAULT '',
  differentiation_angle TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL CHECK (source IN ('builtin_seed', 'template_expansion', 'ai_expansion', 'manual')),
  normalized_hash TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_used_at TEXT,
  times_used INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX idx_candidate_concepts_service ON candidate_concepts(service_type, last_used_at, times_used);
CREATE INDEX idx_candidate_concepts_intent ON candidate_concepts(service_type, search_intent);

ALTER TABLE daily_plan_items ADD COLUMN similarity_warning INTEGER NOT NULL DEFAULT 0 CHECK (similarity_warning IN (0, 1));
ALTER TABLE daily_plan_items ADD COLUMN similarity_warning_message TEXT;

INSERT OR IGNORE INTO app_settings (key, value, created_at, updated_at)
VALUES
  ('daily_allow_ai_expansion', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('daily_historical_similarity_enabled', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));

INSERT OR IGNORE INTO candidate_concepts
  (id, service_type, concept, search_intent, target_customer, differentiation_angle, source, normalized_hash, created_at)
SELECT
  'builtin-' || lower(hex(randomblob(16))),
  service_type,
  title_seed,
  search_intent,
  target_customer,
  differentiation_angle,
  CASE WHEN source_strategy = 'rotation_pool' THEN 'builtin_seed' ELSE 'manual' END,
  concept_hash,
  created_at
FROM daily_plan_items
WHERE NOT EXISTS (SELECT 1 FROM candidate_concepts WHERE normalized_hash = daily_plan_items.concept_hash);
