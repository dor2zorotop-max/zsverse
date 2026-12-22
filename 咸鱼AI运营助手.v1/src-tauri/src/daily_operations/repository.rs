use crate::{
    ai::domain::ServiceType,
    daily_operations::{
        domain::{
            CandidateSource, DailyPlan, DailyPlanItem, DailyStrategy, PlanItemStatus,
            ProductionReadiness, PublishQueueItem, UpdatePlanItemInput,
        },
        hygiene::candidate_invalid_reason,
    },
    error::AppError,
    repositories::SettingsRepository,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use uuid::Uuid;

#[derive(Debug, Clone)]
pub struct CandidateDraft {
    pub service_type: ServiceType,
    pub title_seed: String,
    pub search_intent: String,
    pub target_customer: String,
    pub differentiation_angle: String,
    pub requires_reference_images: bool,
    pub production_readiness: ProductionReadiness,
    pub source_strategy: CandidateSource,
    pub template_key: Option<String>,
    pub concept_hash: String,
    pub similarity_warning: bool,
    pub similarity_warning_message: Option<String>,
}

pub struct DailyPlanRepository<'a> {
    connection: &'a Connection,
}

impl<'a> DailyPlanRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn strategy(&self) -> Result<DailyStrategy, AppError> {
        let settings = SettingsRepository::new(self.connection);
        Ok(DailyStrategy {
            target_count: setting_u8(&settings, "daily_target_count", 10)?,
            store_poster_ratio: setting_u8(&settings, "daily_ratio_store_poster", 40)?,
            pdf_ratio: setting_u8(&settings, "daily_ratio_pdf", 30)?,
            portrait_ratio: setting_u8(&settings, "daily_ratio_portrait", 30)?,
            cooldown_days: setting_u8(&settings, "daily_cooldown_days", 7)?,
            auto_generate_images: setting_bool(&settings, "daily_auto_generate_images", false)?,
            pdf_skip_images: setting_bool(&settings, "daily_pdf_skip_images", true)?,
            portrait_requires_reference: setting_bool(
                &settings,
                "daily_portrait_requires_reference",
                true,
            )?,
            allow_ai_expansion: setting_bool(&settings, "daily_allow_ai_expansion", true)?,
            historical_similarity_enabled: setting_bool(
                &settings,
                "daily_historical_similarity_enabled",
                true,
            )?,
        })
    }

    pub fn save_strategy(&self, strategy: &DailyStrategy) -> Result<DailyStrategy, AppError> {
        strategy.validate()?;
        let settings = SettingsRepository::new(self.connection);
        settings.set("daily_target_count", &strategy.target_count.to_string())?;
        settings.set(
            "daily_ratio_store_poster",
            &strategy.store_poster_ratio.to_string(),
        )?;
        settings.set("daily_ratio_pdf", &strategy.pdf_ratio.to_string())?;
        settings.set("daily_ratio_portrait", &strategy.portrait_ratio.to_string())?;
        settings.set("daily_cooldown_days", &strategy.cooldown_days.to_string())?;
        settings.set(
            "daily_auto_generate_images",
            bool_text(strategy.auto_generate_images),
        )?;
        settings.set("daily_pdf_skip_images", bool_text(strategy.pdf_skip_images))?;
        settings.set(
            "daily_portrait_requires_reference",
            bool_text(strategy.portrait_requires_reference),
        )?;
        settings.set(
            "daily_allow_ai_expansion",
            bool_text(strategy.allow_ai_expansion),
        )?;
        settings.set(
            "daily_historical_similarity_enabled",
            bool_text(strategy.historical_similarity_enabled),
        )?;
        self.strategy()
    }

    pub fn today(&self) -> Result<Option<DailyPlan>, AppError> {
        let date = chrono::Local::now().format("%Y-%m-%d").to_string();
        let id = self
            .connection
            .query_row(
                "SELECT id FROM daily_plans WHERE plan_date = ?1",
                [date],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        id.map(|value| self.get(&value)).transpose()
    }

    pub fn get(&self, id: &str) -> Result<DailyPlan, AppError> {
        let (id, date, target_count, status, notes, created_at, updated_at) = self
            .connection
            .query_row(
                r#"SELECT id, plan_date, target_count, status, notes, created_at, updated_at
                   FROM daily_plans WHERE id = ?1"#,
                [id],
                |row| {
                    Ok((
                        row.get::<_, String>(0)?,
                        row.get::<_, String>(1)?,
                        row.get::<_, u8>(2)?,
                        row.get::<_, String>(3)?,
                        row.get::<_, String>(4)?,
                        row.get::<_, String>(5)?,
                        row.get::<_, String>(6)?,
                    ))
                },
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => not_found(),
                other => other.into(),
            })?;
        Ok(DailyPlan {
            items: self.items(&id)?,
            id,
            date,
            target_count,
            status,
            notes,
            created_at,
            updated_at,
        })
    }

    pub fn items(&self, plan_id: &str) -> Result<Vec<DailyPlanItem>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT item.id, item.daily_plan_id, item.service_type, item.title_seed,
                      item.search_intent, item.target_customer, item.differentiation_angle,
                      item.requires_reference_images, item.production_readiness,
                      item.generation_status, item.source_strategy, item.sort_order, item.locked,
                      link.product_id, item.last_error_code, item.last_error_message,
                      item.created_at, item.updated_at, item.similarity_warning,
                      item.similarity_warning_message, item.publish_status
               FROM daily_plan_items item
               LEFT JOIN daily_plan_item_products link ON link.daily_plan_item_id = item.id
               WHERE item.daily_plan_id = ?1 ORDER BY item.sort_order"#,
        )?;
        let raw = statement
            .query_map([plan_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                    row.get::<_, String>(6)?,
                    row.get::<_, bool>(7)?,
                    row.get::<_, String>(8)?,
                    row.get::<_, String>(9)?,
                    row.get::<_, String>(10)?,
                    row.get::<_, i64>(11)?,
                    row.get::<_, bool>(12)?,
                    row.get::<_, Option<String>>(13)?,
                    row.get::<_, Option<String>>(14)?,
                    row.get::<_, Option<String>>(15)?,
                    row.get::<_, String>(16)?,
                    row.get::<_, String>(17)?,
                    row.get::<_, bool>(18)?,
                    row.get::<_, Option<String>>(19)?,
                    row.get::<_, String>(20)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        raw.into_iter()
            .map(|row| {
                let mut item = DailyPlanItem {
                    id: row.0,
                    daily_plan_id: row.1,
                    service_type: parse_service_type(&row.2)?,
                    title_seed: row.3,
                    search_intent: row.4,
                    target_customer: row.5,
                    differentiation_angle: row.6,
                    requires_reference_images: row.7,
                    production_readiness: parse_readiness(&row.8)?,
                    generation_status: parse_status(&row.9)?,
                    publish_status: row.20,
                    source_strategy: parse_source(&row.10)?,
                    sort_order: row.11,
                    locked: row.12,
                    product_id: row.13,
                    last_error_code: row.14,
                    last_error_message: row.15,
                    created_at: row.16,
                    updated_at: row.17,
                    similarity_warning: row.18,
                    similarity_warning_message: row.19,
                };
                if item.generation_status == PlanItemStatus::Planned
                    && item.product_id.is_none()
                    && candidate_invalid_reason(
                        &item.title_seed,
                        &item.search_intent,
                        &item.target_customer,
                        &item.differentiation_angle,
                        item.source_strategy == CandidateSource::ManualAdded,
                    )
                    .is_some()
                {
                    item.similarity_warning = true;
                    item.similarity_warning_message = Some("malformed_candidate".to_owned());
                }
                Ok(item)
            })
            .collect()
    }

    pub fn item(&self, id: &str) -> Result<DailyPlanItem, AppError> {
        let plan_id = self.plan_id_for_item(id)?;
        self.items(&plan_id)?
            .into_iter()
            .find(|item| item.id == id)
            .ok_or_else(item_not_found)
    }

    pub fn recent_product_titles(&self, cooldown_days: u8) -> Result<Vec<String>, AppError> {
        let modifier = format!("-{cooldown_days} days");
        let mut statement = self.connection.prepare(
            r#"SELECT title FROM products WHERE datetime(created_at) >= datetime('now', ?1)
               UNION ALL
               SELECT title_seed FROM daily_plan_items
               WHERE datetime(created_at) >= datetime('now', ?1)
               UNION ALL
               SELECT concept FROM candidate_concepts
               WHERE last_used_at IS NOT NULL AND datetime(last_used_at) >= datetime('now', ?1)"#,
        )?;
        let values = statement
            .query_map([modifier], |row| row.get(0))?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(values)
    }

    pub fn candidate_pool(
        &self,
        service_type: ServiceType,
    ) -> Result<Vec<CandidateDraft>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT concept, search_intent, target_customer, differentiation_angle,
                      source, normalized_hash
               FROM candidate_concepts WHERE service_type = ?1
               ORDER BY last_used_at IS NOT NULL, times_used, COALESCE(last_used_at, created_at), created_at"#,
        )?;
        let values = statement
            .query_map([service_type.as_str()], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    row.get::<_, String>(4)?,
                    row.get::<_, String>(5)?,
                ))
            })?
            .collect::<Result<Vec<_>, _>>()?;
        values
            .into_iter()
            .filter_map(|row| {
                let source = match parse_candidate_pool_source(&row.4) {
                    Ok(value) => value,
                    Err(error) => return Some(Err(error)),
                };
                if candidate_invalid_reason(
                    &row.0,
                    &row.1,
                    &row.2,
                    &row.3,
                    source == CandidateSource::ManualAdded,
                )
                .is_some()
                {
                    return None;
                }
                Some(Ok(CandidateDraft {
                    service_type,
                    title_seed: row.0,
                    search_intent: row.1,
                    target_customer: row.2,
                    differentiation_angle: row.3,
                    requires_reference_images: service_type == ServiceType::AiPortrait,
                    production_readiness: match service_type {
                        ServiceType::StorePoster => ProductionReadiness::Ready,
                        ServiceType::PdfImageEditing => ProductionReadiness::ContentOnly,
                        ServiceType::AiPortrait => ProductionReadiness::NeedsReference,
                        ServiceType::Custom => ProductionReadiness::ManualOnly,
                    },
                    source_strategy: source,
                    template_key: None,
                    concept_hash: row.5,
                    similarity_warning: false,
                    similarity_warning_message: None,
                }))
            })
            .collect()
    }

    pub fn upsert_candidate_concepts(&self, candidates: &[CandidateDraft]) -> Result<(), AppError> {
        let transaction = self.connection.unchecked_transaction()?;
        for candidate in candidates {
            validate_candidate(candidate)?;
            transaction.execute(
                r#"INSERT INTO candidate_concepts
                     (id, service_type, concept, search_intent, target_customer,
                      differentiation_angle, source, normalized_hash, created_at)
                   VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8,
                           strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
                   ON CONFLICT(normalized_hash) DO UPDATE SET
                     concept = excluded.concept,
                     target_customer = excluded.target_customer,
                     differentiation_angle = excluded.differentiation_angle"#,
                params![
                    Uuid::new_v4().to_string(),
                    candidate.service_type.as_str(),
                    candidate.title_seed,
                    candidate.search_intent,
                    candidate.target_customer,
                    candidate.differentiation_angle,
                    candidate_source_text(candidate.source_strategy),
                    candidate.concept_hash,
                ],
            )?;
        }
        transaction.commit()?;
        Ok(())
    }

    pub fn mark_candidate_used(&self, concept_hash: &str) -> Result<(), AppError> {
        self.connection.execute(
            "UPDATE candidate_concepts SET last_used_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), times_used = times_used + 1 WHERE normalized_hash = ?1",
            [concept_hash],
        )?;
        Ok(())
    }

    pub fn create_or_replace_today(
        &self,
        target_count: u8,
        notes: &str,
        candidates: &[CandidateDraft],
    ) -> Result<DailyPlan, AppError> {
        let transaction = self.connection.unchecked_transaction()?;
        let plan_id = upsert_today(&transaction, target_count, notes)?;
        let extra: i64 = transaction.query_row(
            "SELECT COUNT(*) FROM acquisition_plan_candidates WHERE daily_plan_id=?1",
            [&plan_id],
            |r| r.get(0),
        )?;
        if i64::from(target_count) + extra > 30 {
            return Err(AppError::invalid_input("Daily plan limit is 30"));
        }
        let retained_positions = retained_positions(&transaction, &plan_id)?;
        transaction.execute(
            "DELETE FROM daily_plan_items WHERE daily_plan_id = ?1 AND locked = 0 AND generation_status = 'planned'",
            [&plan_id],
        )?;
        let mut candidate_index = 0;
        for position in 0..i64::from(target_count) {
            if retained_positions.contains(&position) {
                continue;
            }
            if let Some(candidate) = candidates.get(candidate_index) {
                insert_candidate(&transaction, &plan_id, position, candidate)?;
                candidate_index += 1;
            }
        }
        transaction.commit()?;
        for candidate in candidates {
            self.mark_candidate_used(&candidate.concept_hash)?;
        }
        self.get(&plan_id)
    }

    pub fn add_item(
        &self,
        plan_id: &str,
        candidate: &CandidateDraft,
    ) -> Result<DailyPlan, AppError> {
        let total: i64=self.connection.query_row("SELECT (SELECT COUNT(*) FROM daily_plan_items WHERE daily_plan_id=?1)+(SELECT COUNT(*) FROM acquisition_plan_candidates WHERE daily_plan_id=?1)",[plan_id],|r|r.get(0))?;
        if total >= 30 {
            return Err(AppError::invalid_input("Daily plan limit is 30"));
        }
        let sort_order: i64 = self.connection.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM daily_plan_items WHERE daily_plan_id = ?1",
            [plan_id],
            |row| row.get(0),
        )?;
        insert_candidate(self.connection, plan_id, sort_order, candidate)?;
        self.connection.execute(
            r#"UPDATE daily_plans SET target_count = MAX(target_count, ?2),
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            params![plan_id, sort_order + 1],
        )?;
        self.get(plan_id)
    }

    pub fn update_item(
        &self,
        input: &UpdatePlanItemInput,
        concept_hash: &str,
    ) -> Result<DailyPlan, AppError> {
        let plan_id: String = self
            .connection
            .query_row(
                "SELECT daily_plan_id FROM daily_plan_items WHERE id = ?1",
                [&input.id],
                |row| row.get(0),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => item_not_found(),
                other => other.into(),
            })?;
        self.connection.execute(
            r#"UPDATE daily_plan_items SET title_seed = ?2, search_intent = ?3,
               target_customer = ?4, differentiation_angle = ?5,
               production_readiness = ?6, requires_reference_images = ?7,
               concept_hash = ?8, locked = ?9,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            params![
                input.id,
                input.title_seed.trim(),
                input.search_intent.trim(),
                input.target_customer.trim(),
                input.differentiation_angle.trim(),
                input.production_readiness.as_str(),
                i64::from(input.production_readiness == ProductionReadiness::NeedsReference),
                concept_hash,
                i64::from(input.locked)
            ],
        )?;
        self.get(&plan_id)
    }

    pub fn delete_item(&self, id: &str) -> Result<DailyPlan, AppError> {
        let plan_id = self.plan_id_for_item(id)?;
        let transaction = self.connection.unchecked_transaction()?;
        transaction.execute("DELETE FROM daily_plan_items WHERE id = ?1", [id])?;
        normalize_order(&transaction, &plan_id)?;
        transaction.commit()?;
        self.get(&plan_id)
    }

    pub fn replace_item(
        &self,
        id: &str,
        candidate: &CandidateDraft,
    ) -> Result<DailyPlan, AppError> {
        let (plan_id, sort_order): (String, i64) = self
            .connection
            .query_row(
                "SELECT daily_plan_id, sort_order FROM daily_plan_items WHERE id = ?1",
                [id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => item_not_found(),
                other => other.into(),
            })?;
        let transaction = self.connection.unchecked_transaction()?;
        transaction.execute("DELETE FROM daily_plan_items WHERE id = ?1", [id])?;
        insert_candidate(&transaction, &plan_id, sort_order, candidate)?;
        transaction.commit()?;
        self.mark_candidate_used(&candidate.concept_hash)?;
        self.get(&plan_id)
    }

    pub fn move_item(&self, id: &str, direction: i8) -> Result<DailyPlan, AppError> {
        if !matches!(direction, -1 | 1) {
            return Err(AppError::invalid_input("direction must be -1 or 1"));
        }
        let (plan_id, current): (String, i64) = self.connection.query_row(
            "SELECT daily_plan_id, sort_order FROM daily_plan_items WHERE id = ?1",
            [id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        let target = current + i64::from(direction);
        let other: Option<String> = self
            .connection
            .query_row(
                "SELECT id FROM daily_plan_items WHERE daily_plan_id = ?1 AND sort_order = ?2",
                params![plan_id, target],
                |row| row.get(0),
            )
            .optional()?;
        if let Some(other) = other {
            let transaction = self.connection.unchecked_transaction()?;
            transaction.execute(
                "UPDATE daily_plan_items SET sort_order = -1 WHERE id = ?1",
                [id],
            )?;
            transaction.execute(
                "UPDATE daily_plan_items SET sort_order = ?2 WHERE id = ?1",
                params![other, current],
            )?;
            transaction.execute(
                "UPDATE daily_plan_items SET sort_order = ?2 WHERE id = ?1",
                params![id, target],
            )?;
            transaction.commit()?;
        }
        self.get(&plan_id)
    }

    pub fn mark_status(&self, id: &str, status: PlanItemStatus) -> Result<(), AppError> {
        self.connection.execute(
            r#"UPDATE daily_plan_items SET generation_status = ?2, last_error_code = NULL,
               last_error_message = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            params![id, status.as_str()],
        )?;
        Ok(())
    }

    pub fn mark_failed(&self, id: &str, error: &AppError) -> Result<(), AppError> {
        let message: String = error
            .detail
            .as_deref()
            .unwrap_or(error.code.as_str())
            .chars()
            .take(300)
            .collect();
        self.connection.execute(
            r#"UPDATE daily_plan_items SET generation_status = 'failed', last_error_code = ?2,
               last_error_message = ?3, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            params![id, error.code, message],
        )?;
        Ok(())
    }

    pub fn record_nonfatal_error(&self, id: &str, error: &AppError) -> Result<(), AppError> {
        let message: String = error
            .detail
            .as_deref()
            .unwrap_or(error.code.as_str())
            .chars()
            .take(300)
            .collect();
        self.connection.execute(
            r#"UPDATE daily_plan_items SET last_error_code = ?2, last_error_message = ?3,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            params![id, error.code, message],
        )?;
        Ok(())
    }

    pub fn associate_product(
        &self,
        item_id: &str,
        product_id: &str,
        generation_id: &str,
    ) -> Result<(), AppError> {
        self.connection.execute(
            r#"INSERT INTO daily_plan_item_products
                 (daily_plan_item_id, product_id, ai_generation_id, created_at)
               VALUES (?1, ?2, ?3, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
               ON CONFLICT(daily_plan_item_id) DO UPDATE SET
                 product_id = excluded.product_id, ai_generation_id = excluded.ai_generation_id"#,
            params![item_id, product_id, generation_id],
        )?;
        Ok(())
    }

    pub fn enqueue_product(&self, item_id: &str, product_id: &str) -> Result<(), AppError> {
        let existing: bool = self.connection.query_row(
            "SELECT EXISTS(SELECT 1 FROM publish_jobs WHERE daily_plan_item_id = ?1)",
            [item_id],
            |row| row.get(0),
        )?;
        if !existing {
            self.connection.execute(
                r#"INSERT INTO publish_jobs
                     (id, product_id, status, created_at, updated_at, source_type, daily_plan_item_id)
                   VALUES (?1, ?2, 'queued', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                           strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), 'daily_plan', ?3)"#,
                params![Uuid::new_v4().to_string(), product_id, item_id],
            )?;
        }
        self.connection.execute(
            "UPDATE daily_plan_items SET publish_status = 'queued', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1",
            [item_id],
        )?;
        self.mark_status(item_id, PlanItemStatus::QueuedForPublish)
    }

    pub fn refresh_plan_status(&self, plan_id: &str) -> Result<(), AppError> {
        self.connection.execute(
            r#"UPDATE daily_plans SET status = CASE
                 WHEN NOT EXISTS (SELECT 1 FROM daily_plan_items WHERE daily_plan_id = ?1 AND generation_status IN ('planned', 'content_generated', 'image_planned', 'product_created')) THEN 'completed'
                 WHEN EXISTS (SELECT 1 FROM daily_plan_items WHERE daily_plan_id = ?1 AND generation_status <> 'planned') THEN 'in_progress'
                 ELSE 'draft' END,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            [plan_id],
        )?;
        Ok(())
    }

    pub fn list_publish_queue(&self) -> Result<Vec<PublishQueueItem>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT job.id, product.id, product.title, plan_item.service_type,
                      EXISTS(SELECT 1 FROM product_image_items image WHERE image.product_id = product.id AND image.is_linked = 1 AND image.role = 'cover' AND image.status = 'completed'),
                      EXISTS(SELECT 1 FROM product_image_items image WHERE image.product_id = product.id AND image.is_linked = 1 AND image.role = 'detail' AND image.status = 'completed'),
                      job.source_type, job.status, job.created_at
               FROM publish_jobs job
               JOIN products product ON product.id = job.product_id
               LEFT JOIN daily_plan_items plan_item ON plan_item.id = job.daily_plan_item_id
               WHERE job.status IN ('queued', 'preparing', 'ready_for_review', 'failed')
               ORDER BY job.created_at DESC"#,
        )?;
        let values = statement
            .query_map([], |row| {
                let service_type: Option<String> = row.get(3)?;
                let has_cover = row.get::<_, bool>(4)?;
                let has_detail = row.get::<_, bool>(5)?;
                let ready_to_publish =
                    service_type.as_deref() == Some("pdf_image_editing") || has_cover;
                Ok(PublishQueueItem {
                    job_id: row.get(0)?,
                    product_id: row.get(1)?,
                    title: row.get(2)?,
                    service_type,
                    has_cover,
                    has_detail,
                    ready_to_publish,
                    source_type: row.get(6)?,
                    status: row.get(7)?,
                    created_at: row.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(values)
    }

    fn plan_id_for_item(&self, id: &str) -> Result<String, AppError> {
        self.connection
            .query_row(
                "SELECT daily_plan_id FROM daily_plan_items WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => item_not_found(),
                other => other.into(),
            })
    }
}

fn upsert_today(
    transaction: &Transaction<'_>,
    target_count: u8,
    notes: &str,
) -> Result<String, AppError> {
    let date = chrono::Local::now().format("%Y-%m-%d").to_string();
    let existing: Option<String> = transaction
        .query_row(
            "SELECT id FROM daily_plans WHERE plan_date = ?1",
            [&date],
            |row| row.get(0),
        )
        .optional()?;
    let id = existing.unwrap_or_else(|| Uuid::new_v4().to_string());
    transaction.execute(
        r#"INSERT INTO daily_plans (id, plan_date, target_count, status, notes, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'draft', ?4, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
           ON CONFLICT(plan_date) DO UPDATE SET target_count = excluded.target_count,
             notes = excluded.notes, status = 'draft', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"#,
        params![id, date, target_count, notes.trim()],
    )?;
    Ok(id)
}

fn insert_candidate(
    connection: &Connection,
    plan_id: &str,
    sort_order: i64,
    value: &CandidateDraft,
) -> Result<(), AppError> {
    validate_candidate(value)?;
    connection.execute(
        r#"INSERT INTO daily_plan_items
             (id, daily_plan_id, service_type, title_seed, search_intent, target_customer,
              differentiation_angle, requires_reference_images, production_readiness,
              generation_status, source_strategy, template_key, concept_hash, sort_order,
              locked, similarity_warning, similarity_warning_message, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'planned', ?10, ?11, ?12, ?13, 0, ?14, ?15,
                   strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
        params![
            Uuid::new_v4().to_string(),
            plan_id,
            value.service_type.as_str(),
            value.title_seed,
            value.search_intent,
            value.target_customer,
            value.differentiation_angle,
            i64::from(value.requires_reference_images),
            value.production_readiness.as_str(),
            value.source_strategy.as_str(),
            value.template_key,
            value.concept_hash,
            sort_order,
            i64::from(value.similarity_warning),
            value.similarity_warning_message,
        ],
    )?;
    Ok(())
}

fn validate_candidate(candidate: &CandidateDraft) -> Result<(), AppError> {
    if let Some(reason) = candidate_invalid_reason(
        &candidate.title_seed,
        &candidate.search_intent,
        &candidate.target_customer,
        &candidate.differentiation_angle,
        candidate.source_strategy == CandidateSource::ManualAdded,
    ) {
        return Err(AppError::new(
            "MALFORMED_DAILY_CANDIDATE",
            "m4.errors.malformedCandidate",
            Some(reason.to_owned()),
        ));
    }
    Ok(())
}

fn retained_positions(transaction: &Transaction<'_>, plan_id: &str) -> Result<Vec<i64>, AppError> {
    let mut statement = transaction.prepare(
        "SELECT sort_order FROM daily_plan_items WHERE daily_plan_id = ?1 AND (locked = 1 OR generation_status <> 'planned') ORDER BY sort_order",
    )?;
    let values = statement
        .query_map([plan_id], |row| row.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(values)
}

fn normalize_order(transaction: &Transaction<'_>, plan_id: &str) -> Result<(), AppError> {
    let ids = {
        let mut statement = transaction.prepare(
            "SELECT id FROM daily_plan_items WHERE daily_plan_id = ?1 ORDER BY sort_order",
        )?;
        let values = statement
            .query_map([plan_id], |row| row.get::<_, String>(0))?
            .collect::<Result<Vec<_>, _>>()?;
        values
    };
    for (index, id) in ids.iter().enumerate() {
        transaction.execute(
            "UPDATE daily_plan_items SET sort_order = ?2 WHERE id = ?1",
            params![id, index as i64],
        )?;
    }
    Ok(())
}

fn setting_u8(settings: &SettingsRepository<'_>, key: &str, default: u8) -> Result<u8, AppError> {
    Ok(settings
        .get(key)?
        .and_then(|value| value.parse().ok())
        .unwrap_or(default))
}

fn setting_bool(
    settings: &SettingsRepository<'_>,
    key: &str,
    default: bool,
) -> Result<bool, AppError> {
    Ok(settings
        .get(key)?
        .map(|value| value == "true")
        .unwrap_or(default))
}

fn bool_text(value: bool) -> &'static str {
    if value {
        "true"
    } else {
        "false"
    }
}

fn candidate_source_text(value: CandidateSource) -> &'static str {
    match value {
        CandidateSource::TemplateSeed => "template_expansion",
        CandidateSource::HistoricalGapFill => "builtin_seed",
        CandidateSource::RotationPool => "builtin_seed",
        CandidateSource::ManualAdded => "manual",
        CandidateSource::AiSuggested => "ai_expansion",
    }
}

fn parse_candidate_pool_source(value: &str) -> Result<CandidateSource, AppError> {
    match value {
        "builtin_seed" => Ok(CandidateSource::HistoricalGapFill),
        "template_expansion" => Ok(CandidateSource::TemplateSeed),
        "ai_expansion" => Ok(CandidateSource::AiSuggested),
        "manual" => Ok(CandidateSource::ManualAdded),
        _ => Err(corrupt("candidate source")),
    }
}

fn parse_service_type(value: &str) -> Result<ServiceType, AppError> {
    match value {
        "store_poster" => Ok(ServiceType::StorePoster),
        "pdf_image_editing" => Ok(ServiceType::PdfImageEditing),
        "ai_portrait" => Ok(ServiceType::AiPortrait),
        _ => Err(corrupt("service_type")),
    }
}
fn parse_readiness(value: &str) -> Result<ProductionReadiness, AppError> {
    match value {
        "ready" => Ok(ProductionReadiness::Ready),
        "needs_reference" => Ok(ProductionReadiness::NeedsReference),
        "content_only" => Ok(ProductionReadiness::ContentOnly),
        "manual_only" => Ok(ProductionReadiness::ManualOnly),
        "blocked" => Ok(ProductionReadiness::Blocked),
        _ => Err(corrupt("production_readiness")),
    }
}
fn parse_status(value: &str) -> Result<PlanItemStatus, AppError> {
    match value {
        "planned" => Ok(PlanItemStatus::Planned),
        "content_generated" => Ok(PlanItemStatus::ContentGenerated),
        "image_planned" => Ok(PlanItemStatus::ImagePlanned),
        "product_created" => Ok(PlanItemStatus::ProductCreated),
        "queued_for_publish" => Ok(PlanItemStatus::QueuedForPublish),
        "skipped" => Ok(PlanItemStatus::Skipped),
        "failed" => Ok(PlanItemStatus::Failed),
        _ => Err(corrupt("generation_status")),
    }
}
fn parse_source(value: &str) -> Result<CandidateSource, AppError> {
    match value {
        "template_seed" => Ok(CandidateSource::TemplateSeed),
        "historical_gap_fill" => Ok(CandidateSource::HistoricalGapFill),
        "rotation_pool" => Ok(CandidateSource::RotationPool),
        "manual_added" => Ok(CandidateSource::ManualAdded),
        "ai_suggested" => Ok(CandidateSource::AiSuggested),
        _ => Err(corrupt("source_strategy")),
    }
}

fn corrupt(field: &str) -> AppError {
    AppError::new(
        "DATABASE_DATA_INVALID",
        "errors.databaseFailed",
        Some(format!("invalid {field}")),
    )
}
fn not_found() -> AppError {
    AppError::new("DAILY_PLAN_NOT_FOUND", "m4.errors.planNotFound", None)
}
fn item_not_found() -> AppError {
    AppError::new("DAILY_PLAN_ITEM_NOT_FOUND", "m4.errors.itemNotFound", None)
}
