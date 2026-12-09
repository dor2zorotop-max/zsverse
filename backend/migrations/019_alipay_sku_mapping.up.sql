-- Operator-reviewed mappings are readiness records. They do not activate checkout.
CREATE TABLE alipay_sku_mappings (
    sku_version TEXT PRIMARY KEY REFERENCES billing_products(sku_version),
    merchant_id TEXT NOT NULL,
    app_id TEXT NOT NULL,
    out_product_id TEXT NOT NULL,
    alipay_sku_id TEXT NOT NULL,
    amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
    currency TEXT NOT NULL CHECK (currency = 'CNY'),
    approval_reference TEXT NOT NULL,
    reviewed_terms JSONB NOT NULL CHECK (jsonb_typeof(reviewed_terms) = 'object'),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (merchant_id, app_id, out_product_id, alipay_sku_id)
);
