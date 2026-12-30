ALTER TABLE image_generation_assets ADD COLUMN raw_path TEXT;
ALTER TABLE image_generation_assets ADD COLUMN final_path TEXT;
ALTER TABLE image_generation_assets ADD COLUMN requested_size TEXT;
ALTER TABLE image_generation_assets ADD COLUMN final_size TEXT;
ALTER TABLE image_generation_assets ADD COLUMN fit_mode TEXT NOT NULL DEFAULT 'none';

CREATE TABLE product_image_sets (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  source_image_brief_generation_id TEXT,
  provider_channel_id TEXT,
  provider_name TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_mode TEXT NOT NULL CHECK (prompt_mode IN ('template', 'ai_optimized')),
  status TEXT NOT NULL CHECK (status IN ('planned', 'running', 'partial', 'completed', 'failed')),
  planned_count INTEGER NOT NULL CHECK (planned_count BETWEEN 1 AND 5),
  completed_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (source_image_brief_generation_id) REFERENCES ai_generations(id) ON DELETE SET NULL,
  FOREIGN KEY (provider_channel_id) REFERENCES provider_channels(id) ON DELETE SET NULL
);

CREATE TABLE product_image_items (
  id TEXT PRIMARY KEY,
  image_set_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  asset_id TEXT,
  image_generation_id TEXT,
  role TEXT NOT NULL CHECK (role IN ('cover', 'detail', 'showcase')),
  sort_order INTEGER NOT NULL,
  is_selected INTEGER NOT NULL DEFAULT 1 CHECK (is_selected IN (0, 1)),
  is_primary_cover INTEGER NOT NULL DEFAULT 0 CHECK (is_primary_cover IN (0, 1)),
  purpose TEXT NOT NULL,
  visual_angle TEXT NOT NULL,
  prompt_snapshot TEXT NOT NULL,
  avoid_elements TEXT NOT NULL DEFAULT '',
  requested_size TEXT NOT NULL,
  quality TEXT NOT NULL,
  text_overlay_strategy TEXT NOT NULL CHECK (text_overlay_strategy IN ('none', 'model_generated', 'local_post_overlay')),
  status TEXT NOT NULL CHECK (status IN ('planned', 'running', 'completed', 'failed')),
  error_code TEXT,
  error_message_sanitized TEXT,
  raw_path TEXT,
  final_path TEXT,
  actual_size TEXT,
  final_size TEXT,
  post_processed INTEGER NOT NULL DEFAULT 0 CHECK (post_processed IN (0, 1)),
  fit_mode TEXT NOT NULL DEFAULT 'contain',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (image_set_id) REFERENCES product_image_sets(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE SET NULL,
  FOREIGN KEY (image_generation_id) REFERENCES image_generations(id) ON DELETE SET NULL
);

CREATE INDEX idx_product_image_sets_product
  ON product_image_sets(product_id, created_at DESC);
CREATE INDEX idx_product_image_items_set_order
  ON product_image_items(image_set_id, sort_order);
CREATE INDEX idx_product_image_items_product_order
  ON product_image_items(product_id, is_selected DESC, sort_order);
CREATE INDEX idx_product_image_items_asset
  ON product_image_items(asset_id);
CREATE UNIQUE INDEX idx_product_image_primary_cover
  ON product_image_items(product_id)
  WHERE is_primary_cover = 1;
