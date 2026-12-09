-- Unknown supplier prices remain NULL. Count authorization is not a monetary budget.
ALTER TABLE provider_models ADD COLUMN endpoint_path TEXT;
ALTER TABLE provider_models ADD COLUMN call_authorization UUID;
CREATE TABLE live_call_authorizations (
 id UUID PRIMARY KEY, category TEXT NOT NULL CHECK(category IN ('text','vision','image')),
 allowed_calls INTEGER NOT NULL CHECK(allowed_calls BETWEEN 1 AND 5),
 used_calls INTEGER NOT NULL DEFAULT 0 CHECK(used_calls>=0 AND used_calls<=allowed_calls),
 expires_at TIMESTAMPTZ NOT NULL, enabled BOOLEAN NOT NULL DEFAULT false,
 reason TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE provider_models ADD FOREIGN KEY(call_authorization) REFERENCES live_call_authorizations(id);
CREATE TABLE live_provider_calls (
 task_id UUID PRIMARY KEY REFERENCES ai_tasks(id), authorization_id UUID NOT NULL REFERENCES live_call_authorizations(id),
 model TEXT NOT NULL, operation TEXT NOT NULL, endpoint_path TEXT NOT NULL,
 requested_parameters JSONB NOT NULL, state TEXT NOT NULL CHECK(state IN ('submitted','succeeded','unknown')),
 request_id TEXT, usage_json JSONB, actual_cost BIGINT, cost_currency TEXT,
 simulated BOOLEAN NOT NULL DEFAULT false CHECK(NOT simulated),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(), ended_at TIMESTAMPTZ
);
CREATE TABLE live_provider_events (
 id UUID PRIMARY KEY, task_id UUID NOT NULL REFERENCES live_provider_calls(task_id),
 kind TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(task_id,kind)
);
CREATE TRIGGER live_events_immutable BEFORE UPDATE OR DELETE ON live_provider_events FOR EACH ROW EXECUTE FUNCTION p0_append_only();
