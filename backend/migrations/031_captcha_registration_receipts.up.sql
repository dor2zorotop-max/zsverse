CREATE TABLE captcha_registration_receipts (ticket_hash TEXT PRIMARY KEY, expires_at TIMESTAMPTZ NOT NULL);
CREATE INDEX captcha_registration_expiry ON captcha_registration_receipts(expires_at);
