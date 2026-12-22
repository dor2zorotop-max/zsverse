CREATE TABLE IF NOT EXISTS template_libraries (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
ALTER TABLE content_templates ADD COLUMN library_id TEXT REFERENCES template_libraries(id) ON DELETE SET NULL;
INSERT OR IGNORE INTO template_libraries(id,name,sort_order,created_at,updated_at)
VALUES ('default-library','默认模板库',0,strftime('%Y-%m-%dT%H:%M:%fZ','now'),strftime('%Y-%m-%dT%H:%M:%fZ','now'));
UPDATE content_templates SET library_id='default-library' WHERE library_id IS NULL;
CREATE INDEX IF NOT EXISTS idx_content_templates_library ON content_templates(library_id,updated_at DESC);
