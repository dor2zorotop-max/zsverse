ALTER TABLE users DROP CONSTRAINT users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('user','admin','tester'));
ALTER TABLE recharge_orders ADD COLUMN product_snapshot JSONB NOT NULL DEFAULT '{}';
ALTER TABLE credit_lots ADD COLUMN business_ref TEXT;
ALTER TABLE ledger_entries ADD COLUMN business_ref TEXT;
CREATE TABLE task_lot_holds (
 task_id UUID NOT NULL REFERENCES ai_tasks(id), lot_id UUID NOT NULL REFERENCES credit_lots(id),
 amount BIGINT NOT NULL CHECK(amount>0), PRIMARY KEY(task_id,lot_id)
);
ALTER TABLE lottery_draws ADD COLUMN result_json JSONB NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX draw_user_key ON lottery_draws(user_id,idempotency_key);
CREATE FUNCTION wallet_reject_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'append-only history'; END; $$;
CREATE TRIGGER ledger_immutable BEFORE UPDATE OR DELETE ON ledger_entries FOR EACH ROW EXECUTE FUNCTION wallet_reject_history_change();
CREATE FUNCTION wallet_rule_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'immutable price version'; END IF;
 IF NEW.version<>OLD.version OR NEW.operation<>OLD.operation OR NEW.reserve<>OLD.reserve OR NEW.success_charge<>OLD.success_charge THEN RAISE EXCEPTION 'immutable price version'; END IF;
 RETURN NEW;
END; $$;
CREATE TRIGGER rule_immutable BEFORE UPDATE OR DELETE ON pricing_rules FOR EACH ROW EXECUTE FUNCTION wallet_rule_immutable();
