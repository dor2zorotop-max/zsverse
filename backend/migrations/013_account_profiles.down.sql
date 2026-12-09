-- Only after stopping this project's service and preserving a backup.
DROP INDEX users_email_casefold;
ALTER TABLE users DROP COLUMN must_change_password;
ALTER TABLE users DROP COLUMN display_name;
