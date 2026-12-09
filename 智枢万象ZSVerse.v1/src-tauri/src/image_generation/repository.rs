use crate::{
    error::AppError,
    image_generation::domain::{
        GeneratedImageFile, ImageGenerationAsset, ImageGenerationInput, ImageGenerationRecord,
    },
    providers::channel::ProviderChannel,
};
use rusqlite::{params, Connection};
use uuid::Uuid;

pub struct ImageGenerationRepository<'a> {
    connection: &'a Connection,
}

impl<'a> ImageGenerationRepository<'a> {
    pub fn new(connection: &'a Connection) -> Self {
        Self { connection }
    }

    pub fn create_running(
        &self,
        id: &str,
        input: &ImageGenerationInput,
        channel: &ProviderChannel,
    ) -> Result<(), AppError> {
        let request_json = serde_json::to_string(input).map_err(json_error)?;
        self.connection.execute(
            r#"INSERT INTO image_generations
                 (id, provider_channel_id, provider_name, source_product_id,
                  source_generation_id, prompt_text, request_json_sanitized, model,
                  requested_size, quality, output_format, status, created_at)
               VALUES
                 (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, 'running',
                  strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
            params![
                id,
                channel.id,
                channel.display_name,
                input.source_product_id,
                input.source_generation_id,
                input.provider_prompt(),
                request_json,
                channel.default_model,
                input.size,
                input.quality.as_str(),
                input.output_format.as_str(),
            ],
        )?;
        for reference in &input.references {
            self.connection.execute(
                r#"INSERT INTO image_generation_references
                     (id, image_generation_id, asset_id, reference_role, sort_order, note, created_at)
                   VALUES (?1, ?2, ?3, ?4, ?5, ?6, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))"#,
                params![
                    Uuid::new_v4().to_string(),
                    id,
                    reference.asset_id,
                    reference.role.as_str(),
                    i64::from(reference.sort_order),
                    reference.note.trim(),
                ],
            )?;
        }
        Ok(())
    }

    pub fn complete(
        &self,
        generation_id: &str,
        response_json_sanitized: &str,
        files: &[GeneratedImageFile],
    ) -> Result<ImageGenerationRecord, AppError> {
        if files.is_empty() {
            return Err(AppError::new(
                "INVALID_RESPONSE_FORMAT",
                "m3.errors.invalidResponseFormat",
                None,
            ));
        }
        let transaction = self.connection.unchecked_transaction()?;
        let source_product_id: Option<String> = transaction.query_row(
            "SELECT source_product_id FROM image_generations WHERE id = ?1",
            [generation_id],
            |row| row.get(0),
        )?;
        let mut first_asset_id = None;
        for (index, file) in files.iter().enumerate() {
            let asset_id = Uuid::new_v4().to_string();
            let metadata = serde_json::json!({
                "imageGenerationId": generation_id,
                "rawPath": file.raw_path,
                "finalPath": file.local_path,
                "requestedSize": file.requested_size,
                "actualSize": file.actual_size,
                "finalSize": file.output_size,
                "postprocessed": file.postprocessed,
                "fitMode": file.fit_mode.as_str(),
                "delivery": file.delivery.as_str(),
            })
            .to_string();
            transaction.execute(
                r#"INSERT INTO assets
                     (id, product_id, local_path, original_name, asset_type, mime_type,
                      origin, size_bytes, created_at, updated_at, metadata_json)
                   VALUES
                     (?1, ?2, ?3, ?4, 'image', ?5, 'ai_generated', ?6,
                      strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
                      strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?7)"#,
                params![
                    asset_id,
                    source_product_id,
                    file.local_path,
                    file.original_name,
                    file.mime_type,
                    file.size_bytes,
                    metadata,
                ],
            )?;
            transaction.execute(
                r#"INSERT INTO image_generation_assets
                     (image_generation_id, asset_id, sort_order, actual_size,
                      output_size, postprocessed, raw_path, final_path,
                      requested_size, final_size, fit_mode)
                   VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)"#,
                params![
                    generation_id,
                    asset_id,
                    index as i64,
                    file.actual_size,
                    file.output_size,
                    i64::from(file.postprocessed),
                    file.raw_path,
                    file.local_path,
                    file.requested_size,
                    file.output_size,
                    file.fit_mode.as_str(),
                ],
            )?;
            first_asset_id.get_or_insert(asset_id);
        }
        let actual_size = common_size(files.iter().map(|file| file.actual_size.as_str()));
        let output_size = common_size(files.iter().map(|file| file.output_size.as_str()));
        transaction.execute(
            r#"UPDATE image_generations
               SET status = 'completed', response_json_sanitized = ?2,
                   actual_size = ?3, output_size = ?4, asset_id = ?5,
                   error_code = NULL, error_message_sanitized = NULL,
                   completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            params![
                generation_id,
                response_json_sanitized,
                actual_size,
                output_size,
                first_asset_id,
            ],
        )?;
        transaction.commit()?;
        self.get(generation_id)
    }

    pub fn fail(&self, id: &str, error: &AppError) -> Result<(), AppError> {
        self.connection.execute(
            r#"UPDATE image_generations
               SET status = 'failed', error_code = ?2, error_message_sanitized = ?3,
                   completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE id = ?1"#,
            params![
                id,
                error.code,
                sanitize_failure(error.detail.as_deref().unwrap_or(&error.code)),
            ],
        )?;
        Ok(())
    }

    pub fn get(&self, id: &str) -> Result<ImageGenerationRecord, AppError> {
        let mut record = self
            .connection
            .query_row(
                r#"SELECT id, provider_channel_id, provider_name, source_product_id,
                          source_generation_id, prompt_text, request_json_sanitized, model,
                          requested_size, actual_size, output_size, quality, output_format,
                          status, error_code, error_message_sanitized, created_at, completed_at
                   FROM image_generations WHERE id = ?1"#,
                [id],
                map_record,
            )
            .map_err(|error| match error {
                rusqlite::Error::QueryReturnedNoRows => not_found(),
                other => other.into(),
            })?;
        record.assets = self.assets_for(id)?;
        record.references = self.references_for(id)?;
        Ok(record)
    }

    pub fn list(&self, limit: i64) -> Result<Vec<ImageGenerationRecord>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT id, provider_channel_id, provider_name, source_product_id,
                      source_generation_id, prompt_text, request_json_sanitized, model,
                      requested_size, actual_size, output_size, quality, output_format,
                      status, error_code, error_message_sanitized, created_at, completed_at
               FROM image_generations ORDER BY created_at DESC LIMIT ?1"#,
        )?;
        let mut records = statement
            .query_map([limit.clamp(1, 100)], map_record)?
            .collect::<Result<Vec<_>, _>>()?;
        for record in &mut records {
            record.assets = self.assets_for(&record.id)?;
            record.references = self.references_for(&record.id)?;
        }
        Ok(records)
    }

    pub fn mark_interrupted(&self) -> Result<usize, AppError> {
        Ok(self.connection.execute(
            r#"UPDATE image_generations
               SET status = 'failed', error_code = 'CANCELLED',
                   error_message_sanitized = 'Generation was interrupted before completion',
                   completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
               WHERE status = 'running'"#,
            [],
        )?)
    }

    fn assets_for(&self, generation_id: &str) -> Result<Vec<ImageGenerationAsset>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT a.id, a.local_path, a.original_name, a.mime_type, a.size_bytes,
                      iga.actual_size, iga.output_size, iga.postprocessed,
                      COALESCE(iga.raw_path, a.local_path),
                      COALESCE(iga.final_path, a.local_path),
                      COALESCE(iga.requested_size, generation.requested_size),
                      COALESCE(iga.fit_mode, 'none')
               FROM image_generation_assets iga
               JOIN assets a ON a.id = iga.asset_id
               JOIN image_generations generation ON generation.id = iga.image_generation_id
               WHERE iga.image_generation_id = ?1
               ORDER BY iga.sort_order"#,
        )?;
        let assets = statement
            .query_map([generation_id], |row| {
                Ok(ImageGenerationAsset {
                    id: row.get(0)?,
                    local_path: row.get(1)?,
                    original_name: row.get(2)?,
                    mime_type: row.get(3)?,
                    size_bytes: row.get(4)?,
                    actual_size: row.get(5)?,
                    output_size: row.get(6)?,
                    postprocessed: row.get::<_, i64>(7)? == 1,
                    raw_path: row.get(8)?,
                    final_path: row.get(9)?,
                    requested_size: row.get(10)?,
                    fit_mode: row.get(11)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(assets)
    }

    fn references_for(
        &self,
        generation_id: &str,
    ) -> Result<Vec<crate::image_generation::domain::ReferenceImage>, AppError> {
        let mut statement = self.connection.prepare(
            r#"SELECT reference.asset_id, asset.local_path, asset.original_name,
                      asset.mime_type, asset.size_bytes, reference.reference_role,
                      reference.sort_order, reference.note, reference.created_at
               FROM image_generation_references reference
               JOIN assets asset ON asset.id = reference.asset_id
               WHERE reference.image_generation_id = ?1
               ORDER BY reference.sort_order, reference.created_at"#,
        )?;
        let references = statement
            .query_map([generation_id], |row| {
                let role: String = row.get(5)?;
                Ok(crate::image_generation::domain::ReferenceImage {
                    asset_id: row.get(0)?,
                    managed_path: row.get(1)?,
                    display_name: row.get(2)?,
                    mime_type: row.get(3)?,
                    size_bytes: row.get(4)?,
                    role: parse_reference_role(&role)?,
                    sort_order: row.get::<_, i64>(6)? as u8,
                    note: row.get(7)?,
                    created_at: row.get(8)?,
                })
            })?
            .collect::<Result<Vec<_>, _>>()?;
        Ok(references)
    }
}

fn map_record(row: &rusqlite::Row<'_>) -> rusqlite::Result<ImageGenerationRecord> {
    let request_json: String = row.get(6)?;
    let request_data = serde_json::from_str(&request_json).map_err(sql_json_error)?;
    Ok(ImageGenerationRecord {
        id: row.get(0)?,
        provider_channel_id: row.get(1)?,
        provider_name: row.get(2)?,
        source_product_id: row.get(3)?,
        source_generation_id: row.get(4)?,
        prompt: row.get(5)?,
        request_data,
        model: row.get(7)?,
        requested_size: row.get(8)?,
        actual_size: row.get(9)?,
        output_size: row.get(10)?,
        quality: row.get(11)?,
        output_format: row.get(12)?,
        status: row.get(13)?,
        error_code: row.get(14)?,
        error_message: row.get(15)?,
        created_at: row.get(16)?,
        completed_at: row.get(17)?,
        assets: Vec::new(),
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
        _ => Err(rusqlite::Error::FromSqlConversionFailure(
            5,
            rusqlite::types::Type::Text,
            Box::new(std::io::Error::new(
                std::io::ErrorKind::InvalidData,
                "invalid reference role",
            )),
        )),
    }
}

fn common_size<'a>(mut sizes: impl Iterator<Item = &'a str>) -> String {
    let first = sizes.next().unwrap_or_default();
    if sizes.all(|size| size == first) {
        first.to_owned()
    } else {
        "multiple".to_owned()
    }
}

fn sanitize_failure(value: &str) -> String {
    value.replace(['\r', '\n'], " ").chars().take(500).collect()
}

fn json_error(error: serde_json::Error) -> AppError {
    AppError::new(
        "JSON_ERROR",
        "errors.databaseFailed",
        Some(error.to_string()),
    )
}

fn sql_json_error(error: serde_json::Error) -> rusqlite::Error {
    rusqlite::Error::FromSqlConversionFailure(6, rusqlite::types::Type::Text, Box::new(error))
}

fn not_found() -> AppError {
    AppError::new(
        "IMAGE_GENERATION_NOT_FOUND",
        "m3.errors.imageGenerationNotFound",
        None,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        database::run_migrations,
        image_generation::domain::{
            ImageDelivery, ImageFitMode, ImageOutputFormat, ImagePostProcessOptions, ImageQuality,
        },
        providers::channel::ChannelRepository,
    };

    #[test]
    fn completed_generation_creates_managed_asset_and_history_link() {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        let channel = ChannelRepository::new(&connection)
            .create_from_template("daseinai_image")
            .unwrap();
        let input = ImageGenerationInput {
            provider_channel_id: Some(channel.id.clone()),
            source_product_id: None,
            source_generation_id: None,
            prompt: "A production-ready product image".to_owned(),
            avoid_elements: String::new(),
            size: "1152x2048".to_owned(),
            quality: ImageQuality::High,
            output_format: ImageOutputFormat::Png,
            count: 1,
            route_policy: crate::image_generation::domain::ImageRoutePolicy::DirectOnly,
            references: Vec::new(),
            post_process: ImagePostProcessOptions {
                enforce_target_size: false,
                fit_mode: ImageFitMode::None,
                upscale_if_smaller: false,
                output_format: ImageOutputFormat::Png,
            },
        };
        let repository = ImageGenerationRepository::new(&connection);
        repository
            .create_running("image-generation-1", &input, &channel)
            .unwrap();
        let record = repository
            .complete(
                "image-generation-1",
                r#"{"imageCount":1,"deliveryModes":["b64_json"]}"#,
                &[GeneratedImageFile {
                    raw_path: r"D:\test-data\generated\raw\image.png".to_owned(),
                    local_path: r"D:\test-data\generated\image.png".to_owned(),
                    original_name: "image.png".to_owned(),
                    mime_type: "image/png".to_owned(),
                    size_bytes: 1024,
                    actual_size: "941x1672".to_owned(),
                    output_size: "1152x2048".to_owned(),
                    postprocessed: true,
                    requested_size: "1152x2048".to_owned(),
                    fit_mode: ImageFitMode::Contain,
                    delivery: ImageDelivery::Base64,
                }],
            )
            .unwrap();
        assert_eq!(record.status, "completed");
        assert_eq!(record.assets.len(), 1);
        assert!(record.assets[0].postprocessed);
        assert!(record.references.is_empty());
        let origin: String = connection
            .query_row("SELECT origin FROM assets", [], |row| row.get(0))
            .unwrap();
        assert_eq!(origin, "ai_generated");
    }

    #[test]
    fn reference_roles_and_order_persist_with_generation_history() {
        let mut connection = Connection::open_in_memory().unwrap();
        run_migrations(&mut connection).unwrap();
        let channel = ChannelRepository::new(&connection)
            .create_from_template("daseinai_image")
            .unwrap();
        for (id, name) in [
            ("reference-product", "菜品.png"),
            ("reference-style", "风格.webp"),
        ] {
            connection
                .execute(
                    r#"INSERT INTO assets
                     (id, local_path, original_name, asset_type, mime_type, origin,
                      size_bytes, created_at, updated_at, metadata_json)
                   VALUES (?1, ?2, ?3, 'image', 'image/png', 'imported', 100,
                           '2026-08-12T00:00:00Z', '2026-08-12T00:00:00Z', '{}')"#,
                    params![id, format!(r"D:\data\assets\{name}"), name],
                )
                .unwrap();
        }
        let input = ImageGenerationInput {
            provider_channel_id: Some(channel.id.clone()),
            source_product_id: None,
            source_generation_id: None,
            prompt: "Create a menu poster".to_owned(),
            avoid_elements: String::new(),
            size: "1024x1024".to_owned(),
            quality: ImageQuality::High,
            output_format: ImageOutputFormat::Png,
            count: 1,
            route_policy: crate::image_generation::domain::ImageRoutePolicy::HostedOnly,
            references: vec![
                crate::image_generation::domain::ReferenceImageInput {
                    asset_id: "reference-style".to_owned(),
                    role: crate::image_generation::domain::ReferenceRole::Style,
                    sort_order: 1,
                    note: "black-gold".to_owned(),
                },
                crate::image_generation::domain::ReferenceImageInput {
                    asset_id: "reference-product".to_owned(),
                    role: crate::image_generation::domain::ReferenceRole::Product,
                    sort_order: 0,
                    note: "main dish".to_owned(),
                },
            ],
            post_process: ImagePostProcessOptions {
                enforce_target_size: false,
                fit_mode: ImageFitMode::None,
                upscale_if_smaller: false,
                output_format: ImageOutputFormat::Png,
            },
        };
        let repository = ImageGenerationRepository::new(&connection);
        repository
            .create_running("generation-with-references", &input, &channel)
            .unwrap();
        let record = repository.get("generation-with-references").unwrap();
        assert_eq!(record.references.len(), 2);
        assert_eq!(record.references[0].asset_id, "reference-product");
        assert_eq!(record.references[0].role.as_str(), "product");
        assert_eq!(record.references[1].role.as_str(), "style");
        assert_eq!(record.references[1].note, "black-gold");
    }
}
