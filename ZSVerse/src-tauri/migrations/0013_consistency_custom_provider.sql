ALTER TABLE products ADD COLUMN service_type TEXT CHECK (
  service_type IS NULL OR service_type IN ('store_poster', 'pdf_image_editing', 'ai_portrait')
);

-- Recover only from persisted, typed generation metadata. Titles/categories are
-- intentionally not used as evidence for a service type.
UPDATE products
SET service_type = COALESCE(
  (
    SELECT CASE json_extract(metadata.final_content_json, '$.concept.serviceType')
      WHEN 'store_poster' THEN 'store_poster'
      WHEN 'pdf_image_editing' THEN 'pdf_image_editing'
      WHEN 'ai_portrait' THEN 'ai_portrait'
      ELSE NULL
    END
    FROM product_content_metadata metadata
    WHERE metadata.product_id = products.id
  ),
  (
    SELECT CASE generation.service_type
      WHEN 'store_poster' THEN 'store_poster'
      WHEN 'pdf_image_editing' THEN 'pdf_image_editing'
      WHEN 'ai_portrait' THEN 'ai_portrait'
      ELSE NULL
    END
    FROM ai_generations generation
    WHERE generation.product_id = products.id
      AND generation.status = 'completed'
    ORDER BY generation.completed_at DESC, generation.created_at DESC
    LIMIT 1
  ),
  (
    SELECT plan.service_type
    FROM daily_plan_item_products link
    JOIN daily_plan_items plan ON plan.id = link.daily_plan_item_id
    WHERE link.product_id = products.id
      AND plan.service_type IN ('store_poster', 'pdf_image_editing', 'ai_portrait')
    ORDER BY link.created_at DESC
    LIMIT 1
  )
)
WHERE service_type IS NULL;

-- Publish snapshots are immutable historical records. Analytics and queue
-- queries resolve service type from products.service_type instead of mutating
-- an already-recorded snapshot.

ALTER TABLE provider_channels ADD COLUMN channel_kind TEXT NOT NULL DEFAULT 'custom'
  CHECK (channel_kind IN ('preset', 'custom'));
ALTER TABLE provider_channels ADD COLUMN preset_id TEXT;

UPDATE provider_channels
SET channel_kind = 'preset', preset_id = CASE
  WHEN role = 'text' THEN 'openai_official_text'
  WHEN role = 'image' THEN 'openai_official_image'
  ELSE NULL
END
WHERE provider_family = 'openai_official';

UPDATE provider_channels
SET channel_kind = 'preset', preset_id = CASE
  WHEN role = 'text' THEN 'daseinai_text'
  WHEN role = 'image' THEN 'daseinai_image'
  ELSE NULL
END
WHERE provider_family = 'openai_compatible_custom'
  AND lower(display_name) LIKE 'daseinai%'
  AND lower(base_url) = 'https://api.daseinai.xyz';
