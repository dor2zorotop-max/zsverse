ALTER TABLE mvp_drafts ADD COLUMN reference_context TEXT NOT NULL DEFAULT '';
ALTER TABLE mvp_drafts ADD COLUMN title_options_json TEXT NOT NULL DEFAULT '[]';
