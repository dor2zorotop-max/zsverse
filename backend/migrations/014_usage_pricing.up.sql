-- Credits are customer units, not a statement of supplier prices or currency.
ALTER TABLE pricing_rules ADD COLUMN usage_pricing JSONB CHECK (usage_pricing IS NULL OR jsonb_typeof(usage_pricing)='object');
ALTER TABLE live_provider_calls ADD COLUMN safe_error_code TEXT;
CREATE OR REPLACE FUNCTION wallet_rule_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP='DELETE' THEN RAISE EXCEPTION 'immutable price version'; END IF;
 IF NEW.version<>OLD.version OR NEW.operation<>OLD.operation OR NEW.reserve<>OLD.reserve OR NEW.success_charge<>OLD.success_charge OR NEW.usage_pricing IS DISTINCT FROM OLD.usage_pricing THEN RAISE EXCEPTION 'immutable price version'; END IF;
 RETURN NEW;
END; $$;
