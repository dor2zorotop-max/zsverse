CREATE TABLE nowpay_checkout_batches (
    batch_id UUID PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    app_id TEXT NOT NULL,
    product_id TEXT NOT NULL,
    sku_version TEXT NOT NULL REFERENCES billing_products(sku_version),
    quantity SMALLINT NOT NULL CHECK (quantity BETWEEN 1 AND 20),
    order_ids UUID[] NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (cardinality(order_ids) BETWEEN 1 AND quantity AND order_ids[1] = batch_id)
);
CREATE INDEX nowpay_checkout_batches_owner ON nowpay_checkout_batches(user_id, app_id, product_id, created_at DESC);
