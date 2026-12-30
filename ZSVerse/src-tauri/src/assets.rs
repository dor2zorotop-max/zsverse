use crate::{error::AppError, models::Asset, paths::AppPaths, repositories};
use rusqlite::{params, Connection};
use sha2::{Digest, Sha256};
use std::{fs, path::Path};
use uuid::Uuid;

pub fn import_files(
    connection: &Connection,
    paths: &AppPaths,
    sources: Vec<String>,
) -> Result<Vec<Asset>, AppError> {
    if sources.is_empty() {
        return Ok(Vec::new());
    }
    let mut imported = Vec::new();
    for source in sources {
        imported.push(import_one(connection, paths, Path::new(&source))?);
    }
    Ok(imported)
}

fn import_one(connection: &Connection, paths: &AppPaths, source: &Path) -> Result<Asset, AppError> {
    if !source.is_file() {
        return Err(AppError::new(
            "ASSET_SOURCE_INVALID",
            "errors.assetSourceInvalid",
            Some(source.to_string_lossy().into_owned()),
        ));
    }
    let extension = source
        .extension()
        .and_then(|value| value.to_str())
        .map(str::to_ascii_lowercase)
        .ok_or_else(|| {
            AppError::new(
                "ASSET_TYPE_UNSUPPORTED",
                "errors.assetTypeUnsupported",
                None,
            )
        })?;
    let (asset_type, mime_type) = supported_type(&extension).ok_or_else(|| {
        AppError::new(
            "ASSET_TYPE_UNSUPPORTED",
            "errors.assetTypeUnsupported",
            None,
        )
    })?;
    let source_metadata = source.metadata()?;
    let max_bytes = if asset_type == "image" { 50 } else { 100 } * 1024 * 1024;
    if source_metadata.len() == 0 || source_metadata.len() > max_bytes {
        return Err(AppError::new(
            "ASSET_SIZE_INVALID",
            "errors.assetImportFailed",
            Some("Asset is empty or exceeds the supported size limit".to_owned()),
        ));
    }
    let bytes = fs::read(source)?;
    if asset_type == "image" {
        let actual = image::guess_format(&bytes).map_err(|_| {
            AppError::new(
                "ASSET_TYPE_UNSUPPORTED",
                "errors.assetTypeUnsupported",
                None,
            )
        })?;
        let actual_mime = match actual {
            image::ImageFormat::Png => "image/png",
            image::ImageFormat::Jpeg => "image/jpeg",
            image::ImageFormat::WebP => "image/webp",
            _ => {
                return Err(AppError::new(
                    "ASSET_TYPE_UNSUPPORTED",
                    "errors.assetTypeUnsupported",
                    None,
                ))
            }
        };
        if actual_mime != mime_type {
            return Err(AppError::new(
                "ASSET_MIME_MISMATCH",
                "errors.assetTypeUnsupported",
                None,
            ));
        }
    }
    let sha256 = Sha256::digest(&bytes)
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    let existing_id = connection
        .query_row(
            "SELECT id FROM assets WHERE json_extract(metadata_json, '$.sha256') = ?1 LIMIT 1",
            [&sha256],
            |row| row.get::<_, String>(0),
        )
        .ok();
    if let Some(existing_id) = existing_id {
        return repositories::list_assets(connection)?
            .into_iter()
            .find(|asset| asset.id == existing_id)
            .ok_or_else(|| AppError::new("ASSET_IMPORT_FAILED", "errors.assetImportFailed", None));
    }
    let original_name = source
        .file_name()
        .and_then(|value| value.to_str())
        .ok_or_else(|| AppError::new("ASSET_NAME_INVALID", "errors.assetNameInvalid", None))?;
    let stem = source
        .file_stem()
        .and_then(|value| value.to_str())
        .unwrap_or("asset");
    let id = Uuid::new_v4().to_string();
    let suffix = &id[..8];
    let destination = paths.assets().join(format!("{stem}-{suffix}.{extension}"));
    fs::copy(source, &destination)?;
    let size_bytes = destination.metadata()?.len() as i64;
    let insert_result = connection.execute(
        r#"INSERT INTO assets
             (id, local_path, original_name, asset_type, mime_type, origin, size_bytes, created_at, updated_at, metadata_json)
           VALUES
              (?1, ?2, ?3, ?4, ?5, 'imported', ?6,
               strftime('%Y-%m-%dT%H:%M:%fZ', 'now'),
               strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), ?7)"#,
        params![
            id,
            destination.to_string_lossy(),
            original_name,
            asset_type,
            mime_type,
            size_bytes,
            serde_json::json!({ "sha256": sha256 }).to_string(),
        ],
    );
    if let Err(error) = insert_result {
        if let Err(cleanup_error) = fs::remove_file(&destination) {
            return Err(AppError::new(
                "ASSET_IMPORT_FAILED",
                "errors.assetImportFailed",
                Some(format!(
                    "database insert failed: {error}; copied-file cleanup failed: {cleanup_error}"
                )),
            ));
        }
        return Err(error.into());
    }

    repositories::list_assets(connection)?
        .into_iter()
        .find(|asset| asset.id == id)
        .ok_or_else(|| AppError::new("ASSET_IMPORT_FAILED", "errors.assetImportFailed", None))
}

fn supported_type(extension: &str) -> Option<(&'static str, &'static str)> {
    match extension {
        "png" => Some(("image", "image/png")),
        "jpg" | "jpeg" => Some(("image", "image/jpeg")),
        "webp" => Some(("image", "image/webp")),
        "pdf" => Some(("document", "application/pdf")),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, ImageFormat, Rgb, RgbImage};
    use rusqlite::Connection;
    use std::io::Cursor;

    #[test]
    fn supported_asset_types_are_explicit() {
        assert_eq!(supported_type("png"), Some(("image", "image/png")));
        assert_eq!(supported_type("pdf"), Some(("document", "application/pdf")));
        assert_eq!(supported_type("exe"), None);
    }

    #[test]
    fn managed_reference_import_supports_png_jpeg_webp_unicode_and_deduplication() {
        let root =
            crate::database::test_data_root().join(format!("xianyu-assets-{}", Uuid::new_v4()));
        let paths = AppPaths::new(&root);
        paths.create_all().unwrap();
        let mut connection = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut connection).unwrap();
        let formats = [
            ("png", ImageFormat::Png, "image/png"),
            ("jpg", ImageFormat::Jpeg, "image/jpeg"),
            ("webp", ImageFormat::WebP, "image/webp"),
        ];
        let mut imported = Vec::new();
        for (index, (extension, format, mime_type)) in formats.into_iter().enumerate() {
            let source = root
                .join("temp")
                .join(format!("成都火锅参考图-{index}.{extension}"));
            let image =
                DynamicImage::ImageRgb8(RgbImage::from_pixel(2, 2, Rgb([index as u8 + 1, 2, 3])));
            let mut bytes = Cursor::new(Vec::new());
            image.write_to(&mut bytes, format).unwrap();
            fs::write(&source, bytes.into_inner()).unwrap();

            let asset = import_files(
                &connection,
                &paths,
                vec![source.to_string_lossy().into_owned()],
            )
            .unwrap()
            .remove(0);
            assert_eq!(asset.mime_type, mime_type);
            assert!(Path::new(&asset.local_path).starts_with(paths.assets()));
            assert!(Path::new(&asset.local_path).is_file());
            imported.push((source, asset));
        }

        let duplicate = import_files(
            &connection,
            &paths,
            vec![imported[0].0.to_string_lossy().into_owned()],
        )
        .unwrap();
        assert_eq!(imported[0].1.id, duplicate[0].id);
        assert_eq!(repositories::list_assets(&connection).unwrap().len(), 3);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn managed_import_rejects_extension_mime_mismatch() {
        let root =
            crate::database::test_data_root().join(format!("xianyu-assets-{}", Uuid::new_v4()));
        let paths = AppPaths::new(&root);
        paths.create_all().unwrap();
        let mut connection = Connection::open_in_memory().unwrap();
        crate::database::run_migrations(&mut connection).unwrap();
        let source = root.join("temp").join("not-a-real-image.png");
        fs::write(&source, b"not an image").unwrap();
        let error = import_files(
            &connection,
            &paths,
            vec![source.to_string_lossy().into_owned()],
        )
        .unwrap_err();
        assert_eq!(error.code, "ASSET_TYPE_UNSUPPORTED");
        fs::remove_dir_all(root).unwrap();
    }
}
