CREATE TABLE image_generation_references (
  id TEXT PRIMARY KEY,
  image_generation_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  reference_role TEXT NOT NULL CHECK (
    reference_role IN ('subject', 'style', 'clothing', 'scene', 'composition', 'product', 'other')
  ),
  sort_order INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (image_generation_id) REFERENCES image_generations(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE RESTRICT,
  UNIQUE (image_generation_id, asset_id)
);

CREATE INDEX idx_image_generation_references_generation
  ON image_generation_references(image_generation_id, sort_order);
CREATE INDEX idx_image_generation_references_asset
  ON image_generation_references(asset_id);

CREATE TABLE product_image_set_references (
  id TEXT PRIMARY KEY,
  image_set_id TEXT NOT NULL,
  asset_id TEXT NOT NULL,
  reference_role TEXT NOT NULL CHECK (
    reference_role IN ('subject', 'style', 'clothing', 'scene', 'composition', 'product', 'other')
  ),
  sort_order INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  FOREIGN KEY (image_set_id) REFERENCES product_image_sets(id) ON DELETE CASCADE,
  FOREIGN KEY (asset_id) REFERENCES assets(id) ON DELETE RESTRICT,
  UNIQUE (image_set_id, asset_id)
);

CREATE INDEX idx_product_image_set_references_set
  ON product_image_set_references(image_set_id, sort_order);

CREATE TABLE provider_channel_runtime_status (
  provider_channel_id TEXT NOT NULL,
  route TEXT NOT NULL CHECK (route IN ('direct', 'hosted')),
  last_success_at TEXT,
  last_failure_at TEXT,
  last_http_status INTEGER,
  last_error_code TEXT,
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  last_request_id TEXT,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (provider_channel_id, route),
  FOREIGN KEY (provider_channel_id) REFERENCES provider_channels(id) ON DELETE CASCADE
);

UPDATE provider_channels
SET capabilities_json = json_set(
      json_remove(capabilities_json, '$.supportsImageEdits'),
      '$.supportsImageEditing', json('true'),
      '$.supportsReferenceImages', json('true'),
      '$.maxReferenceImages', 5,
      '$.supportedReferenceMimeTypes', json('["image/png","image/jpeg","image/webp"]')
    ),
    updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
WHERE role = 'image'
  AND provider_family = 'openai_compatible_custom'
  AND base_url = 'https://api.daseinai.xyz'
  AND image_generation_path = '/images/generations'
  AND json_extract(config_json, '$.hostedImagePath') = '/responses';
