INSERT INTO billing_products (
    id, kind, sku_version, name, amount_minor, currency, credits, bonus_credits, validity_days, active, metadata_json
)
SELECT gen_random_uuid(), 'credit_pack', sku || '-v1', credits || ' Credits',
       amount_minor, 'CNY', credits, 0, NULL, false,
       jsonb_build_object('sku', sku, 'catalogVersion', 'zhishuverse-credits-v1')
FROM (VALUES ('ZV-C100', 990, 100),
             ('ZV-C500', 4500, 500),
             ('ZV-C1000', 8500, 1000),
             ('ZV-C3000', 23900, 3000),
             ('ZV-C10000', 69900, 10000)) AS approved(sku, amount_minor, credits);
