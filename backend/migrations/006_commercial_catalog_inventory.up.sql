ALTER TABLE lottery_prizes ADD COLUMN IF NOT EXISTS remaining INTEGER;
DO $$ BEGIN
  ALTER TABLE lottery_prizes ADD CONSTRAINT lottery_prizes_remaining_check CHECK (remaining IS NULL OR remaining >= 0);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE recharge_orders ADD COLUMN IF NOT EXISTS payment_method TEXT NOT NULL DEFAULT 'mock' CHECK (payment_method IN ('mock','mock_wechat','mock_alipay'));
ALTER TABLE lottery_draws DROP CONSTRAINT IF EXISTS lottery_draws_status_check;
ALTER TABLE lottery_draws ADD CONSTRAINT lottery_draws_status_check CHECK (status IN ('awarded','pending','rejected','no_reward'));
