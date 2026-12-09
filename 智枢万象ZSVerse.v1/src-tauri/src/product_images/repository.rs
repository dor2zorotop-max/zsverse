use crate::{
    ai::domain::ProductContentPackage,
    error::AppError,
    image_generation::domain::ImageGenerationRecord,
    product_images::{
        compiler::ProductImageSource,
        domain::{
            ProductImageItemRecord, ProductImagePlan, ProductImageRole, ProductImageSetRecord,
            PromptCompilationMode, TextOverlayStrategy,
        },
    },
    repositories::ProductRepository,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use uuid::Uuid;

pub struct ProductImageRepository<'a> {
    connection: &'a Connection,
}

impl<'a> ProductImageRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn load_source(&self, product_id: &str) -> Result<ProductImageSource, AppError> {
        let product = ProductRepository::new(self.connection).get(product_id)?;
        let (source_generation_id, final_content_json): (String, String) = self
            .connection
            .query_row(
                r#"SELECT source_generation_id, final_content_json
                   FROM product_content_metadata WHERE product_id = ?1"#,
                [product_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => AppError::new(
                    "IMAGE_BRIEF_REQUIRED",
                    "m3d.errors.imageBriefRequired",
                    None,
                ),
                other => other.into(),
            })?;
        let content = serde_json::from_str::<ProductContentPackage>(&final_content_json)
            .map_err(json_error)?;
        Ok(ProductImageSource {
            product,
            source_generation_id,
            content,
        })
    }

    pub fn create_set(&self, plan: &ProductImagePlan) -> Result<ProductImageSetRecord, AppError> {
        plan.validate()?;
        let transaction = self.connection.unchecked_transaction()?;
        transaction.execute(
            r#"INSERT INTO product_image_sets
                 (id, product_id, source_image_brief_generation_id, provider_channel_id,
                  provider_name, model, prompt_mode, status, planned_count,
                  completed_count, failed_count, created_at, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'planned', ?8, 0, 0,
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![
                plan.id,
                plan.product_id,
                plan.source_image_brief_generation_id,
                plan.provider_channel_id,
                plan.provider_name,
                plan.model,
                plan.prompt_mode.as_str(),
                plan.items.len() as i64,
            ],
        )?;
        let first_cover_id = plan
            .items
            .iter()
            .find(|item| item.role == ProductImageRole::Cover)
            .map(|item| item.id.as_str());
        let has_primary: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM product_image_items WHERE product_id = ?1 AND is_linked = 1 AND is_primary_cover = 1)",
            [&plan.product_id],
            |row| row.get(0),
        )?;
        let next_order: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM product_image_items WHERE product_id = ?1",
            [&plan.product_id],
            |row| row.get(0),
        )?;
        for (index, item) in plan.items.iter().enumerate() {
            let selected = item.role != ProductImageRole::Cover
                || (!has_primary && first_cover_id == Some(item.id.as_str()));
            transaction.execute(
                r#"INSERT INTO product_image_items
                     (id, image_set_id, product_id, role, sort_order, is_selected,
                      is_primary_cover, purpose, visual_angle, prompt_snapshot,
                      avoid_elements, requested_size, quality, text_overlay_strategy,
                      status, fit_mode, created_at, updated_at)
                   VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?8, ?9, ?10, ?11,
                           ?12, ?13, 'planned', 'contain',
                           strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                           strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
                params![
                    item.id,
                    plan.id,
                    plan.product_id,
                    item.role.as_str(),
                    next_order + index as i64,
                    i64::from(selected),
                    item.purpose,
                    item.visual_angle,
                    item.prompt,
                    item.avoid_elements,
                    item.recommended_size,
                    item.quality.as_str(),
                    item.text_overlay_strategy.as_str(),
                ],
            )?;
        }
        for reference in &plan.references {
            transaction.execute(
                r#"INSERT INTO product_image_set_references
                     (id, image_set_id, asset_id, reference_role, sort_order, note, created_at)
                   VALUES (?1, ?2, ?3, ?4, ?5, ?6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
                params![
                    Uuid::new_v4().to_string(),
                    plan.id,
                    reference.asset_id,
                    reference.role.as_str(),
                    i64::from(reference.sort_order),
                    reference.note.trim(),
                ],
            )?;
        }
        transaction.commit()?;
        self.get_set(&plan.id)
    }

    pub fn mark_item_running(&self, item_id: &str, generation_id: &str) -> Result<(), AppError> {
        let changed = self.connection.execute(
            r#"UPDATE product_image_items
               SET status = 'running', image_generation_id = ?2,
                   error_code = NULL, error_message_sanitized = NULL,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1 AND status IN ('planned', 'failed')"#,
            params![item_id, generation_id],
        )?;
        if changed == 0 {
            return Err(item_not_retryable());
        }
        let set_id = self.set_id_for_item(item_id)?;
        self.connection.execute(
            r#"UPDATE product_image_sets SET status = 'running',
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            [set_id],
        )?;
        Ok(())
    }

    pub fn complete_item(
        &self,
        item_id: &str,
        generation: &ImageGenerationRecord,
    ) -> Result<(), AppError> {
        let asset = generation.assets.first().ok_or_else(|| {
            AppError::new(
                "INVALID_RESPONSE_FORMAT",
                "m3.errors.invalidResponseFormat",
                None,
            )
        })?;
        let transaction = self.connection.unchecked_transaction()?;
        let (set_id, product_id, role, selected): (String, String, String, i64) = transaction
            .query_row(
                "SELECT image_set_id, product_id, role, is_selected FROM product_image_items WHERE id = ?1",
                [item_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => item_not_found(),
                other => other.into(),
            })?;
        let (provider_name, model): (String, String) = transaction.query_row(
            "SELECT provider_name, model FROM product_image_sets WHERE id = ?1",
            [&set_id],
            |row| Ok((row.get(0)?, row.get(1)?)),
        )?;
        transaction.execute(
            r#"UPDATE product_image_items
               SET asset_id = ?2, image_generation_id = ?3, status = 'completed',
                   raw_path = ?4, final_path = ?5, actual_size = ?6, final_size = ?7,
                   post_processed = ?8, fit_mode = ?9, error_code = NULL,
                   error_message_sanitized = NULL,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            params![
                item_id,
                asset.id,
                generation.id,
                asset.raw_path,
                asset.final_path,
                asset.actual_size,
                asset.output_size,
                i64::from(asset.postprocessed),
                asset.fit_mode,
            ],
        )?;
        transaction.execute(
            r#"UPDATE assets
               SET product_id = ?2,
                   metadata_json = json_set(
                     metadata_json,
                     '$.provider', ?3,
                     '$.model', ?4,
                     '$.productImageRole', ?5,
                     '$.productImageItemId', ?6
                   ),
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            params![asset.id, product_id, provider_name, model, role, item_id],
        )?;
        if role == "cover" && selected == 1 {
            let has_primary: bool = transaction.query_row(
                "SELECT EXISTS(SELECT 1 FROM product_image_items WHERE product_id = ?1 AND is_linked = 1 AND is_primary_cover = 1)",
                [&product_id],
                |row| row.get(0),
            )?;
            if !has_primary {
                transaction.execute(
                    "UPDATE product_image_items SET is_primary_cover = 1 WHERE id = ?1",
                    [item_id],
                )?;
            }
        }
        refresh_set(&transaction, &set_id)?;
        normalize_order(&transaction, &product_id)?;
        transaction.commit()?;
        Ok(())
    }

    pub fn fail_item(&self, item_id: &str, error: &AppError) -> Result<(), AppError> {
        let set_id = self.set_id_for_item(item_id)?;
        self.connection.execute(
            r#"UPDATE product_image_items
               SET status = 'failed', error_code = ?2, error_message_sanitized = ?3,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            params![
                item_id,
                error.code,
                sanitize(error.detail.as_deref().unwrap_or(&error.code))
            ],
        )?;
        refresh_set(self.connection, &set_id)
    }

    pub fn get_item(&self, item_id: &str) -> Result<ProductImageItemRecord, AppError> {
        self.connection
            .query_row(
                item_select("WHERE item.id = ?1 AND item.is_linked = 1").as_str(),
                [item_id],
                map_item,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => item_not_found(),
                other => other.into(),
            })
    }

    pub fn get_set(&self, set_id: &str) -> Result<ProductImageSetRecord, AppError> {
        let mut record = self
            .connection
            .query_row(
                r#"SELECT id, product_id, source_image_brief_generation_id,
                          provider_channel_id, provider_name, model, prompt_mode, status,
                          planned_count, completed_count, failed_count, created_at, updated_at
                   FROM product_image_sets WHERE id = ?1"#,
                [set_id],
                map_set,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => set_not_found(),
                other => other.into(),
            })?;
        record.items = self.items_for_set(set_id)?;
        record.references = self.references_for_set(set_id)?;
        Ok(record)
    }

    pub fn list_for_product(
        &self,
        product_id: &str,
    ) -> Result<Vec<ProductImageSetRecord>, AppError> {
        ProductRepository::new(self.connection).get(product_id)?;
        let mut statement = self.connection.prepare(
            r#"SELECT id, product_id, source_image_brief_generation_id,
                      provider_channel_id, provider_name, model, prompt_mode, status,
                      planned_count, completed_count, failed_count, created_at, updated_at
               FROM product_image_sets WHERE product_id = ?1 ORDER BY created_at DESC"#,
        )?;
        let mut sets = statement
            .query_map([product_id], map_set)?
            .collect::<Result<Vec<_>, _>>()?;
        for set in &mut sets {
            set.items = self.items_for_set(&set.id)?;
            set.references = self.references_for_set(&set.id)?;
        }
        Ok(sets)
    }

    pub fn set_primary(&self, item_id: &str) -> Result<ProductImageSetRecord, AppError> {
        let transaction = self.connection.unchecked_transaction()?;
        let (product_id, set_id, role, status): (String, String, String, String) = transaction
            .query_row(
                "SELECT product_id, image_set_id, role, status FROM product_image_items WHERE id = ?1 AND is_linked = 1",
                [item_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => item_not_found(),
                other => other.into(),
            })?;
        if role != "cover" || status != "completed" {
            return Err(AppError::new(
                "PRIMARY_COVER_INVALID",
                "m3d.errors.primaryCoverInvalid",
                None,
            ));
        }
        transaction.execute(
            r#"UPDATE product_image_items
               SET is_primary_cover = 0,
                   is_selected = CASE WHEN role = 'cover' THEN 0 ELSE is_selected END,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE product_id = ?1"#,
            [&product_id],
        )?;
        transaction.execute(
            r#"UPDATE product_image_items
               SET is_primary_cover = 1, is_selected = 1,
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            [item_id],
        )?;
        normalize_order(&transaction, &product_id)?;
        transaction.commit()?;
        self.get_set(&set_id)
    }

    pub fn move_item(
        &self,
        item_id: &str,
        direction: i8,
    ) -> Result<ProductImageSetRecord, AppError> {
        if !matches!(direction, -1 | 1) {
            return Err(AppError::invalid_input("direction must be -1 or 1"));
        }
        let transaction = self.connection.unchecked_transaction()?;
        let (product_id, set_id): (String, String) = transaction
            .query_row(
                "SELECT product_id, image_set_id FROM product_image_items WHERE id = ?1 AND is_linked = 1 AND status = 'completed' AND is_selected = 1",
                [item_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => item_not_found(),
                other => other.into(),
            })?;
        let ids = ordered_selected_ids(&transaction, &product_id)?;
        let index = ids
            .iter()
            .position(|id| id == item_id)
            .ok_or_else(item_not_found)?;
        let target = index as i64 + i64::from(direction);
        if target < 0 || target >= ids.len() as i64 {
            transaction.commit()?;
            return self.get_set(&set_id);
        }
        let other = &ids[target as usize];
        let other_is_primary: bool = transaction.query_row(
            "SELECT is_primary_cover FROM product_image_items WHERE id = ?1",
            [other],
            |row| row.get(0),
        )?;
        if other_is_primary {
            transaction.commit()?;
            return self.get_set(&set_id);
        }
        let current_order: i64 = transaction.query_row(
            "SELECT sort_order FROM product_image_items WHERE id = ?1",
            [item_id],
            |row| row.get(0),
        )?;
        let other_order: i64 = transaction.query_row(
            "SELECT sort_order FROM product_image_items WHERE id = ?1",
            [other],
            |row| row.get(0),
        )?;
        transaction.execute(
            "UPDATE product_image_items SET sort_order = ?2 WHERE id = ?1",
            params![item_id, other_order],
        )?;
        transaction.execute(
            "UPDATE product_image_items SET sort_order = ?2 WHERE id = ?1",
            params![other, current_order],
        )?;
        normalize_order(&transaction, &product_id)?;
        transaction.commit()?;
        self.get_set(&set_id)
    }

    pub fn unlink(&self, item_id: &str) -> Result<ProductImageSetRecord, AppError> {
        let item = self.get_item(item_id)?;
        if item.is_primary_cover {
            return Err(AppError::new(
                "PRIMARY_COVER_REMOVE_FORBIDDEN",
                "m3d.errors.primaryCoverRemoveForbidden",
                None,
            ));
        }
        let transaction = self.connection.unchecked_transaction()?;
        transaction.execute(
            r#"UPDATE product_image_items SET is_selected = 0, is_linked = 0,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            [item_id],
        )?;
        normalize_order(&transaction, &item.product_id)?;
        if let Some(asset_id) = &item.asset_id {
            let remaining = transaction
                .query_row(
                    r#"SELECT product_id, role, id FROM product_image_items
                       WHERE asset_id = ?1 AND is_linked = 1 AND is_selected = 1 AND status = 'completed'
                       ORDER BY is_primary_cover DESC, updated_at DESC LIMIT 1"#,
                    [asset_id],
                    |row| {
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                        ))
                    },
                )
                .optional()?;
            match remaining {
                Some((product_id, role, remaining_item_id)) => {
                    transaction.execute(
                        r#"UPDATE assets SET product_id = ?2,
                           metadata_json = json_set(metadata_json,
                             '$.productImageRole', ?3, '$.productImageItemId', ?4),
                           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                           WHERE id = ?1"#,
                        params![asset_id, product_id, role, remaining_item_id],
                    )?;
                }
                None => {
                    transaction.execute(
                        r#"UPDATE assets SET product_id = NULL,
                           metadata_json = json_remove(metadata_json,
                             '$.productImageRole', '$.productImageItemId'),
                           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
                           WHERE id = ?1"#,
                        [asset_id],
                    )?;
                }
            }
        }
        transaction.commit()?;
        self.get_set(&item.image_set_id)
    }

    pub fn attach_asset(
        &self,
        product_id: &str,
        asset_id: &str,
        role: ProductImageRole,
    ) -> Result<ProductImageSetRecord, AppError> {
        ProductRepository::new(self.connection).get(product_id)?;
        let existing_set = self
            .connection
            .query_row(
                r#"SELECT image_set_id FROM product_image_items
                   WHERE product_id = ?1 AND asset_id = ?2 AND is_linked = 1 AND is_selected = 1
                   ORDER BY updated_at DESC LIMIT 1"#,
                params![product_id, asset_id],
                |row| row.get::<_, String>(0),
            )
            .optional()?;
        if let Some(set_id) = existing_set {
            return self.get_set(&set_id);
        }
        let (local_path, metadata): (String, String) = self
            .connection
            .query_row(
                "SELECT local_path, metadata_json FROM assets WHERE id = ?1 AND asset_type = 'image'",
                [asset_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => {
                    AppError::new("ASSET_NOT_FOUND", "m3.errors.assetNotFound", None)
                }
                other => other.into(),
            })?;
        let metadata = serde_json::from_str::<serde_json::Value>(&metadata).unwrap_or_default();
        let actual_size = metadata
            .get("actualSize")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("unknown");
        let final_size = metadata
            .get("finalSize")
            .or_else(|| metadata.get("outputSize"))
            .and_then(serde_json::Value::as_str)
            .unwrap_or(actual_size);
        let set_id = Uuid::new_v4().to_string();
        let item_id = Uuid::new_v4().to_string();
        let transaction = self.connection.unchecked_transaction()?;
        let has_primary: bool = transaction.query_row(
            "SELECT EXISTS(SELECT 1 FROM product_image_items WHERE product_id = ?1 AND is_linked = 1 AND is_primary_cover = 1)",
            [product_id],
            |row| row.get(0),
        )?;
        let primary = role == ProductImageRole::Cover && !has_primary;
        let next_order: i64 = transaction.query_row(
            "SELECT COALESCE(MAX(sort_order), -1) + 1 FROM product_image_items WHERE product_id = ?1",
            [product_id],
            |row| row.get(0),
        )?;
        transaction.execute(
            r#"INSERT INTO product_image_sets
                 (id, product_id, provider_name, model, prompt_mode, status,
                  planned_count, completed_count, failed_count, created_at, updated_at)
               VALUES (?1, ?2, 'Local asset', 'managed_asset', 'template', 'completed',
                       1, 1, 0, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![set_id, product_id],
        )?;
        transaction.execute(
            r#"INSERT INTO product_image_items
                 (id, image_set_id, product_id, asset_id, role, sort_order,
                  is_selected, is_primary_cover, purpose, visual_angle, prompt_snapshot,
                  requested_size, quality, text_overlay_strategy, status, raw_path,
                  final_path, actual_size, final_size, post_processed, fit_mode,
                  created_at, updated_at)
               VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, ?7, 'Existing managed asset',
                       'User selected asset', '', ?8, 'n/a', 'none', 'completed',
                       ?9, ?9, ?10, ?8, 0, 'none',
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                       strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![
                item_id,
                set_id,
                product_id,
                asset_id,
                role.as_str(),
                next_order,
                i64::from(primary),
                final_size,
                local_path,
                actual_size,
            ],
        )?;
        transaction.execute(
            r#"UPDATE assets SET product_id = ?2,
               metadata_json = json_set(metadata_json, '$.productImageRole', ?3,
                 '$.productImageItemId', ?4),
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
            params![asset_id, product_id, role.as_str(), item_id],
        )?;
        normalize_order(&transaction, product_id)?;
        transaction.commit()?;
        self.get_set(&set_id)
    }

    fn set_id_for_item(&self, item_id: &str) -> Result<String, AppError> {
        self.connection
            .query_row(
                "SELECT image_set_id FROM product_image_items WHERE id = ?1",
                [item_id],
                |row| row.get(0),
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => item_not_found(),
                other => other.into(),
            })
    }

    fn items_for_set(&self, set_id: &str) -> Result<Vec<ProductImageItemRecord>, AppError> {
        let sql = item_select(
            "WHERE item.image_set_id = ?1 AND item.is_linked = 1 ORDER BY item.is_primary_cover DESC, item.sort_order ASC",
        );
        let mut statement = self.connection.prepare(&sql)?;
        let items = statement
            .query_map([set_id], map_item)?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(items)
    }

    fn references_for_set(
        &self,
        set_id: &str,
    ) -> Result<Vec<crate::image_generation::domain::ReferenceImage>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT reference.asset_id, asset.local_path, asset.original_name,
                      asset.mime_type, asset.size_bytes, reference.reference_role,
                      reference.sort_order, reference.note, reference.created_at
               FROM product_image_set_references reference
               JOIN assets asset ON asset.id = reference.asset_id
               WHERE reference.image_set_id = ?1
               ORDER BY reference.sort_order, reference.created_at"#,
        )?;
        let references = statement
            .query_map([set_id], |row| {
                Ok(crate::image_generation::domain::ReferenceImage {
                    asset_id: row.get(0)?,
                    managed_path: row.get(1)?,
                    display_name: row.get(2)?,
                    mime_type: row.get(3)?,
                    size_bytes: row.get(4)?,
                    role: parse_reference_role(&row.get::<_, String>(5)?)?,
                    sort_order: row.get::<_, i64>(6)? as u8,
                    note: row.get(7)?,
                    created_at: row.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(references)
    }
}

fn item_select(suffix: &str) -> String {
    format!(
        r#"SELECT item.id, item.image_set_id, item.product_id, item.asset_id,
                  item.image_generation_id, item.role, item.sort_order, item.is_selected,
                  item.is_primary_cover, item.purpose, item.visual_angle,
                  item.prompt_snapshot, item.avoid_elements, item.requested_size,
                  item.quality, item.text_overlay_strategy, item.status, item.error_code,
                  item.error_message_sanitized, item.raw_path, item.final_path,
                  item.actual_size, item.final_size, item.post_processed, item.fit_mode,
                  item.created_at, item.updated_at
           FROM product_image_items item {suffix}"#
    )
}

fn map_item(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProductImageItemRecord> {
    Ok(ProductImageItemRecord {
        id: row.get(0)?,
        image_set_id: row.get(1)?,
        product_id: row.get(2)?,
        asset_id: row.get(3)?,
        image_generation_id: row.get(4)?,
        role: parse_role(row.get::<_, String>(5)?.as_str())?,
        sort_order: row.get(6)?,
        is_selected: row.get::<_, i64>(7)? == 1,
        is_primary_cover: row.get::<_, i64>(8)? == 1,
        purpose: row.get(9)?,
        visual_angle: row.get(10)?,
        prompt: row.get(11)?,
        avoid_elements: row.get(12)?,
        requested_size: row.get(13)?,
        quality: row.get(14)?,
        text_overlay_strategy: parse_overlay(row.get::<_, String>(15)?.as_str())?,
        status: row.get(16)?,
        error_code: row.get(17)?,
        error_message: row.get(18)?,
        raw_path: row.get(19)?,
        final_path: row.get(20)?,
        actual_size: row.get(21)?,
        final_size: row.get(22)?,
        post_processed: row.get::<_, i64>(23)? == 1,
        fit_mode: row.get(24)?,
        created_at: row.get(25)?,
        updated_at: row.get(26)?,
    })
}

fn map_set(row: &rusqlite::Row<'_>) -> rusqlite::Result<ProductImageSetRecord> {
    Ok(ProductImageSetRecord {
        id: row.get(0)?,
        product_id: row.get(1)?,
        source_image_brief_generation_id: row.get(2)?,
        provider_channel_id: row.get(3)?,
        provider_name: row.get(4)?,
        model: row.get(5)?,
        prompt_mode: parse_prompt_mode(row.get::<_, String>(6)?.as_str())?,
        status: row.get(7)?,
        planned_count: row.get(8)?,
        completed_count: row.get(9)?,
        failed_count: row.get(10)?,
        created_at: row.get(11)?,
        updated_at: row.get(12)?,
        items: Vec::new(),
        references: Vec::new(),
    })
}

fn parse_reference_role(
    value: &str,
) -> rusqlite::Result<crate::image_generation::domain::ReferenceRole> {
    use crate::image_generation::domain::ReferenceRole;
    match value {
        "subject" => Ok(ReferenceRole::Subject),
        "style" => Ok(ReferenceRole::Style),
        "clothing" => Ok(ReferenceRole::Clothing),
        "scene" => Ok(ReferenceRole::Scene),
        "composition" => Ok(ReferenceRole::Composition),
        "product" => Ok(ReferenceRole::Product),
        "other" => Ok(ReferenceRole::Other),
        _ => Err(rusqlite::Error::InvalidQuery),
    }
}

fn refresh_set(connection: &Connection, set_id: &str) -> Result<(), AppError> {
    let (planned, completed, failed): (i64, i64, i64) = connection.query_row(
        r#"SELECT COUNT(*),
                  SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END),
                  SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END)
           FROM product_image_items WHERE image_set_id = ?1"#,
        [set_id],
        |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
    )?;
    let status = if completed == planned {
        "completed"
    } else if failed == planned {
        "failed"
    } else if completed > 0 && failed > 0 {
        "partial"
    } else {
        "running"
    };
    connection.execute(
        r#"UPDATE product_image_sets
           SET status = ?2, completed_count = ?3, failed_count = ?4,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1"#,
        params![set_id, status, completed, failed],
    )?;
    Ok(())
}

fn ordered_selected_ids(
    connection: &Connection,
    product_id: &str,
) -> Result<Vec<String>, AppError> {
    let mut statement = connection.prepare(
        r#"SELECT id FROM product_image_items
           WHERE product_id = ?1 AND is_linked = 1 AND status = 'completed' AND is_selected = 1
           ORDER BY is_primary_cover DESC, sort_order ASC"#,
    )?;
    let ids = statement
        .query_map([product_id], |row| row.get(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(ids)
}

fn normalize_order(connection: &Transaction<'_>, product_id: &str) -> Result<(), AppError> {
    let ids = ordered_selected_ids(connection, product_id)?;
    for (index, id) in ids.iter().enumerate() {
        connection.execute(
            "UPDATE product_image_items SET sort_order = ?2 WHERE id = ?1",
            params![id, index as i64],
        )?;
    }
    Ok(())
}

fn parse_role(value: &str) -> rusqlite::Result<ProductImageRole> {
    match value {
        "cover" => Ok(ProductImageRole::Cover),
        "detail" => Ok(ProductImageRole::Detail),
        "showcase" => Ok(ProductImageRole::Showcase),
        _ => Err(invalid_enum("product image role", value)),
    }
}

fn parse_overlay(value: &str) -> rusqlite::Result<TextOverlayStrategy> {
    match value {
        "none" => Ok(TextOverlayStrategy::None),
        "model_generated" => Ok(TextOverlayStrategy::ModelGenerated),
        "local_post_overlay" => Ok(TextOverlayStrategy::LocalPostOverlay),
        _ => Err(invalid_enum("text overlay strategy", value)),
    }
}

fn parse_prompt_mode(value: &str) -> rusqlite::Result<PromptCompilationMode> {
    match value {
        "template" => Ok(PromptCompilationMode::Template),
        "ai_optimized" => Ok(PromptCompilationMode::AiOptimized),
        _ => Err(invalid_enum("prompt mode", value)),
    }
}

fn invalid_enum(kind: &str, value: &str) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(
        0,
        rusqlite::types::Type::Text,
        format!("Invalid {kind}: {value}").into(),
    )
}

fn sanitize(value: &str) -> String {
    value.replace(['\r', '\n'], " ").chars().take(500).collect()
}

fn json_error(error: serde_json::Error) -> AppError {
    AppError::new(
        "JSON_ERROR",
        "errors.databaseFailed",
        Some(error.to_string()),
    )
}

fn item_not_found() -> AppError {
    AppError::new("PRODUCT_IMAGE_NOT_FOUND", "m3d.errors.imageNotFound", None)
}

fn item_not_retryable() -> AppError {
    AppError::new(
        "PRODUCT_IMAGE_NOT_RETRYABLE",
        "m3d.errors.imageNotRetryable",
        None,
    )
}

fn set_not_found() -> AppError {
    AppError::new(
        "PRODUCT_IMAGE_SET_NOT_FOUND",
        "m3d.errors.imageSetNotFound",
        None,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        database::run_migrations,
        image_generation::{
            domain::{
                GeneratedImageFile, ImageDelivery, ImageFitMode, ImageGenerationInput,
                ImageOutputFormat, ImagePostProcessOptions, ImageQuality, ImageRoutePolicy,
                ReferenceImageInput, ReferenceRole,
            },
            repository::ImageGenerationRepository,
        },
        product_images::{
            domain::{ProductImagePlanItem, PromptCompilationMode},
            service,
        },
        providers::channel::{ChannelRepository, ProviderChannel},
        repositories,
    };

    fn database() -> (Connection, ProviderChannel) {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        crate::database::configured_test_channels(&connection);
        connection
            .pragma_update(None, "foreign_keys", true)
            .unwrap();
        connection
            .execute(
                r#"INSERT INTO products
                   (id, sku, category, title, description, price, status, created_at, updated_at)
                   VALUES ('product-1', 'SKU-1', '设计服务', '火锅海报设计', '', 99, 'draft',
                           '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z')"#,
                [],
            )
            .unwrap();
        connection
            .execute(
                r#"INSERT INTO ai_generations
                   (id, generation_type, provider, model, status, created_at, updated_at)
                   VALUES ('content-generation-1', 'product_content', 'Test', 'test-model',
                           'completed', '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z')"#,
                [],
            )
            .unwrap();
        let channel = ChannelRepository::new(&connection)
            .get("openai-official-image")
            .unwrap();
        (connection, channel)
    }

    fn plan(channel: &ProviderChannel, roles: &[(&str, ProductImageRole)]) -> ProductImagePlan {
        ProductImagePlan {
            id: "image-set-1".to_owned(),
            product_id: "product-1".to_owned(),
            source_image_brief_generation_id: "content-generation-1".to_owned(),
            provider_channel_id: channel.id.clone(),
            provider_name: channel.display_name.clone(),
            model: channel.default_model.clone(),
            prompt_mode: PromptCompilationMode::Template,
            items: roles
                .iter()
                .map(|(id, role)| ProductImagePlanItem {
                    id: (*id).to_owned(),
                    role: *role,
                    purpose: format!("Purpose for {id}"),
                    visual_angle: format!("Angle for {id}"),
                    prompt: format!("Production prompt for {id}"),
                    avoid_elements: "watermark".to_owned(),
                    recommended_size: "1152x1536".to_owned(),
                    quality: ImageQuality::High,
                    text_overlay_strategy: TextOverlayStrategy::None,
                })
                .collect(),
            references: Vec::new(),
            created_at: "2026-08-12T00:00:00Z".to_owned(),
        }
    }

    fn complete_item(
        connection: &Connection,
        channel: &ProviderChannel,
        item_id: &str,
    ) -> ImageGenerationRecord {
        let generation_id = format!("generation-{item_id}");
        let input = ImageGenerationInput {
            provider_channel_id: Some(channel.id.clone()),
            source_product_id: Some("product-1".to_owned()),
            source_generation_id: Some("content-generation-1".to_owned()),
            prompt: format!("Production prompt for {item_id}"),
            avoid_elements: "watermark".to_owned(),
            size: "1152x1536".to_owned(),
            quality: ImageQuality::High,
            output_format: ImageOutputFormat::Png,
            count: 1,
            route_policy: ImageRoutePolicy::DirectOnly,
            references: Vec::new(),
            post_process: ImagePostProcessOptions {
                enforce_target_size: true,
                fit_mode: ImageFitMode::Contain,
                upscale_if_smaller: true,
                output_format: ImageOutputFormat::Png,
            },
        };
        let image_repository = ImageGenerationRepository::new(connection);
        image_repository
            .create_running(&generation_id, &input, channel)
            .unwrap();
        let record = image_repository
            .complete(
                &generation_id,
                r#"{"imageCount":1,"deliveryModes":["b64_json"]}"#,
                &[GeneratedImageFile {
                    raw_path: format!(r"D:\data\generated\{generation_id}\raw\image.png"),
                    local_path: format!(r"D:\data\generated\{generation_id}\final\image.png"),
                    original_name: format!("{item_id}.png"),
                    mime_type: "image/png".to_owned(),
                    size_bytes: 2048,
                    actual_size: "1086x1448".to_owned(),
                    output_size: "1152x1536".to_owned(),
                    postprocessed: true,
                    requested_size: "1152x1536".to_owned(),
                    fit_mode: ImageFitMode::Contain,
                    delivery: ImageDelivery::Base64,
                }],
            )
            .unwrap();
        ProductImageRepository::new(connection)
            .complete_item(item_id, &record)
            .unwrap();
        record
    }

    #[test]
    fn partial_success_retries_only_the_failed_item() {
        let (connection, channel) = database();
        let first_plan = plan(
            &channel,
            &[
                ("cover-1", ProductImageRole::Cover),
                ("detail-1", ProductImageRole::Detail),
            ],
        );
        ProductImageRepository::new(&connection)
            .create_set(&first_plan)
            .unwrap();
        let completed = complete_item(&connection, &channel, "cover-1");
        ProductImageRepository::new(&connection)
            .fail_item(
                "detail-1",
                &AppError::new("TIMEOUT", "m3.errors.imageNetworkError", None),
            )
            .unwrap();

        let partial = ProductImageRepository::new(&connection)
            .get_set(&first_plan.id)
            .unwrap();
        assert_eq!(partial.status, "partial");
        assert_eq!((partial.completed_count, partial.failed_count), (1, 1));

        let (_, retry_generation) = service::retry_plan_item(
            &connection,
            "detail-1",
            &channel,
            ImageRoutePolicy::DirectOnly,
        )
        .unwrap();
        assert_ne!(retry_generation.id, completed.id);
        let completed_retry_error = match service::retry_plan_item(
            &connection,
            "cover-1",
            &channel,
            ImageRoutePolicy::DirectOnly,
        ) {
            Ok(_) => panic!("completed images must not be retried"),
            Err(error) => error,
        };
        assert_eq!(completed_retry_error.code, "PRODUCT_IMAGE_NOT_RETRYABLE");
        let completed_cover_generation: String = connection
            .query_row(
                "SELECT image_generation_id FROM product_image_items WHERE id = 'cover-1'",
                [],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(completed_cover_generation, completed.id);
        let asset_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM assets", [], |row| row.get(0))
            .unwrap();
        assert_eq!(asset_count, 1);
    }

    #[test]
    fn primary_order_association_and_raw_final_metadata_are_persistent() {
        let (connection, channel) = database();
        let first_plan = plan(
            &channel,
            &[
                ("cover-1", ProductImageRole::Cover),
                ("cover-2", ProductImageRole::Cover),
                ("detail-1", ProductImageRole::Detail),
                ("detail-2", ProductImageRole::Detail),
            ],
        );
        ProductImageRepository::new(&connection)
            .create_set(&first_plan)
            .unwrap();
        for item_id in ["cover-1", "cover-2", "detail-1", "detail-2"] {
            complete_item(&connection, &channel, item_id);
        }
        let repository = ProductImageRepository::new(&connection);
        repository.set_primary("cover-2").unwrap();
        let reordered = repository.move_item("detail-2", -1).unwrap();
        let selected = reordered
            .items
            .iter()
            .filter(|item| item.is_selected)
            .map(|item| item.id.as_str())
            .collect::<Vec<_>>();
        assert_eq!(selected, vec!["cover-2", "detail-2", "detail-1"]);
        assert_eq!(
            reordered
                .items
                .iter()
                .filter(|item| item.is_primary_cover)
                .count(),
            1
        );
        let primary = reordered
            .items
            .iter()
            .find(|item| item.is_primary_cover)
            .unwrap();
        assert_eq!(primary.id, "cover-2");
        assert_eq!(primary.actual_size.as_deref(), Some("1086x1448"));
        assert_eq!(primary.final_size.as_deref(), Some("1152x1536"));
        assert!(primary.post_processed);
        assert!(primary.raw_path.as_deref().unwrap().contains(r"\raw\"));
        assert!(primary.final_path.as_deref().unwrap().contains(r"\final\"));

        let mut second_plan = plan(
            &channel,
            &[
                ("cover-3", ProductImageRole::Cover),
                ("detail-3", ProductImageRole::Detail),
            ],
        );
        second_plan.id = "image-set-2".to_owned();
        repository.create_set(&second_plan).unwrap();
        complete_item(&connection, &channel, "cover-3");
        complete_item(&connection, &channel, "detail-3");
        let second_set = repository.get_set(&second_plan.id).unwrap();
        let new_cover = second_set
            .items
            .iter()
            .find(|item| item.id == "cover-3")
            .unwrap();
        let new_detail = second_set
            .items
            .iter()
            .find(|item| item.id == "detail-3")
            .unwrap();
        assert!(!new_cover.is_selected);
        assert!(!new_cover.is_primary_cover);
        assert!(new_detail.is_selected);
        assert_eq!(new_detail.sort_order, 3);

        let detail_asset_id = reordered
            .items
            .iter()
            .find(|item| item.id == "detail-2")
            .and_then(|item| item.asset_id.clone())
            .unwrap();
        let after_unlink = repository.unlink("detail-2").unwrap();
        assert!(after_unlink.items.iter().all(|item| item.id != "detail-2"));
        let (product_id, local_path, role): (Option<String>, String, Option<String>) = connection
            .query_row(
                r#"SELECT product_id, local_path,
                          json_extract(metadata_json, '$.productImageRole')
                   FROM assets WHERE id = ?1"#,
                [detail_asset_id],
                |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
            )
            .unwrap();
        assert!(product_id.is_none());
        assert!(local_path.contains(r"\final\"));
        assert!(role.is_none());
    }

    #[test]
    fn attaching_a_managed_asset_is_idempotent_and_keeps_the_file_on_unlink() {
        let (connection, _) = database();
        connection
            .execute(
                r#"INSERT INTO assets
                   (id, local_path, original_name, asset_type, mime_type, origin,
                    size_bytes, created_at, updated_at, metadata_json)
                   VALUES ('asset-1', 'D:\data\assets\poster.png', 'poster.png', 'image',
                           'image/png', 'imported', 100, '2026-08-12T00:00:00Z',
                           '2026-08-12T00:00:00Z', '{}')"#,
                [],
            )
            .unwrap();
        let repository = ProductImageRepository::new(&connection);
        let attached = repository
            .attach_asset("product-1", "asset-1", ProductImageRole::Detail)
            .unwrap();
        let duplicate = repository
            .attach_asset("product-1", "asset-1", ProductImageRole::Detail)
            .unwrap();
        assert_eq!(attached.id, duplicate.id);
        let item_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM product_image_items", [], |row| {
                row.get(0)
            })
            .unwrap();
        assert_eq!(item_count, 1);

        repository.unlink(&attached.items[0].id).unwrap();
        assert!(repository.get_set(&attached.id).unwrap().items.is_empty());
        let assets = repositories::list_assets(&connection).unwrap();
        assert_eq!(assets.len(), 1);
        assert!(assets[0].product_id.is_none());
        assert_eq!(assets[0].local_path, r"D:\data\assets\poster.png");
    }

    #[test]
    #[ignore = "associates one existing managed asset through the production repository"]
    fn controlled_attach_real_managed_asset_as_cover() {
        let database = std::env::var("M5_REAL_DATABASE").expect("M5_REAL_DATABASE is required");
        let product_id =
            std::env::var("M5_REAL_PRODUCT_ID").expect("M5_REAL_PRODUCT_ID is required");
        let asset_id = std::env::var("M5_REAL_ASSET_ID").expect("M5_REAL_ASSET_ID is required");
        let connection = Connection::open(database).unwrap();
        connection
            .pragma_update(None, "foreign_keys", true)
            .unwrap();
        let record = ProductImageRepository::new(&connection)
            .attach_asset(&product_id, &asset_id, ProductImageRole::Cover)
            .unwrap();
        let item = record
            .items
            .iter()
            .find(|item| item.asset_id.as_deref() == Some(asset_id.as_str()))
            .expect("attached item");
        assert!(item.is_selected);
        assert!(item.is_primary_cover);
        assert_eq!(item.role, ProductImageRole::Cover);
        let linked: bool = connection
            .query_row(
                "SELECT is_linked FROM product_image_items WHERE id = ?1",
                [&item.id],
                |row| row.get(0),
            )
            .unwrap();
        assert!(linked);
    }

    #[test]
    fn product_image_set_references_persist_after_database_reopen() {
        let root = crate::database::test_data_root()
            .join(format!("xianyu-product-images-{}", Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let database_path = root.join("xianyu-ai.db");
        let connection = crate::database::open_database(&database_path).unwrap();
        crate::database::configured_test_channels(&connection);
        connection
            .execute(
                r#"INSERT INTO products
                   (id, sku, category, title, description, price, status, created_at, updated_at)
                   VALUES ('product-1', 'SKU-1', 'design', 'Hotpot poster', '', 99, 'draft',
                           '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z')"#,
                [],
            )
            .unwrap();
        connection
            .execute(
                r#"INSERT INTO ai_generations
                   (id, generation_type, provider, model, status, created_at, updated_at)
                   VALUES ('content-generation-1', 'product_content', 'Test', 'test-model',
                           'completed', '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z')"#,
                [],
            )
            .unwrap();
        for (id, name, mime) in [
            ("reference-product", "菜品.png", "image/png"),
            ("reference-style", "风格.webp", "image/webp"),
        ] {
            connection
                .execute(
                    r#"INSERT INTO assets
                       (id, local_path, original_name, asset_type, mime_type, origin,
                        size_bytes, created_at, updated_at, metadata_json)
                       VALUES (?1, ?2, ?3, 'image', ?4, 'imported', 100,
                               '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z', '{}')"#,
                    params![id, root.join(name).to_string_lossy(), name, mime],
                )
                .unwrap();
        }
        let channel = ChannelRepository::new(&connection)
            .get("openai-official-image")
            .unwrap();
        let mut image_plan = plan(&channel, &[("cover-1", ProductImageRole::Cover)]);
        image_plan.references = vec![
            ReferenceImageInput {
                asset_id: "reference-style".to_owned(),
                role: ReferenceRole::Style,
                sort_order: 1,
                note: "black-gold".to_owned(),
            },
            ReferenceImageInput {
                asset_id: "reference-product".to_owned(),
                role: ReferenceRole::Product,
                sort_order: 0,
                note: "main dish".to_owned(),
            },
        ];
        ProductImageRepository::new(&connection)
            .create_set(&image_plan)
            .unwrap();
        drop(connection);

        let reopened = crate::database::open_database(&database_path).unwrap();
        let record = ProductImageRepository::new(&reopened)
            .get_set(&image_plan.id)
            .unwrap();
        assert_eq!(record.references.len(), 2);
        assert_eq!(record.references[0].asset_id, "reference-product");
        assert_eq!(record.references[0].role, ReferenceRole::Product);
        assert_eq!(record.references[0].note, "main dish");
        assert_eq!(record.references[1].asset_id, "reference-style");
        assert_eq!(record.references[1].role, ReferenceRole::Style);
        drop(reopened);
        std::fs::remove_dir_all(root).unwrap();
    }
}
