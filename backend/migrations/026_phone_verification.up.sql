CREATE TABLE account_phones (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    phone TEXT NOT NULL UNIQUE CHECK (phone ~ '^\+861[3-9][0-9]{9}$'),
    verified_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE phone_verification_attempts (
    id UUID PRIMARY KEY,
    intent TEXT NOT NULL CHECK (intent IN ('login','bind','register','reset')),
    user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    phone TEXT NOT NULL,
    code_mac BYTEA NOT NULL CHECK (octet_length(code_mac) = 32),
    expires_at TIMESTAMPTZ NOT NULL,
    delivered BOOLEAN NOT NULL DEFAULT FALSE,
    attempts SMALLINT NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
    used_at TIMESTAMPTZ
);
CREATE INDEX phone_verification_expiry ON phone_verification_attempts(expires_at);
