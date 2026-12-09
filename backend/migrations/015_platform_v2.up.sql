-- V2 scoped operator-selected data; no platform credentials or private identities.
CREATE TABLE research_jobs (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id), idempotency_key TEXT NOT NULL,
 criteria JSONB NOT NULL, state TEXT NOT NULL CHECK(state IN ('queued','completed','cancelled')),
 result_ids UUID[] NOT NULL DEFAULT '{}', created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 completed_at TIMESTAMPTZ, UNIQUE(user_id,idempotency_key)
);
CREATE TABLE research_results (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id), platform TEXT NOT NULL CHECK(platform IN ('xianyu','xiaohongshu')),
 source_url TEXT NOT NULL, document JSONB NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 UNIQUE(user_id,platform,source_url), UNIQUE(user_id,id)
);
CREATE TABLE post_metrics (
 id UUID PRIMARY KEY, user_id UUID NOT NULL, post_id UUID NOT NULL,
 likes BIGINT CHECK(likes>=0), favorites BIGINT CHECK(favorites>=0), comments BIGINT CHECK(comments>=0),
 acquired_at TIMESTAMPTZ NOT NULL DEFAULT now(), FOREIGN KEY(user_id,post_id) REFERENCES research_results(user_id,id) ON DELETE CASCADE
);
CREATE TABLE authorized_comments (
 id UUID PRIMARY KEY, user_id UUID NOT NULL, post_id UUID NOT NULL, document JSONB NOT NULL,
 fingerprint TEXT NOT NULL, retention_until TIMESTAMPTZ NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 FOREIGN KEY(user_id,post_id) REFERENCES research_results(user_id,id) ON DELETE CASCADE,
 UNIQUE(user_id,post_id,fingerprint), UNIQUE(user_id,id)
);
CREATE TABLE lead_records (
 id UUID PRIMARY KEY, user_id UUID NOT NULL, comment_id UUID NOT NULL, document JSONB NOT NULL,
 status TEXT NOT NULL DEFAULT 'pending', retention_until TIMESTAMPTZ NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(user_id,comment_id), UNIQUE(user_id,id),
 FOREIGN KEY(user_id,comment_id) REFERENCES authorized_comments(user_id,id) ON DELETE CASCADE,
 CHECK(status IN ('pending','contacted','replied','interested','converted','no_demand','refused'))
);
CREATE TABLE lead_followup_records (
 id UUID PRIMARY KEY, user_id UUID NOT NULL, lead_id UUID NOT NULL, status TEXT NOT NULL, note TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), FOREIGN KEY(user_id,lead_id) REFERENCES lead_records(user_id,id) ON DELETE CASCADE
);
CREATE TABLE platform_authorizations (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id), platform TEXT NOT NULL,
 capability TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'REQUIRES_APPROVAL', evidence_ref TEXT,
 expires_at TIMESTAMPTZ, UNIQUE(user_id,platform,capability)
);
CREATE TABLE platform_publish_records (
 id UUID PRIMARY KEY, user_id UUID NOT NULL REFERENCES users(id), idempotency_key TEXT NOT NULL,
 document JSONB NOT NULL, state TEXT NOT NULL DEFAULT 'draft', result_url TEXT,
 manual_confirmation BOOLEAN NOT NULL DEFAULT false, created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(user_id,idempotency_key),
 CHECK(state IN ('draft','review','ready','publishing','published','failed','manual'))
);
CREATE INDEX research_owner ON research_results(user_id,created_at);
CREATE INDEX comment_expiry ON authorized_comments(retention_until);
CREATE INDEX research_queue ON research_jobs(created_at) WHERE state='queued';
-- Remove content on deletion, including a late in-flight AI completion; retain financial IDs/usage.
CREATE FUNCTION platform_scrub_orphan_ai() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE target TEXT; kind TEXT;
BEGIN
 target := NEW.payload_json->'platformContext'->>'target';
 kind := NEW.payload_json->'platformContext'->>'kind';
 IF target IS NOT NULL AND (
   (kind='demand' AND NOT EXISTS(SELECT 1 FROM authorized_comments WHERE id::text=target AND user_id=NEW.user_id AND retention_until>now())) OR
   (kind IN ('topics','keywords','advice') AND NOT EXISTS(SELECT 1 FROM research_results WHERE id::text=target AND user_id=NEW.user_id))
 ) THEN
  NEW.payload_json := (NEW.payload_json - 'prompt') || '{"contentRemoved":true}'::jsonb;
  NEW.result_json := NEW.result_json - 'text';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER platform_ai_retention BEFORE INSERT OR UPDATE OF payload_json,result_json ON ai_tasks FOR EACH ROW EXECUTE FUNCTION platform_scrub_orphan_ai();
CREATE FUNCTION platform_delete_ai_content() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE ai_tasks SET payload_json=payload_json-'prompt'||'{"contentRemoved":true}'::jsonb,result_json=result_json-'text'
 WHERE user_id=OLD.user_id AND payload_json->'platformContext'->>'target'=OLD.id::text;
 RETURN OLD;
END $$;
CREATE TRIGGER platform_comment_delete AFTER DELETE ON authorized_comments FOR EACH ROW EXECUTE FUNCTION platform_delete_ai_content();
CREATE TRIGGER platform_post_delete AFTER DELETE ON research_results FOR EACH ROW EXECUTE FUNCTION platform_delete_ai_content();
