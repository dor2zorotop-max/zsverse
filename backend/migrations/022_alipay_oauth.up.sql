CREATE TABLE alipay_oauth_attempts (
    state_hash TEXT PRIMARY KEY,
    verifier_hash TEXT NOT NULL,
    app_id TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    binding_user UUID REFERENCES users(id),
    binding_session_hash TEXT,
    desktop BOOLEAN NOT NULL,
    claimed BOOLEAN NOT NULL DEFAULT false,
    failed BOOLEAN NOT NULL DEFAULT false,
    subject_hash TEXT,
    CHECK ((binding_user IS NULL) = (binding_session_hash IS NULL))
);
CREATE INDEX alipay_oauth_attempts_expiry ON alipay_oauth_attempts (expires_at);

CREATE TABLE alipay_oauth_identities (
    app_id TEXT NOT NULL,
    subject_hash TEXT NOT NULL,
    user_id UUID NOT NULL REFERENCES users(id),
    bound_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (app_id, subject_hash),
    UNIQUE (app_id, user_id)
);
