-- SQLite cannot alter a CHECK constraint in place. Update only the table
-- definition while preserving every existing row and foreign key.
PRAGMA writable_schema = ON;
UPDATE sqlite_master
SET sql = replace(sql, '''last_7_days'', ''last_30_days''', '''last_7_days'', ''last_15_days'', ''last_30_days''')
WHERE type = 'table' AND name = 'research_sessions';
PRAGMA writable_schema = OFF;
PRAGMA schema_version = 10022;
