ALTER TABLE email_action_tokens
    DROP COLUMN challenge_id,
    DROP COLUMN email_at_issue,
    DROP COLUMN errors;
