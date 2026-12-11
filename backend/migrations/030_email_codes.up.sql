ALTER TABLE email_action_tokens
    ADD COLUMN challenge_id UUID UNIQUE,
    ADD COLUMN email_at_issue TEXT,
    ADD COLUMN errors SMALLINT NOT NULL DEFAULT 0 CHECK (errors BETWEEN 0 AND 5);
