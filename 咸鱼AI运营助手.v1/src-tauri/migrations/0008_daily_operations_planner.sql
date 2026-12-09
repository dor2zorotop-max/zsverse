CREATE TABLE daily_plans (
  id TEXT PRIMARY KEY,
  plan_date TEXT NOT NULL UNIQUE,
  target_count INTEGER NOT NULL CHECK (target_count BETWEEN 1 AND 30),
  status TEXT NOT NULL CHECK (status IN ('draft', 'in_progress', 'completed')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE daily_plan_items (
  id TEXT PRIMARY KEY,
  daily_plan_id TEXT NOT NULL,
  service_type TEXT NOT NULL CHECK (
    service_type IN ('store_poster', 'pdf_image_editing', 'ai_portrait')
  ),
  title_seed TEXT NOT NULL,
  search_intent TEXT NOT NULL,
  target_customer TEXT NOT NULL DEFAULT '',
  differentiation_angle TEXT NOT NULL DEFAULT '',
  requires_reference_images INTEGER NOT NULL DEFAULT 0 CHECK (requires_reference_images IN (0, 1)),
  production_readiness TEXT NOT NULL CHECK (
    production_readiness IN ('ready', 'needs_reference', 'content_only', 'manual_only', 'blocked')
  ),
  generation_status TEXT NOT NULL CHECK (
    generation_status IN ('planned', 'content_generated', 'image_planned', 'product_created', 'queued_for_publish', 'skipped', 'failed')
  ),
  source_strategy TEXT NOT NULL CHECK (
    source_strategy IN ('template_seed', 'historical_gap_fill', 'rotation_pool', 'manual_added', 'ai_suggested')
  ),
  template_key TEXT,
  concept_hash TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  locked INTEGER NOT NULL DEFAULT 0 CHECK (locked IN (0, 1)),
  last_error_code TEXT,
  last_error_message TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (daily_plan_id) REFERENCES daily_plans(id) ON DELETE CASCADE
);

CREATE TABLE daily_plan_item_products (
  daily_plan_item_id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  ai_generation_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (daily_plan_item_id) REFERENCES daily_plan_items(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
  FOREIGN KEY (ai_generation_id) REFERENCES ai_generations(id) ON DELETE SET NULL
);

ALTER TABLE publish_jobs ADD COLUMN source_type TEXT NOT NULL DEFAULT 'manual'
  CHECK (source_type IN ('manual', 'daily_plan'));
ALTER TABLE publish_jobs ADD COLUMN daily_plan_item_id TEXT REFERENCES daily_plan_items(id) ON DELETE SET NULL;

CREATE INDEX idx_daily_plan_items_plan_order
  ON daily_plan_items(daily_plan_id, sort_order);
CREATE UNIQUE INDEX idx_daily_plan_items_unique_concept
  ON daily_plan_items(daily_plan_id, concept_hash);
CREATE INDEX idx_daily_plan_items_cooldown
  ON daily_plan_items(service_type, concept_hash, created_at DESC);
CREATE INDEX idx_daily_plan_items_status
  ON daily_plan_items(generation_status, production_readiness);
CREATE INDEX idx_daily_plan_products_product
  ON daily_plan_item_products(product_id);
CREATE INDEX idx_publish_jobs_daily_plan_item
  ON publish_jobs(daily_plan_item_id);

INSERT OR IGNORE INTO app_settings (key, value, created_at, updated_at)
VALUES
  ('daily_target_count', '10', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('daily_ratio_store_poster', '40', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('daily_ratio_pdf', '30', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('daily_ratio_portrait', '30', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('daily_cooldown_days', '7', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('daily_auto_generate_images', 'false', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('daily_pdf_skip_images', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  ('daily_portrait_requires_reference', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
