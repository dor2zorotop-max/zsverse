-- Dedicated test database only. Back up test evidence first; never run on customer data.
DROP TRIGGER rule_immutable ON pricing_rules;
DROP FUNCTION wallet_rule_immutable();
DROP TRIGGER ledger_immutable ON ledger_entries;
DROP FUNCTION wallet_reject_history_change();
DROP INDEX draw_user_key;
ALTER TABLE lottery_draws DROP COLUMN result_json;
DROP TABLE task_lot_holds;
ALTER TABLE ledger_entries DROP COLUMN business_ref;
ALTER TABLE credit_lots DROP COLUMN business_ref;
ALTER TABLE recharge_orders DROP COLUMN product_snapshot;
-- Preserve tester identities; rollback must not silently reclassify users.
DELETE FROM backend_migrations WHERE version=3;
