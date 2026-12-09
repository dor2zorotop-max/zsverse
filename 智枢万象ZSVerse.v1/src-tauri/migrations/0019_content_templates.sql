CREATE TABLE content_templates (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('xiaohongshu', 'xianyu', 'private_circle')),
  body TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX idx_content_templates_updated_at ON content_templates(updated_at DESC);
CREATE INDEX idx_content_templates_platform ON content_templates(platform);
