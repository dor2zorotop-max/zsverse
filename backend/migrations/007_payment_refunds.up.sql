CREATE TABLE sandbox_refunds (
 id UUID PRIMARY KEY,
 order_id UUID NOT NULL UNIQUE REFERENCES recharge_orders(id),
 user_id UUID NOT NULL REFERENCES users(id),
 state TEXT NOT NULL CHECK(state IN ('pending_reconciliation','refunded')),
 amount_minor BIGINT NOT NULL CHECK(amount_minor>=0),
 credits_reversed BIGINT NOT NULL DEFAULT 0 CHECK(credits_reversed>=0),
 reason TEXT NOT NULL,
 rule_version TEXT NOT NULL DEFAULT 'sandbox-unused-full-v1',
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 completed_at TIMESTAMPTZ
);
