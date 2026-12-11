ALTER TABLE users ADD COLUMN preferred_language TEXT
    CHECK (preferred_language IN ('zh-CN', 'en-US'));
