ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMPTZ;
CREATE TABLE email_action_tokens (
    token_hash TEXT PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id),
    purpose TEXT NOT NULL CHECK (purpose IN ('verify', 'reset')),
    expires_at TIMESTAMPTZ NOT NULL,
    used_at TIMESTAMPTZ
);
CREATE INDEX email_action_expiry_idx ON email_action_tokens(expires_at);
CREATE TABLE welcome_credit_grants (
    user_id UUID NOT NULL REFERENCES users(id),
    campaign TEXT NOT NULL,
    lot_id UUID NOT NULL UNIQUE REFERENCES credit_lots(id) DEFERRABLE INITIALLY DEFERRED,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, campaign)
);
