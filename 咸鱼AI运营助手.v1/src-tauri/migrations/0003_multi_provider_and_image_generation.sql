CREATE TABLE provider_channels (
  id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('text', 'image')),
  provider_family TEXT NOT NULL CHECK (provider_family IN ('openai_official', 'gemini_official', 'openai_compatible_custom')),
  display_name TEXT NOT NULL,
  is_default INTEGER NOT NULL DEFAULT 0 CHECK (is_default IN (0, 1)),
  is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
  base_url TEXT NOT NULL,
  text_endpoint_path TEXT,
  image_generation_path TEXT,
  image_edit_path TEXT,
  auth_type TEXT NOT NULL CHECK (auth_type IN ('bearer', 'api_key_header')),
  default_model TEXT NOT NULL,
  capabilities_json TEXT NOT NULL,
  config_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX idx_provider_channels_default_role
  ON provider_channels(role) WHERE is_default = 1;
CREATE INDEX idx_provider_channels_role_enabled
  ON provider_channels(role, is_enabled, updated_at DESC);

INSERT INTO provider_channels (
  id, role, provider_family, display_name, is_default, is_enabled, base_url,
  text_endpoint_path, image_generation_path, image_edit_path, auth_type,
  default_model, capabilities_json, config_json, created_at, updated_at
) VALUES (
  'openai-official-text', 'text', 'openai_official', 'OpenAI Official · Text', 1, 1,
  'https://api.openai.com', '/v1/responses', NULL, NULL, 'bearer',
  COALESCE((SELECT value FROM app_settings WHERE key = 'operations_model'), 'gpt-5.6-terra'),
  '{"supportsStructuredText":true,"supportsImageGeneration":false,"supportsImageEdits":false,"supportsReferenceImages":false,"supportsStrictJsonSchema":true,"supportsCustomBaseUrl":false,"acceptsB64Json":false,"acceptsUrl":false,"verification":"verified"}',
  json_object('advancedModel', COALESCE((SELECT value FROM app_settings WHERE key = 'advanced_model'), 'gpt-5.6-sol'), 'connectionTestPath', '/v1/models', 'sendOutputFormat', json('false')),
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

INSERT INTO provider_channels (
  id, role, provider_family, display_name, is_default, is_enabled, base_url,
  text_endpoint_path, image_generation_path, image_edit_path, auth_type,
  default_model, capabilities_json, config_json, created_at, updated_at
) VALUES (
  'openai-official-image', 'image', 'openai_official', 'OpenAI Official · Image', 1, 1,
  'https://api.openai.com', NULL, '/v1/images/generations', '/v1/images/edits', 'bearer',
  COALESCE((SELECT value FROM app_settings WHERE key = 'image_model'), 'gpt-image-2'),
  '{"supportsStructuredText":false,"supportsImageGeneration":true,"supportsImageEdits":false,"supportsReferenceImages":false,"supportsStrictJsonSchema":false,"supportsCustomBaseUrl":false,"acceptsB64Json":true,"acceptsUrl":true,"verification":"verified"}',
  '{"connectionTestPath":"/v1/models","responseMode":"auto","outputFormat":"png","sizeEnforcement":"off","sendOutputFormat":true}',
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

ALTER TABLE ai_generations ADD COLUMN provider_channel_id TEXT
  REFERENCES provider_channels(id) ON DELETE SET NULL;
ALTER TABLE assets ADD COLUMN metadata_json TEXT NOT NULL DEFAULT '{}';

CREATE TABLE image_generations (
  id TEXT PRIMARY KEY,
  provider_channel_id TEXT REFERENCES provider_channels(id) ON DELETE SET NULL,
  provider_name TEXT NOT NULL,
  source_product_id TEXT REFERENCES products(id) ON DELETE SET NULL,
  source_generation_id TEXT REFERENCES ai_generations(id) ON DELETE SET NULL,
  prompt_text TEXT NOT NULL,
  request_json_sanitized TEXT NOT NULL,
  response_json_sanitized TEXT,
  model TEXT NOT NULL,
  requested_size TEXT NOT NULL,
  actual_size TEXT,
  output_size TEXT,
  quality TEXT NOT NULL,
  output_format TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('running', 'completed', 'failed')),
  asset_id TEXT REFERENCES assets(id) ON DELETE SET NULL,
  error_code TEXT,
  error_message_sanitized TEXT,
  created_at TEXT NOT NULL,
  completed_at TEXT
);

CREATE TABLE image_generation_assets (
  image_generation_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL,
  actual_size TEXT NOT NULL,
  output_size TEXT NOT NULL,
  postprocessed INTEGER NOT NULL DEFAULT 0 CHECK (postprocessed IN (0, 1)),
  PRIMARY KEY (image_generation_id, asset_id),
  FOREIGN KEY (image_generation_id) REFERENCES image_generations(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE CASCADE
);

CREATE INDEX idx_ai_generations_provider_channel ON ai_generations(provider_channel_id);
CREATE INDEX idx_image_generations_created_at ON image_generations(created_at DESC);
CREATE INDEX idx_image_generations_product ON image_generations(source_product_id, created_at DESC);
CREATE INDEX idx_image_generation_assets_generation ON image_generation_assets(image_generation_id, sort_order);
