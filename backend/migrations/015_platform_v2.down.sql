-- Destructive rollback: export V2 operator data first; never execute automatically.
DROP TRIGGER platform_ai_retention ON ai_tasks;
DROP FUNCTION platform_scrub_orphan_ai();
DROP TRIGGER platform_comment_delete ON authorized_comments;
DROP TRIGGER platform_post_delete ON research_results;
DROP FUNCTION platform_delete_ai_content();
DROP TABLE platform_publish_records,platform_authorizations,lead_followup_records,lead_records,authorized_comments,post_metrics,research_results,research_jobs;
DELETE FROM backend_migrations WHERE version=15;
