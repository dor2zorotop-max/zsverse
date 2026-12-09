-- Test backend only. Never infer that an expired lease means upstream did not run.
ALTER TABLE ai_tasks ADD COLUMN lease_expires_at TIMESTAMPTZ;
CREATE INDEX ai_tasks_expired_lease_idx ON ai_tasks(lease_expires_at)
 WHERE status IN ('submitted','cancel_requested');
-- Legacy submitted rows have no dispatch evidence; the recovery scan treats NULL as unknown.
