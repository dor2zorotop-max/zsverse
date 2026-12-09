DROP TRIGGER workspace_change_version ON workspace_records;
DROP FUNCTION workspace_assign_change_version();
DROP INDEX workspace_changes_by_user;
ALTER TABLE workspace_records DROP COLUMN change_version;
