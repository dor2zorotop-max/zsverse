CREATE TABLE published_metric_snapshots (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  publish_job_id TEXT,
  item_id TEXT,
  captured_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('manual', 'xianyu_web', 'import')),
  adapter_version TEXT,
  views INTEGER CHECK (views IS NULL OR views >= 0),
  wants INTEGER CHECK (wants IS NULL OR wants >= 0),
  inquiries INTEGER CHECK (inquiries IS NULL OR inquiries >= 0),
  valid_inquiries INTEGER CHECK (valid_inquiries IS NULL OR valid_inquiries >= 0),
  orders INTEGER CHECK (orders IS NULL OR orders >= 0),
  revenue_cumulative REAL CHECK (revenue_cumulative IS NULL OR revenue_cumulative >= 0),
  listing_status TEXT CHECK (
    listing_status IS NULL OR listing_status IN ('active', 'sold', 'delisted', 'deleted', 'unknown')
  ),
  notes TEXT,
  anomaly_fields_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT,
  FOREIGN KEY (publish_job_id) REFERENCES publish_jobs(id) ON DELETE SET NULL
);

CREATE TABLE performance_recommendations (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'applied', 'dismissed')),
  evidence_json TEXT NOT NULL,
  recommendation_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  applied_at TEXT,
  dismissed_at TEXT
);

CREATE INDEX idx_metric_snapshots_product_time
  ON published_metric_snapshots(product_id, captured_at DESC);
CREATE INDEX idx_metric_snapshots_job_time
  ON published_metric_snapshots(publish_job_id, captured_at DESC);
CREATE INDEX idx_metric_snapshots_source_time
  ON published_metric_snapshots(source, captured_at DESC);
CREATE INDEX idx_performance_recommendations_status_time
  ON performance_recommendations(status, created_at DESC);

CREATE TRIGGER prevent_metric_snapshot_update
BEFORE UPDATE ON published_metric_snapshots
BEGIN
  SELECT RAISE(ABORT, 'metric snapshots are immutable');
END;

CREATE TRIGGER prevent_metric_snapshot_delete
BEFORE DELETE ON published_metric_snapshots
BEGIN
  SELECT RAISE(ABORT, 'metric snapshots are immutable');
END;
