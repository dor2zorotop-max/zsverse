CREATE TABLE mvp_discovery_runs (
  id TEXT PRIMARY KEY,
  topic TEXT NOT NULL,
  platform TEXT NOT NULL CHECK(platform IN ('xiaohongshu','xianyu')),
  time_window TEXT NOT NULL,
  output_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE mvp_discovery_selections (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES mvp_discovery_runs(id),
  post_index INTEGER NOT NULL CHECK(post_index >= 0),
  url TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  UNIQUE(run_id,post_index)
);
CREATE INDEX idx_mvp_discovery_selections_created ON mvp_discovery_selections(created_at DESC);
