-- Queue is an application publishing state; SocialPost domain statuses stay intact.
CREATE TABLE social_publish_state (
  social_post_id TEXT PRIMARY KEY REFERENCES social_posts(id),
  queued_at TEXT,
  published_url TEXT,
  last_exported_at TEXT,
  last_exported_revision TEXT
);
CREATE TABLE social_publish_events (
  id TEXT PRIMARY KEY,
  social_post_id TEXT NOT NULL REFERENCES social_posts(id),
  event_type TEXT NOT NULL CHECK(event_type IN ('prepared','queued','exported','marked_published','publication_corrected','publication_reverted','draft_reopened')),
  event_at TEXT NOT NULL,
  published_url TEXT,
  metadata_json TEXT CHECK(metadata_json IS NULL OR json_valid(metadata_json)),
  created_at TEXT NOT NULL
);
CREATE INDEX idx_social_publish_events_post ON social_publish_events(social_post_id, created_at, id);
CREATE TRIGGER social_publish_events_no_update BEFORE UPDATE ON social_publish_events
BEGIN SELECT RAISE(ABORT, 'Publish events are append-only'); END;
CREATE TRIGGER social_publish_events_no_delete BEFORE DELETE ON social_publish_events
BEGIN SELECT RAISE(ABORT, 'Publish events are append-only'); END;
ALTER TABLE social_post_assets ADD COLUMN role TEXT NOT NULL DEFAULT 'xhs_carousel'
  CHECK(role IN ('xhs_cover','xhs_carousel'));
CREATE UNIQUE INDEX idx_social_post_single_cover ON social_post_assets(social_post_id) WHERE role='xhs_cover';
