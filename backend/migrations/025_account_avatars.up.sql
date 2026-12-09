CREATE TABLE account_avatars (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    image_png BYTEA NOT NULL CHECK (octet_length(image_png) BETWEEN 1 AND 393216),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
