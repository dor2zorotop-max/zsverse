ALTER TABLE alipay_nowpay_attempts
    ADD COLUMN callback_url TEXT NOT NULL DEFAULT 'https://zhishuverse.cn/app/',
    ADD COLUMN consume_reason TEXT NOT NULL DEFAULT 'ZSVerse AI task',
    ADD COLUMN offer_snapshot JSONB,
    ADD COLUMN consume_observation JSONB,
    ADD COLUMN created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    ADD COLUMN dispatch_started_at TIMESTAMPTZ;

CREATE INDEX alipay_nowpay_purchase_history
    ON alipay_nowpay_attempts (user_id, app_id, product_id, created_at DESC)
    WHERE purpose = 'purchase';

ALTER TABLE ai_tasks ADD COLUMN nowpay_reserve BIGINT CHECK (nowpay_reserve > 0),
    ADD COLUMN nowpay_charge BIGINT CHECK (nowpay_charge > 0),
    ADD COLUMN nowpay_check_after TIMESTAMPTZ;

CREATE UNIQUE INDEX ai_tasks_nowpay_in_flight ON ai_tasks (user_id)
WHERE nowpay_reserve IS NOT NULL AND status IN ('reserved', 'submitted', 'cancel_requested', 'pending_reconciliation');

INSERT INTO billing_products (
    id, kind, sku_version, name, amount_minor, currency, credits, bonus_credits,
    validity_days, active, metadata_json
)
SELECT gen_random_uuid(), kind, metadata_json->>'sku' || '-nowpay-v1', name,
       amount_minor, currency, credits, bonus_credits, validity_days, false,
       metadata_json || '{"channelCatalogVersion":"zsverse-nowpay-v1"}'::jsonb
FROM billing_products
WHERE metadata_json->>'catalogVersion' = 'zhishuverse-credits-v1'
  AND NOT (metadata_json ? 'channelCatalogVersion');
