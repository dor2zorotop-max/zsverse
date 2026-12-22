ALTER TABLE content_templates ADD COLUMN name TEXT NOT NULL DEFAULT '';
ALTER TABLE content_templates ADD COLUMN category TEXT NOT NULL DEFAULT '通用';
ALTER TABLE content_templates ADD COLUMN tags TEXT NOT NULL DEFAULT '';
ALTER TABLE content_templates ADD COLUMN image_suggestion TEXT NOT NULL DEFAULT '';
CREATE TABLE mvp_library_assets (
  asset_id TEXT PRIMARY KEY REFERENCES assets(id) ON DELETE CASCADE
);
CREATE TABLE mvp_draft_assets (
  draft_id TEXT NOT NULL REFERENCES mvp_drafts(id) ON DELETE CASCADE,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  PRIMARY KEY(draft_id,asset_id)
);
