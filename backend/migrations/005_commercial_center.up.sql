ALTER TABLE recharge_orders DROP CONSTRAINT recharge_orders_state_check;
ALTER TABLE recharge_orders ADD CONSTRAINT recharge_orders_state_check CHECK (state IN ('created','awaiting_payment','paid','closed','failed','cancelled','expired','refund_pending','refunded'));
ALTER TABLE recharge_orders ADD COLUMN expires_at TIMESTAMPTZ NOT NULL DEFAULT (now()+interval '30 minutes');
ALTER TABLE recharge_orders ADD COLUMN paid_at TIMESTAMPTZ;
ALTER TABLE subscriptions ADD COLUMN order_id UUID REFERENCES recharge_orders(id);
CREATE TABLE lottery_ticket_grants (
 order_id UUID NOT NULL REFERENCES recharge_orders(id),
 campaign_id UUID NOT NULL REFERENCES lottery_campaigns(id),
 user_id UUID NOT NULL REFERENCES users(id),
 tickets INTEGER NOT NULL CHECK(tickets>0),
 used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0 AND used<=tickets),
 rule_version TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(order_id,campaign_id)
);
ALTER TABLE lottery_draws ADD COLUMN ticket_order_id UUID REFERENCES recharge_orders(id);
