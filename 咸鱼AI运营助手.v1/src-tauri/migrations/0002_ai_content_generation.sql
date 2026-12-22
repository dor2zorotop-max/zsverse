ALTER TABLE ai_generations ADD COLUMN mode TEXT NOT NULL DEFAULT 'create'
  CHECK (mode IN ('create', 'optimize'));
ALTER TABLE ai_generations ADD COLUMN service_type TEXT NOT NULL DEFAULT 'custom'
  CHECK (service_type IN ('store_poster', 'pdf_image_editing', 'ai_portrait', 'custom'));
ALTER TABLE ai_generations ADD COLUMN prompt_version TEXT NOT NULL DEFAULT 'm1.placeholder';
ALTER TABLE ai_generations ADD COLUMN request_data_json TEXT NOT NULL DEFAULT '{}';
ALTER TABLE ai_generations ADD COLUMN structured_output_json TEXT;
ALTER TABLE ai_generations ADD COLUMN source_product_id TEXT REFERENCES products(id) ON DELETE SET NULL;
ALTER TABLE ai_generations ADD COLUMN input_tokens INTEGER;
ALTER TABLE ai_generations ADD COLUMN output_tokens INTEGER;
ALTER TABLE ai_generations ADD COLUMN total_tokens INTEGER;
ALTER TABLE ai_generations ADD COLUMN openai_request_id TEXT;
ALTER TABLE ai_generations ADD COLUMN error_code TEXT;
ALTER TABLE ai_generations ADD COLUMN error_message_sanitized TEXT;
ALTER TABLE ai_generations ADD COLUMN completed_at TEXT;

ALTER TABLE product_variants ADD COLUMN label TEXT;
ALTER TABLE product_variants ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0;
ALTER TABLE product_variants ADD COLUMN source_generation_id TEXT REFERENCES ai_generations(id) ON DELETE SET NULL;

CREATE TABLE IF NOT EXISTS product_keywords (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  keyword TEXT NOT NULL,
  keyword_type TEXT NOT NULL CHECK (keyword_type IN ('core', 'long_tail', 'scene')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  source_generation_id TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (source_generation_id) REFERENCES ai_generations(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS product_content_metadata (
  product_id TEXT PRIMARY KEY,
  source_generation_id TEXT NOT NULL UNIQUE,
  final_content_json TEXT NOT NULL,
  image_brief_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE,
  FOREIGN KEY (source_generation_id) REFERENCES ai_generations(id) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS idx_ai_generations_created_at ON ai_generations(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_generations_source_product ON ai_generations(source_product_id);
CREATE INDEX IF NOT EXISTS idx_product_variants_generation ON product_variants(source_generation_id);
CREATE INDEX IF NOT EXISTS idx_product_keywords_product ON product_keywords(product_id, keyword_type, sort_order);
CREATE INDEX IF NOT EXISTS idx_product_keywords_generation ON product_keywords(source_generation_id);
