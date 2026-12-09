ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS idempotency_key TEXT;
ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS credits BIGINT NOT NULL DEFAULT 0 CHECK (credits >= 0);
ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS bonus_credits BIGINT NOT NULL DEFAULT 0 CHECK (bonus_credits >= 0);
CREATE UNIQUE INDEX IF NOT EXISTS recharge_orders_user_idempotency_idx ON recharge_orders(user_id, idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS billing_products (
    id UUID PRIMARY KEY,
    kind TEXT NOT NULL CHECK (kind IN ('credit_pack', 'subscription')),
    sku_version TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    amount_minor BIGINT CHECK (amount_minor >= 0),
    currency TEXT,
    credits BIGINT NOT NULL DEFAULT 0 CHECK (credits >= 0),
    bonus_credits BIGINT NOT NULL DEFAULT 0 CHECK (bonus_credits >= 0),
    validity_days INTEGER CHECK (validity_days IS NULL OR validity_days > 0),
    active BOOLEAN NOT NULL DEFAULT false,
    metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE credit_lots ADD COLUMN IF NOT EXISTS rule_version TEXT;

CREATE TABLE IF NOT EXISTS lottery_campaigns (
    id UUID PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL CHECK (status IN ('draft', 'active', 'ended')),
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    rules_json JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS lottery_prizes (
    id UUID PRIMARY KEY,
    campaign_id UUID NOT NULL REFERENCES lottery_campaigns(id),
    code TEXT NOT NULL,
    name TEXT NOT NULL,
    reward_kind TEXT NOT NULL CHECK (reward_kind IN ('credits', 'coupon')),
    credits BIGINT NOT NULL DEFAULT 0 CHECK (credits >= 0),
    weight INTEGER NOT NULL CHECK (weight > 0),
    active BOOLEAN NOT NULL DEFAULT true,
    UNIQUE(campaign_id, code)
);

CREATE TABLE IF NOT EXISTS lottery_accounts (
    user_id UUID NOT NULL REFERENCES users(id),
    campaign_id UUID NOT NULL REFERENCES lottery_campaigns(id),
    draws_remaining INTEGER NOT NULL CHECK (draws_remaining >= 0),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY(user_id, campaign_id)
);

CREATE TABLE IF NOT EXISTS lottery_draws (
    id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    campaign_id UUID NOT NULL REFERENCES lottery_campaigns(id),
    idempotency_key TEXT NOT NULL,
    prize_id UUID NOT NULL REFERENCES lottery_prizes(id),
    status TEXT NOT NULL CHECK (status IN ('awarded', 'pending', 'rejected')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(user_id, campaign_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS lottery_draws_user_idx ON lottery_draws(user_id, created_at DESC);
