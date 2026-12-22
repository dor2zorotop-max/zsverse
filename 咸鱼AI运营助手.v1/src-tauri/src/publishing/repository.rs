use super::domain::{PublishJobDetail, PublishSnapshot, PublishSnapshotImage};
use crate::{error::AppError, paths::AppPaths, repositories::ProductRepository};
use rusqlite::{params, Connection, OptionalExtension};
use std::path::Path;
use uuid::Uuid;

const SERIAL_WORKFLOW_STATUSES: &[&str] = &[
    "waiting_for_browser",
    "login_required",
    "security_verification_required",
    "browser_ready",
    "filling",
    "filled",
    "awaiting_manual_review",
    "awaiting_manual_publish",
    "awaiting_user_confirmation",
];

pub struct PublishingRepository<'a> {
    connection: &'a Connection,
}

impl<'a> PublishingRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn create_job(&self, product_id: &str) -> Result<PublishJobDetail, AppError> {
        ProductRepository::new(self.connection).get(product_id)?;
        let existing = self.connection.query_row(
            "SELECT id FROM publish_jobs WHERE product_id = ?1 AND workflow_status NOT IN ('published_confirmed', 'cancelled') ORDER BY created_at DESC LIMIT 1",
            [product_id], |row| row.get::<_, String>(0),
        ).optional()?;
        if let Some(id) = existing {
            return self.get_job(&id);
        }
        let id = Uuid::new_v4().to_string();
        self.connection.execute(
            r#"INSERT INTO publish_jobs (id, product_id, status, source_type, workflow_status, created_at, updated_at)
               VALUES (?1, ?2, 'queued', 'manual', 'queued', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![id, product_id],
        )?;
        self.add_event(&id, None, "queued", "job_created", None, None)?;
        self.get_job(&id)
    }

    pub fn serial_job_id(&self, except_job_id: &str) -> Result<Option<String>, AppError> {
        let placeholders = std::iter::repeat_n("?", SERIAL_WORKFLOW_STATUSES.len())
            .collect::<Vec<_>>()
            .join(",");
        let query = format!(
            "SELECT id FROM publish_jobs WHERE id <> ?1 AND workflow_status IN ({placeholders}) ORDER BY updated_at DESC LIMIT 1"
        );
        let mut values = Vec::with_capacity(SERIAL_WORKFLOW_STATUSES.len() + 1);
        values.push(except_job_id);
        values.extend(SERIAL_WORKFLOW_STATUSES.iter().copied());
        self.connection
            .query_row(&query, rusqlite::params_from_iter(values), |row| row.get(0))
            .optional()
            .map_err(Into::into)
    }

    pub fn create_snapshot(
        &self,
        job_id: &str,
        paths: &AppPaths,
    ) -> Result<PublishSnapshot, AppError> {
        let source: (String, String, String, String, f64, String, String) = self.connection.query_row(
            r#"SELECT product.id, product.sku, product.title, product.description, product.price,
                      product.updated_at, COALESCE(product.service_type, plan.service_type, 'custom')
               FROM publish_jobs job JOIN products product ON product.id = job.product_id
               LEFT JOIN daily_plan_items plan ON plan.id = job.daily_plan_item_id WHERE job.id = ?1"#,
            [job_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?)),
        ).map_err(|error| not_found(error, "PUBLISH_JOB_NOT_FOUND"))?;
        let (product_id, sku, title, description, price, product_updated_at, service_type) = source;
        let images = self.snapshot_images(&product_id, paths)?;
        let image_asset_ids = serde_json::to_string(
            &images
                .iter()
                .map(|image| &image.asset_id)
                .collect::<Vec<_>>(),
        )
        .map_err(json_error)?;
        let image_paths =
            serde_json::to_string(&images.iter().map(|image| &image.path).collect::<Vec<_>>())
                .map_err(json_error)?;
        let image_order = serde_json::to_string(&images).map_err(json_error)?;
        let primary = images
            .iter()
            .find(|image| image.primary)
            .map(|image| image.asset_id.clone());
        let snapshot_id = Uuid::new_v4().to_string();
        self.connection.execute(
            r#"INSERT INTO publish_snapshots
                 (id, publish_job_id, product_id, sku, service_type, title, description, price,
                  image_asset_ids_json, image_file_paths_json, image_order_json, primary_cover_asset_id,
                  source_product_updated_at, created_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13,
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![snapshot_id, job_id, product_id, sku, service_type, title, description, price, image_asset_ids, image_paths, image_order, primary, product_updated_at],
        )?;
        self.connection.execute(
            "UPDATE publish_jobs SET snapshot_id = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
            params![job_id, snapshot_id],
        )?;
        self.add_event(job_id, None, "queued", "snapshot_created", None, None)?;
        self.get_snapshot(&snapshot_id)
    }

    pub fn current_snapshot(&self, job_id: &str) -> Result<Option<PublishSnapshot>, AppError> {
        let id = self
            .connection
            .query_row(
                "SELECT snapshot_id FROM publish_jobs WHERE id = ?1",
                [job_id],
                |row| row.get::<_, Option<String>>(0),
            )
            .map_err(|error| not_found(error, "PUBLISH_JOB_NOT_FOUND"))?;
        id.map(|id| self.get_snapshot(&id)).transpose()
    }

    pub fn list_jobs(&self) -> Result<Vec<PublishJobDetail>, AppError> {
        let mut statement = self
            .connection
            .prepare("SELECT id FROM publish_jobs ORDER BY created_at DESC")?;
        let ids = statement
            .query_map([], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        ids.iter().map(|id| self.get_job(id)).collect()
    }

    pub fn get_job(&self, job_id: &str) -> Result<PublishJobDetail, AppError> {
        let row: (String, String, String, String, String, String, Option<String>, Option<String>, Option<String>, Option<String>, Option<String>, String, String, String) = self.connection.query_row(
            r#"SELECT product.id, product.sku, product.title,
                      COALESCE(product.service_type, plan.service_type, 'custom'),
                      job.source_type, job.workflow_status, job.error_code, job.error_message_sanitized,
                      job.published_at, job.published_url, job.confirmation_source,
                      job.created_at, job.updated_at, product.updated_at
               FROM publish_jobs job JOIN products product ON product.id = job.product_id
               LEFT JOIN daily_plan_items plan ON plan.id = job.daily_plan_item_id WHERE job.id = ?1"#,
            [job_id], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?, row.get(4)?, row.get(5)?, row.get(6)?, row.get(7)?, row.get(8)?, row.get(9)?, row.get(10)?, row.get(11)?, row.get(12)?, row.get(13)?)),
        ).map_err(|error| not_found(error, "PUBLISH_JOB_NOT_FOUND"))?;
        let (
            product_id,
            sku,
            title,
            service_type,
            source_type,
            workflow_status,
            error_code,
            error_message,
            published_at,
            published_url,
            confirmation_source,
            created_at,
            updated_at,
            product_updated_at,
        ) = row;
        let snapshot = self.current_snapshot(job_id)?;
        let image_count = snapshot.as_ref().map_or(0, |value| value.images.len());
        let changed = snapshot
            .as_ref()
            .is_some_and(|value| value.source_product_updated_at != product_updated_at);
        Ok(PublishJobDetail {
            job_id: job_id.to_owned(),
            product_id,
            sku,
            title,
            service_type,
            source_type,
            workflow_status,
            image_count,
            ready_to_publish: snapshot.is_some() && !changed,
            snapshot,
            product_changed_after_snapshot: changed,
            last_error_code: error_code,
            last_error_message: error_message,
            published_at,
            published_url,
            confirmation_source,
            created_at,
            updated_at,
        })
    }

    pub fn set_status(
        &self,
        job_id: &str,
        status: &str,
        event: &str,
        error: Option<(&str, &str)>,
    ) -> Result<(), AppError> {
        let from = self
            .connection
            .query_row(
                "SELECT workflow_status FROM publish_jobs WHERE id = ?1",
                [job_id],
                |row| row.get::<_, String>(0),
            )
            .map_err(|error| not_found(error, "PUBLISH_JOB_NOT_FOUND"))?;
        let (error_code, error_message) = error.map_or((None, None), |(code, message)| {
            (Some(code), Some(sanitize(message)))
        });
        self.connection.execute(
            r#"UPDATE publish_jobs SET workflow_status = ?2, error_code = ?3, error_message_sanitized = ?4,
                 started_at = CASE WHEN ?2 = 'filling' THEN COALESCE(started_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ELSE started_at END,
                 filled_at = CASE WHEN ?2 IN ('filled', 'awaiting_manual_review', 'awaiting_manual_publish') THEN COALESCE(filled_at, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')) ELSE filled_at END,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            params![job_id, status, error_code, error_message],
        )?;
        self.add_event(
            job_id,
            Some(&from),
            status,
            event,
            error_code,
            error_message.as_deref(),
        )
    }

    pub fn retry_job(&self, job_id: &str) -> Result<PublishJobDetail, AppError> {
        let current = self.get_job(job_id)?.workflow_status;
        if !matches!(
            current.as_str(),
            "preflight_failed" | "login_required" | "browser_closed" | "network_error" | "failed"
        ) {
            return Err(AppError::new(
                "PUBLISH_JOB_NOT_RETRYABLE",
                "m5.errors.jobNotRetryable",
                None,
            ));
        }
        self.connection.execute(
            "UPDATE publish_jobs SET workflow_status = 'queued', error_code = NULL, error_message_sanitized = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
            [job_id],
        )?;
        self.add_event(job_id, Some(&current), "queued", "job_retried", None, None)?;
        self.get_job(job_id)
    }

    pub fn mark_manual_reviewed(&self, job_id: &str) -> Result<PublishJobDetail, AppError> {
        let current = self.get_job(job_id)?.workflow_status;
        if current != "awaiting_manual_review" {
            return Err(AppError::new(
                "PUBLISH_REVIEW_REQUIRED",
                "m5.errors.reviewRequired",
                None,
            ));
        }
        self.set_status(
            job_id,
            "awaiting_manual_publish",
            "manual_review_completed",
            None,
        )?;
        self.get_job(job_id)
    }

    pub fn confirm_published(
        &self,
        job_id: &str,
        confirmation_source: &str,
        published_url: Option<&str>,
    ) -> Result<PublishJobDetail, AppError> {
        let current = self.get_job(job_id)?.workflow_status;
        let valid_state = match confirmation_source {
            "auto_detected" => matches!(
                current.as_str(),
                "awaiting_manual_publish"
                    | "awaiting_user_confirmation"
                    | "security_verification_required"
            ),
            "user_confirmed" => current == "awaiting_user_confirmation",
            _ => false,
        };
        if !valid_state {
            return Err(AppError::new(
                "PUBLISH_CONFIRMATION_REQUIRED",
                "m5.errors.confirmationRequired",
                None,
            ));
        }
        let published_url = published_url
            .map(|value| {
                crate::browser::sanitize_published_url(value).ok_or_else(|| {
                    AppError::new(
                        "PUBLISHED_URL_INVALID",
                        "m5.errors.publishedUrlInvalid",
                        None,
                    )
                })
            })
            .transpose()?;
        let transaction = self.connection.unchecked_transaction()?;
        let (product_id, daily_plan_item_id): (String, Option<String>) = transaction.query_row(
            "SELECT product_id, daily_plan_item_id FROM publish_jobs WHERE id = ?1",
            [job_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        transaction.execute(
            r#"UPDATE publish_jobs SET workflow_status = 'published_confirmed', status = 'published',
                 confirmed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                 published_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), published_url = ?2,
                 confirmation_source = ?3, error_code = NULL, error_message_sanitized = NULL,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            params![job_id, published_url, confirmation_source],
        )?;
        transaction.execute(
            r#"UPDATE products SET publish_status = 'published',
                 published_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), published_url = ?2,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            params![product_id, published_url],
        )?;
        transaction.execute(
            r#"INSERT INTO publish_history
                 (id, publish_job_id, product_id, outcome, published_at, published_url,
                  confirmation_source, created_at, updated_at)
               VALUES (?1, ?2, ?3, 'published', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?4, ?5,
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![Uuid::new_v4().to_string(), job_id, product_id, published_url, confirmation_source],
        )?;
        if let Some(item_id) = daily_plan_item_id {
            transaction.execute(
                "UPDATE daily_plan_items SET publish_status = 'published_confirmed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
                [&item_id],
            )?;
        }
        add_event_to(
            &transaction,
            job_id,
            Some(&current),
            "published_confirmed",
            if confirmation_source == "auto_detected" {
                "publish_success_detected"
            } else {
                "manual_publish_success_confirmed"
            },
            None,
            None,
        )?;
        transaction.commit()?;
        self.get_job(job_id)
    }

    pub fn record_result_state(
        &self,
        job_id: &str,
        status: &str,
        event: &str,
        error: Option<(&str, &str)>,
    ) -> Result<PublishJobDetail, AppError> {
        let current_job = self.get_job(job_id)?;
        let current = current_job.workflow_status.as_str();
        if !matches!(
            current,
            "awaiting_manual_publish"
                | "awaiting_user_confirmation"
                | "security_verification_required"
        ) {
            return Err(AppError::new(
                "PUBLISH_CONFIRMATION_REQUIRED",
                "m5.errors.confirmationRequired",
                None,
            ));
        }
        let unchanged = current == status
            && match error {
                Some((code, message)) => {
                    current_job.last_error_code.as_deref() == Some(code)
                        && current_job.last_error_message.as_deref() == Some(message)
                }
                None => {
                    current_job.last_error_code.is_none()
                        && current_job.last_error_message.is_none()
                }
            };
        if unchanged {
            return Ok(current_job);
        }
        self.set_status(job_id, status, event, error)?;
        if let Some(item_id) = self.connection.query_row(
            "SELECT daily_plan_item_id FROM publish_jobs WHERE id = ?1",
            [job_id],
            |row| row.get::<_, Option<String>>(0),
        )? {
            let item_status = if status == "failed" {
                "needs_attention"
            } else {
                "queued"
            };
            self.connection.execute(
                "UPDATE daily_plan_items SET publish_status = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
                params![item_id, item_status],
            )?;
        }
        self.get_job(job_id)
    }

    pub fn record_user_final_publish(&self, job_id: &str) -> Result<(), AppError> {
        let current = self.get_job(job_id)?.workflow_status;
        if current != "awaiting_manual_publish" {
            return Ok(());
        }
        let recorded: bool = self.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM publish_job_events WHERE publish_job_id = ?1 AND event_type = 'manual_final_publish_reported')",
            [job_id],
            |row| row.get(0),
        )?;
        if recorded {
            return Ok(());
        }
        self.add_event(
            job_id,
            Some(&current),
            &current,
            "manual_final_publish_reported",
            None,
            None,
        )
    }

    pub fn cancel_job(&self, job_id: &str) -> Result<PublishJobDetail, AppError> {
        let current = self.get_job(job_id)?.workflow_status;
        if matches!(current.as_str(), "published_confirmed" | "cancelled") {
            return Err(AppError::new(
                "PUBLISH_JOB_NOT_CANCELLABLE",
                "m5.errors.jobNotCancellable",
                None,
            ));
        }
        self.connection.execute(
            "UPDATE publish_jobs SET workflow_status = 'cancelled', status = 'failed', error_code = 'CANCELLED_BY_USER', error_message_sanitized = 'Cancelled by user', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
            [job_id],
        )?;
        if let Some(item_id) = self.connection.query_row(
            "SELECT daily_plan_item_id FROM publish_jobs WHERE id = ?1",
            [job_id],
            |row| row.get::<_, Option<String>>(0),
        )? {
            self.connection.execute(
                "UPDATE daily_plan_items SET publish_status = 'cancelled', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
                [item_id],
            )?;
        }
        self.add_event(
            job_id,
            Some(&current),
            "cancelled",
            "job_cancelled",
            Some("CANCELLED_BY_USER"),
            Some("Cancelled by user"),
        )?;
        self.get_job(job_id)
    }

    pub fn mark_latest_browser_closed(&self) -> Result<(), AppError> {
        let job_id: Option<String> = self
            .connection
            .query_row(
                "SELECT id FROM publish_jobs WHERE workflow_status IN ('browser_ready', 'filling', 'filled', 'awaiting_manual_review', 'awaiting_manual_publish', 'awaiting_user_confirmation', 'security_verification_required') ORDER BY updated_at DESC LIMIT 1",
                [],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(job_id) = job_id {
            self.set_status(
                &job_id,
                "browser_closed",
                "browser_closed",
                Some(("BROWSER_CLOSED", "Dedicated browser closed by user")),
            )?;
        }
        Ok(())
    }

    pub fn mark_interrupted(&self) -> Result<usize, AppError> {
        let job_ids = {
            let mut statement = self.connection.prepare(
                "SELECT id FROM publish_jobs WHERE workflow_status IN ('browser_ready', 'filling', 'filled')",
            )?;
            let values = statement
                .query_map([], |row| row.get::<_, String>(0))?
                .collect::<Result<Vec<_>, _>>()?;
            values
        };
        for job_id in &job_ids {
            self.set_status(
                job_id,
                "browser_closed",
                "app_restart_recovery",
                Some((
                    "BROWSER_CLOSED",
                    "Browser session was interrupted by app restart",
                )),
            )?;
        }
        Ok(job_ids.len())
    }

    pub fn set_browser_context(
        &self,
        job_id: &str,
        adapter_version: &str,
        browser_profile_id: &str,
    ) -> Result<(), AppError> {
        self.connection.execute(
            r#"UPDATE publish_jobs SET adapter_version = ?2, browser_profile_id = ?3,
                 updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            params![job_id, adapter_version, browser_profile_id],
        )?;
        Ok(())
    }

    fn snapshot_images(
        &self,
        product_id: &str,
        paths: &AppPaths,
    ) -> Result<Vec<PublishSnapshotImage>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT asset.id, COALESCE(NULLIF(item.final_path, ''), asset.local_path), asset.mime_type,
                      item.role, item.sort_order, item.is_primary_cover
               FROM product_image_items item JOIN assets asset ON asset.id = item.asset_id
               WHERE item.product_id = ?1 AND item.is_linked = 1 AND item.is_selected = 1 AND item.status = 'completed'
               ORDER BY item.is_primary_cover DESC, item.sort_order ASC"#,
        )?;
        let images = statement
            .query_map([product_id], |row| {
                Ok(PublishSnapshotImage {
                    asset_id: row.get(0)?,
                    path: row.get(1)?,
                    mime_type: row.get(2)?,
                    role: row.get(3)?,
                    sort_order: row.get(4)?,
                    primary: row.get::<_, i64>(5)? == 1,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        for image in &images {
            let path = Path::new(&image.path);
            if !path.is_file()
                || !path.starts_with(paths.root())
                || !matches!(
                    image.mime_type.as_str(),
                    "image/png" | "image/jpeg" | "image/webp"
                )
            {
                return Err(AppError::new(
                    "PUBLISH_ASSET_INVALID",
                    "m5.errors.assetInvalid",
                    None,
                ));
            }
        }
        Ok(images)
    }

    fn get_snapshot(&self, id: &str) -> Result<PublishSnapshot, AppError> {
        self.connection.query_row(
            "SELECT id, publish_job_id, product_id, sku, service_type, title, description, price, image_order_json, primary_cover_asset_id, source_product_updated_at, created_at FROM publish_snapshots WHERE id = ?1",
            [id], |row| { let json: String = row.get(8)?; let images = serde_json::from_str(&json).map_err(|error| rusqlite::Error::FromSqlConversionFailure(8, rusqlite::types::Type::Text, Box::new(error)))?; Ok(PublishSnapshot { id: row.get(0)?, job_id: row.get(1)?, product_id: row.get(2)?, sku: row.get(3)?, service_type: row.get(4)?, title: row.get(5)?, description: row.get(6)?, price: row.get(7)?, images, primary_cover_asset_id: row.get(9)?, source_product_updated_at: row.get(10)?, created_at: row.get(11)? }) },
        ).map_err(|error| not_found(error, "PUBLISH_SNAPSHOT_NOT_FOUND"))
    }

    fn add_event(
        &self,
        job_id: &str,
        from: Option<&str>,
        to: &str,
        event: &str,
        error_code: Option<&str>,
        error_message: Option<&str>,
    ) -> Result<(), AppError> {
        add_event_to(
            self.connection,
            job_id,
            from,
            to,
            event,
            error_code,
            error_message,
        )
    }
}

fn add_event_to(
    connection: &Connection,
    job_id: &str,
    from: Option<&str>,
    to: &str,
    event: &str,
    error_code: Option<&str>,
    error_message: Option<&str>,
) -> Result<(), AppError> {
    let category = if event.starts_with("manual_") || event == "job_cancelled" {
        "USER_ACTION"
    } else if event.contains("detected") || event.contains("ambiguous") {
        "DETECTED_STATE"
    } else {
        "APP_ACTION"
    };
    let metadata = serde_json::json!({ "actionCategory": category }).to_string();
    connection.execute(
        "INSERT INTO publish_job_events (id, publish_job_id, event_type, from_status, to_status, error_code, error_message_sanitized, metadata_json, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))",
        params![Uuid::new_v4().to_string(), job_id, event, from, to, error_code, error_message, metadata],
    )?;
    Ok(())
}

fn sanitize(value: &str) -> String {
    value.chars().take(500).collect()
}

fn json_error(error: serde_json::Error) -> AppError {
    AppError::new(
        "PUBLISH_SNAPSHOT_INVALID",
        "m5.errors.snapshotInvalid",
        Some(error.to_string()),
    )
}

fn not_found(error: rusqlite::Error, code: &str) -> AppError {
    match error {
        rusqlite::Error::QueryReturnedNoRows => AppError::new(code, "m5.errors.jobNotFound", None),
        other => other.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::database::{run_migrations, schema_version};

    struct TestRoot(std::path::PathBuf);

    impl Drop for TestRoot {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn insert_publishable_daily_job(connection: &Connection, job_id: &str) {
        connection.execute_batch(&format!(
            r#"INSERT INTO products
                 (id, sku, category, title, description, price, status, created_at, updated_at)
               VALUES ('result-product', 'RESULT-1', 'poster', 'Result', 'Description', 49, 'active',
                       '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');
               INSERT INTO daily_plans
                 (id, plan_date, target_count, status, notes, created_at, updated_at)
               VALUES ('result-plan', date('now'), 1, 'in_progress', '',
                       '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');
               INSERT INTO daily_plan_items
                 (id, daily_plan_id, service_type, title_seed, search_intent, target_customer,
                  differentiation_angle, production_readiness, generation_status, publish_status,
                  source_strategy, concept_hash, sort_order, created_at, updated_at)
               VALUES ('result-item', 'result-plan', 'store_poster', 'Result', 'Result', '', '',
                       'ready', 'queued_for_publish', 'queued', 'manual_added', 'result-hash', 0,
                       '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');
               INSERT INTO publish_jobs
                 (id, product_id, status, source_type, daily_plan_item_id, workflow_status,
                  created_at, updated_at)
               VALUES ('{job_id}', 'result-product', 'ready_for_review', 'daily_plan', 'result-item',
                       'awaiting_manual_publish', '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');"#,
        ))
        .unwrap();
    }

    #[test]
    fn publish_confirmation_updates_job_product_history_daily_item_and_summary_once() {
        let mut connection = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut connection).unwrap();
        insert_publishable_daily_job(&connection, "result-job");
        let repository = PublishingRepository::new(&connection);
        let job = repository
            .confirm_published(
                "result-job",
                "auto_detected",
                Some("https://goofish.com/item/result-1?token=remove"),
            )
            .unwrap();
        assert_eq!(job.workflow_status, "published_confirmed");
        assert_eq!(job.confirmation_source.as_deref(), Some("auto_detected"));
        assert_eq!(
            job.published_url.as_deref(),
            Some("https://www.goofish.com/item/result-1")
        );
        let product: (String, Option<String>, Option<String>) = connection
            .query_row(
                "SELECT publish_status, published_at, published_url FROM products WHERE id = 'result-product'",
                [],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert_eq!(product.0, "published");
        assert!(product.1.is_some());
        assert_eq!(product.2, job.published_url);
        let item_status: String = connection
            .query_row(
                "SELECT publish_status FROM daily_plan_items WHERE id = 'result-item'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(item_status, "published_confirmed");
        let summary = crate::repositories::dashboard_summary(&connection).unwrap();
        assert_eq!(summary.published, 1);
        assert_eq!(summary.pending, 0);
        let duplicate = repository.confirm_published(
            "result-job",
            "auto_detected",
            Some("https://www.goofish.com/item/result-1"),
        );
        assert_eq!(duplicate.unwrap_err().code, "PUBLISH_CONFIRMATION_REQUIRED");
        let history_count: i64 = connection
            .query_row(
                "SELECT COUNT(*) FROM publish_history WHERE publish_job_id = 'result-job'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(history_count, 1);
    }

    #[test]
    fn ambiguous_failure_cancel_and_restart_states_persist_without_duplicate_completion() {
        let root =
            crate::database::test_data_root().join(format!("publish-result-{}.db", Uuid::new_v4()));
        {
            let mut connection = Connection::open(&root).unwrap();
            crate::database::run_migrations(&mut connection).unwrap();
            insert_publishable_daily_job(&connection, "ambiguous-job");
            let repository = PublishingRepository::new(&connection);
            repository
                .record_result_state(
                    "ambiguous-job",
                    "awaiting_user_confirmation",
                    "publish_result_ambiguous",
                    None,
                )
                .unwrap();
            let event_count: i64 = connection
                .query_row(
                    "SELECT COUNT(*) FROM publish_job_events WHERE publish_job_id = 'ambiguous-job' AND event_type = 'publish_result_ambiguous'",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            repository
                .record_result_state(
                    "ambiguous-job",
                    "awaiting_user_confirmation",
                    "publish_result_ambiguous",
                    None,
                )
                .unwrap();
            let repeated_event_count: i64 = connection
                .query_row(
                    "SELECT COUNT(*) FROM publish_job_events WHERE publish_job_id = 'ambiguous-job' AND event_type = 'publish_result_ambiguous'",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(event_count, repeated_event_count);
        }
        {
            let connection = Connection::open(&root).unwrap();
            let repository = PublishingRepository::new(&connection);
            assert_eq!(
                repository.get_job("ambiguous-job").unwrap().workflow_status,
                "awaiting_user_confirmation"
            );
            repository
                .record_result_state(
                    "ambiguous-job",
                    "failed",
                    "manual_publish_failure_confirmed",
                    Some(("PLATFORM_PUBLISH_FAILED", "visible platform error")),
                )
                .unwrap();
            let item_status: String = connection
                .query_row(
                    "SELECT publish_status FROM daily_plan_items WHERE id = 'result-item'",
                    [],
                    |row| row.get(0),
                )
                .unwrap();
            assert_eq!(item_status, "needs_attention");
        }
        std::fs::remove_file(root).unwrap();

        let mut connection = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut connection).unwrap();
        insert_publishable_daily_job(&connection, "cancel-job");
        let repository = PublishingRepository::new(&connection);
        let cancelled = repository.cancel_job("cancel-job").unwrap();
        assert_eq!(cancelled.workflow_status, "cancelled");
        let snapshot_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM publish_snapshots", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(snapshot_count, 0);
        let item_status: String = connection
            .query_row(
                "SELECT publish_status FROM daily_plan_items WHERE id = 'result-item'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(item_status, "cancelled");
    }

    #[test]
    fn snapshot_keeps_primary_first_and_cannot_be_mutated() {
        let root = TestRoot(
            crate::database::test_data_root().join(format!("publish-snapshot-{}", Uuid::new_v4())),
        );
        let paths = AppPaths::new(root.0.clone());
        paths.create_all().unwrap();
        let cover = paths.assets().join("cover.png");
        let detail = paths.assets().join("detail.webp");
        std::fs::write(&cover, b"cover").unwrap();
        std::fs::write(&detail, b"detail").unwrap();
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        assert_eq!(
            schema_version(&connection).unwrap(),
            crate::database::LATEST_SCHEMA_VERSION
        );
        connection
            .execute_batch(&format!(
                r#"INSERT INTO products
                     (id, sku, category, title, description, price, status, created_at, updated_at)
                   VALUES ('product', 'SKU', 'poster', 'Title', 'Description', 29.9, 'active',
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');
                   INSERT INTO assets
                     (id, product_id, local_path, original_name, asset_type, mime_type, origin,
                      size_bytes, created_at, updated_at, metadata_json)
                   VALUES ('cover', 'product', '{}', 'cover.png', 'image', 'image/png', 'generated', 5,
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z', '{{}}'),
                          ('detail', 'product', '{}', 'detail.webp', 'image', 'image/webp', 'generated', 6,
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z', '{{}}');
                   INSERT INTO product_image_sets
                     (id, product_id, provider_name, model, prompt_mode, status, planned_count,
                      completed_count, failed_count, created_at, updated_at)
                   VALUES ('set', 'product', 'test', 'test', 'template', 'completed', 2, 2, 0,
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');
                   INSERT INTO product_image_items
                     (id, image_set_id, product_id, asset_id, role, sort_order, is_selected,
                      is_primary_cover, purpose, visual_angle, prompt_snapshot, requested_size,
                      quality, text_overlay_strategy, status, final_path, is_linked, created_at, updated_at)
                   VALUES ('detail-item', 'set', 'product', 'detail', 'detail', 0, 1, 0, 'detail',
                           'detail', 'prompt', '1024x1024', 'standard', 'none', 'completed', '{}', 1,
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z'),
                          ('cover-item', 'set', 'product', 'cover', 'cover', 9, 1, 1, 'cover',
                           'cover', 'prompt', '1024x1024', 'standard', 'none', 'completed', '{}', 1,
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');"#,
                cover.display(),
                detail.display(),
                detail.display(),
                cover.display(),
            ))
            .unwrap();

        let repository = PublishingRepository::new(&connection);
        let job = repository.create_job("product").unwrap();
        let snapshot = repository.create_snapshot(&job.job_id, &paths).unwrap();
        assert_eq!(snapshot.images.len(), 2);
        assert!(snapshot.images[0].primary);
        assert_eq!(snapshot.images[0].asset_id, "cover");
        assert_eq!(snapshot.images[1].asset_id, "detail");
        assert!(connection
            .execute(
                "UPDATE publish_snapshots SET title = 'changed' WHERE id = ?1",
                [&snapshot.id],
            )
            .is_err());
        assert!(connection
            .execute(
                "DELETE FROM publish_snapshots WHERE id = ?1",
                [&snapshot.id]
            )
            .is_err());
    }

    #[test]
    fn three_job_queue_keeps_assisted_flow_serial() {
        let mut connection = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut connection).unwrap();
        for index in 1..=3 {
            connection
                .execute(
                    "INSERT INTO products (id, sku, category, title, description, price, status, created_at, updated_at) VALUES (?1, ?2, 'test', ?2, 'description', 10, 'draft', '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z')",
                    params![format!("product-{index}"), format!("SKU-{index}")],
                )
                .unwrap();
        }
        let repository = PublishingRepository::new(&connection);
        let first = repository.create_job("product-1").unwrap();
        let second = repository.create_job("product-2").unwrap();
        let third = repository.create_job("product-3").unwrap();
        assert_eq!(repository.list_jobs().unwrap().len(), 3);
        repository
            .set_status(&first.job_id, "awaiting_manual_review", "test_review", None)
            .unwrap();
        assert_eq!(
            repository.serial_job_id(&second.job_id).unwrap(),
            Some(first.job_id.clone())
        );
        repository.mark_manual_reviewed(&first.job_id).unwrap();
        repository
            .record_result_state(
                &first.job_id,
                "awaiting_user_confirmation",
                "test_ambiguous",
                None,
            )
            .unwrap();
        repository
            .confirm_published(
                &first.job_id,
                "user_confirmed",
                Some("https://goofish.com/item/1"),
            )
            .unwrap();
        let outcome: String = connection
            .query_row(
                "SELECT outcome FROM publish_history WHERE publish_job_id = ?1",
                [&first.job_id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(outcome, "published");
        assert_eq!(repository.serial_job_id(&second.job_id).unwrap(), None);
        repository
            .set_status(
                &third.job_id,
                "awaiting_manual_publish",
                "test_publish",
                None,
            )
            .unwrap();
        repository.mark_latest_browser_closed().unwrap();
        assert_eq!(
            repository.get_job(&third.job_id).unwrap().workflow_status,
            "browser_closed"
        );
    }
}
