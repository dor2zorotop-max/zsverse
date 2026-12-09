CREATE TABLE workspace_records (
    user_id UUID NOT NULL REFERENCES users(id),
    kind TEXT NOT NULL CHECK (kind IN ('draft','template','image','chat','analytics')),
    id TEXT NOT NULL,
    revision BIGINT NOT NULL CHECK (revision > 0),
    value JSONB,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, kind, id)
);

CREATE TABLE workspace_assets (
    user_id UUID NOT NULL REFERENCES users(id),
    id UUID NOT NULL,
    name TEXT NOT NULL,
    content_type TEXT NOT NULL CHECK (content_type IN ('image/png','image/jpeg','image/webp')),
    bytes BYTEA NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 8388608),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, id)
);
