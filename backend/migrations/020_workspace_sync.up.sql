CREATE SEQUENCE workspace_change_sequence AS BIGINT;
ALTER TABLE workspace_records ADD COLUMN change_version BIGINT;
UPDATE workspace_records SET change_version=nextval('workspace_change_sequence');
ALTER TABLE workspace_records ALTER COLUMN change_version SET NOT NULL;
ALTER SEQUENCE workspace_change_sequence OWNED BY workspace_records.change_version;
CREATE INDEX workspace_changes_by_user ON workspace_records(user_id,change_version);

CREATE FUNCTION workspace_assign_change_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    NEW.change_version := nextval('workspace_change_sequence');
    RETURN NEW;
END;
$$;
CREATE TRIGGER workspace_change_version BEFORE INSERT OR UPDATE OF value,revision
ON workspace_records FOR EACH ROW EXECUTE FUNCTION workspace_assign_change_version();
