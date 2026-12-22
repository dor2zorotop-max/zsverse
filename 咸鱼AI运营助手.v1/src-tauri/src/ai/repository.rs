use crate::{
    ai::{
        domain::{
            GenerationDetail, GenerationMode, GenerationSummary, ImageBrief, ProductAiContent,
            ProductContentPackage, ProductDetail, ProductGenerationInput, ProductKeywordRecord,
            ProductVariantRecord, SaveGenerationProductInput, ServiceType, TokenUsage,
        },
        prompts::product_content::PROMPT_VERSION,
    },
    error::AppError,
    repositories::ProductRepository,
};
use rusqlite::{params, Connection, OptionalExtension, Transaction};
use serde_json::Value;
use uuid::Uuid;

pub struct GenerationRepository<'a> {
    connection: &'a Connection,
}

impl<'a> GenerationRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn create_running(
        &self,
        id: &str,
        input: &ProductGenerationInput,
        model: &str,
        provider_name: &str,
        provider_channel_id: &str,
    ) -> Result<(), AppError> {
        let request_json = serde_json::to_string(input).map_err(json_error)?;
        self.connection.execute(
            r#"INSERT INTO ai_generations
                 (id, product_id, generation_type, provider, model, status, output_path,
                  created_at, updated_at, mode, service_type, prompt_version,
                  request_data_json, source_product_id, provider_channel_id)
               VALUES
                 (?1, NULL, 'product_content', ?3, ?2, 'running', NULL,
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                  ?4, ?5, ?6, ?7, ?8, ?9)"#,
            params![
                id,
                model,
                provider_name,
                input.mode.as_str(),
                input.service_type.as_str(),
                PROMPT_VERSION,
                request_json,
                input.source_product_id.as_deref(),
                provider_channel_id,
            ],
        )?;
        Ok(())
    }

    pub fn complete(
        &self,
        id: &str,
        package: &ProductContentPackage,
        usage: &TokenUsage,
        request_id: Option<&str>,
    ) -> Result<GenerationDetail, AppError> {
        let output_json = serde_json::to_string(package).map_err(json_error)?;
        let changed = self.connection.execute(
            r#"UPDATE ai_generations
               SET status = 'completed',
                   structured_output_json = ?2,
                   input_tokens = ?3,
                   output_tokens = ?4,
                   total_tokens = ?5,
                   openai_request_id = ?6,
                   error_code = NULL,
                   error_message_sanitized = NULL,
                   completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            params![
                id,
                output_json,
                usage.input_tokens,
                usage.output_tokens,
                usage.total_tokens,
                request_id
            ],
        )?;
        if changed == 0 {
            return Err(generation_not_found());
        }
        self.get(id)
    }

    pub fn fail(&self, id: &str, error: &AppError) -> Result<(), AppError> {
        let message = sanitize_failure(error.detail.as_deref().unwrap_or(&error.code));
        self.connection.execute(
            r#"UPDATE ai_generations
               SET status = 'failed',
                   error_code = ?2,
                   error_message_sanitized = ?3,
                   completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            params![id, error.code, message],
        )?;
        Ok(())
    }

    pub fn get(&self, id: &str) -> Result<GenerationDetail, AppError> {
        self.connection
            .query_row(
                r#"SELECT id, product_id, source_product_id, provider, model, mode,
                          service_type, prompt_version, status, request_data_json,
                          structured_output_json, input_tokens, output_tokens, total_tokens,
                          openai_request_id, error_code, error_message_sanitized,
                          created_at, completed_at
                   FROM ai_generations
                   WHERE id = ?1"#,
                [id],
                map_generation_detail,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => generation_not_found(),
                other => other.into(),
            })
    }

    pub fn list(&self, limit: i64) -> Result<Vec<GenerationSummary>, AppError> {
        let limit = limit.clamp(1, 100);
        let mut statement = self.connection.prepare(
            r#"SELECT id, product_id, source_product_id, provider, model, mode,
                      service_type, prompt_version, status, structured_output_json,
                      created_at, completed_at
               FROM ai_generations
               WHERE generation_type = 'product_content'
               ORDER BY created_at DESC
               LIMIT ?1"#,
        )?;
        let generations = statement
            .query_map([limit], |row| {
                let output: Option<String> = row.get(9)?;
                Ok(GenerationSummary {
                    id: row.get(0)?,
                    product_id: row.get(1)?,
                    source_product_id: row.get(2)?,
                    provider: row.get(3)?,
                    model: row.get(4)?,
                    mode: parse_mode(row.get::<_, String>(5)?.as_str())?,
                    service_type: parse_service_type(row.get::<_, String>(6)?.as_str())?,
                    prompt_version: row.get(7)?,
                    status: row.get(8)?,
                    concept_name: concept_name(output.as_deref()),
                    created_at: row.get(10)?,
                    completed_at: row.get(11)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(generations)
    }

    pub fn mark_interrupted(&self) -> Result<usize, AppError> {
        Ok(self.connection.execute(
            r#"UPDATE ai_generations
               SET status = 'failed',
                   error_code = 'CANCELLED',
                   error_message_sanitized = 'Generation was interrupted before completion',
                   completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                   updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE status = 'running'"#,
            [],
        )?)
    }
}

pub fn save_generation_product(
    connection: &mut Connection,
    input: SaveGenerationProductInput,
) -> Result<ProductDetail, AppError> {
    input.final_package.validate()?;
    if input.selected_title_index >= input.final_package.titles.len() {
        return Err(AppError::new(
            "VALIDATION_ERROR",
            "m2.errors.aiValidationFailed",
            Some("selectedTitleIndex is invalid".to_owned()),
        ));
    }

    let existing_product_id: Option<String> = connection
        .query_row(
            "SELECT product_id FROM ai_generations WHERE id = ?1",
            [&input.generation_id],
            |row| row.get(0),
        )
        .optional()?
        .flatten();
    if let Some(product_id) = existing_product_id {
        if let Some(id) = input.candidate_id.as_deref() {
            crate::acquisition::planning::link_product(connection, id, &product_id)?;
        }
        return get_product_detail(connection, &product_id);
    }

    let transaction = connection.transaction()?;
    let (mode, source_product_id, status): (String, Option<String>, String) = transaction
        .query_row(
            "SELECT mode, source_product_id, status FROM ai_generations WHERE id = ?1",
            [&input.generation_id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)),
        )
        .map_err(|error| match error {
            rusqlite::Error::QueryReturnedNoRows => generation_not_found(),
            other => other.into(),
        })?;
    if status != "completed" {
        return Err(AppError::new(
            "GENERATION_NOT_READY",
            "m2.errors.aiGenerationNotReady",
            None,
        ));
    }

    let selected_title = &input.final_package.titles[input.selected_title_index].text;
    let product_id = match mode.as_str() {
        "create" => insert_new_product(&transaction, &input.final_package, selected_title)?,
        "optimize" => {
            let product_id = source_product_id.ok_or_else(|| {
                AppError::new(
                    "VALIDATION_ERROR",
                    "m2.errors.aiValidationFailed",
                    Some("Optimization generation has no source product".to_owned()),
                )
            })?;
            update_existing_product(
                &transaction,
                &product_id,
                &input.final_package,
                selected_title,
            )?;
            product_id
        }
        _ => {
            return Err(AppError::new(
                "VALIDATION_ERROR",
                "m2.errors.aiValidationFailed",
                Some("Unsupported generation mode".to_owned()),
            ));
        }
    };

    transaction.execute(
        "UPDATE product_variants SET is_selected = 0 WHERE product_id = ?1",
        [&product_id],
    )?;
    for (index, title) in input.final_package.titles.iter().enumerate() {
        transaction.execute(
            r#"INSERT INTO product_variants
                 (id, product_id, variant_type, content, is_selected, created_at, updated_at,
                  label, sort_order, source_generation_id)
               VALUES
                 (?1, ?2, 'title', ?3, ?4,
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                  ?5, ?6, ?7)"#,
            params![
                Uuid::new_v4().to_string(),
                product_id,
                title.text.trim(),
                i64::from(index == input.selected_title_index),
                variant_label(index),
                index as i64,
                input.generation_id
            ],
        )?;
    }

    insert_keywords(
        &transaction,
        &product_id,
        &input.generation_id,
        "core",
        &input.final_package.keywords.core,
    )?;
    insert_keywords(
        &transaction,
        &product_id,
        &input.generation_id,
        "long_tail",
        &input.final_package.keywords.long_tail,
    )?;
    insert_keywords(
        &transaction,
        &product_id,
        &input.generation_id,
        "scene",
        &input.final_package.keywords.scene,
    )?;

    let final_content_json = serde_json::to_string(&input.final_package).map_err(json_error)?;
    let image_brief_json =
        serde_json::to_string(&input.final_package.image_brief).map_err(json_error)?;
    transaction.execute(
        r#"INSERT INTO product_content_metadata
             (product_id, source_generation_id, final_content_json, image_brief_json,
              created_at, updated_at)
           VALUES
             (?1, ?2, ?3, ?4,
              strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
              strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
           ON CONFLICT(product_id) DO UPDATE SET
             source_generation_id = excluded.source_generation_id,
             final_content_json = excluded.final_content_json,
             image_brief_json = excluded.image_brief_json,
             updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')"#,
        params![
            product_id,
            input.generation_id,
            final_content_json,
            image_brief_json
        ],
    )?;
    transaction.execute(
        r#"UPDATE ai_generations
           SET product_id = ?2, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?1"#,
        params![input.generation_id, product_id],
    )?;
    if let Some(id) = input.candidate_id.as_deref() {
        if mode != "create" {
            return Err(AppError::invalid_input("Candidate requires a new Product"));
        }
        crate::acquisition::planning::link_product(&transaction, id, &product_id)?;
    }
    transaction.commit()?;
    get_product_detail(connection, &product_id)
}

pub fn get_product_detail(connection: &Connection, id: &str) -> Result<ProductDetail, AppError> {
    let product = ProductRepository::new(connection).get(id)?;
    let mut variant_statement = connection.prepare(
        r#"SELECT id, COALESCE(label, ''), content, is_selected, sort_order, source_generation_id
           FROM product_variants
           WHERE product_id = ?1
             AND (
               source_generation_id = (
                 SELECT source_generation_id FROM product_content_metadata WHERE product_id = ?1
               )
               OR NOT EXISTS (
                 SELECT 1 FROM product_content_metadata WHERE product_id = ?1
               )
             )
           ORDER BY sort_order ASC"#,
    )?;
    let variants = variant_statement
        .query_map([id], |row| {
            Ok(ProductVariantRecord {
                id: row.get(0)?,
                label: row.get(1)?,
                content: row.get(2)?,
                is_selected: row.get::<_, i64>(3)? == 1,
                sort_order: row.get(4)?,
                source_generation_id: row.get(5)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let mut keyword_statement = connection.prepare(
        r#"SELECT id, keyword, keyword_type, sort_order, source_generation_id
           FROM product_keywords
           WHERE product_id = ?1
             AND source_generation_id = (
               SELECT source_generation_id FROM product_content_metadata WHERE product_id = ?1
             )
           ORDER BY keyword_type, sort_order"#,
    )?;
    let keywords = keyword_statement
        .query_map([id], |row| {
            Ok(ProductKeywordRecord {
                id: row.get(0)?,
                keyword: row.get(1)?,
                keyword_type: row.get(2)?,
                sort_order: row.get(3)?,
                source_generation_id: row.get(4)?,
            })
        })?
        .collect::<Result<Vec<_>, _>>()?;

    let metadata: Option<(String, String, String, String)> = connection
        .query_row(
            r#"SELECT metadata.source_generation_id, metadata.final_content_json,
                      metadata.image_brief_json, generation.prompt_version
               FROM product_content_metadata metadata
               JOIN ai_generations generation ON generation.id = metadata.source_generation_id
               WHERE metadata.product_id = ?1"#,
            [id],
            |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
        )
        .optional()?;
    let ai_content = metadata
        .map(
            |(source_generation_id, final_json, image_json, prompt_version)| {
                let original_json: Option<String> = connection
                    .query_row(
                        "SELECT structured_output_json FROM ai_generations WHERE id = ?1",
                        [&source_generation_id],
                        |row| row.get(0),
                    )
                    .optional()?
                    .flatten();
                let image_brief: ImageBrief =
                    serde_json::from_str(&image_json).map_err(json_error)?;
                Ok::<ProductAiContent, AppError>(ProductAiContent {
                    source_generation_id,
                    prompt_version,
                    image_brief,
                    user_edited: original_json.as_deref() != Some(final_json.as_str()),
                })
            },
        )
        .transpose()?;

    Ok(ProductDetail {
        product,
        variants,
        keywords,
        ai_content,
    })
}

fn insert_new_product(
    transaction: &Transaction<'_>,
    package: &ProductContentPackage,
    selected_title: &str,
) -> Result<String, AppError> {
    let product_id = Uuid::new_v4().to_string();
    for _ in 0..12 {
        let sku = generate_sku();
        match transaction.execute(
            r#"INSERT INTO products
                 (id, sku, category, title, description, price, status, service_type,
                  created_at, updated_at)
               VALUES
                     (?1, ?2, ?3, ?4, ?5, ?6, 'draft', ?7,
                      strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![
                product_id,
                sku,
                package.concept.category.trim(),
                selected_title.trim(),
                package.description.body.trim(),
                package.pricing.suggested_entry_price,
                package.concept.service_type.as_str()
            ],
        ) {
            Ok(_) => return Ok(product_id),
            Err(error) if is_sku_conflict(&error) => continue,
            Err(error) => return Err(error.into()),
        }
    }
    Err(AppError::new(
        "SKU_GENERATION_FAILED",
        "m2.errors.skuGenerationFailed",
        None,
    ))
}

fn update_existing_product(
    transaction: &Transaction<'_>,
    product_id: &str,
    package: &ProductContentPackage,
    selected_title: &str,
) -> Result<(), AppError> {
    let changed = transaction.execute(
        r#"UPDATE products
           SET category = ?2,
               title = ?3,
               description = ?4,
               price = ?5,
               service_type = ?6,
               updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
           WHERE id = ?1"#,
        params![
            product_id,
            package.concept.category.trim(),
            selected_title.trim(),
            package.description.body.trim(),
            package.pricing.suggested_entry_price,
            package.concept.service_type.as_str()
        ],
    )?;
    if changed == 0 {
        return Err(AppError::new("NOT_FOUND", "errors.productNotFound", None));
    }
    Ok(())
}

fn insert_keywords(
    transaction: &Transaction<'_>,
    product_id: &str,
    generation_id: &str,
    keyword_type: &str,
    values: &[String],
) -> Result<(), AppError> {
    for (index, keyword) in values.iter().enumerate() {
        transaction.execute(
            r#"INSERT INTO product_keywords
                 (id, product_id, keyword, keyword_type, sort_order,
                  source_generation_id, created_at)
               VALUES
                 (?1, ?2, ?3, ?4, ?5, ?6,
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![
                Uuid::new_v4().to_string(),
                product_id,
                keyword.trim(),
                keyword_type,
                index as i64,
                generation_id
            ],
        )?;
    }
    Ok(())
}

fn map_generation_detail(row: &rusqlite::Row<'_>) -> rusqlite::Result<GenerationDetail> {
    let request_json: String = row.get(9)?;
    let output_json: Option<String> = row.get(10)?;
    let request_data = serde_json::from_str(&request_json).map_err(to_sql_json_error)?;
    let package = output_json
        .as_deref()
        .map(serde_json::from_str)
        .transpose()
        .map_err(to_sql_json_error)?;
    Ok(GenerationDetail {
        id: row.get(0)?,
        product_id: row.get(1)?,
        source_product_id: row.get(2)?,
        provider: row.get(3)?,
        model: row.get(4)?,
        mode: parse_mode(row.get::<_, String>(5)?.as_str())?,
        service_type: parse_service_type(row.get::<_, String>(6)?.as_str())?,
        prompt_version: row.get(7)?,
        status: row.get(8)?,
        request_data,
        package,
        usage: TokenUsage {
            input_tokens: row.get(11)?,
            output_tokens: row.get(12)?,
            total_tokens: row.get(13)?,
        },
        openai_request_id: row.get(14)?,
        error_code: row.get(15)?,
        error_message: row.get(16)?,
        created_at: row.get(17)?,
        completed_at: row.get(18)?,
    })
}

fn parse_mode(value: &str) -> rusqlite::Result<GenerationMode> {
    match value {
        "create" => Ok(GenerationMode::Create),
        "optimize" => Ok(GenerationMode::Optimize),
        _ => Err(to_sql_json_error(serde_json::Error::io(
            std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid generation mode"),
        ))),
    }
}

fn parse_service_type(value: &str) -> rusqlite::Result<ServiceType> {
    match value {
        "store_poster" => Ok(ServiceType::StorePoster),
        "pdf_image_editing" => Ok(ServiceType::PdfImageEditing),
        "ai_portrait" => Ok(ServiceType::AiPortrait),
        "custom" => Ok(ServiceType::Custom),
        _ => Err(to_sql_json_error(serde_json::Error::io(
            std::io::Error::new(std::io::ErrorKind::InvalidData, "invalid service type"),
        ))),
    }
}

fn concept_name(output: Option<&str>) -> Option<String> {
    output
        .and_then(|value| serde_json::from_str::<Value>(value).ok())
        .and_then(|value| {
            value
                .get("concept")?
                .get("name")?
                .as_str()
                .map(str::to_owned)
        })
}

fn generate_sku() -> String {
    let suffix = Uuid::new_v4().simple().to_string()[..4].to_ascii_uppercase();
    format!("XY-{}-{suffix}", chrono::Utc::now().format("%Y%m%d"))
}

fn variant_label(index: usize) -> &'static str {
    match index {
        0 => "A",
        1 => "B",
        2 => "C",
        _ => "",
    }
}

fn is_sku_conflict(error: &rusqlite::Error) -> bool {
    matches!(error, rusqlite::Error::SqliteFailure(_, Some(message)) if message.contains("products.sku"))
}

fn sanitize_failure(value: &str) -> String {
    value.replace(['\r', '\n'], " ").chars().take(500).collect()
}

fn json_error(error: serde_json::Error) -> AppError {
    AppError::new(
        "INVALID_STRUCTURED_OUTPUT",
        "m2.errors.aiStructuredOutputInvalid",
        Some(error.to_string()),
    )
}

fn to_sql_json_error(error: serde_json::Error) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(0, rusqlite::types::Type::Text, Box::new(error))
}

fn generation_not_found() -> AppError {
    AppError::new(
        "GENERATION_NOT_FOUND",
        "m2.errors.aiGenerationNotFound",
        None,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        ai::domain::{valid_test_package, GenerationMode, ModelMode, ProductGenerationInput},
        database::{open_database, run_migrations},
        models::ProductInput,
    };

    fn test_input(
        mode: GenerationMode,
        source_product_id: Option<String>,
    ) -> ProductGenerationInput {
        ProductGenerationInput {
            mode,
            service_type: ServiceType::StorePoster,
            brief: "为餐饮门店制作开业活动海报".to_owned(),
            target_customer: "餐饮门店".to_owned(),
            selling_points: vec!["信息清楚".to_owned()],
            tone: "专业".to_owned(),
            seed_keywords: vec!["门店海报".to_owned()],
            expected_price_min: Some(69.0),
            expected_price_max: Some(299.0),
            notes: String::new(),
            model_mode: ModelMode::Standard,
            source_product_id,
        }
    }

    fn memory_database() -> Connection {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        crate::database::configured_test_channels(&connection);
        connection
    }

    fn completed_generation(connection: &Connection, input: &ProductGenerationInput) -> String {
        let id = Uuid::new_v4().to_string();
        let repository = GenerationRepository::new(connection);
        repository
            .create_running(
                &id,
                input,
                "test-model",
                "Test Provider",
                "openai-official-text",
            )
            .unwrap();
        repository
            .complete(&id, &valid_test_package(), &TokenUsage::default(), None)
            .unwrap();
        id
    }

    #[test]
    fn generation_repository_persists_after_reopen() {
        let root =
            crate::database::test_data_root().join(format!("m2-generation-{}.db", Uuid::new_v4()));
        let input = test_input(GenerationMode::Create, None);
        let id;
        {
            let connection = open_database(&root).unwrap();
            crate::database::configured_test_channels(&connection);
            id = completed_generation(&connection, &input);
        }
        let reopened = open_database(&root).unwrap();
        let detail = GenerationRepository::new(&reopened).get(&id).unwrap();
        assert_eq!(detail.status, "completed");
        assert_eq!(detail.package.unwrap().titles.len(), 3);
        drop(reopened);
        let _ = std::fs::remove_file(root);
    }

    #[test]
    fn save_transaction_links_product_variants_and_keywords() {
        let mut connection = memory_database();
        let id = completed_generation(&connection, &test_input(GenerationMode::Create, None));
        let detail = save_generation_product(
            &mut connection,
            SaveGenerationProductInput {
                candidate_id: None,
                generation_id: id,
                selected_title_index: 1,
                final_package: valid_test_package(),
            },
        )
        .unwrap();
        assert_eq!(detail.product.status, "draft");
        assert_eq!(detail.variants.len(), 3);
        assert_eq!(
            detail
                .variants
                .iter()
                .filter(|value| value.is_selected)
                .count(),
            1
        );
        assert_eq!(detail.keywords.len(), 8);
        assert!(detail.ai_content.is_some());
    }

    #[test]
    fn save_transaction_rolls_back_on_keyword_failure() {
        let mut connection = memory_database();
        let id = completed_generation(&connection, &test_input(GenerationMode::Create, None));
        connection
            .execute_batch(
                "CREATE TRIGGER fail_keywords BEFORE INSERT ON product_keywords BEGIN SELECT RAISE(ABORT, 'forced keyword failure'); END;",
            )
            .unwrap();
        let result = save_generation_product(
            &mut connection,
            SaveGenerationProductInput {
                candidate_id: None,
                generation_id: id.clone(),
                selected_title_index: 0,
                final_package: valid_test_package(),
            },
        );
        assert!(result.is_err());
        let product_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM products", [], |row| row.get(0))
            .unwrap();
        let saved_product: Option<String> = connection
            .query_row(
                "SELECT product_id FROM ai_generations WHERE id = ?1",
                [id],
                |row| row.get(0),
            )
            .unwrap();
        assert_eq!(product_count, 0);
        assert!(saved_product.is_none());
    }

    #[test]
    fn manual_today_candidate_materializes_through_existing_product_pipeline() {
        use crate::acquisition::{
            domain::TargetPlatform,
            planning::{self, AddCandidateInput},
        };
        let mut connection = memory_database();
        let candidate = planning::add(
            &connection,
            AddCandidateInput {
                platform: TargetPlatform::Xianyu,
                topic: "Custom poster".into(),
                content_goal: None,
                research_session_id: None,
                result_ids: vec![],
            },
        )
        .unwrap();
        let id = completed_generation(&connection, &test_input(GenerationMode::Create, None));
        let detail = save_generation_product(
            &mut connection,
            SaveGenerationProductInput {
                candidate_id: Some(candidate.id.clone()),
                generation_id: id,
                selected_title_index: 0,
                final_package: valid_test_package(),
            },
        )
        .unwrap();
        assert_eq!(
            planning::get(&connection, &candidate.id)
                .unwrap()
                .product_id,
            Some(detail.product.id)
        );
        assert!(detail.ai_content.is_some());
        assert_eq!(detail.variants.len(), 3);
        assert_eq!(detail.product.publish_status, "unpublished");
    }

    #[test]
    fn duplicate_save_returns_the_existing_product() {
        let mut connection = memory_database();
        let id = completed_generation(&connection, &test_input(GenerationMode::Create, None));
        let request = || SaveGenerationProductInput {
            candidate_id: None,
            generation_id: id.clone(),
            selected_title_index: 0,
            final_package: valid_test_package(),
        };
        let first = save_generation_product(&mut connection, request()).unwrap();
        let second = save_generation_product(&mut connection, request()).unwrap();
        assert_eq!(first.product.id, second.product.id);
        let product_count: i64 = connection
            .query_row("SELECT COUNT(*) FROM products", [], |row| row.get(0))
            .unwrap();
        assert_eq!(product_count, 1);
    }

    #[test]
    fn optimize_generation_does_not_overwrite_before_save() {
        let connection = memory_database();
        let original = ProductRepository::new(&connection)
            .save(ProductInput {
                id: None,
                sku: "MODE-B-001".to_owned(),
                category: "original".to_owned(),
                title: "Original title".to_owned(),
                description: "Original description".to_owned(),
                price: 10.0,
                status: "active".to_owned(),
            })
            .unwrap();
        completed_generation(
            &connection,
            &test_input(GenerationMode::Optimize, Some(original.id.clone())),
        );
        let unchanged = ProductRepository::new(&connection)
            .get(&original.id)
            .unwrap();
        assert_eq!(unchanged.title, "Original title");
        assert_eq!(unchanged.price, 10.0);
    }
}
