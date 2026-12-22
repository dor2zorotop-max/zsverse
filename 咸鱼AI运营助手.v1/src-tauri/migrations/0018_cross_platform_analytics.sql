-- M6 snapshots require a non-null Product FK. Extend storage for SocialPost
-- without rebuilding that table or changing its immutable history.
CREATE TABLE social_metric_snapshots (
  id TEXT PRIMARY KEY,
  social_post_id TEXT NOT NULL REFERENCES social_posts(id) ON DELETE RESTRICT,
  captured_at TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'manual' CHECK(source='manual'),
  impressions INTEGER CHECK(impressions IS NULL OR impressions BETWEEN 0 AND 1000000000000),
  views INTEGER CHECK(views IS NULL OR views BETWEEN 0 AND 1000000000000),
  likes INTEGER CHECK(likes IS NULL OR likes BETWEEN 0 AND 1000000000000),
  favorites INTEGER CHECK(favorites IS NULL OR favorites BETWEEN 0 AND 1000000000000),
  comments INTEGER CHECK(comments IS NULL OR comments BETWEEN 0 AND 1000000000000),
  inquiries INTEGER CHECK(inquiries IS NULL OR inquiries BETWEEN 0 AND 1000000000000),
  orders INTEGER CHECK(orders IS NULL OR orders BETWEEN 0 AND 1000000000000),
  revenue REAL CHECK(revenue IS NULL OR revenue BETWEEN 0 AND 1000000000000),
  notes TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_social_metrics_post_time ON social_metric_snapshots(social_post_id,captured_at DESC);
CREATE TRIGGER social_metrics_no_update BEFORE UPDATE ON social_metric_snapshots
BEGIN SELECT RAISE(ABORT,'metric snapshots are immutable'); END;
CREATE TRIGGER social_metrics_no_delete BEFORE DELETE ON social_metric_snapshots
BEGIN SELECT RAISE(ABORT,'metric snapshots are immutable'); END;
-- Feedback uses the existing recommendation history; no second recommendation store.
ALTER TABLE acquisition_plan_candidates ADD COLUMN feedback_recommendation_id TEXT REFERENCES performance_recommendations(id);
ALTER TABLE acquisition_plan_candidates ADD COLUMN is_exploration INTEGER NOT NULL DEFAULT 0 CHECK(is_exploration IN (0,1));
