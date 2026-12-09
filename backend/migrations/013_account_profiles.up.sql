ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 60);
ALTER TABLE users ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT false;
CREATE UNIQUE INDEX users_email_casefold ON users(lower(email));
