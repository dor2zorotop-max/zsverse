ALTER TABLE publish_jobs ADD COLUMN workflow_status TEXT NOT NULL DEFAULT 'queued'
  CHECK (workflow_status IN ('queued', 'preflight_failed', 'waiting_for_browser', 'login_required', 'browser_ready', 'filling', 'filled', 'awaiting_manual_review', 'security_verification_required', 'awaiting_manual_publish', 'awaiting_user_confirmation', 'published_confirmed', 'browser_closed', 'network_error', 'failed', 'cancelled'));
ALTER TABLE publish_jobs ADD COLUMN snapshot_id TEXT;
ALTER TABLE publish_jobs ADD COLUMN started_at TEXT;
ALTER TABLE publish_jobs ADD COLUMN filled_at TEXT;
ALTER TABLE publish_jobs ADD COLUMN confirmed_at TEXT;
ALTER TABLE publish_jobs ADD COLUMN adapter_version TEXT;
ALTER TABLE publish_jobs ADD COLUMN browser_profile_id TEXT;
ALTER TABLE publish_jobs ADD COLUMN error_code TEXT;
ALTER TABLE publish_jobs ADD COLUMN error_message_sanitized TEXT;
ALTER TABLE publish_jobs ADD COLUMN published_url TEXT;

CREATE TABLE publish_snapshots (
  id TEXT PRIMARY KEY,
  publish_job_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  service_type TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  price REAL NOT NULL CHECK (price >= 0),
  image_asset_ids_json TEXT NOT NULL,
  image_file_paths_json TEXT NOT NULL,
  image_order_json TEXT NOT NULL,
  primary_cover_asset_id TEXT,
  source_product_updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (publish_job_id) REFERENCES publish_jobs(id) ON DELETE CASCADE,
  FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE RESTRICT
);

CREATE TABLE publish_job_events (
  id TEXT PRIMARY KEY,
  publish_job_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT NOT NULL,
  error_code TEXT,
  error_message_sanitized TEXT,
  metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL,
  FOREIGN KEY (publish_job_id) REFERENCES publish_jobs(id) ON DELETE CASCADE
);

CREATE TRIGGER prevent_publish_snapshot_update
BEFORE UPDATE ON publish_snapshots
BEGIN
  SELECT RAISE(ABORT, 'publish snapshots are immutable');
END;

CREATE TRIGGER prevent_publish_snapshot_delete
BEFORE DELETE ON publish_snapshots
BEGIN
  SELECT RAISE(ABORT, 'publish snapshots are immutable');
END;

ALTER TABLE products ADD COLUMN publish_status TEXT NOT NULL DEFAULT 'unpublished'
  CHECK (publish_status IN ('unpublished', 'published'));
ALTER TABLE products ADD COLUMN published_at TEXT;

CREATE INDEX idx_publish_jobs_workflow_status ON publish_jobs(workflow_status, created_at DESC);
CREATE INDEX idx_publish_snapshots_job ON publish_snapshots(publish_job_id, created_at DESC);
CREATE INDEX idx_publish_job_events_job ON publish_job_events(publish_job_id, created_at);

INSERT OR IGNORE INTO app_settings (key, value, created_at, updated_at)
VALUES ('publishing_diagnostic_mode', 'true', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
