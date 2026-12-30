use super::{
    domain::{
        AssistedPublishResult, PreflightStatus, PublishJobDetail, PublishPreflight,
        PublishResultDetection, PublishSnapshot,
    },
    repository::PublishingRepository,
};
use crate::{
    browser::{BrowserAutomationService, LocalEdgeBrowserService, PublishResultState},
    error::AppError,
    paths::AppPaths,
};
use rusqlite::Connection;

pub fn enqueue(
    connection: &Connection,
    paths: &AppPaths,
    product_id: &str,
) -> Result<PublishJobDetail, AppError> {
    let repository = PublishingRepository::new(connection);
    let job = repository.create_job(product_id)?;
    if job.snapshot.is_none() {
        repository.create_snapshot(&job.job_id, paths)?;
    }
    Ok(repository.get_job(&job.job_id)?)
}

pub fn refresh_snapshot(
    connection: &Connection,
    paths: &AppPaths,
    job_id: &str,
) -> Result<PublishJobDetail, AppError> {
    let repository = PublishingRepository::new(connection);
    repository.create_snapshot(job_id, paths)?;
    repository.get_job(job_id)
}

pub fn preflight(snapshot: &PublishSnapshot, paths: &AppPaths) -> PublishPreflight {
    let mut issues = Vec::new();
    if snapshot.title.trim().is_empty() {
        issues.push("title_required".to_owned());
    }
    if snapshot.description.trim().is_empty() {
        issues.push("description_required".to_owned());
    }
    if !snapshot.price.is_finite() || snapshot.price < 0.0 {
        issues.push("price_invalid".to_owned());
    }

    let image_required = matches!(
        snapshot.service_type.as_str(),
        "store_poster" | "ai_portrait"
    );
    if snapshot.images.is_empty() {
        issues.push(if image_required {
            "image_required".to_owned()
        } else {
            "image_manual".to_owned()
        });
    }
    if snapshot.images.iter().any(|image| {
        let path = std::path::Path::new(&image.path);
        !path.is_file()
            || !path.starts_with(paths.root())
            || !matches!(
                image.mime_type.as_str(),
                "image/png" | "image/jpeg" | "image/webp"
            )
    }) {
        issues.push("asset_invalid".to_owned());
    }

    let blocked = issues.iter().any(|issue| issue != "image_manual");
    PublishPreflight {
        status: if blocked {
            PreflightStatus::Blocked
        } else if issues.is_empty() {
            PreflightStatus::Ready
        } else {
            PreflightStatus::NeedsAttention
        },
        issues,
        image_count: snapshot.images.len(),
    }
}

pub fn start_assisted_fill(
    connection: &Connection,
    paths: &AppPaths,
    browser: &LocalEdgeBrowserService,
    job_id: &str,
    confirmed_snapshot: bool,
) -> Result<AssistedPublishResult, AppError> {
    if !confirmed_snapshot {
        return Err(AppError::new(
            "PUBLISH_SNAPSHOT_CONFIRMATION_REQUIRED",
            "m5.errors.snapshotConfirmationRequired",
            None,
        ));
    }
    let repository = PublishingRepository::new(connection);
    let current = repository.get_job(job_id)?;
    if matches!(
        current.workflow_status.as_str(),
        "awaiting_manual_review"
            | "awaiting_manual_publish"
            | "awaiting_user_confirmation"
            | "security_verification_required"
            | "published_confirmed"
            | "cancelled"
    ) {
        return Err(AppError::new(
            "PUBLISH_JOB_NOT_STARTABLE",
            "m5.errors.jobNotStartable",
            None,
        ));
    }
    if repository.serial_job_id(job_id)?.is_some() {
        return Err(AppError::new(
            "PUBLISH_QUEUE_SERIAL",
            "m5.errors.queueSerial",
            None,
        ));
    }
    execute_assisted_fill(&repository, paths, browser, job_id, "form_fill_completed")
}

pub fn restore_assisted_fill(
    connection: &Connection,
    paths: &AppPaths,
    browser: &LocalEdgeBrowserService,
    job_id: &str,
    confirmed_snapshot: bool,
) -> Result<AssistedPublishResult, AppError> {
    if !confirmed_snapshot {
        return Err(AppError::new(
            "PUBLISH_SNAPSHOT_CONFIRMATION_REQUIRED",
            "m5.errors.snapshotConfirmationRequired",
            None,
        ));
    }
    let repository = PublishingRepository::new(connection);
    if repository.get_job(job_id)?.workflow_status != "awaiting_manual_review" {
        return Err(AppError::new(
            "PUBLISH_JOB_NOT_RESTORABLE",
            "m5.errors.jobNotRestorable",
            None,
        ));
    }
    if !browser.status(paths).connected {
        return Err(AppError::new(
            "BROWSER_NOT_CONNECTED",
            "m5.errors.browserNotConnected",
            None,
        ));
    }
    execute_assisted_fill(&repository, paths, browser, job_id, "form_fill_restored")
}

fn execute_assisted_fill(
    repository: &PublishingRepository<'_>,
    paths: &AppPaths,
    browser: &LocalEdgeBrowserService,
    job_id: &str,
    completed_event: &str,
) -> Result<AssistedPublishResult, AppError> {
    let snapshot = match repository.current_snapshot(job_id)? {
        Some(snapshot) => snapshot,
        None => repository.create_snapshot(job_id, paths)?,
    };
    let preflight = preflight(&snapshot, paths);
    if preflight.status == PreflightStatus::Blocked {
        repository.set_status(
            job_id,
            "preflight_failed",
            "preflight_blocked",
            Some((
                "PUBLISH_PREFLIGHT_FAILED",
                "Publish snapshot requires attention",
            )),
        )?;
        return Ok(AssistedPublishResult {
            job: repository.get_job(job_id)?,
            preflight,
            validation: None,
        });
    }

    if !browser.status(paths).connected {
        repository.set_status(job_id, "waiting_for_browser", "browser_required", None)?;
        return Ok(AssistedPublishResult {
            job: repository.get_job(job_id)?,
            preflight,
            validation: None,
        });
    }

    repository.set_status(job_id, "browser_ready", "browser_ready", None)?;
    let browser_status = browser.status(paths);
    repository.set_browser_context(job_id, &browser_status.adapter_version, "xianyu")?;
    let inspection = browser.open_publish_page()?;
    if inspection.security_challenge {
        repository.set_status(
            job_id,
            "security_verification_required",
            "security_verification_detected",
            None,
        )?;
        return Ok(AssistedPublishResult {
            job: repository.get_job(job_id)?,
            preflight,
            validation: None,
        });
    }
    if inspection.page_state == crate::browser::PageState::NetworkError {
        repository.set_status(
            job_id,
            "network_error",
            "publish_page_network_error",
            Some((
                "BROWSER_NETWORK_ERROR",
                "Xianyu publish page failed to load",
            )),
        )?;
        return Ok(AssistedPublishResult {
            job: repository.get_job(job_id)?,
            preflight,
            validation: None,
        });
    }
    if inspection.login_state != crate::browser::LoginState::LoggedIn {
        repository.set_status(job_id, "login_required", "login_required", None)?;
        return Ok(AssistedPublishResult {
            job: repository.get_job(job_id)?,
            preflight,
            validation: None,
        });
    }
    if inspection.page_state != crate::browser::PageState::PublishForm {
        let code = if inspection.structure_changed {
            "PAGE_STRUCTURE_CHANGED"
        } else {
            "PAGE_STRUCTURE_UNSUPPORTED"
        };
        repository.set_status(
            job_id,
            "failed",
            "page_structure_unsupported",
            Some((code, "Publish form was not detected")),
        )?;
        return Ok(AssistedPublishResult {
            job: repository.get_job(job_id)?,
            preflight,
            validation: None,
        });
    }

    repository.set_status(job_id, "filling", "form_fill_started", None)?;
    match browser.fill_publish_draft(&snapshot) {
        Ok(validation) => {
            let complete = validation_complete(&validation);
            let status = if complete {
                "awaiting_manual_review"
            } else {
                "failed"
            };
            repository.set_status(
                job_id,
                status,
                if complete {
                    completed_event
                } else {
                    "draft_validation_failed"
                },
                (!complete).then_some((
                    "PAGE_DRAFT_VALIDATION_FAILED",
                    "Filled values did not match the publish snapshot",
                )),
            )?;
            Ok(AssistedPublishResult {
                job: repository.get_job(job_id)?,
                preflight,
                validation: Some(validation),
            })
        }
        Err(error) => {
            let status = match error.code.as_str() {
                "SECURITY_VERIFICATION_REQUIRED" => "security_verification_required",
                "BROWSER_CLOSED" => "browser_closed",
                "BROWSER_NETWORK_ERROR" => "network_error",
                _ => "failed",
            };
            repository.set_status(
                job_id,
                status,
                "form_fill_failed",
                Some((
                    &error.code,
                    error.detail.as_deref().unwrap_or(&error.message_key),
                )),
            )?;
            Err(error)
        }
    }
}

pub fn revalidate_assisted_fill(
    connection: &Connection,
    paths: &AppPaths,
    browser: &LocalEdgeBrowserService,
    job_id: &str,
) -> Result<AssistedPublishResult, AppError> {
    let repository = PublishingRepository::new(connection);
    let current = repository.get_job(job_id)?;
    if !matches!(
        current.workflow_status.as_str(),
        "failed" | "awaiting_manual_review"
    ) {
        return Err(AppError::new(
            "PUBLISH_JOB_NOT_REVALIDATABLE",
            "m5.errors.jobNotRevalidatable",
            None,
        ));
    }
    let snapshot = repository.current_snapshot(job_id)?.ok_or_else(|| {
        AppError::new(
            "PUBLISH_SNAPSHOT_NOT_FOUND",
            "m5.errors.snapshotInvalid",
            None,
        )
    })?;
    let preflight = preflight(&snapshot, paths);
    let validation = browser.revalidate_publish_draft(&snapshot)?;
    let complete = validation_complete(&validation);
    repository.set_status(
        job_id,
        if complete {
            "awaiting_manual_review"
        } else {
            "failed"
        },
        if complete {
            "page_revalidation_completed"
        } else {
            "page_revalidation_failed"
        },
        (!complete).then_some((
            "PAGE_DRAFT_VALIDATION_FAILED",
            "Current page values did not match the publish snapshot",
        )),
    )?;
    Ok(AssistedPublishResult {
        job: repository.get_job(job_id)?,
        preflight,
        validation: Some(validation),
    })
}

fn validation_complete(validation: &crate::publishing::domain::PageDraftValidation) -> bool {
    (!validation.title_supported || validation.title_matches)
        && validation.description_matches
        && validation.price_matches
        && validation.image_preview_detected
        && validation.security_challenge_absent
        && validation.final_submit_detected
        && validation.final_submit_click_count == 0
}

pub fn detect_publish_result(
    connection: &Connection,
    browser: &LocalEdgeBrowserService,
    job_id: &str,
) -> Result<PublishResultDetection, AppError> {
    let repository = PublishingRepository::new(connection);
    let current = repository.get_job(job_id)?;
    if !matches!(
        current.workflow_status.as_str(),
        "awaiting_manual_publish"
            | "awaiting_user_confirmation"
            | "security_verification_required"
            | "published_confirmed"
    ) {
        return Err(AppError::new(
            "PUBLISH_CONFIRMATION_REQUIRED",
            "m5.errors.confirmationRequired",
            None,
        ));
    }
    if current.workflow_status == "awaiting_manual_publish" {
        repository.record_user_final_publish(job_id)?;
    }
    let snapshot = repository.current_snapshot(job_id)?.ok_or_else(|| {
        AppError::new(
            "PUBLISH_SNAPSHOT_NOT_FOUND",
            "m5.errors.snapshotInvalid",
            None,
        )
    })?;
    let evidence = browser.detect_publish_result(&snapshot)?;
    if current.workflow_status == "published_confirmed" {
        let same_result = evidence.state == PublishResultState::Success
            && evidence.published_url == current.published_url;
        if !same_result {
            return Err(AppError::new(
                "PUBLISHED_RESULT_MISMATCH",
                "m5.errors.publishResultDetection",
                None,
            ));
        }
        return Ok(PublishResultDetection {
            job: current,
            evidence,
        });
    }
    let job = match evidence.state {
        PublishResultState::Success => {
            if let Some(url) = evidence.published_url.as_deref() {
                repository.confirm_published(job_id, "auto_detected", Some(url))?
            } else {
                repository.record_result_state(
                    job_id,
                    "awaiting_user_confirmation",
                    "publish_result_ambiguous",
                    None,
                )?
            }
        }
        PublishResultState::Failure => repository.record_result_state(
            job_id,
            "failed",
            "publish_failure_detected",
            Some((
                "PLATFORM_PUBLISH_FAILED",
                evidence
                    .signal
                    .as_deref()
                    .unwrap_or("Platform reported a publishing error"),
            )),
        )?,
        PublishResultState::Ambiguous => repository.record_result_state(
            job_id,
            "awaiting_user_confirmation",
            "publish_result_ambiguous",
            None,
        )?,
        PublishResultState::SecurityVerificationRequired => repository.record_result_state(
            job_id,
            "security_verification_required",
            "security_verification_detected",
            Some((
                "SECURITY_VERIFICATION_REQUIRED",
                "Manual security verification is required",
            )),
        )?,
    };
    Ok(PublishResultDetection { job, evidence })
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::OptionalExtension;

    fn snapshot(service_type: &str) -> PublishSnapshot {
        PublishSnapshot {
            id: "snapshot".to_owned(),
            job_id: "job".to_owned(),
            product_id: "product".to_owned(),
            sku: "SKU".to_owned(),
            service_type: service_type.to_owned(),
            title: "Title".to_owned(),
            description: "Description".to_owned(),
            price: 19.9,
            images: Vec::new(),
            primary_cover_asset_id: None,
            source_product_updated_at: "2026-08-13T00:00:00Z".to_owned(),
            created_at: "2026-08-13T00:00:00Z".to_owned(),
        }
    }

    #[test]
    fn preflight_blocks_missing_required_fields_and_service_images() {
        let mut value = snapshot("store_poster");
        value.title.clear();
        value.description.clear();
        value.price = f64::NAN;
        let result = preflight(&value, &AppPaths::new(r"D:\BusinessData"));
        assert_eq!(result.status, PreflightStatus::Blocked);
        assert_eq!(
            result.issues,
            [
                "title_required",
                "description_required",
                "price_invalid",
                "image_required"
            ]
        );
    }

    #[test]
    fn preflight_allows_content_only_listing_with_manual_image_attention() {
        let result = preflight(
            &snapshot("pdf_image_editing"),
            &AppPaths::new(r"D:\BusinessData"),
        );
        assert_eq!(result.status, PreflightStatus::NeedsAttention);
        assert_eq!(result.issues, ["image_manual"]);
    }

    #[test]
    fn assisted_fill_requires_snapshot_confirmation_before_database_or_browser_work() {
        let connection = Connection::open_in_memory().unwrap();
        let browser = LocalEdgeBrowserService::default();
        let error = start_assisted_fill(
            &connection,
            &AppPaths::new(r"D:\BusinessData"),
            &browser,
            "missing-job",
            false,
        )
        .unwrap_err();
        assert_eq!(error.code, "PUBLISH_SNAPSHOT_CONFIRMATION_REQUIRED");
    }

    #[test]
    fn draft_restore_requires_confirmation_and_manual_review_state_before_browser_work() {
        let mut connection = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut connection).unwrap();
        connection
            .execute_batch(
                r#"INSERT INTO products
                   (id, sku, category, title, description, price, status, created_at, updated_at)
                   VALUES ('restore-product', 'RESTORE-1', 'design', 'Restore', 'Description', 49,
                           'draft', '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');
                   INSERT INTO publish_jobs
                   (id, product_id, status, source_type, workflow_status, created_at, updated_at)
                   VALUES ('restore-job', 'restore-product', 'queued', 'manual', 'queued',
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z');"#,
            )
            .unwrap();
        let paths = AppPaths::new(r"D:\BusinessData");
        let browser = LocalEdgeBrowserService::default();
        assert_eq!(
            restore_assisted_fill(&connection, &paths, &browser, "restore-job", false)
                .unwrap_err()
                .code,
            "PUBLISH_SNAPSHOT_CONFIRMATION_REQUIRED"
        );
        assert_eq!(
            restore_assisted_fill(&connection, &paths, &browser, "restore-job", true)
                .unwrap_err()
                .code,
            "PUBLISH_JOB_NOT_RESTORABLE"
        );
        assert_eq!(
            PublishingRepository::new(&connection)
                .get_job("restore-job")
                .unwrap()
                .workflow_status,
            "queued"
        );
    }

    #[test]
    fn page_revalidation_rejects_jobs_outside_review_recovery_states() {
        let mut connection = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut connection).unwrap();
        connection
            .execute(
                r#"INSERT INTO products
                   (id, sku, category, title, description, price, status, created_at, updated_at)
                   VALUES ('product', 'SKU', 'design', 'Title', 'Description', 49, 'draft',
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z')"#,
                [],
            )
            .unwrap();
        connection
            .execute(
                r#"INSERT INTO publish_jobs
                   (id, product_id, status, source_type, workflow_status, created_at, updated_at)
                   VALUES ('job', 'product', 'queued', 'manual', 'queued',
                           '2026-08-13T00:00:00Z', '2026-08-13T00:00:00Z')"#,
                [],
            )
            .unwrap();
        let error = revalidate_assisted_fill(
            &connection,
            &AppPaths::new(r"D:\BusinessData"),
            &LocalEdgeBrowserService::default(),
            "job",
        )
        .unwrap_err();
        assert_eq!(error.code, "PUBLISH_JOB_NOT_REVALIDATABLE");
    }

    #[test]
    #[ignore = "creates one real publish job and snapshot through the production service"]
    fn controlled_enqueue_real_publish_snapshot() {
        let database = std::env::var("M5_REAL_DATABASE").expect("M5_REAL_DATABASE is required");
        let data_root = std::env::var("M5_REAL_DATA_ROOT").expect("M5_REAL_DATA_ROOT is required");
        let product_id =
            std::env::var("M5_REAL_PRODUCT_ID").expect("M5_REAL_PRODUCT_ID is required");
        let connection = Connection::open(database).unwrap();
        connection
            .pragma_update(None, "foreign_keys", true)
            .unwrap();
        let existing = connection
            .query_row(
                "SELECT id FROM publish_jobs WHERE product_id = ?1 AND workflow_status NOT IN ('published_confirmed', 'cancelled') ORDER BY created_at DESC LIMIT 1",
                [&product_id],
                |row| row.get::<_, String>(0),
            )
            .optional()
            .unwrap();
        let job = match existing {
            Some(job_id) => PublishingRepository::new(&connection)
                .get_job(&job_id)
                .unwrap(),
            None => enqueue(&connection, &AppPaths::new(data_root), &product_id).unwrap(),
        };
        let snapshot = job.snapshot.expect("publish snapshot");
        assert!(!snapshot.title.trim().is_empty());
        assert!(!snapshot.description.trim().is_empty());
        assert!(snapshot.price.is_finite() && snapshot.price >= 0.0);
        assert_eq!(snapshot.images.len(), 1);
        assert!(snapshot.images[0].primary);
        assert_eq!(
            snapshot.primary_cover_asset_id.as_deref(),
            Some(snapshot.images[0].asset_id.as_str())
        );
        eprintln!(
            "M5 real snapshot: job={} snapshot={} title_chars={} price={} images={} primary={} updated_at={}",
            job.job_id,
            snapshot.id,
            snapshot.title.chars().count(),
            snapshot.price,
            snapshot.images.len(),
            snapshot.images[0].asset_id,
            snapshot.source_product_updated_at
        );
    }

    #[test]
    #[ignore = "fills one confirmed real snapshot and stops at manual review"]
    fn controlled_real_assisted_fill_stops_before_publish() {
        let database = std::env::var("M5_REAL_DATABASE").expect("M5_REAL_DATABASE is required");
        let data_root = std::env::var("M5_REAL_DATA_ROOT").expect("M5_REAL_DATA_ROOT is required");
        let job_id = std::env::var("M5_REAL_JOB_ID").expect("M5_REAL_JOB_ID is required");
        let connection = Connection::open(database).unwrap();
        connection
            .pragma_update(None, "foreign_keys", true)
            .unwrap();
        let browser = LocalEdgeBrowserService::default();
        let result = start_assisted_fill(
            &connection,
            &AppPaths::new(data_root),
            &browser,
            &job_id,
            true,
        )
        .unwrap();
        let validation = result.validation.expect("real page validation");
        eprintln!(
            "M5 real fill: status={} title_supported={} title_matches={} description_matches={} price_matches={} selected_files={} preview_count={} preview_valid={} final_submit_detected={} final_submit_clicks={} manual={:?}",
            result.job.workflow_status,
            validation.title_supported,
            validation.title_matches,
            validation.description_matches,
            validation.price_matches,
            validation.images_uploaded,
            validation.image_preview_count,
            validation.image_preview_detected,
            validation.final_submit_detected,
            validation.final_submit_click_count,
            validation.manual_fields,
        );
        assert_eq!(result.job.workflow_status, "awaiting_manual_review");
        assert!(validation.description_matches);
        assert!(validation.price_matches);
        assert!(validation.image_preview_detected);
        assert_eq!(validation.image_preview_count, result.preflight.image_count);
        assert!(validation.final_submit_detected);
        assert_eq!(validation.final_submit_click_count, 0);
        assert!(validation.security_challenge_absent);
    }

    #[test]
    #[ignore = "restores one real immutable snapshot and stops again at manual review"]
    fn controlled_real_draft_restore_stops_before_publish() {
        let database = std::env::var("M5_REAL_DATABASE").expect("M5_REAL_DATABASE is required");
        let data_root = std::env::var("M5_REAL_DATA_ROOT").expect("M5_REAL_DATA_ROOT is required");
        let job_id = std::env::var("M5_REAL_JOB_ID").expect("M5_REAL_JOB_ID is required");
        let connection = Connection::open(database).unwrap();
        connection
            .pragma_update(None, "foreign_keys", true)
            .unwrap();
        let browser = LocalEdgeBrowserService::default();
        let paths = AppPaths::new(data_root);
        browser.reconnect_and_inspect(&paths).unwrap();
        let result = restore_assisted_fill(&connection, &paths, &browser, &job_id, true).unwrap();
        let validation = result.validation.expect("real restored draft validation");
        eprintln!(
            "M5 real restore: status={} description_matches={} price_matches={} selected_files={} preview_count={} final_submit_detected={} final_submit_clicks={} manual={:?}",
            result.job.workflow_status,
            validation.description_matches,
            validation.price_matches,
            validation.images_uploaded,
            validation.image_preview_count,
            validation.final_submit_detected,
            validation.final_submit_click_count,
            validation.manual_fields,
        );
        assert_eq!(result.job.workflow_status, "awaiting_manual_review");
        assert!(validation.description_matches);
        assert!(validation.price_matches);
        assert_eq!(validation.image_preview_count, result.preflight.image_count);
        assert!(validation.image_preview_detected);
        assert!(validation.final_submit_detected);
        assert_eq!(validation.final_submit_click_count, 0);
        assert!(validation.security_challenge_absent);
    }

    #[test]
    #[ignore = "revalidates the current real draft without writing page fields"]
    fn controlled_real_draft_revalidation_is_read_only() {
        let database = std::env::var("M5_REAL_DATABASE").expect("M5_REAL_DATABASE is required");
        let data_root = std::env::var("M5_REAL_DATA_ROOT").expect("M5_REAL_DATA_ROOT is required");
        let job_id = std::env::var("M5_REAL_JOB_ID").expect("M5_REAL_JOB_ID is required");
        let connection = Connection::open(database).unwrap();
        connection
            .pragma_update(None, "foreign_keys", true)
            .unwrap();
        let browser = LocalEdgeBrowserService::default();
        let paths = AppPaths::new(data_root);
        browser.reconnect_and_inspect(&paths).unwrap();
        let result = revalidate_assisted_fill(&connection, &paths, &browser, &job_id).unwrap();
        let validation = result.validation.expect("real page validation");
        eprintln!(
            "M5 real revalidation: status={} title_supported={} description_matches={} price_matches={} selected_files={} preview_count={} preview_valid={} final_submit_detected={} final_submit_clicks={} manual={:?}",
            result.job.workflow_status,
            validation.title_supported,
            validation.description_matches,
            validation.price_matches,
            validation.images_uploaded,
            validation.image_preview_count,
            validation.image_preview_detected,
            validation.final_submit_detected,
            validation.final_submit_click_count,
            validation.manual_fields,
        );
        assert_eq!(result.job.workflow_status, "awaiting_manual_review");
        assert!(!validation.title_supported);
        assert!(validation.description_matches);
        assert!(validation.price_matches);
        assert_eq!(validation.image_preview_count, result.preflight.image_count);
        assert!(validation.image_preview_detected);
        assert!(validation.final_submit_detected);
        assert_eq!(validation.final_submit_click_count, 0);
        assert!(validation.security_challenge_absent);
    }

    #[test]
    #[ignore = "confirms one user-published real listing through read-only result detection"]
    fn controlled_real_publish_result_closes_production_workflow() {
        let database = std::env::var("M5_REAL_DATABASE").expect("M5_REAL_DATABASE is required");
        let data_root = std::env::var("M5_REAL_DATA_ROOT").expect("M5_REAL_DATA_ROOT is required");
        let job_id = std::env::var("M5_REAL_JOB_ID").expect("M5_REAL_JOB_ID is required");
        let connection = Connection::open(database).unwrap();
        connection
            .pragma_update(None, "foreign_keys", true)
            .unwrap();
        let repository = PublishingRepository::new(&connection);
        if repository.get_job(&job_id).unwrap().workflow_status == "awaiting_manual_review" {
            repository.mark_manual_reviewed(&job_id).unwrap();
        }
        let browser = LocalEdgeBrowserService::default();
        browser
            .reconnect_and_inspect(&AppPaths::new(data_root))
            .unwrap();
        let result = detect_publish_result(&connection, &browser, &job_id).unwrap();
        eprintln!(
            "M5 real result: status={} state={:?} signal={:?} trusted_item={} detail_loaded={} snapshot_matches={} description_matches={} price_matches={} seller_controls={} publish_source={} url={:?}",
            result.job.workflow_status,
            result.evidence.state,
            result.evidence.signal,
            result.evidence.trusted_item_page,
            result.evidence.detail_loaded,
            result.evidence.snapshot_matches,
            result.evidence.description_matches,
            result.evidence.price_matches,
            result.evidence.seller_controls,
            result.evidence.publish_source,
            result.evidence.published_url,
        );
        assert_eq!(result.evidence.state, PublishResultState::Success);
        assert!(result.evidence.trusted_item_page);
        assert!(result.evidence.detail_loaded);
        assert!(result.evidence.snapshot_matches);
        assert!(result.evidence.description_matches);
        assert_eq!(result.job.workflow_status, "published_confirmed");
        assert_eq!(
            result.job.confirmation_source.as_deref(),
            Some("auto_detected")
        );
        assert!(result.job.published_at.is_some());
        assert!(result.job.published_url.is_some());
    }
}
