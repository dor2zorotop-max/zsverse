-- Dedicated test database only; stop workers first and retain reconciliation evidence.
DROP INDEX ai_tasks_expired_lease_idx;
ALTER TABLE ai_tasks DROP COLUMN lease_expires_at;
DELETE FROM backend_migrations WHERE version=4;
