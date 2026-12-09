-- A signed provider transaction can credit at most one order within its merchant account.
CREATE UNIQUE INDEX gateway_transactions_provider_identity
    ON gateway_transactions (channel, merchant, remote_id)
    WHERE remote_id IS NOT NULL;
