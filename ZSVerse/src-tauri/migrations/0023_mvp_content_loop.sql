CREATE TABLE IF NOT EXISTS mvp_drafts (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  platform TEXT NOT NULL CHECK(platform IN ('xiaohongshu','xianyu')),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '',
  selling_points TEXT NOT NULL DEFAULT '',
  image_suggestion TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_mvp_drafts_updated ON mvp_drafts(updated_at DESC);
