CREATE TABLE alipay_nowpay_attempts (
    request_id UUID PRIMARY KEY,
    app_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id),
    purpose TEXT NOT NULL CHECK (purpose IN ('purchase', 'consume')),
    business_id UUID NOT NULL,
    sku_id TEXT,
    amount BIGINT,
    status TEXT NOT NULL DEFAULT 'prepared' CHECK (
        status IN ('prepared', 'unknown', 'waiting', 'payment_observed', 'consumed', 'failed')
    ),
    purchase_link_id TEXT,
    purchase_entry JSONB,
    trade_no TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (purpose, business_id),
    UNIQUE (trade_no),
    CHECK ((purpose = 'purchase' AND sku_id IS NOT NULL AND amount IS NULL)
        OR (purpose = 'consume' AND sku_id IS NULL AND amount IS NOT NULL AND amount > 0))
);
