ALTER TABLE gateway_refunds ADD COLUMN benefits JSONB NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX gateway_one_refund_per_transaction ON gateway_refunds(transaction_id);
CREATE TABLE gateway_refund_lots(refund_id UUID NOT NULL REFERENCES gateway_refunds(id),lot_id UUID NOT NULL REFERENCES credit_lots(id),amount BIGINT NOT NULL CHECK(amount>=0),PRIMARY KEY(refund_id,lot_id));
ALTER TABLE rate_windows ADD COLUMN expires_at TIMESTAMPTZ NOT NULL DEFAULT now()+interval '1 hour';
CREATE INDEX rate_windows_expiry_time_idx ON rate_windows(expires_at);
