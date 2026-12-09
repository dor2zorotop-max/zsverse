-- Monetary units: integer USD micro-units; simulated contracts are never real supplier costs.
CREATE TABLE provider_models (
 operation TEXT PRIMARY KEY CHECK(operation IN ('copywriting','text_chat','image_generation','image_edit','vision')),
 provider TEXT NOT NULL, model TEXT NOT NULL, enabled BOOLEAN NOT NULL DEFAULT false,
 profile TEXT NOT NULL CHECK(profile IN ('mock','fixture','hosted')),
 estimate_micros BIGINT NOT NULL CHECK(estimate_micros BETWEEN 1 AND 100000000),
 task_max_micros BIGINT NOT NULL CHECK(task_max_micros>=estimate_micros AND task_max_micros<=100000000),
 input_micros BIGINT NOT NULL DEFAULT 0 CHECK(input_micros>=0),output_micros BIGINT NOT NULL DEFAULT 0 CHECK(output_micros>=0),image_micros BIGINT NOT NULL DEFAULT 0 CHECK(image_micros>=0),
 price_version TEXT NOT NULL, evidence TEXT NOT NULL, capabilities JSONB NOT NULL DEFAULT '[]', revision BIGINT NOT NULL DEFAULT 1
);
CREATE TABLE budget_limits(scope TEXT NOT NULL,period TEXT NOT NULL CHECK(period IN ('day','month')),limit_micros BIGINT NOT NULL CHECK(limit_micros BETWEEN 1 AND 1000000000000),PRIMARY KEY(scope,period));
CREATE TABLE budget_buckets(scope TEXT NOT NULL,period TEXT NOT NULL,starts_on DATE NOT NULL,reserved BIGINT NOT NULL DEFAULT 0 CHECK(reserved>=0),spent BIGINT NOT NULL DEFAULT 0 CHECK(spent>=0),PRIMARY KEY(scope,period,starts_on));
CREATE TABLE provider_costs(task_id UUID PRIMARY KEY REFERENCES ai_tasks(id),provider TEXT NOT NULL,model TEXT NOT NULL,price_version TEXT NOT NULL,price_snapshot JSONB NOT NULL,estimated BIGINT NOT NULL CHECK(estimated>0),actual BIGINT CHECK(actual>=0),state TEXT NOT NULL CHECK(state IN ('reserved','submitted','confirmed','released','pending_reconciliation','reconciled')),simulated BOOLEAN NOT NULL,request_id TEXT,usage_json JSONB,bucket_refs JSONB NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE cost_events(id UUID PRIMARY KEY,task_id UUID NOT NULL REFERENCES provider_costs(task_id),event_key TEXT NOT NULL UNIQUE,kind TEXT NOT NULL,amount BIGINT NOT NULL,reason TEXT NOT NULL,actor UUID REFERENCES users(id),created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE operation_audit(id UUID PRIMARY KEY,actor UUID REFERENCES users(id),action TEXT NOT NULL,entity TEXT NOT NULL,before_json JSONB,after_json JSONB,reason TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE rate_windows(key_hash TEXT NOT NULL,bucket BIGINT NOT NULL,used INTEGER NOT NULL CHECK(used>0),PRIMARY KEY(key_hash,bucket));
CREATE TABLE admin_reauth(token_hash TEXT PRIMARY KEY,user_id UUID NOT NULL REFERENCES users(id),expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE gateway_transactions(id UUID PRIMARY KEY,order_id UUID NOT NULL REFERENCES recharge_orders(id),channel TEXT NOT NULL CHECK(channel IN ('wechat','alipay')),merchant TEXT NOT NULL,app_id TEXT NOT NULL,currency TEXT NOT NULL,amount BIGINT NOT NULL CHECK(amount>0),state TEXT NOT NULL CHECK(state IN ('created','pending','paid','closed','refund_pending','refunded','pending_reconciliation')),remote_id TEXT,refunded_amount BIGINT NOT NULL DEFAULT 0 CHECK(refunded_amount>=0),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),UNIQUE(order_id,channel));
CREATE TABLE gateway_events(id TEXT PRIMARY KEY,transaction_id UUID NOT NULL REFERENCES gateway_transactions(id),payload_hash TEXT NOT NULL,kind TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE TABLE gateway_refunds(id UUID PRIMARY KEY,transaction_id UUID NOT NULL REFERENCES gateway_transactions(id),amount BIGINT NOT NULL CHECK(amount>0),state TEXT NOT NULL CHECK(state IN ('created','submitted','succeeded','failed','pending_reconciliation')),idempotency_key TEXT NOT NULL UNIQUE,reason TEXT NOT NULL,created_at TIMESTAMPTZ NOT NULL DEFAULT now());
CREATE OR REPLACE FUNCTION p0_append_only() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit records are append only'; END $$;
CREATE TRIGGER cost_events_immutable BEFORE UPDATE OR DELETE ON cost_events FOR EACH ROW EXECUTE FUNCTION p0_append_only();
CREATE TRIGGER operation_audit_immutable BEFORE UPDATE OR DELETE ON operation_audit FOR EACH ROW EXECUTE FUNCTION p0_append_only();
CREATE TRIGGER gateway_events_immutable BEFORE UPDATE OR DELETE ON gateway_events FOR EACH ROW EXECUTE FUNCTION p0_append_only();
CREATE INDEX provider_costs_state_idx ON provider_costs(state,created_at);
CREATE INDEX operation_audit_created_idx ON operation_audit(created_at DESC);
CREATE INDEX rate_windows_expiry_idx ON rate_windows(bucket);
