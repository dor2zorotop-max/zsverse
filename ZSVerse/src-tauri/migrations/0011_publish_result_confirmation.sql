ALTER TABLE publish_jobs ADD COLUMN published_at TEXT;
ALTER TABLE publish_jobs ADD COLUMN confirmation_source TEXT
  CHECK (confirmation_source IN ('auto_detected', 'user_confirmed'));

ALTER TABLE publish_history ADD COLUMN published_url TEXT;
ALTER TABLE publish_history ADD COLUMN confirmation_source TEXT
  CHECK (confirmation_source IN ('auto_detected', 'user_confirmed'));

ALTER TABLE products ADD COLUMN published_url TEXT;

ALTER TABLE daily_plan_items ADD COLUMN publish_status TEXT NOT NULL DEFAULT 'not_queued'
  CHECK (publish_status IN ('not_queued', 'queued', 'published_confirmed', 'cancelled', 'needs_attention'));

UPDATE daily_plan_items
SET publish_status = CASE
  WHEN EXISTS (
    SELECT 1 FROM publish_jobs
    WHERE publish_jobs.daily_plan_item_id = daily_plan_items.id
      AND publish_jobs.workflow_status = 'published_confirmed'
  ) THEN 'published_confirmed'
  WHEN EXISTS (
    SELECT 1 FROM publish_jobs
    WHERE publish_jobs.daily_plan_item_id = daily_plan_items.id
      AND publish_jobs.workflow_status = 'cancelled'
  ) THEN 'cancelled'
  WHEN EXISTS (
    SELECT 1 FROM publish_jobs
    WHERE publish_jobs.daily_plan_item_id = daily_plan_items.id
  ) THEN 'queued'
  ELSE 'not_queued'
END;

CREATE TRIGGER prevent_duplicate_publish_history_completion
BEFORE INSERT ON publish_history
WHEN EXISTS (
  SELECT 1 FROM publish_history
  WHERE publish_job_id = NEW.publish_job_id AND outcome = 'published'
)
BEGIN
  SELECT RAISE(ABORT, 'publish job completion already recorded');
END;
CREATE INDEX idx_daily_plan_items_publish_status
  ON daily_plan_items(daily_plan_id, publish_status);
