CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('user', 'admin')) DEFAULT 'user',
    status TEXT NOT NULL CHECK (status IN ('active', 'suspended', 'closed')) DEFAULT 'active',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);

CREATE TABLE IF NOT EXISTS subscriptions (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    plan_version TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'expired', 'revoked')),
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS subscriptions_user_idx ON subscriptions(user_id, ends_at DESC);

CREATE TABLE IF NOT EXISTS credit_accounts (
    user_id UUID PRIMARY KEY REFERENCES users(id),
    available BIGINT NOT NULL CHECK (available >= 0),
    frozen BIGINT NOT NULL CHECK (frozen >= 0),
    consumed BIGINT NOT NULL CHECK (consumed >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS credit_lots (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    source TEXT NOT NULL CHECK (source IN ('subscription_grant', 'purchase', 'promotion', 'manual_adjustment')),
    amount BIGINT NOT NULL CHECK (amount >= 0),
    available BIGINT NOT NULL CHECK (available >= 0),
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pricing_rules (
    id UUID PRIMARY KEY,
    operation TEXT NOT NULL,
    version TEXT NOT NULL UNIQUE,
    reserve BIGINT NOT NULL CHECK (reserve >= 0),
    success_charge BIGINT NOT NULL CHECK (success_charge >= 0 AND success_charge <= reserve),
    active BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS pricing_rules_active_operation_idx ON pricing_rules(operation) WHERE active;

CREATE TABLE IF NOT EXISTS ai_tasks (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    operation TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    payload_sha256 TEXT NOT NULL,
    payload_json JSONB NOT NULL,
    rule_version TEXT NOT NULL REFERENCES pricing_rules(version),
    reserved BIGINT NOT NULL CHECK (reserved >= 0),
    settled BIGINT NOT NULL DEFAULT 0 CHECK (settled >= 0),
    status TEXT NOT NULL CHECK (status IN ('created', 'reserved', 'submitted', 'succeeded', 'failed', 'cancel_requested', 'pending_reconciliation', 'settled', 'refunded')),
    attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    result_json JSONB,
    safe_error_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ended_at TIMESTAMPTZ,
    UNIQUE(user_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS ai_tasks_queue_idx ON ai_tasks(status, created_at);

CREATE TABLE IF NOT EXISTS task_attempts (
    id UUID PRIMARY KEY,
    task_id UUID NOT NULL REFERENCES ai_tasks(id),
    attempt_no INTEGER NOT NULL,
    provider_name TEXT NOT NULL,
    provider_request_id TEXT,
    outcome TEXT NOT NULL,
    safe_error_code TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(task_id, attempt_no)
);

CREATE TABLE IF NOT EXISTS ledger_entries (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    task_id UUID REFERENCES ai_tasks(id),
    idempotency_key TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    delta_available BIGINT NOT NULL,
    delta_frozen BIGINT NOT NULL,
    delta_consumed BIGINT NOT NULL,
    source TEXT,
    rule_version TEXT,
    reason TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ledger_user_idx ON ledger_entries(user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS publish_tasks (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    platform TEXT NOT NULL CHECK (platform IN ('xianyu', 'xiaohongshu')),
    status TEXT NOT NULL CHECK (status IN ('draft', 'ready', 'awaiting_user', 'queued', 'submitting', 'succeeded', 'failed', 'pending_reconciliation')),
    payload_json JSONB NOT NULL,
    idempotency_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(user_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS recharge_orders (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    sku_version TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('created', 'awaiting_payment', 'paid', 'closed', 'refund_pending', 'refunded')),
    amount_minor BIGINT,
    currency TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payment_events (
    id UUID PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES recharge_orders(id),
    gateway TEXT NOT NULL,
    gateway_event_id TEXT NOT NULL UNIQUE,
    payload_sha256 TEXT NOT NULL,
    verified_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
